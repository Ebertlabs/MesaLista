// Inicio de sesión con Clerk. Independiente de app.js: si Clerk no carga (sin conexión),
// la app sigue funcionando con sus datos locales.
(() => {
  // Dirección de la API en Railway, sin barra final. Vacía = todavía no hay API conectada.
  const API_URL = '';

  const button = document.querySelector('#account-button');
  const dialog = document.querySelector('#account-dialog');
  const content = document.querySelector('#account-content');
  if (!button || !dialog || !content) return;

  let clerk = null;
  let clerkPromise = null;
  let signInMount = null;
  let wasSignedIn = false;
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
      if (dialog.open) render();
    });
    wasSignedIn = Boolean(clerk.user);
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
  async function getToken() {
    const instance = await getClerk();
    return instance?.session ? instance.session.getToken() : null;
  }

  // Llamada autenticada a la API. Lanza error si no hay sesión o la API responde mal.
  async function apiFetch(path, options = {}) {
    if (!API_URL) throw new Error('La API todavía no está conectada.');
    const token = await getToken();
    if (!token) throw new Error('Inicia sesión primero.');
    const response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: { ...(options.headers ?? {}), Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`La API respondió ${response.status}.`);
    return response.json();
  }

  function toast(message) {
    window.mesalistaStore?.toast(message);
  }

  // Abre el enlace con el menú de compartir del teléfono, o lo copia si el navegador no lo permite.
  async function compartirEnlace(url, text) {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'MesaLista', text, url });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Enlace copiado. Pégalo donde quieras.');
    } catch {
      toast('No se pudo copiar el enlace.');
    }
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

    if (instance.user) {
      unmountSignIn();
      content.innerHTML = `<div class="account-panel">
        <h2 id="account-title">Cuenta</h2>
        <p>Tienes la sesión iniciada en este teléfono.</p>
        ${API_URL ? `<p id="sync-status" class="muted small-text" role="status">${window.mesalistaSync?.status() || 'Sin sincronizar todavía'}</p>
        <div class="account-actions">
          <button class="button button-soft" type="button" data-account="sync-now">Sincronizar ahora</button>
          <button class="button button-soft" type="button" data-account="invite">Invitar a mi hogar</button>
        </div>` : ''}
        <div class="account-actions">
          ${API_URL ? '<button class="button button-quiet" type="button" data-account="test-api">Probar conexión con la API</button>' : ''}
          <button class="button button-quiet" type="button" data-account="sign-out">Cerrar sesión</button>
        </div>
        <p id="account-result" class="muted small-text" role="status"></p>
      </div>`;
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
    if (action === 'invite') {
      if (result) result.textContent = 'Creando enlace…';
      try {
        const url = await window.mesalistaSync.crearInvitacion();
        if (result) result.textContent = '';
        await compartirEnlace(url, 'Entra a mi recetario de MesaLista para compartir los menús.');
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
