(() => {
  'use strict';

  const DB_NAME = 'mesalista-personal-v1';
  const STORE_NAME = 'app';
  const MEDIA_STORE = 'media';
  const CATEGORIES = [
    { id: 'desayuno', label: 'Desayuno' },
    { id: 'almuerzo', label: 'Almuerzo' },
    { id: 'cena', label: 'Cena' },
    { id: 'merienda', label: 'Merienda' },
  ];
  const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const EMPTY_STATE = () => ({ menus: [], planner: {}, weeklyMenuCount: 1, pantry: [], shopping: [] });
  const app = document.querySelector('#app');
  const menuDialog = document.querySelector('#menu-dialog');
  const detailDialog = document.querySelector('#detail-dialog');
  const rouletteDialog = document.querySelector('#roulette-dialog');
  const mediaUrls = new Map();
  const mediaBlobs = new Map(); // id -> archivo de foto o video, cargado desde el almacén de medios

  let state = EMPTY_STATE();
  let activeView = 'inicio';
  let menuFilter = 'todos';
  let menuView = 'menus';
  let menuSearch = '';
  let pantrySearch = '';
  let weekOffset = 0;
  let pendingMedia = [];
  let keepExistingMedia = new Set();
  let rouletteTimer = null;
  let toastTimer = null;

  const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const ingredientKey = (value) => String(value).trim().toLocaleLowerCase('es-CO').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const categoryLabel = (category) => CATEGORIES.find((item) => item.id === category)?.label ?? 'Menú';
  const isSalad = (item) => item.kind === 'ensalada';
  const platos = () => state.menus.filter((item) => !isSalad(item));
  const ensaladas = () => state.menus.filter(isSalad);
  const categoryTags = (item) => isSalad(item)
    ? '<span class="category-tag" data-category="ensalada">Ensalada</span>'
    : `<span class="category-tags">${(item.categories ?? []).map((id) => `<span class="category-tag" data-category="${id}">${escapeHTML(categoryLabel(id))}</span>`).join('')}</span>`;
  const sortByName = (a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
        if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  const databasePromise = openDatabase();

  async function loadState() {
    const db = await databasePromise;
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get('state');
      request.onsuccess = () => resolve(request.result ?? EMPTY_STATE());
      request.onerror = () => reject(request.error);
    });
  }

  async function saveState() {
    const db = await databasePromise;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(stateForStorage(), 'state');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  // Las fotos y videos viven en su propio almacén y solo se escriben al agregarlos o quitarlos.
  // Así, guardar otros cambios (despensa, plan, compras) ya no reescribe los archivos.
  function stateForStorage() {
    return { ...state, menus: state.menus.map((menu) => ({ ...menu, media: (menu.media ?? []).map(({ blob, ...meta }) => meta) })) };
  }

  async function putMediaBlob(id, blob) {
    const db = await databasePromise;
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(MEDIA_STORE, 'readwrite');
      transaction.objectStore(MEDIA_STORE).put(blob, id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function deleteMediaBlob(id) {
    const db = await databasePromise;
    db.transaction(MEDIA_STORE, 'readwrite').objectStore(MEDIA_STORE).delete(id);
  }

  async function loadMediaBlobs() {
    const db = await databasePromise;
    for (const media of state.menus.flatMap((menu) => menu.media ?? [])) {
      if (media.blob) {
        // Formato anterior: el archivo venía dentro del menú. Se pasa al almacén de medios.
        mediaBlobs.set(media.id, media.blob);
        await putMediaBlob(media.id, media.blob);
        delete media.blob;
        continue;
      }
      const blob = await new Promise((resolve, reject) => {
        const request = db.transaction(MEDIA_STORE, 'readonly').objectStore(MEDIA_STORE).get(media.id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (blob) mediaBlobs.set(media.id, blob);
    }
  }

  // Lo que sync.js necesita del estado de la app. Solo se usa con sesión iniciada.
  window.mesalistaStore = {
    ready: () => readyPromise,
    menus: () => state.menus,
    setMenus: (list) => { state.menus = list.map(normalizeMenu); },
    commit: async () => { await saveState(); renderApp(); },
    getBlob: (id) => mediaBlobs.get(id) ?? null,
    putBlob: async (id, blob) => { mediaBlobs.set(id, blob); await putMediaBlob(id, blob); },
    toast: (message) => showToast(message),
  };

  async function persistAndToast(message = 'Guardado en este dispositivo') {
    try {
      await saveState();
      if (message) showToast(message);
    } catch (error) {
      console.error('No se pudo guardar MesaLista:', error);
      showToast('No se pudo guardar. Revisa el espacio disponible en el dispositivo.');
    }
  }

  function showToast(message) {
    const toast = document.querySelector('#toast');
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2600);
  }

  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function dateFromKey(value) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day, 12);
  }

  function weekStart(offset = 0) {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + offset * 7);
    return start;
  }

  function getWeekDays(offset = 0) {
    const start = weekStart(offset);
    return DAYS.map((name, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return { name, date, key: dateKey(date) };
    });
  }

  function getWeekKey(offset = 0) {
    return dateKey(weekStart(offset));
  }

  function normalizePlanner(planner = {}) {
    const normalized = {};
    for (const [weekKey, week] of Object.entries(planner)) {
      if (Array.isArray(week)) {
        normalized[weekKey] = week.map((entry) => ({ day: entry.day ?? weekKey, menuId: entry.menuId ?? '' }));
        continue;
      }
      // Migrate the earlier day -> two menus shape without losing existing selections.
      const entries = [];
      for (const [day, menuIds] of Object.entries(week ?? {})) {
        for (const menuId of menuIds ?? []) if (menuId) entries.push({ day, menuId });
      }
      normalized[weekKey] = entries;
    }
    return normalized;
  }

  function formatDate(date, options = { day: 'numeric', month: 'short' }) {
    return new Intl.DateTimeFormat('es-CO', options).format(date);
  }

  function getIngredients() {
    const ingredients = new Map();
    for (const menu of state.menus) {
      for (const name of menu.ingredients ?? []) {
        const key = ingredientKey(name);
        if (key && !ingredients.has(key)) ingredients.set(key, name.trim());
      }
    }
    return [...ingredients.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }

  // Si una foto deja de cargar (iOS puede invalidar las URL temporales), se vuelve a crear desde el archivo guardado.
  function findMediaById(id) {
    for (const menu of state.menus) {
      const media = menu.media?.find((item) => item.id === id);
      if (media) return media;
    }
    return null;
  }

  function getMediaUrl(media) {
    if (!mediaUrls.has(media.id)) {
      const blob = mediaBlobs.get(media.id);
      if (!blob) return '';
      mediaUrls.set(media.id, URL.createObjectURL(blob));
    }
    return mediaUrls.get(media.id);
  }

  function navButton(view, icon, label) {
    return `<button type="button" data-nav="${view}" ${activeView === view ? 'aria-current="page"' : ''}>${icon}<span>${label}</span></button>`;
  }

  function categoryPills(active) {
    const all = [{ id: 'todos', label: 'Todos' }, ...CATEGORIES];
    return all.map(({ id, label }) => `<button class="category-pill" type="button" data-action="filter-category" data-category="${id}" aria-pressed="${active === id}">${label}</button>`).join('');
  }

  // Normaliza un menú o ensalada (datos antiguos, importados o nuevos) a la forma actual.
  function normalizeMenu({ category, ...menu }) {
    const kind = menu.kind === 'ensalada' ? 'ensalada' : 'plato';
    const source = Array.isArray(menu.categories) ? menu.categories : [category];
    const categories = [...new Set(source.filter((id) => CATEGORIES.some((item) => item.id === id)))];
    return {
      ...menu,
      kind,
      categories: kind === 'ensalada' ? [] : categories.length ? categories : ['almuerzo'],
      allSalads: Boolean(menu.allSalads),
      saladIds: Array.isArray(menu.saladIds) ? menu.saladIds : [],
      optionalIngredients: Array.isArray(menu.optionalIngredients) ? menu.optionalIngredients : [],
      ingredients: menu.ingredients ?? [],
      media: menu.media ?? [],
      recipe: menu.recipe ?? '',
    };
  }

  // ---- Compartir e importar ----
  const SHARE_FORMAT = 'mesalista-share';

  const slugify = (value) => String(value).toLocaleLowerCase('es-CO').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'menu';

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function dataURLToBlob(dataUrl) {
    const response = await fetch(dataUrl);
    return response.blob();
  }

  async function serializeItems(items) {
    const out = [];
    for (const item of items) {
      const media = [];
      for (const file of item.media ?? []) {
        const blob = mediaBlobs.get(file.id);
        if (blob) media.push({ id: file.id, name: file.name, type: file.type, size: file.size, data: await blobToDataURL(blob) });
      }
      out.push({ ...item, media });
    }
    return { format: SHARE_FORMAT, version: 1, exportedAt: new Date().toISOString(), items: out };
  }

  // Un menú viaja con las ensaladas que combina, para que el destinatario las reciba juntas.
  function itemsForShare(item) {
    if (isSalad(item)) return [item];
    const salads = item.allSalads ? ensaladas() : ensaladas().filter((salad) => item.saladIds?.includes(salad.id));
    return [item, ...salads];
  }

  async function exportItems(items, fileName) {
    try {
      const payload = await serializeItems(items);
      const file = new File([JSON.stringify(payload)], fileName, { type: 'application/json' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'MesaLista' });
        return;
      }
      const url = URL.createObjectURL(file);
      const link = Object.assign(document.createElement('a'), { href: url, download: fileName });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Archivo descargado');
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error('No se pudo exportar MesaLista:', error);
      showToast('No se pudo exportar. Intenta de nuevo.');
    }
  }

  async function importFile(file) {
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      return showToast('Ese archivo no es de MesaLista.');
    }
    if (payload?.format !== SHARE_FORMAT || !Array.isArray(payload.items)) return showToast('Ese archivo no es de MesaLista.');

    const existingIds = new Set(state.menus.map((item) => item.id));
    // Primero las ensaladas, para que los menús que las combinan encuentren sus referencias.
    const incoming = payload.items.filter((raw) => raw?.name).sort((a, b) => Number(b.kind === 'ensalada') - Number(a.kind === 'ensalada'));
    let added = 0;
    let skipped = 0;
    for (const raw of incoming) {
      const id = raw.id ?? newId();
      if (existingIds.has(id)) {
        skipped += 1;
        continue;
      }
      const media = [];
      for (const item of raw.media ?? []) {
        const mediaId = item.id ?? newId();
        const blob = await dataURLToBlob(item.data);
        mediaBlobs.set(mediaId, blob);
        await putMediaBlob(mediaId, blob);
        media.push({ id: mediaId, name: item.name, type: item.type, size: item.size });
      }
      state.menus.push(normalizeMenu({ ...raw, id, media }));
      existingIds.add(id);
      added += 1;
    }
    // Quita referencias a ensaladas que no llegaron en el archivo.
    const salads = new Set(ensaladas().map((item) => item.id));
    for (const menu of state.menus) menu.saladIds = (menu.saladIds ?? []).filter((saladId) => salads.has(saladId));

    if (!added) return showToast('Ya tienes estos menús en tu colección.');
    await persistAndToast(`${added} ${added === 1 ? 'agregado' : 'agregados'}${skipped ? `, ${skipped} ya estaban` : ''}`);
    renderApp();
    window.mesalistaSync?.changed();
  }

  function segment(view, label) {
    return `<button class="segment" type="button" data-action="set-view" data-view="${view}" aria-pressed="${menuView === view}">${label}</button>`;
  }

  function renderApp() {
    document.querySelectorAll('[data-nav]').forEach((button) => {
      if (button.closest('.bottom-nav')) {
        if (button.dataset.nav === activeView) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    });
    if (activeView === 'inicio') app.innerHTML = renderHome();
    if (activeView === 'menus') app.innerHTML = renderMenus();
    if (activeView === 'despensa') app.innerHTML = renderPantry();
    if (activeView === 'compras') app.innerHTML = renderShopping();
  }

  function renderHome() {
    const menuCount = platos().length;
    const ingredientCount = getIngredients().length;
    const preparedCount = state.menus.reduce((sum, menu) => sum + (Number(menu.timesPrepared) || 0), 0);
    const today = new Date();
    const todayKey = dateKey(today);
    const currentWeek = state.planner[getWeekKey(0)] ?? [];
    const todayNames = currentWeek.filter((entry) => entry.day === todayKey).map((entry) => state.menus.find((menu) => menu.id === entry.menuId)?.name).filter(Boolean);

    return `<div class="page-shell">
      <section class="hero" aria-labelledby="home-title">
        <div class="hero-copy">
          <p class="eyebrow">Tu cocina, en orden</p>
          <h1 id="home-title">¿Qué se antoja esta semana?</h1>
          <p>Guarda tus favoritos, mira qué puedes preparar y deja que la ruleta elija por ti.</p>
          <div class="hero-actions">
            <button class="button button-lime" type="button" data-action="open-random"><span aria-hidden="true">✦</span> Elegir al azar</button>
            <button class="button button-hero-quiet" type="button" data-action="new-menu">＋ Nuevo menú</button>
          </div>
        </div>
        <div class="hero-art" aria-hidden="true"><span class="hero-bowl">◡</span><span class="hero-spark hero-spark-one">✦</span><span class="hero-spark hero-spark-two">✳</span></div>
      </section>

      <div class="stats-row" aria-label="Resumen de tu recetario">
        <div class="stat-card"><span class="stat-value">${menuCount}</span><span class="stat-label">${menuCount === 1 ? 'menú guardado' : 'menús guardados'}</span></div>
        <div class="stat-card"><span class="stat-value">${ingredientCount}</span><span class="stat-label">ingredientes en tu colección</span></div>
        <div class="stat-card"><span class="stat-value">${preparedCount}</span><span class="stat-label">${preparedCount === 1 ? 'preparación registrada' : 'preparaciones registradas'}</span></div>
      </div>

      <section class="today-strip" aria-labelledby="today-title">
        <div><h2 id="today-title">Hoy, ${escapeHTML(formatDate(today, { weekday: 'long', day: 'numeric', month: 'long' }))}</h2><p>${todayNames.length ? 'Esto tienes en tu plan para hoy.' : 'Todavía no has elegido qué preparar.'}</p></div>
        <div class="today-meals" id="today-meals">${todayNames.length ? todayNames.map((name) => `<span class="today-meal">${escapeHTML(name)}</span>`).join('') : '<span class="today-meal">Un día perfecto para improvisar</span>'}</div>
      </section>

      <section class="content-section" aria-labelledby="planner-title">
        <div class="section-head"><div><h2 class="section-title" id="planner-title">Tu plan semanal</h2><p class="section-subtitle">Elige cuántos menús quieres planear; no se repiten durante la semana.</p></div></div>
        ${renderPlanner()}
      </section>
      <p class="app-footnote">Tus menús y archivos se guardan localmente en este dispositivo.</p>
    </div>`;
  }

  function renderPlanner() {
    const weekKey = getWeekKey(weekOffset);
    const displayDays = getWeekDays(weekOffset);
    const first = displayDays[0].date;
    const last = displayDays[6].date;
    const range = `${formatDate(first)} – ${formatDate(last, { day: 'numeric', month: 'long' })}`;
    const entries = state.planner[weekKey] ?? [];
    const rows = Array.from({ length: state.weeklyMenuCount }, (_, index) => {
      const entry = entries[index] ?? { day: displayDays[index % 7].key, menuId: '' };
      const currentDay = displayDays.find((day) => day.key === entry.day) ?? displayDays[index % 7];
      const isToday = currentDay.key === dateKey(new Date());
      const usedElsewhere = new Set(entries.filter((_, otherIndex) => otherIndex !== index).map((item) => item.menuId).filter(Boolean));
      const options = platos().filter((menu) => !usedElsewhere.has(menu.id) || menu.id === entry.menuId).sort((a, b) => CATEGORIES.findIndex((item) => item.id === a.categories?.[0]) - CATEGORIES.findIndex((item) => item.id === b.categories?.[0]) || sortByName(a, b));
      const dayOptions = displayDays.map((day) => `<option value="${day.key}" ${day.key === currentDay.key ? 'selected' : ''}>${escapeHTML(day.name)} · ${escapeHTML(formatDate(day.date, { day: 'numeric', month: 'short' }))}</option>`).join('');
      const menuOptions = options.map((menu) => `<option value="${escapeHTML(menu.id)}" ${menu.id === entry.menuId ? 'selected' : ''}>${escapeHTML(menu.name)}</option>`).join('');
      return `<div class="plan-row${isToday ? ' is-today' : ''}"${isToday ? ' aria-current="date"' : ''}><strong class="plan-number">Menú ${index + 1}${isToday ? '<span class="today-badge">Hoy</span>' : ''}</strong><div class="plan-slot"><label for="plan-day-${index}">Día</label><select id="plan-day-${index}" data-planner-day-index="${index}" aria-label="Día para el menú ${index + 1}">${dayOptions}</select></div><div class="plan-slot"><label for="plan-menu-${index}">Qué vas a preparar</label><select id="plan-menu-${index}" data-planner-menu="${index}" aria-label="Menú ${index + 1}" ${platos().length ? '' : 'disabled'}><option value="">Elegir menú</option>${menuOptions}</select></div></div>`;
    }).join('');
    return `<div class="planner surface">
      <div class="planner-toolbar"><button class="week-switch" type="button" data-action="week-prev" aria-label="Ver semana anterior">‹</button><div class="week-range">${escapeHTML(range)}</div><button class="week-today" type="button" data-action="week-current">Esta semana</button><button class="week-switch" type="button" data-action="week-next" aria-label="Ver semana siguiente">›</button></div>
      <div class="weekly-count-field"><label for="weekly-menu-count">Menús para esta semana</label><div class="weekly-count-controls"><select id="weekly-menu-count" aria-label="Cantidad de menús para esta semana">${Array.from({ length: 7 }, (_, index) => `<option value="${index + 1}" ${state.weeklyMenuCount === index + 1 ? 'selected' : ''}>${index + 1} ${index === 0 ? 'menú' : 'menús'}</option>`).join('')}</select><button class="button button-soft button-small randomize-plan" type="button" data-action="randomize-plan" ${platos().length ? '' : 'disabled'}><span aria-hidden="true">✦</span> Aleatorio</button></div></div>
      <div class="day-list">${rows}</div>
      ${platos().length ? '<p class="field-help">Cada menú se puede asignar una sola vez en la semana. Puedes distribuirlos en cualquier día.</p>' : '<p class="field-help">Agrega tu primer menú y aparecerá aquí para que puedas planear la semana.</p>'}
    </div>`;
  }

  async function randomizePlanner() {
    const menus = platos();
    if (!menus.length) return showToast('Agrega primero un menú.');

    const weekKey = getWeekKey(weekOffset);
    const days = getWeekDays(weekOffset);
    const entries = Array.from({ length: state.weeklyMenuCount }, (_, index) => ({
      day: state.planner[weekKey]?.[index]?.day ?? days[index % days.length].key,
      menuId: '',
    }));
    const pool = [...menus];
    for (let index = pool.length - 1; index > 0; index -= 1) {
      const target = Math.floor(Math.random() * (index + 1));
      [pool[index], pool[target]] = [pool[target], pool[index]];
    }

    const assigned = Math.min(entries.length, pool.length);
    for (let index = 0; index < assigned; index += 1) entries[index].menuId = pool[index].id;
    state.planner[weekKey] = entries;
    await persistAndToast(
      assigned === entries.length
        ? `${assigned} ${assigned === 1 ? 'menú elegido' : 'menús elegidos'} al azar`
        : `${assigned} ${assigned === 1 ? 'menú asignado' : 'menús asignados'}; hay menos menús que espacios`,
    );
    renderApp();
    updateTodayMeals();
  }

  function menuCard(menu) {
    const media = menu.media?.find((item) => item.type.startsWith('image/'));
    const prepared = Number(menu.timesPrepared) || 0;
    return `<article class="menu-card">
      ${media ? `<img class="menu-card-image" src="${getMediaUrl(media)}" data-media-id="${media.id}" alt="" width="320" height="240" loading="lazy">` : '<div class="menu-card-image menu-card-placeholder" aria-hidden="true">◡</div>'}
      <div class="menu-card-body"><div class="menu-card-top">${categoryTags(menu)}<span class="menu-rating" aria-label="Preparado ${prepared} ${prepared === 1 ? 'vez' : 'veces'}">★ ${prepared}</span></div>
        <h3><button class="menu-title-button" type="button" data-action="open-detail" data-id="${escapeHTML(menu.id)}">${escapeHTML(menu.name)}</button></h3><p class="menu-card-ingredients">${menu.ingredients?.length ? escapeHTML(menu.ingredients.slice(0, 4).join(' · ')) + (menu.ingredients.length > 4 ? '…' : '') : 'Aún sin ingredientes'}</p><div class="menu-card-foot"><span>${menu.ingredients?.length ?? 0} ingredientes</span><button class="menu-card-open" type="button" data-action="open-detail" data-id="${escapeHTML(menu.id)}">${isSalad(menu) ? 'Ver ensalada' : 'Ver menú'} <span class="menu-card-arrow" aria-hidden="true">↗</span></button></div>
      </div>
    </article>`;
  }

  function renderMenuGrid() {
    let menus = menuView === 'ensaladas' ? ensaladas() : platos();
    if (menuFilter !== 'todos' && menuView === 'menus') menus = menus.filter((menu) => menu.categories?.includes(menuFilter));
    if (menuSearch.trim()) menus = menus.filter((menu) => `${menu.name} ${(menu.ingredients ?? []).join(' ')}`.toLocaleLowerCase('es-CO').includes(menuSearch.trim().toLocaleLowerCase('es-CO')));
    menus.sort((a, b) => (Number(b.timesPrepared) || 0) - (Number(a.timesPrepared) || 0) || sortByName(a, b));
    if (!menus.length) {
      const hasAnyMenu = (menuView === 'ensaladas' ? ensaladas() : platos()).length > 0;
      const kind = menuView === 'ensaladas' ? 'ensalada' : 'plato';
      return `<div class="empty-state"><div class="empty-illustration" aria-hidden="true">${hasAnyMenu ? '⌕' : '✿'}</div><h3>${hasAnyMenu ? 'No encontramos resultados' : 'Tu recetario empieza aquí'}</h3><p>${hasAnyMenu ? 'Prueba con otra categoría o palabra.' : (kind === 'ensalada' ? 'Crea tu primera ensalada y luego podrás combinarla con tus menús.' : 'Guarda ese desayuno, almuerzo, cena o antojo que siempre quieres volver a preparar.')}</p>${hasAnyMenu ? '' : `<button class="button button-primary" type="button" data-action="new-menu" data-kind="${kind}">＋ ${kind === 'ensalada' ? 'Crear primera ensalada' : 'Crear primer menú'}</button>`}</div>`;
    }
    return `<div class="menu-grid">${menus.map(menuCard).join('')}</div>`;
  }

  function renderMenus() {
    return `<div class="page-shell">
      <div class="page-heading"><div><p class="eyebrow">Tus favoritos de siempre</p><h1>${menuView === 'ensaladas' ? 'Ensaladas' : 'Mis menús'}</h1><p>${menuView === 'ensaladas' ? (ensaladas().length ? `${ensaladas().length} ${ensaladas().length === 1 ? 'ensalada guardada' : 'ensaladas guardadas'}, lista para combinar con tus menús.` : 'Crea ensaladas para combinarlas con tus menús.') : (platos().length ? `${platos().length} ${platos().length === 1 ? 'idea guardada' : 'ideas guardadas'}, listas para volver a la mesa.` : 'Arma tu colección personal de recetas.')}</p></div>
        <div class="page-actions"><button class="button button-soft" type="button" data-action="open-random">✦ Ruleta</button><label class="button button-quiet file-button">Importar<input type="file" id="import-file" accept="application/json,.json" hidden></label><button class="button button-quiet" type="button" data-action="export-all">Exportar</button><button class="button button-primary" type="button" data-action="new-menu" data-kind="${menuView === 'ensaladas' ? 'ensalada' : 'plato'}">＋ ${menuView === 'ensaladas' ? 'Nueva ensalada' : 'Nuevo menú'}</button></div>
      </div>
      <div class="segmented" role="group" aria-label="Qué quieres ver">${segment('menus', 'Menús')}${segment('ensaladas', 'Ensaladas')}</div>
      <search class="search-row"><div class="search-wrap"><label for="menu-search">Buscar un menú o ingrediente</label><input class="search-field" type="search" id="menu-search" name="q" value="${escapeHTML(menuSearch)}" placeholder="Ej. arepas, tomate…" autocomplete="off"></div></search>
      ${menuView === 'menus' ? `<div class="category-pills" aria-label="Filtrar menús por momento">${categoryPills(menuFilter)}</div>` : ''}
      <div id="menu-grid-region">${renderMenuGrid()}</div>
      <p class="app-footnote">El orden empieza por lo que más has preparado.</p>
    </div>`;
  }

  // Solo los ingredientes obligatorios cuentan para faltantes y para "lo tienes todo".
  function getFit(menu) {
    const available = new Set(state.pantry ?? []);
    const optional = new Set((menu.optionalIngredients ?? []).map(ingredientKey));
    const required = (menu.ingredients ?? []).filter((ingredient) => !optional.has(ingredientKey(ingredient)));
    const matching = required.filter((ingredient) => available.has(ingredientKey(ingredient)));
    return { matching, missing: required.filter((ingredient) => !available.has(ingredientKey(ingredient))), total: required.length };
  }

  function renderSuggestions() {
    if (!state.menus.length) return '<div class="empty-state"><div class="empty-illustration" aria-hidden="true">⌂</div><h3>Agrega menús para recibir ideas</h3><p>Cuando registres tus recetas, te mostraré cuáles puedes preparar con lo que tienes.</p><button class="button button-primary" type="button" data-action="new-menu">＋ Nuevo menú</button></div>';
    // Por defecto solo los platos principales; las ensaladas entran si el casillero está marcado.
    const pool = state.pantryWithSalads ? state.menus : platos();
    const hasSelection = (state.pantry ?? []).length > 0;
    const sorted = pool.map((menu) => ({ menu, fit: getFit(menu) }))
      // Con ingredientes marcados, solo aparecen los menús que usan al menos uno de ellos.
      .filter(({ fit }) => !hasSelection || fit.matching.length > 0)
      .sort((a, b) => {
        const aComplete = a.fit.total > 0 && a.fit.missing.length === 0;
        const bComplete = b.fit.total > 0 && b.fit.missing.length === 0;
        return Number(bComplete) - Number(aComplete) || (b.fit.matching.length / Math.max(1, b.fit.total)) - (a.fit.matching.length / Math.max(1, a.fit.total)) || a.fit.missing.length - b.fit.missing.length;
      });
    const note = hasSelection
      ? 'Solo aparecen los menús que usan algo de lo que marcaste.'
      : 'Marca lo que tienes en casa y te mostraré los menús que puedes preparar.';
    if (!sorted.length) {
      return `<p class="suggestions-note">${note}</p><div class="empty-state"><h3>Ningún menú usa lo que marcaste</h3><p>Prueba con otros ingredientes${state.pantryWithSalads ? '' : ' o marca “Tomar en cuenta las ensaladas”'}.</p></div>`;
    }
    return `<p class="suggestions-note">${note}</p><div class="suggestions">${sorted.map(({ menu, fit }) => {
      const ready = fit.total > 0 && fit.missing.length === 0;
      const badge = ready ? '¡Lo tienes todo!' : fit.total === 0 ? 'Agrega ingredientes' : `Te faltan ${fit.missing.length}`;
      return `<article class="suggestion-card"><div class="suggestion-card-top">${categoryTags(menu)}<span class="fit-badge ${ready ? '' : 'missing'}">${escapeHTML(badge)}</span></div><h3>${escapeHTML(menu.name)}</h3><p>${fit.total ? `${fit.matching.length} de ${fit.total} ingredientes en la despensa${fit.missing.length ? ` · faltan ${escapeHTML(fit.missing.join(', '))}` : ''}` : 'Añade ingredientes para encontrar coincidencias.'}</p><div class="page-actions suggestion-action"><button class="button button-quiet button-small" type="button" data-action="open-detail" data-id="${escapeHTML(menu.id)}">Ver menú</button>${fit.missing.length ? `<button class="button button-soft button-small" type="button" data-action="add-missing" data-id="${escapeHTML(menu.id)}">＋ A compras</button>` : ''}</div></article>`;
    }).join('')}</div>`;
  }

  function renderPantryIngredients() {
    const ingredients = getIngredients().filter(({ name }) => !pantrySearch.trim() || name.toLocaleLowerCase('es-CO').includes(pantrySearch.trim().toLocaleLowerCase('es-CO')));
    if (!ingredients.length) return `<div class="empty-state"><div class="empty-illustration" aria-hidden="true">＋</div><h3>${state.menus.length ? 'No hay coincidencias' : 'Tu despensa está vacía'}</h3><p>${state.menus.length ? 'Prueba con otro nombre.' : 'Los ingredientes aparecerán aquí cuando los agregues a tus menús.'}</p></div>`;
    return `<div class="ingredient-list">${ingredients.map(({ key, name }, index) => `<div class="pantry-ingredient-row"><label class="ingredient-check" for="pantry-${index}"><input id="pantry-${index}" type="checkbox" data-ingredient="${escapeHTML(name)}" ${state.pantry.includes(key) ? 'checked' : ''}><span>${escapeHTML(name)}</span><small>${state.menus.filter((menu) => menu.ingredients?.some((item) => ingredientKey(item) === key)).length} menús</small></label><button class="ingredient-add pantry-add" type="button" data-action="add-one-shopping" data-ingredient="${escapeHTML(name)}" aria-label="Agregar ${escapeHTML(name)} a compras">＋</button></div>`).join('')}</div>`;
  }

  function renderPantry() {
    const selectedCount = state.pantry.filter((key) => getIngredients().some((ingredient) => ingredient.key === key)).length;
    return `<div class="page-shell">
      <div class="page-heading"><div><p class="eyebrow">Lo que ya tienes</p><h1>Tu despensa</h1><p>Marca los ingredientes y encuentra qué puedes preparar.</p></div></div>
      <div class="pantry-layout">
        <div class="pantry-panel surface" aria-labelledby="pantry-title"><h2 id="pantry-title">Ingredientes de tus menús</h2><p>Esta lista reúne todos los ingredientes que has guardado.</p><p class="pantry-count" id="pantry-count">${selectedCount} ${selectedCount === 1 ? 'ingrediente marcado' : 'ingredientes marcados'}</p><label class="field-label" for="pantry-search">Buscar ingrediente</label><input class="search-field" id="pantry-search" type="search" value="${escapeHTML(pantrySearch)}" placeholder="Ej. cebolla" autocomplete="off"><div id="pantry-list-region">${renderPantryIngredients()}</div></div>
        <section aria-labelledby="suggestions-title"><div class="section-head"><div><h2 class="section-title" id="suggestions-title">Ideas para preparar</h2><p class="section-subtitle">Tus coincidencias y lo que te falta para completar la receta.</p></div></div><label class="check-chip" for="pantry-with-salads"><input id="pantry-with-salads" type="checkbox" ${state.pantryWithSalads ? 'checked' : ''}><span>Tomar en cuenta las ensaladas</span></label><div id="suggestions-region">${renderSuggestions()}</div></section>
      </div>
      <p class="app-footnote">La despensa sirve para filtrar ideas; puedes cambiar lo marcado cuando quieras.</p>
    </div>`;
  }

  function renderShoppingList() {
    const items = [...state.shopping].sort((a, b) => Number(a.checked) - Number(b.checked) || a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    if (!items.length) return '<div class="empty-state"><div class="empty-illustration" aria-hidden="true">✓</div><h3>Tu lista está despejada</h3><p>Agrega algo que te haga falta o suma ingredientes desde cualquiera de tus menús.</p></div>';
    return `<ul class="shopping-list">${items.map((item) => `<li class="shopping-item ${item.checked ? 'is-checked' : ''}" data-shopping-row="${escapeHTML(item.id)}"><input id="shopping-${escapeHTML(item.id)}" type="checkbox" data-shopping-check="${escapeHTML(item.id)}" ${item.checked ? 'checked' : ''}><label for="shopping-${escapeHTML(item.id)}" class="sr-only">Marcar ${escapeHTML(item.name)} como comprado</label><span>${escapeHTML(item.name)}</span><button class="remove-shopping" type="button" data-action="remove-shopping" data-id="${escapeHTML(item.id)}" aria-label="Quitar ${escapeHTML(item.name)}">×</button></li>`).join('')}</ul>`;
  }

  function renderShopping() {
    const complete = state.shopping.filter((item) => item.checked).length;
    const open = state.shopping.length - complete;
    return `<div class="page-shell">
      <div class="page-heading"><div><p class="eyebrow">Para la próxima vuelta</p><h1>Lista de compras</h1><p>Todo lo que quieres recordar cuando vayas al mercado.</p></div></div>
      <section class="shopping-board surface" aria-labelledby="shopping-title">
        <div class="shopping-summary"><div><h2 id="shopping-title" class="section-title">Lo que falta</h2><p class="section-subtitle">Toca el círculo cuando lo tengas.</p></div><strong id="shopping-summary">${open} ${open === 1 ? 'pendiente' : 'pendientes'}</strong></div>
        <form id="shopping-add-form" class="shopping-form"><label class="sr-only" for="shopping-input">Agregar producto a la lista</label><input id="shopping-input" name="item" type="text" maxlength="100" placeholder="Agregar otro producto…" required enterkeyhint="done"><button class="button button-primary" type="submit">＋ Agregar</button></form>
        <div id="shopping-suggest" class="shopping-suggest" hidden></div>
        <div id="shopping-list-region">${renderShoppingList()}</div>
        ${complete ? `<hr class="shopping-divider"><button class="text-button" type="button" data-action="clear-completed">Quitar ${complete === 1 ? 'lo comprado' : `los ${complete} productos comprados`}</button>` : ''}
      </section>
      <p class="app-footnote">Los ingredientes que agregues desde la despensa también aparecerán aquí.</p>
    </div>`;
  }

  function saladPicker(menu) {
    const salads = ensaladas().sort(sortByName);
    const chosen = new Set(menu?.saladIds ?? []);
    return `<fieldset class="field"><legend class="field-label">¿Con qué ensaladas combina?</legend>
        <div class="check-grid">
          <label class="check-chip check-all"><input type="checkbox" name="allSalads" ${menu?.allSalads ? 'checked' : ''}><span>Todas las ensaladas</span></label>
          ${salads.map((salad) => `<label class="check-chip"><input type="checkbox" name="saladIds" value="${escapeHTML(salad.id)}" ${chosen.has(salad.id) ? 'checked' : ''}><span>${escapeHTML(salad.name)}</span></label>`).join('')}
        </div>
        <p class="field-help">${salads.length ? 'Si marcas “Todas las ensaladas”, el menú combina con cualquier ensalada, incluso con las que crees después.' : 'Aún no tienes ensaladas. Créalas desde la pestaña Ensaladas.'}</p></fieldset>`;
  }

  function openMenuForm(menuId = null, kind = 'plato') {
    const menu = menuId ? state.menus.find((item) => item.id === menuId) : null;
    const salad = menu ? isSalad(menu) : kind === 'ensalada';
    const itemLabel = salad ? 'ensalada' : 'menú';
    pendingMedia = [];
    keepExistingMedia = new Set((menu?.media ?? []).map((item) => item.id));
    const content = document.querySelector('#menu-dialog-content');
    content.innerHTML = `<div class="dialog-content">
      <div class="dialog-topline dialog-topline-form"><div><p class="eyebrow">${menu ? 'Actualizar tu colección' : 'Algo rico empieza aquí'}</p><h2 id="menu-dialog-title">${menu ? `Editar ${itemLabel}` : (salad ? 'Nueva ensalada' : 'Nuevo menú')}</h2></div><button class="icon-button" type="button" data-action="close-menu" aria-label="Cerrar formulario">×</button></div>
      <form id="menu-form" class="form-stack" data-menu-id="${escapeHTML(menu?.id ?? '')}" data-kind="${salad ? 'ensalada' : 'plato'}">
        <div class="field"><label class="field-label" for="menu-name">${salad ? 'Nombre de la ensalada' : 'Nombre del menú'} <span aria-hidden="true">*</span></label><input id="menu-name" name="name" type="text" maxlength="80" value="${escapeHTML(menu?.name ?? '')}" placeholder="${salad ? 'Ej. Ensalada de tomate' : 'Ej. Arepas con queso'}" required autofocus></div>
        ${salad ? '' : `<fieldset class="field"><legend class="field-label">¿Para qué momentos sirve?</legend><div class="check-grid">${CATEGORIES.map((item) => `<label class="check-chip"><input type="checkbox" name="categories" value="${item.id}" ${(menu?.categories ?? ['almuerzo']).includes(item.id) ? 'checked' : ''}><span>${item.label}</span></label>`).join('')}</div><p class="field-help">Puedes marcar varios: un plato puede servir para desayuno y almuerzo.</p></fieldset>`}
        ${salad ? '' : saladPicker(menu)}
        <div class="field"><label class="field-label" for="menu-ingredients">Ingredientes</label><textarea id="menu-ingredients" name="ingredients" placeholder="Un ingrediente por línea&#10;Ej. tomate&#10;cebolla&#10;queso" spellcheck="true">${escapeHTML(ingredientLines(menu))}</textarea><p class="field-help">Escríbelos sin cantidades, uno por línea o separados por comas. Si alguno es opcional, agrega <strong>(opcional)</strong> al final.</p></div>
        <div class="field"><label class="field-label" for="menu-recipe">Receta o notas <span class="muted">(opcional)</span></label><textarea id="menu-recipe" class="recipe-field" name="recipe" maxlength="5000" placeholder="¿Cómo lo preparas? Puedes escribirlo a tu manera…" spellcheck="true">${escapeHTML(menu?.recipe ?? '')}</textarea></div>
        <div class="field"><label class="field-label" for="menu-media">Fotos o videos <span class="muted">(opcional)</span></label><input id="menu-media" name="media" type="file" accept="image/*,video/*" multiple aria-describedby="media-help"><p class="field-help" id="media-help">Elige uno o varios archivos de la galería. Se guardan solo en este dispositivo.</p><ul class="media-pending" id="media-pending"></ul>${menu?.media?.length ? `<div><p class="field-label">Archivos guardados</p><ul class="media-existing-list" id="media-existing">${renderExistingMedia(menu)}</ul></div>` : ''}</div>
        <div class="form-actions"><button class="button button-quiet" type="button" data-action="close-menu">Cancelar</button><button class="button button-primary" type="submit">${menu ? 'Guardar cambios' : (salad ? 'Guardar ensalada' : 'Guardar menú')}</button></div>
      </form>
    </div>`;
    menuDialog.showModal();
  }

  function renderExistingMedia(menu) {
    return (menu.media ?? []).filter((media) => keepExistingMedia.has(media.id)).map((media) => `<li class="media-existing-item"><span>${media.type.startsWith('video/') ? '▶' : '▧'} ${escapeHTML(media.name)}</span><button type="button" data-action="remove-edit-media" data-id="${escapeHTML(media.id)}" aria-label="Quitar ${escapeHTML(media.name)}">×</button></li>`).join('') || '<li class="media-existing-item"><span>No se conservarán archivos anteriores.</span></li>';
  }

  function renderPendingMedia() {
    const list = document.querySelector('#media-pending');
    if (!list) return;
    list.innerHTML = pendingMedia.map((file, index) => `<li><span>${file.type.startsWith('video/') ? '▶' : '▧'} ${escapeHTML(file.name)} · ${escapeHTML(formatBytes(file.size))}</span><button class="media-pending-remove" type="button" data-action="remove-pending-media" data-index="${index}" aria-label="Quitar ${escapeHTML(file.name)}">×</button></li>`).join('');
  }

  function formatBytes(bytes = 0) {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function openMenuDetail(menuId) {
    const menu = state.menus.find((item) => item.id === menuId);
    if (!menu) return;
    const fit = getFit(menu);
    const media = (menu.media ?? []).map((item) => `<div class="media-item">${item.type.startsWith('video/') ? `<video src="${getMediaUrl(item)}" data-media-id="${item.id}" controls playsinline preload="metadata" width="640" height="480" aria-label="Video: ${escapeHTML(item.name)}"></video>` : `<img src="${getMediaUrl(item)}" data-media-id="${item.id}" alt="Foto de ${escapeHTML(menu.name)}" width="640" height="480" loading="lazy">`}<p class="media-caption">${escapeHTML(item.name)}</p></div>`).join('');
    document.querySelector('#detail-dialog-content').innerHTML = `<div class="dialog-content">
      <div class="dialog-close-row"><button class="icon-button" type="button" data-action="close-detail" aria-label="Cerrar detalle">×</button></div>
      <p class="eyebrow">${isSalad(menu) ? 'Ensalada' : escapeHTML((menu.categories ?? []).map(categoryLabel).join(' · '))}</p><h2 id="detail-dialog-title" class="detail-title">${escapeHTML(menu.name)}</h2>
      <div class="detail-meta"><span class="detail-stat">★ Preparado ${Number(menu.timesPrepared) || 0} ${Number(menu.timesPrepared) === 1 ? 'vez' : 'veces'}</span>${menu.lastPrepared ? `<span class="detail-stat">Última vez: ${escapeHTML(formatDate(dateFromKey(menu.lastPrepared), { day: 'numeric', month: 'short', year: 'numeric' }))}</span>` : ''}<span class="detail-stat">${menu.ingredients?.length ?? 0} ingredientes</span></div>
      <section class="detail-section"><h3>Lo que necesitas</h3>${menu.ingredients?.length ? `<ul class="detail-ingredients">${menu.ingredients.map((ingredient) => `<li>${escapeHTML(ingredient)}${(menu.optionalIngredients ?? []).includes(ingredient) ? ' <span class="optional-tag">opcional</span>' : ''}<button class="ingredient-add" type="button" data-action="add-one-shopping" data-ingredient="${escapeHTML(ingredient)}" aria-label="Agregar ${escapeHTML(ingredient)} a compras">＋</button></li>`).join('')}</ul>` : '<p class="muted small-text">Todavía no has añadido ingredientes.</p>'}<p class="field-help">${fit.missing.length ? `En tu despensa tienes ${fit.matching.length} de ${fit.total}. Te falta: ${escapeHTML(fit.missing.join(', '))}.` : fit.total ? '¡Tienes todo lo necesario en tu despensa!' : 'Marca tus ingredientes en la despensa para ver coincidencias.'}</p></section>
      ${isSalad(menu) ? '' : saladsSection(menu)}
      ${menu.recipe?.trim() ?`<section class="detail-section"><h3>Preparación</h3><p class="recipe-copy">${escapeHTML(menu.recipe)}</p></section>` : ''}
      ${media ? `<section class="detail-section"><h3>Fotos y videos</h3><div class="media-gallery">${media}</div></section>` : ''}
      <div class="detail-actions"><button class="button button-lime" type="button" data-action="mark-prepared" data-id="${escapeHTML(menu.id)}">✓ Ya lo preparé</button><button class="button button-soft" type="button" data-action="share-menu" data-id="${escapeHTML(menu.id)}">↗ Compartir</button><button class="button button-soft" type="button" data-action="send-link" data-id="${escapeHTML(menu.id)}">🔗 Enviar enlace</button>${fit.missing.length ? `<button class="button button-soft" type="button" data-action="add-missing" data-id="${escapeHTML(menu.id)}">＋ Añadir faltantes a compras</button>` : ''}<button class="button button-quiet" type="button" data-action="edit-menu" data-id="${escapeHTML(menu.id)}">Editar</button><button class="button button-danger" type="button" data-action="delete-menu" data-id="${escapeHTML(menu.id)}">Eliminar</button></div>
    </div>`;
    detailDialog.showModal();
  }

  function saladsSection(menu) {
    const salads = menu.allSalads ? ensaladas() : ensaladas().filter((salad) => menu.saladIds?.includes(salad.id));
    return `<section class="detail-section"><h3>Ensaladas que combinan</h3>${salads.length ? `<ul class="detail-ingredients">${salads.map((salad) => `<li>${escapeHTML(salad.name)}<button class="ingredient-add" type="button" data-action="open-detail" data-id="${escapeHTML(salad.id)}" aria-label="Ver ${escapeHTML(salad.name)}">→</button></li>`).join('')}</ul>` : '<p class="muted small-text">Sin ensaladas asignadas.</p>'}${menu.allSalads ? '<p class="field-help">Combina con todas tus ensaladas.</p>' : ''}</section>`;
  }

  // Foto del primer archivo de imagen del menú, para mostrarla al detenerse la ruleta.
  function roulettePhoto(item) {
    const media = item.media?.find((file) => file.type.startsWith('image/'));
    if (!media) return '';
    return `<figure class="roulette-photo"><img src="${getMediaUrl(media)}" data-media-id="${media.id}" alt="Foto de ${escapeHTML(item.name)}" width="320" height="240"><figcaption>${escapeHTML(item.name)}</figcaption></figure>`;
  }

  function openRoulette() {
    if (rouletteDialog.open) return;
    document.querySelector('#roulette-result').textContent = 'Tu próximo menú te espera';
    document.querySelector('#roulette-category-result').textContent = 'Gira para elegir';
    document.querySelector('#roulette-salad-result').hidden = true;
    document.querySelector('#roulette-photos').hidden = true;
    rouletteDialog.showModal();
  }

  // Sugerencias para la lista de compras: ingredientes de tus menús que coinciden con lo escrito.
  function updateShoppingSuggestions(text) {
    const box = document.querySelector('#shopping-suggest');
    if (!box) return;
    const typed = ingredientKey(text);
    const matches = getIngredients()
      .filter(({ key }) => key !== typed && (!typed || key.includes(typed)))
      .slice(0, 12);
    box.hidden = !matches.length;
    box.innerHTML = matches.map(({ name }) => `<button class="category-pill" type="button" data-action="pick-suggestion" data-name="${escapeHTML(name)}">${escapeHTML(name)}</button>`).join('');
  }

  function addShoppingItems(names) {
    const added = [];
    for (const originalName of names) {
      const name = originalName.trim();
      const key = ingredientKey(name);
      if (!key) continue;
      const existing = state.shopping.find((item) => ingredientKey(item.name) === key);
      if (existing) {
        existing.checked = false;
      } else {
        state.shopping.push({ id: newId(), name, checked: false });
      }
      added.push(name);
    }
    return added;
  }

  function removeMenuFromPlanner(menuId) {
    for (const entries of Object.values(state.planner)) {
      for (const entry of entries) if (entry.menuId === menuId) entry.menuId = '';
    }
  }

  function updateTodayMeals() {
    const today = dateKey(new Date());
    const currentEntries = state.planner[getWeekKey(0)] ?? [];
    const names = currentEntries.filter((entry) => entry.day === today).map((entry) => state.menus.find((menu) => menu.id === entry.menuId)?.name).filter(Boolean);
    const region = document.querySelector('#today-meals');
    if (region) region.innerHTML = names.length ? names.map((name) => `<span class="today-meal">${escapeHTML(name)}</span>`).join('') : '<span class="today-meal">Un día perfecto para improvisar</span>';
  }

  function handleClick(event) {
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      activeView = nav.dataset.nav;
      renderApp();
      document.querySelector('#app').focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id, category } = button.dataset;

    if (action === 'new-menu') openMenuForm(null, button.dataset.kind ?? 'plato');
    if (action === 'pick-suggestion') {
      const input = document.querySelector('#shopping-input');
      if (input) {
        input.value = button.dataset.name;
        input.focus({ preventScroll: true });
        updateShoppingSuggestions(input.value);
      }
      return;
    }
    if (action === 'set-view') {
      menuView = button.dataset.view;
      renderApp();
    }
    if (action === 'open-random') openRoulette();
    if (action === 'close-menu') menuDialog.close();
    if (action === 'close-detail') detailDialog.close();
    if (action === 'close-roulette') rouletteDialog.close();
    if (action === 'open-detail') openMenuDetail(id);
    if (action === 'edit-menu') {
      detailDialog.close();
      openMenuForm(id);
    }
    if (action === 'filter-category') {
      menuFilter = category;
      document.querySelectorAll('.category-pill').forEach((pill) => pill.setAttribute('aria-pressed', String(pill.dataset.category === menuFilter)));
      const region = document.querySelector('#menu-grid-region');
      if (region) region.innerHTML = renderMenuGrid();
    }
    if (action === 'week-prev') { weekOffset -= 1; renderApp(); }
    if (action === 'week-next') { weekOffset += 1; renderApp(); }
    if (action === 'week-current') { weekOffset = 0; renderApp(); }
    if (action === 'randomize-plan') randomizePlanner();
    if (action === 'remove-edit-media') {
      keepExistingMedia.delete(id);
      const menu = state.menus.find((item) => item.media?.some((media) => media.id === id));
      const existing = document.querySelector('#media-existing');
      if (existing && menu) existing.innerHTML = renderExistingMedia(menu);
    }
    if (action === 'remove-pending-media') {
      pendingMedia.splice(Number(button.dataset.index), 1);
      renderPendingMedia();
    }
    if (action === 'share-menu') {
      const menu = state.menus.find((item) => item.id === id);
      if (menu) exportItems(itemsForShare(menu), `mesalista-${slugify(menu.name)}.json`);
    }
    if (action === 'send-link') window.mesalistaAuth?.enviarMenu(id);
    if (action === 'export-all') exportItems(state.menus, `mesalista-respaldo-${dateKey(new Date())}.json`);
    if (action === 'mark-prepared') {
      const menu = state.menus.find((item) => item.id === id);
      if (menu) {
        menu.timesPrepared = (Number(menu.timesPrepared) || 0) + 1;
        menu.lastPrepared = dateKey(new Date());
        menu.updatedAt = new Date().toISOString();
        persistAndToast('Preparación registrada');
        window.mesalistaSync?.changed();
        detailDialog.close();
        renderApp();
      }
    }
    if (action === 'add-missing') {
      const menu = state.menus.find((item) => item.id === id);
      if (menu) {
        const added = addShoppingItems(getFit(menu).missing);
        if (!added.length) return showToast('No faltan ingredientes de este menú.');
        persistAndToast(`${added.length} ${added.length === 1 ? 'ingrediente agregado' : 'ingredientes agregados'} a compras`);
        detailDialog.close();
        activeView = 'compras';
        renderApp();
      }
    }
    if (action === 'add-one-shopping') {
      const added = addShoppingItems([button.dataset.ingredient]);
      if (added.length) {
        persistAndToast('Agregado a tu lista de compras');
        detailDialog.close();
        activeView = 'compras';
        renderApp();
      }
    }
    if (action === 'delete-menu') {
      const menu = state.menus.find((item) => item.id === id);
      if (menu && window.confirm(`¿Eliminar “${menu.name}” de tu colección? Si tienes sesión iniciada, lo puedes recuperar 7 días desde la papelera.`)) {
        state.menus = state.menus.filter((item) => item.id !== id);
        removeMenuFromPlanner(id);
        for (const other of state.menus) other.saladIds = (other.saladIds ?? []).filter((saladId) => saladId !== id);
        for (const media of menu.media ?? []) {
          mediaBlobs.delete(media.id);
          deleteMediaBlob(media.id);
          if (mediaUrls.has(media.id)) URL.revokeObjectURL(mediaUrls.get(media.id));
          mediaUrls.delete(media.id);
        }
        persistAndToast('Menú eliminado');
        window.mesalistaSync?.deleted(id);
        detailDialog.close();
        renderApp();
      }
    }
    if (action === 'remove-shopping') {
      state.shopping = state.shopping.filter((item) => item.id !== id);
      persistAndToast('Producto quitado');
      updateShoppingRegions();
    }
    if (action === 'clear-completed') {
      state.shopping = state.shopping.filter((item) => !item.checked);
      persistAndToast('Lista actualizada');
      renderApp();
    }
  }

  function updateShoppingRegions() {
    const list = document.querySelector('#shopping-list-region');
    if (list) list.innerHTML = renderShoppingList();
    const complete = state.shopping.filter((item) => item.checked).length;
    const open = state.shopping.length - complete;
    const summary = document.querySelector('#shopping-summary');
    if (summary) summary.textContent = `${open} ${open === 1 ? 'pendiente' : 'pendientes'}`;
    const page = document.querySelector('.shopping-board');
    if (page) {
      const action = page.querySelector('[data-action="clear-completed"]');
      if (complete && !action) page.insertAdjacentHTML('beforeend', `<hr class="shopping-divider"><button class="text-button" type="button" data-action="clear-completed">Quitar ${complete === 1 ? 'lo comprado' : `los ${complete} productos comprados`}</button>`);
      if (!complete && action) action.previousElementSibling?.remove(), action.remove();
      else if (complete && action) action.textContent = `Quitar ${complete === 1 ? 'lo comprado' : `los ${complete} productos comprados`}`;
    }
  }

  function handleInput(event) {
    if (event.target.id === 'menu-search') {
      menuSearch = event.target.value;
      const region = document.querySelector('#menu-grid-region');
      if (region) region.innerHTML = renderMenuGrid();
    }
    if (event.target.id === 'pantry-search') {
      pantrySearch = event.target.value;
      const region = document.querySelector('#pantry-list-region');
      if (region) region.innerHTML = renderPantryIngredients();
    }
  }

  async function handleChange(event) {
    const target = event.target;
    if (target.id === 'pantry-with-salads') {
      state.pantryWithSalads = target.checked;
      await persistAndToast(null);
      const suggestions = document.querySelector('#suggestions-region');
      if (suggestions) suggestions.innerHTML = renderSuggestions();
      return;
    }
    if (target.id === 'weekly-menu-count') {
      const count = Math.max(1, Math.min(7, Number(target.value) || 1));
      const weekKey = getWeekKey(weekOffset);
      const days = getWeekDays(weekOffset);
      const entries = state.planner[weekKey] ?? [];
      while (entries.length < count) entries.push({ day: days[(entries.length) % 7].key, menuId: '' });
      entries.length = count;
      state.planner[weekKey] = entries;
      state.weeklyMenuCount = count;
      await persistAndToast('Cantidad semanal actualizada');
      renderApp();
    }
    if (target.matches('[data-planner-day-index]')) {
      const index = Number(target.dataset.plannerDayIndex);
      const weekKey = getWeekKey(weekOffset);
      const entries = state.planner[weekKey] ?? [];
      while (entries.length <= index) entries.push({ day: getWeekDays(weekOffset)[entries.length % 7].key, menuId: '' });
      entries[index].day = target.value;
      state.planner[weekKey] = entries;
      await persistAndToast('Día actualizado');
      renderApp();
    }
    if (target.matches('[data-planner-menu]')) {
      const index = Number(target.dataset.plannerMenu);
      const weekKey = getWeekKey(weekOffset);
      const entries = state.planner[weekKey] ?? [];
      while (entries.length <= index) entries.push({ day: getWeekDays(weekOffset)[entries.length % 7].key, menuId: '' });
      const value = target.value;
      const duplicate = value && entries.some((entry, otherIndex) => entry.menuId === value && otherIndex !== index);
      if (duplicate) {
        showToast('Ese menú ya está planificado esta semana.');
        target.value = entries[index].menuId ?? '';
        return;
      }
      entries[index].menuId = value;
      state.planner[weekKey] = entries;
      await persistAndToast('Semana actualizada');
      updateTodayMeals();
    }
    if (target.matches('[data-ingredient]')) {
      const key = ingredientKey(target.dataset.ingredient);
      const selected = new Set(state.pantry);
      if (target.checked) selected.add(key); else selected.delete(key);
      state.pantry = [...selected];
      await persistAndToast('Despensa actualizada');
      const count = state.pantry.filter((item) => getIngredients().some((ingredient) => ingredient.key === item)).length;
      const countElement = document.querySelector('#pantry-count');
      if (countElement) countElement.textContent = `${count} ${count === 1 ? 'ingrediente marcado' : 'ingredientes marcados'}`;
      const suggestions = document.querySelector('#suggestions-region');
      if (suggestions) suggestions.innerHTML = renderSuggestions();
    }
    if (target.matches('[data-shopping-check]')) {
      const item = state.shopping.find((entry) => entry.id === target.dataset.shoppingCheck);
      if (item) item.checked = target.checked;
      const row = target.closest('.shopping-item');
      row?.classList.toggle('is-checked', target.checked);
      await persistAndToast(null);
      updateShoppingRegions();
    }
    if (target.id === 'import-file') {
      const file = target.files?.[0];
      target.value = '';
      if (file) await importFile(file);
    }
    if (target.id === 'menu-media') {
      const picked = [...(target.files ?? [])].filter((file) => file.type.startsWith('image/') || file.type.startsWith('video/'));
      pendingMedia.push(...picked);
      target.value = '';
      renderPendingMedia();
    }
  }

  // Escribe "(opcional)" al final de un ingrediente para marcarlo como opcional.
  const OPTIONAL_MARK = /\s*\((?:opcional|opc\.?)\)\s*$/i;

  function parseIngredients(value) {
    const unique = new Map();
    const optional = new Set();
    for (const raw of value.split(/[\n,;]/)) {
      const isOptional = OPTIONAL_MARK.test(raw);
      const name = raw.replace(OPTIONAL_MARK, '').trim().replace(/\s+/g, ' ');
      const key = ingredientKey(name);
      if (!key || unique.has(key)) continue;
      unique.set(key, name);
      if (isOptional) optional.add(name);
    }
    const ingredients = [...unique.values()];
    return { ingredients, optionalIngredients: ingredients.filter((name) => optional.has(name)) };
  }

  const ingredientLines = (menu) => (menu?.ingredients ?? []).map((name) => ((menu.optionalIngredients ?? []).includes(name) ? `${name} (opcional)` : name)).join('\n');

  async function submitMenuForm(form) {
    const data = new FormData(form);
    const id = form.dataset.menuId;
    const oldMenu = id ? state.menus.find((menu) => menu.id === id) : null;
    const existingMedia = (oldMenu?.media ?? []).filter((media) => keepExistingMedia.has(media.id));
    const addedBlobs = pendingMedia.map((file) => ({ id: newId(), file }));
    const addedMedia = addedBlobs.map(({ id: mediaId, file }) => ({ id: mediaId, name: file.name, type: file.type, size: file.size }));
    for (const { id: mediaId, file } of addedBlobs) {
      mediaBlobs.set(mediaId, file);
      await putMediaBlob(mediaId, file);
    }
    const nextMenu = {
      id: oldMenu?.id ?? newId(),
      name: String(data.get('name') ?? '').trim(),
      kind: form.dataset.kind === 'ensalada' ? 'ensalada' : 'plato',
      categories: form.dataset.kind === 'ensalada' ? [] : data.getAll('categories').map(String).filter((id) => CATEGORIES.some((item) => item.id === id)),
      allSalads: form.dataset.kind !== 'ensalada' && data.get('allSalads') === 'on',
      saladIds: form.dataset.kind === 'ensalada' ? [] : data.getAll('saladIds').map(String),
      ...parseIngredients(String(data.get('ingredients') ?? '')),
      recipe: String(data.get('recipe') ?? '').trim(),
      media: [...existingMedia, ...addedMedia],
      timesPrepared: Number(oldMenu?.timesPrepared) || 0,
      lastPrepared: oldMenu?.lastPrepared ?? null,
      createdAt: oldMenu?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const previousState = state;
    state = { ...state, menus: oldMenu ? state.menus.map((menu) => menu.id === id ? nextMenu : menu) : [nextMenu, ...state.menus] };
    try {
      await saveState();
    } catch (error) {
      state = previousState;
      throw error;
    }
    if (oldMenu) {
      const keptIds = new Set(existingMedia.map((item) => item.id));
      for (const media of oldMenu.media ?? []) {
        if (!keptIds.has(media.id)) {
          mediaBlobs.delete(media.id);
          deleteMediaBlob(media.id);
          if (mediaUrls.has(media.id)) URL.revokeObjectURL(mediaUrls.get(media.id));
          mediaUrls.delete(media.id);
        }
      }
    }
    menuDialog.close();
    activeView = 'menus';
    menuView = isSalad(nextMenu) ? 'ensaladas' : 'menus';
    renderApp();
    showToast(oldMenu ? 'Cambios guardados' : (isSalad(nextMenu) ? 'Ensalada guardada en este dispositivo' : 'Menú guardado en este dispositivo'));
    window.mesalistaSync?.changed();
    openMenuDetail(nextMenu.id);
  }

  async function handleSubmit(event) {
    const form = event.target;
    if (form.id === 'menu-form') {
      event.preventDefault();
      if (!form.reportValidity()) return;
      if (form.dataset.kind === 'plato' && !form.querySelector('[name="categories"]:checked')) return showToast('Marca al menos un momento para este menú.');
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Guardando…';
      try {
        await submitMenuForm(form);
      } catch (error) {
        console.error(`No se pudo guardar ${form.dataset.kind === 'ensalada' ? 'la ensalada' : 'el menú'}:`, error);
        submit.disabled = false;
        submit.textContent = form.dataset.menuId
          ? 'Guardar cambios'
          : (form.dataset.kind === 'ensalada' ? 'Guardar ensalada' : 'Guardar menú');
        showToast('No se pudo guardar. Comprueba el espacio disponible en el dispositivo.');
      }
    }
    if (form.id === 'shopping-add-form') {
      event.preventDefault();
      if (!form.reportValidity()) return;
      // form.elements.item es el método nativo item(); el campo se busca por nombre.
      const input = form.elements.namedItem('item');
      const name = input.value.trim();
      if (!name) return;
      addShoppingItems([name]);
      await persistAndToast('Agregado a tu lista');
      renderApp();
      document.querySelector('#shopping-input')?.focus({ preventScroll: true });
    }
    if (form.id === 'roulette-form') {
      event.preventDefault();
      const category = form.elements.category.value;
      const withSalad = form.elements.withSalad.checked;
      const choices = platos().filter((menu) => category === 'todos' || menu.categories?.includes(category));
      if (!choices.length) {
        document.querySelector('#roulette-result').textContent = 'Todavía no hay menús en esta categoría';
        document.querySelector('#roulette-category-result').textContent = 'Agrega un menú y vuelve a girar';
        return;
      }
      const pick = (list) => list[Math.floor(Math.random() * list.length)];
      const result = pick(choices);
      const saladPool = result.allSalads ? ensaladas() : ensaladas().filter((salad) => result.saladIds?.includes(salad.id));
      const salad = withSalad && saladPool.length ? pick(saladPool) : null;
      const label = category === 'todos' ? 'Tu próximo antojo' : categoryLabel(category);
      const resultField = document.querySelector('#roulette-result');
      const categoryField = document.querySelector('#roulette-category-result');
      const saladField = document.querySelector('#roulette-salad-result');
      const photos = document.querySelector('#roulette-photos');
      const plate = document.querySelector('.roulette-plate');
      form.querySelector('[type="submit"]').disabled = true;
      plate.classList.add('is-spinning');
      categoryField.textContent = 'La suerte está eligiendo…';
      photos.hidden = true;
      photos.innerHTML = '';
      clearInterval(rouletteTimer);
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      let rounds = reduced ? 0 : 0;
      rouletteTimer = setInterval(() => {
        resultField.textContent = choices[Math.floor(Math.random() * choices.length)].name;
        rounds += 1;
        if (rounds >= (reduced ? 1 : 13)) {
          clearInterval(rouletteTimer);
          resultField.textContent = result.name;
          categoryField.textContent = `${label} · ${result.categories.map(categoryLabel).join(' · ')}`;
          saladField.hidden = !withSalad;
          saladField.textContent = withSalad ? (salad ? `+ ${salad.name}` : 'Este menú no tiene ensaladas asignadas') : '';
          photos.innerHTML = [roulettePhoto(result), salad ? roulettePhoto(salad) : ''].join('');
          photos.hidden = !photos.innerHTML;
          plate.classList.remove('is-spinning');
          form.querySelector('[type="submit"]').disabled = false;
        }
      }, reduced ? 1 : 145);
    }
  }

  // Recupera fotos o videos que no cargan: crea de nuevo su URL desde el archivo guardado.
  document.addEventListener('error', (event) => {
    const element = event.target;
    if (!(element instanceof HTMLImageElement || element instanceof HTMLVideoElement) || !element.dataset.mediaId) return;
    const media = findMediaById(element.dataset.mediaId);
    const blob = media && mediaBlobs.get(media.id);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    if (mediaUrls.has(media.id)) URL.revokeObjectURL(mediaUrls.get(media.id));
    mediaUrls.set(media.id, url);
    element.src = url;
  }, true);

  document.addEventListener('click', handleClick);
  document.addEventListener('input', handleInput);
  document.addEventListener('change', handleChange);
  document.addEventListener('submit', handleSubmit);
  for (const type of ['input', 'focusin']) {
    document.addEventListener(type, (event) => {
      if (event.target.id === 'shopping-input') updateShoppingSuggestions(event.target.value);
    });
  }

  window.addEventListener('online', () => showToast('Conexión recuperada'));
  window.addEventListener('beforeunload', () => {
    for (const url of mediaUrls.values()) URL.revokeObjectURL(url);
  });

  const readyPromise = databasePromise.then(async () => {
    state = await loadState();
    state.menus ??= [];
    state.planner = normalizePlanner(state.planner ?? {});
    state.weeklyMenuCount = Math.max(1, Math.min(7, Number(state.weeklyMenuCount) || 1));
    state.pantry ??= [];
    state.shopping ??= [];
    state.menus = state.menus.map(normalizeMenu);
    await loadMediaBlobs();
    renderApp();
  }).catch((error) => {
    console.error('No se pudo iniciar MesaLista:', error);
    app.innerHTML = '<section class="empty-state"><div class="empty-illustration" aria-hidden="true">!</div><h1>No se pudo abrir tu recetario</h1><p>El navegador no pudo acceder al almacenamiento local. Ábrelo en Safari o Chrome y vuelve a intentarlo.</p></section>';
  });

  if ('serviceWorker' in navigator) {
    let updateRequested = false;
    const updateBanner = () => document.querySelector('#update-banner');
    const showUpdateBanner = (worker) => {
      const banner = updateBanner();
      if (!banner) return;
      banner.hidden = false;
      banner.querySelector('#update-button').onclick = () => {
        updateRequested = true;
        worker.postMessage({ type: 'SKIP_WAITING' });
      };
    };

    // Solo recarga cuando el usuario aceptó la actualización; el primer control del service worker no recarga.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateRequested) window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) showUpdateBanner(registration.waiting);
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(worker);
          });
        });
        // Al volver a la app (útil en iPhone), busca si hay una versión nueva.
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) registration.update().catch(() => {});
        });
      }).catch((error) => console.info('El modo sin conexión no está activo:', error));
    });
  }
})();
