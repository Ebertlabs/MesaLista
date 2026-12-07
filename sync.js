// Sincronización de menús y ensaladas con la nube, por hogar. Solo corre con sesión iniciada.
// Regla de conflicto: gana el último cambio que llega al servidor (ver agent.md).
(() => {
  const META_KEY = 'mesalista-sync-v1';
  const PENDING_LINK_KEY = 'mesalista-enlace-pendiente';
  const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

  let running = null;
  let debounceTimer = null;
  let lastSyncText = '';

  const freshMeta = () => ({ hogarId: null, pushed: {}, cursor: null, borrados: [] });

  function readMeta() {
    try {
      return { ...freshMeta(), ...(JSON.parse(localStorage.getItem(META_KEY)) ?? {}) };
    } catch {
      return freshMeta();
    }
  }

  function writeMeta(meta) {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  }

  const api = () => window.mesalistaAuth;
  const store = () => window.mesalistaStore;

  async function signedIn() {
    if (!api()?.apiConfigured()) return false;
    return Boolean(await api().getToken());
  }

  function setStatus(text) {
    lastSyncText = text;
    const node = document.querySelector('#sync-status');
    if (node) node.textContent = text;
  }

  function horaActual() {
    return new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  }

  function mensajeSincronizacion(error) {
    // TEMPORAL (diagnóstico): muestra la respuesta completa de la API. Quitar cuando se resuelva.
    if (error?.diagnostico) return `[debug] ${error.status} ${error.diagnostico.peticion} → ${JSON.stringify(error.diagnostico.respuesta)}`;
    if (error?.name === 'TypeError') return `[debug] red: ${error.message} · abierto desde ${window.location.origin}`;
    if (error?.status === 401) return 'Tu sesión necesita renovarse. Cierra sesión y vuelve a entrar.';
    if (error?.status >= 500) return 'El servidor de MesaLista no respondió. Intenta de nuevo más tarde.';
    if (error?.message?.includes('Failed to fetch') || error?.name === 'TypeError') return 'No hay conexión con la nube. Se volverá a intentar.';
    return `No se pudo sincronizar: ${error?.message || 'revisa tu conexión.'}`;
  }

  // Sube la foto a R2 si todavía no está en la nube. Los videos se quedan solo en el dispositivo por ahora.
  async function subirFotosPendientes(menu) {
    let changed = false;
    for (const media of menu.media ?? []) {
      if (media.key) continue;
      const blob = store().getBlob(media.id);
      if (!blob || !IMAGE_TYPES.has(blob.type)) continue;
      // Bytes directos (sin multipart): el tipo va en Content-Type y el nombre en X-Nombre.
      const response = await api().apiFetch('/fotos/subida', {
        method: 'POST',
        headers: { 'Content-Type': blob.type, 'X-Nombre': encodeURIComponent(media.name || 'foto.jpg') },
        body: blob,
      });
      media.key = response.key;
      changed = true;
    }
    return changed;
  }

  async function bajarFoto(media) {
    if (!media.key || store().getBlob(media.id)) return;
    const { url } = await api().apiFetch(`/fotos/${media.key}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error('No se pudo descargar la foto.');
    await store().putBlob(media.id, await response.blob());
  }

  // Si el usuario cambió de hogar (en otro dispositivo), los menús sincronizados antes ya están en el hogar nuevo
  // o en el anterior. Quitamos los que venían de la nube y dejamos solo los que no se han subido.
  async function alinearHogar(meta) {
    const me = await api().apiFetch('/me');
    const activo = me.active_household_id;
    if (meta.hogarId === activo) return meta;
    const menus = store().menus();
    store().setMenus(menus.filter((menu) => !meta.pushed[menu.id]));
    const reset = { ...freshMeta(), hogarId: activo };
    writeMeta(reset);
    return reset;
  }

  async function subirPendientes(meta) {
    const menus = store().menus();
    let cambiosLocales = false;

    for (const id of [...meta.borrados]) {
      try {
        await api().apiFetch(`/menus/${id}`, { method: 'DELETE' });
      } catch (error) {
        // 404 = el servidor ya no tiene ese menú (o ya está en la papelera): el borrado ya está hecho.
        if (error.status !== 404) throw error;
      }
      meta.borrados = meta.borrados.filter((item) => item !== id);
      writeMeta(meta);
    }

    for (const menu of menus) {
      if (!menu.updatedAt) {
        menu.updatedAt = new Date().toISOString();
        cambiosLocales = true;
      }
      if (meta.pushed[menu.id] === menu.updatedAt) continue;
      if (await subirFotosPendientes(menu)) cambiosLocales = true;
      await api().apiFetch(`/menus/${menu.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(menu),
      });
      meta.pushed[menu.id] = menu.updatedAt;
      writeMeta(meta);
    }

    if (cambiosLocales) await store().commit();
  }

  async function bajarCambios(meta) {
    const path = meta.cursor ? `/menus?desde=${encodeURIComponent(meta.cursor)}` : '/menus';
    const response = await api().apiFetch(path);
    const byId = new Map(store().menus().map((menu) => [menu.id, menu]));

    for (const remote of response.menus) {
      const { updated_at: _updated, deleted, ...menu } = remote;
      if (deleted) {
        byId.delete(remote.id);
        delete meta.pushed[remote.id];
        continue;
      }
      // Si el menú local tiene un cambio que aún no se subió, ese cambio gana y se sube en la próxima vuelta.
      const local = byId.get(menu.id);
      if (local && meta.pushed[menu.id] !== local.updatedAt) continue;
      byId.set(menu.id, menu);
      meta.pushed[menu.id] = menu.updatedAt;
      for (const media of menu.media ?? []) await bajarFoto(media);
    }

    store().setMenus([...byId.values()]);
    meta.cursor = response.ahora;
    meta.hogarId = response.hogar_id;
    writeMeta(meta);
    await store().commit();
  }

  // Sincroniza una vez. Si ya hay una sincronización en curso, espera a esa.
  function sync() {
    if (running) return running;
    running = correrSync().finally(() => {
      running = null;
    });
    return running;
  }

  async function correrSync() {
    // Antes de tocar menús, app.js tiene que haber cargado el estado local.
    await store()?.ready?.();
    try {
      if (!(await signedIn())) {
        setStatus('Inicia sesión para sincronizar.');
        return;
      }
      setStatus('Sincronizando…');
      let meta = readMeta();
      meta = await alinearHogar(meta);
      await subirPendientes(meta);
      await bajarCambios(meta);
      setStatus(`Sincronizado a las ${horaActual()}`);
    } catch (error) {
      console.warn('Sincronización pendiente:', error);
      setStatus(mensajeSincronizacion(error));
      throw error;
    }
  }

  // Lo llama app.js después de cada cambio: agrupa cambios seguidos en una sola sincronización.
  function changed() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      sync().catch(() => {});
    }, 2000);
  }

  function deleted(menuId) {
    const meta = readMeta();
    if (!meta.borrados.includes(menuId)) meta.borrados.push(menuId);
    writeMeta(meta);
    changed();
  }

  async function crearInvitacion() {
    // Intentamos subir lo local, pero un fallo temporal de menú o foto no debe impedir invitar.
    try {
      await sync();
    } catch (error) {
      console.warn('La invitación continuará sin terminar la sincronización:', error);
    }
    const { code } = await api().apiFetch('/hogar/invitacion', { method: 'POST' });
    return enlace('invitacion', code);
  }

  async function compartirMenu(menuId) {
    await sync();
    const { code } = await api().apiFetch(`/menus/${menuId}/compartir`, { method: 'POST' });
    return enlace('compartido', code);
  }

  function enlace(parametro, code) {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set(parametro, code);
    return url.toString();
  }

  async function aceptarInvitacion(code) {
    await sync();
    await api().apiFetch(`/invitaciones/${code}/aceptar`, { method: 'POST' });
    await sync();
    store().toast('Ahora compartes el recetario de tu hogar');
  }

  async function aceptarMenu(code) {
    await sync();
    const { menus } = await api().apiFetch(`/compartidos/${code}/aceptar`, { method: 'POST' });
    await sync();
    store().toast(menus.length === 1 ? 'Menú agregado a tu colección' : `${menus.length} menús agregados a tu colección`);
  }

  // Papelera: menús borrados que todavía se pueden recuperar (7 días).
  async function listarPapelera() {
    const { menus } = await api().apiFetch('/menus/papelera');
    return menus;
  }

  async function restaurarMenu(menuId) {
    await api().apiFetch(`/menus/${menuId}/restaurar`, { method: 'POST' });
    // El menú vuelve con un cambio nuevo; la sincronización lo baja y, si hacía falta, sus fotos.
    await sync();
  }

  // Enlaces que llegan por URL: ?invitacion=... o ?compartido=...
  function enlaceDeEntrada() {
    const params = new URLSearchParams(window.location.search);
    const pendiente = params.get('invitacion')
      ? { tipo: 'invitacion', code: params.get('invitacion') }
      : params.get('compartido')
        ? { tipo: 'compartido', code: params.get('compartido') }
        : null;
    if (pendiente) {
      sessionStorage.setItem(PENDING_LINK_KEY, JSON.stringify(pendiente));
      window.history.replaceState({}, '', window.location.pathname);
    }
    return pendiente;
  }

  async function procesarEnlacePendiente() {
    const raw = sessionStorage.getItem(PENDING_LINK_KEY);
    if (!raw) return;
    sessionStorage.removeItem(PENDING_LINK_KEY);
    const { tipo, code } = JSON.parse(raw);
    try {
      if (tipo === 'invitacion') await aceptarInvitacion(code);
      else await aceptarMenu(code);
    } catch (error) {
      store().toast(error.status === 404 ? 'Ese enlace ya no es válido.' : 'No se pudo aceptar el enlace. Intenta de nuevo.');
    }
  }

  // auth.js llama a esto al iniciar sesión (o al cargar la página con sesión ya iniciada).
  async function onSignedIn() {
    if (sessionStorage.getItem(PENDING_LINK_KEY)) await procesarEnlacePendiente();
    sync().catch(() => {});
  }

  enlaceDeEntrada();

  // Si la sesión ya estaba iniciada al abrir la app, sincroniza al cargar y al volver a la app (iPhone).
  window.addEventListener('load', () => {
    setTimeout(() => {
      store()?.ready?.().then(async () => {
        if (await signedIn()) onSignedIn();
      }).catch(() => {});
    }, 1500);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) changed();
  });

  window.mesalistaSync = {
    sync,
    changed,
    deleted,
    onSignedIn,
    crearInvitacion,
    compartirMenu,
    listarPapelera,
    restaurarMenu,
    hayEnlacePendiente: () => Boolean(sessionStorage.getItem(PENDING_LINK_KEY)),
    status: () => lastSyncText,
  };
})();
