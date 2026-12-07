// Inicio de sesión con Clerk. Independiente de app.js: si Clerk no carga (sin conexión),
// la app sigue funcionando con sus datos locales.
(() => {
  // Dirección de la API en Railway, sin barra final. Vacía = todavía no hay API conectada.
  const API_URL = 'https://mesalista-production-36965957.up.railway.app';

  const button = document.querySelector('#account-button');
  const dialog = document.querySelector('#account-dialog');
  const content = document.querySelector('#account-content');
  if (!button || !dialog || !content) return;

  let clerk = null;
  let clerkPromise = null;
  let signInMount = null;
  let wasSignedIn = false;
  const signedOutButtonContent = [...button.childNodes].map((node) => node.cloneNode(true));
  const clerkAppearance = {
    elements: {
      rootBox: { width: '100%' },
      cardBox: { width: '100%', boxShadow: 'none' },
      card: {
        width: '100%',
        maxWidth: 'none',
        border: '0',
        background: 'transparent',
        boxShadow: 'none',
      },
      footer: { background: 'transparent' },
    },
  };

  // El script de Clerk de index.html define window.Clerk. Esperamos un poco por si tarda.
  function waitForClerk(timeoutMs = 8000) {
    return new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (window.Clerk) return resolve(window.Clerk);
        if (Date.now() - started > timeoutMs) return resolve(null);
        setTimeout(check, 150);
      };
      check();
    });
  }

  async function getClerk() {
    if (clerk) return clerk;
    if (clerkPromise) return clerkPromise;

    clerkPromise = loadClerk().catch((error) => {
      clerkPromise = null;
      throw error;
    });
    return clerkPromise;
  }

  async function loadClerk() {
    const instance = await waitForClerk();
    if (!instance) return null;
    const clerkUI = await waitForClerkUI();
    if (!clerkUI) throw new Error('No se pudo cargar la interfaz de inicio de sesión.');
    const { esES } = await import('https://cdn.jsdelivr.net/npm/@clerk/localizations@4.29.2/dist/es-ES.mjs');
    await instance.load({
      routing: 'virtual',
      localization: esES,
      appearance: clerkAppearance,
      ui: { ClerkUI: clerkUI },
    });
    clerk = instance;
    clerk.addListener(() => {
      const signed = Boolean(clerk.user);
      if (signed && !wasSignedIn) window.mesalistaSync?.onSignedIn();
      wasSignedIn = signed;
      updateAccountButton(clerk.user);
      if (dialog.open) render();
    });
    wasSignedIn = Boolean(clerk.user);
    updateAccountButton(clerk.user);
    if (wasSignedIn) window.mesalistaSync?.onSignedIn();
    else if (window.mesalistaSync?.hayEnlacePendiente()) dialog.showModal();
    return clerk;
  }

  function waitForClerkUI(timeoutMs = 8000) {
    return new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (window.__internal_ClerkUICtor) return resolve(window.__internal_ClerkUICtor);
        if (Date.now() - started > timeoutMs) return resolve(null);
        setTimeout(check, 100);
      };
      check();
    });
  }

  // Token de sesión para llamar a la API. Null si no hay sesión.
  async function getToken(options) {
    const instance = await getClerk();
    return instance?.session ? instance.session.getToken(options) : null;
  }

  // Llamada autenticada a la API. Lanza error si no hay sesión o la API responde mal.
  async function apiFetch(path, options = {}) {
    if (!API_URL) throw new Error('La API todavía no está conectada.');
    let token = await getToken();
    if (!token) throw new Error('Inicia sesión primero.');

    const request = (sessionToken) => fetch(`${API_URL}${path}`, {
      ...options,
      headers: { ...(options.headers ?? {}), Authorization: `Bearer ${sessionToken}` },
    });
    let response = await request(token);

    // Al volver de una PWA suspendida, Clerk puede tener un token reciente pero ya rechazado.
    // En un 401 se fuerza una emisión nueva y se repite exactamente una vez.
    if (response.status === 401) {
      const freshToken = await getToken({ skipCache: true });
      if (freshToken && freshToken !== token) {
        token = freshToken;
        response = await request(token);
      }
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      // Errores de validación: se indica el campo y la ruta, para saber qué petición falló.
      const detail = typeof payload?.detail === 'string'
        ? payload.detail
        : Array.isArray(payload?.detail)
          ? payload.detail.map((item) => {
            const campo = Array.isArray(item?.loc) ? item.loc.filter((parte) => parte !== 'body').join('.') : '';
            return [item?.msg, campo && `(${campo})`].filter(Boolean).join(' ');
          }).join('. ') + ` [${options.method ?? 'GET'} ${path}]`
          : '';
      const error = new Error(detail || `La API respondió ${response.status}.`);
      error.status = response.status;
      // TEMPORAL (diagnóstico): se quita cuando se resuelva el error de sincronización.
      error.diagnostico = { peticion: `${options.method ?? 'GET'} ${path}`, respuesta: payload };
      throw error;
    }
    return response.json();
  }

  function toast(message) {
    window.mesalistaStore?.toast(message);
  }

  // Abre el enlace con el menú de compartir del dispositivo, o lo copia si el navegador no lo permite.
  async function compartirEnlace(url, text) {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'MesaLista', text, url });
        return 'shared';
      } catch (error) {
        if (error?.name === 'AbortError') return 'cancelled';
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Enlace copiado. Pégalo donde quieras.');
      return 'copied';
    } catch {
      return 'manual';
    }
  }

  function mostrarEnlaceManual(result, url) {
    result.replaceChildren();
    const field = document.createElement('span');
    field.className = 'account-link-field';
    const label = document.createElement('span');
    label.textContent = 'Tu enlace está listo:';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = url;
    input.readOnly = true;
    input.setAttribute('aria-label', 'Enlace de invitación');
    const copy = document.createElement('button');
    copy.className = 'button button-soft button-small';
    copy.type = 'button';
    copy.dataset.account = 'copy-invite';
    copy.textContent = 'Copiar enlace';
    field.append(label, input, copy);
    result.append(field);
    input.addEventListener('focus', () => input.select());
  }

  // Botón "Enviar enlace" del detalle de un menú.
  async function enviarMenu(menuId) {
    if (!API_URL) return toast('La nube todavía no está conectada.');
    const token = await getToken().catch(() => null);
    if (!token) {
      dialog.showModal();
      await render();
      return;
    }
    try {
      const url = await window.mesalistaSync.compartirMenu(menuId);
      await compartirEnlace(url, 'Te comparto un menú de MesaLista.');
    } catch (error) {
      console.warn('No se pudo crear el enlace:', error);
      toast('No se pudo crear el enlace. Revisa tu conexión.');
    }
  }

  window.mesalistaAuth = { getToken, apiFetch, apiConfigured: () => Boolean(API_URL), enviarMenu };

  function unmountSignIn() {
    if (signInMount && clerk) clerk.unmountSignIn(signInMount);
    signInMount = null;
  }

  function getUserName(user) {
    return user?.fullName?.trim()
      || [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim()
      || user?.username?.trim()
      || user?.primaryEmailAddress?.emailAddress?.split('@')[0]
      || 'Tu cuenta';
  }

  function getUserEmail(user) {
    return user?.primaryEmailAddress?.emailAddress
      || user?.emailAddresses?.[0]?.emailAddress
      || '';
  }

  function getUserInitials(name) {
    return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  }

  function updateAccountButton(user) {
    button.replaceChildren();
    button.classList.toggle('is-signed-in', Boolean(user));
    if (!user) {
      button.append(...signedOutButtonContent.map((node) => node.cloneNode(true)));
      button.setAttribute('aria-label', 'Cuenta e inicio de sesión');
      button.removeAttribute('title');
      return;
    }

    const name = getUserName(user);
    button.setAttribute('aria-label', `Abrir cuenta de ${name}`);
    button.title = name;
    if (user.imageUrl) {
      const image = document.createElement('img');
      image.src = user.imageUrl;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => {
        image.replaceWith(createButtonInitials(name));
      }, { once: true });
      button.append(image);
      return;
    }

    button.append(createButtonInitials(name));
  }

  function createButtonInitials(name) {
    const initials = document.createElement('span');
    initials.className = 'account-button-initials';
    initials.setAttribute('aria-hidden', 'true');
    initials.textContent = getUserInitials(name);
    return initials;
  }

  function escapeHTML(value) {
    const element = document.createElement('span');
    element.textContent = String(value ?? '');
    return element.innerHTML;
  }

  function escapeAttribute(value) {
    return String(value ?? '').replace(/[&"'<>]/g, (character) => ({
      '&': '&amp;',
      '"': '&quot;',
      "'": '&#39;',
      '<': '&lt;',
      '>': '&gt;',
    })[character]);
  }

  function getClerkErrorMessage(error) {
    const apiError = error?.errors?.[0] ?? error;
    return apiError?.long_message || apiError?.message || 'No se pudo iniciar sesión. Vuelve a intentarlo.';
  }

  function showAuthError(error) {
    if (!dialog.open) return;
    const target = content.querySelector('#account-error');
    if (!target) return;
    target.textContent = getClerkErrorMessage(error);
    target.hidden = false;
  }

  function watchClerkErrors() {
    window.addEventListener('unhandledrejection', (event) => {
      if (dialog.open) showAuthError(event.reason);
    });

    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      const requestUrl = new URL(args[0] instanceof Request ? args[0].url : args[0], window.location.href);
      if (dialog.open && !response.ok && requestUrl.hostname.endsWith('.clerk.accounts.dev')) {
        const payload = await response.clone().json().catch(() => null);
        if (payload) showAuthError(payload);
      }
      return response;
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__mesalistaClerkUrl = new URL(url, window.location.href);
      return originalOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      if (this.__mesalistaClerkUrl?.hostname.endsWith('.clerk.accounts.dev')) {
        this.addEventListener('loadend', () => {
          if (!dialog.open || this.status < 400) return;
          let payload = null;
          try {
            payload = JSON.parse(this.responseText);
          } catch {
            payload = { message: `Clerk respondió con el error ${this.status}.` };
          }
          showAuthError(payload);
        }, { once: true });
      }
      return originalSend.apply(this, args);
    };
  }

  async function render() {
    if (!dialog.open) return;
    let instance = null;
    try {
      instance = await getClerk();
    } catch (error) {
      console.error('No se pudo inicializar Clerk.', error);
    }

    if (!instance) {
      unmountSignIn();
      content.innerHTML = `<div class="account-panel">
        <h2 id="account-title">Cuenta</h2>
        <p class="muted">No se pudo cargar el inicio de sesión. Revisa tu conexión y vuelve a intentarlo.</p>
      </div>`;
      return;
    }

    updateAccountButton(instance.user);
    if (instance.user) {
      unmountSignIn();
      const user = instance.user;
      const name = getUserName(user);
      const email = getUserEmail(user);
      const initials = getUserInitials(name);
      content.innerHTML = `<div class="account-panel">
        <div class="account-profile">
          ${user.imageUrl ? `<img class="account-avatar" src="${escapeAttribute(user.imageUrl)}" alt="" referrerpolicy="no-referrer">` : `<span class="account-avatar account-avatar-fallback" aria-hidden="true">${escapeHTML(initials)}</span>`}
          <div class="account-profile-copy">
            <p class="account-profile-label">Sesión iniciada</p>
            <h2 id="account-title">${escapeHTML(name)}</h2>
            ${email ? `<p class="account-email">${escapeHTML(email)}</p>` : ''}
          </div>
        </div>
        <p class="account-session-note">Tu cuenta está conectada en este dispositivo.</p>
        ${API_URL ? `<p id="sync-status" class="muted small-text" role="status">${window.mesalistaSync?.status() || 'Sin sincronizar todavía'}</p>
        <div class="account-actions">
          <button class="button button-soft" type="button" data-account="sync-now">Sincronizar ahora</button>
          <button class="button button-soft" type="button" data-account="invite">Invitar a mi hogar</button>
          <button class="button button-quiet" type="button" data-account="trash">Papelera de menús</button>
        </div>
        <div id="trash-list" class="trash-list" hidden></div>` : ''}
        <div class="account-actions">
          ${API_URL ? '<button class="button button-quiet" type="button" data-account="test-api">Probar conexión con la API</button>' : ''}
          <button class="button button-quiet" type="button" data-account="sign-out">Cerrar sesión</button>
        </div>
        <p id="account-result" class="muted small-text" role="status"></p>
      </div>`;
      content.querySelector('.account-avatar[src]')?.addEventListener('error', (event) => {
        const fallback = document.createElement('span');
        fallback.className = 'account-avatar account-avatar-fallback';
        fallback.setAttribute('aria-hidden', 'true');
        fallback.textContent = initials;
        event.currentTarget.replaceWith(fallback);
      }, { once: true });
      return;
    }

    const pendiente = window.mesalistaSync?.hayEnlacePendiente();
    content.innerHTML = `<div class="account-panel account-panel-clerk">
      <h2 id="account-title" class="sr-only">Inicia sesión</h2>
      ${pendiente ? '<p class="small-text">Inicia sesión para abrir el enlace que recibiste.</p>' : ''}
      <p id="account-error" class="account-error" role="alert" hidden></p>
      <div id="clerk-sign-in"></div>
    </div>`;
    signInMount = content.querySelector('#clerk-sign-in');
    instance.mountSignIn(signInMount, {
      routing: 'virtual',
      appearance: clerkAppearance,
    });
  }

  async function mostrarPapelera() {
    const list = content.querySelector('#trash-list');
    if (!list) return;
    list.hidden = false;
    list.innerHTML = '<p class="muted small-text">Cargando papelera…</p>';
    try {
      const menus = await window.mesalistaSync.listarPapelera();
      if (!menus.length) {
        list.innerHTML = '<p class="muted small-text">La papelera está vacía. Los menús borrados se guardan 7 días.</p>';
        return;
      }
      list.innerHTML = menus.map((menu) => {
        const vence = new Date(menu.vence_at).toLocaleDateString('es', { day: 'numeric', month: 'short' });
        return `<div class="trash-item" data-id="${escapeHTML(menu.id)}">
          <div><strong>${escapeHTML(menu.name || 'Sin nombre')}</strong><span class="muted small-text"> · se borra el ${escapeHTML(vence)}</span></div>
          <button class="button button-soft button-small" type="button" data-account="restore">Recuperar</button>
        </div>`;
      }).join('');
    } catch {
      list.innerHTML = '<p class="muted small-text">No se pudo cargar la papelera. Revisa tu conexión.</p>';
    }
  }

  async function handleAction(event) {
    const action = event.target.closest('[data-account]')?.dataset.account;
    if (!action) return;
    const result = content.querySelector('#account-result');
    const instance = await getClerk();
    if (!instance) return;

    if (action === 'sign-out') {
      await instance.signOut();
      return;
    }
    if (action === 'sync-now') {
      if (result) result.textContent = '';
      try {
        await window.mesalistaSync.sync();
      } catch {
        // sync.js ya muestra el estado en #sync-status.
      }
      await render();
      return;
    }
    if (action === 'trash') {
      await mostrarPapelera();
      return;
    }
    if (action === 'restore') {
      const id = event.target.closest('[data-id]')?.dataset.id;
      if (!id) return;
      try {
        await window.mesalistaSync.restaurarMenu(id);
        toast('Menú recuperado');
      } catch (error) {
        toast('No se pudo recuperar el menú. Revisa tu conexión.');
      }
      await mostrarPapelera();
      return;
    }
    if (action === 'copy-invite') {
      const input = result?.querySelector('input');
      if (!input) return;
      try {
        await navigator.clipboard.writeText(input.value);
        toast('Enlace copiado. Pégalo donde quieras.');
      } catch {
        input.focus();
        input.select();
        const label = result?.querySelector('.account-link-field > span');
        if (label) label.textContent = 'Mantén pulsado el enlace para copiarlo:';
      }
      return;
    }
    if (action === 'invite') {
      if (result) result.textContent = 'Creando enlace…';
      try {
        const url = await window.mesalistaSync.crearInvitacion();
        const outcome = await compartirEnlace(url, 'Entra a mi recetario de MesaLista para compartir los menús.');
        if (!result) return;
        const syncStatus = content.querySelector('#sync-status');
        if (syncStatus) syncStatus.textContent = 'Enlace creado. Los cambios pendientes se sincronizarán después.';
        if (outcome === 'manual') mostrarEnlaceManual(result, url);
        else result.textContent = '';
      } catch (error) {
        if (result) result.textContent = `No se pudo crear el enlace: ${error.message}`;
      }
      return;
    }
    if (action === 'test-api') {
      if (result) result.textContent = 'Probando…';
      try {
        const me = await apiFetch('/me');
        const names = me.households.map((household) => household.name).join(', ');
        if (result) result.textContent = `Conectado. Tus hogares: ${names || 'ninguno'}.`;
      } catch (error) {
        if (result) result.textContent = `No se pudo conectar: ${error.message}`;
      }
    }
  }

  button.addEventListener('click', async () => {
    dialog.showModal();
    await render();
  });
  dialog.addEventListener('close', unmountSignIn);
  content.addEventListener('click', handleAction);
  dialog.querySelector('[data-account="close"]')?.addEventListener('click', () => dialog.close());
  watchClerkErrors();

  // Clerk tarda en cargar; dejamos el botón listo y lo actualizamos cuando esté.
  waitForClerk().then((instance) => {
    if (instance) getClerk().catch((error) => console.error('No se pudo inicializar Clerk.', error));
  });
})();
