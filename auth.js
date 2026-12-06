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
    const { esES } = await import('https://cdn.jsdelivr.net/npm/@clerk/localizations@4.29.2/dist/es-ES.mjs');
    await instance.load({
      routing: 'virtual',
      localization: esES,
      appearance: clerkAppearance,
    });
    clerk = instance;
    clerk.addListener(() => {
      if (dialog.open) render();
    });
    return clerk;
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

  window.mesalistaAuth = { getToken, apiFetch, apiConfigured: () => Boolean(API_URL) };

  function unmountSignIn() {
    if (signInMount && clerk) clerk.unmountSignIn(signInMount);
    signInMount = null;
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
        <div class="account-actions">
          ${API_URL ? '<button class="button button-soft" type="button" data-account="test-api">Probar conexión con la API</button>' : ''}
          <button class="button button-quiet" type="button" data-account="sign-out">Cerrar sesión</button>
        </div>
        <p id="account-result" class="muted small-text" role="status"></p>
      </div>`;
      return;
    }

    content.innerHTML = `<div class="account-panel account-panel-clerk">
      <h2 id="account-title" class="sr-only">Inicia sesión</h2>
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

  // Clerk tarda en cargar; dejamos el botón listo y lo actualizamos cuando esté.
  waitForClerk().then((instance) => {
    if (instance) getClerk().catch((error) => console.error('No se pudo inicializar Clerk.', error));
  });
})();
