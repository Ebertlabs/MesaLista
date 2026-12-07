# MesaLista — bitácora y memoria del proyecto

Este archivo es la memoria compartida entre chats. Léelo completo antes de hacer cambios. Cada vez que se haga algo relevante, agrega una entrada al final de la bitácora.

## Proyecto

- **Qué es:** recetario PWA para dispositivos móviles (HTML, CSS y JavaScript sin framework). Menús, ensaladas, plan semanal, despensa, lista de compras y ruleta.
- **Carpeta local:** `C:\dev\MesaLista`
- **Repositorio:** `Ebertlabs/MesaLista` (público, rama `main`), vinculado con `gh` (cuenta `ebertlast`).
- **Sitio publicado:** `https://mesalista.ebertlast.com` (GitHub Pages, HTTPS forzado).
- **Datos:** menús, plan, despensa y compras se guardan en IndexedDB del navegador de cada dispositivo. No se sincronizan con nada.

## Reglas de trabajo

1. Al iniciar un chat, leer este archivo y `CLAUDE.md` antes de tocar código.
2. Cada cambio relevante se documenta aquí con fecha, qué cambió y por qué. Así el contexto no se pierde entre chats.
3. Cada cambio en `app.js`, `styles.css` o `index.html` debe ir acompañado de subir `CACHE_NAME` en `sw.js` (`mesalista-shell-vN`). El service worker sirve primero la copia guardada, y sin ese cambio los dispositivos no ven la versión nueva. La versión nueva no se activa sola: aparece un aviso "Hay una versión nueva" con el botón *Actualizar* (desde v3).
4. No guardar datos personales (nombres, correos, claves) en el repositorio ni en este archivo.
5. Para subir cambios: la carpeta `C:\dev\MesaLista` es un repo git vinculado a `origin` (`https://github.com/Ebertlabs/MesaLista.git`, rama `main`). Revisar `git status`, agregar solo los archivos que cambiaron, hacer commit y `git push origin main`. Nunca usar `git reset --hard` ni `git checkout --` sobre esta carpeta: borraría cambios locales sin aviso.
   - `gh` está en `C:\Program Files\GitHub CLI\gh.exe` (no está en el PATH).
   - Cuidado con los saltos de línea: Git en esta máquina convierte CRLF/LF y muestra advertencias. No es un cambio de contenido.
6. Los commits que crea Claude llevan la línea `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`.

## Estado actual

- Ensaladas y momentos múltiples implementados (ver bitácora). Pendiente: probar en navegador y en iPhone.
- Dominio y Pages configurados; HTTPS activo.

## Plan de base de datos y hogar compartido (aprobado)

Plan completo en `C:\Users\iaqry\.claude\plans\llevemos-esto-a-una-tingly-dijkstra-of-17a107e8-4120-493c-b034-4d3e997d2c42.md`. Decisiones: API y PostgreSQL en **Railway**, fotos en **Cloudflare R2**, login con **Clerk** (aplicación nueva para MesaLista, separada de Eloplans), conflictos "gana el último cambio", y uso sin conexión con cola de cambios.

Estado de la Fase 1 (backend base), local:
- `backend/`: FastAPI con `/health`, `/me` (crea usuario y hogar propio), verificación de sesión de Clerk (JWKS) y modo `X-Dev-User` solo con `ENV=development`.
- Modelos `users`, `households`, `household_members`, migración Alembic `14a1ce0a5954` aplicada en SQLite local.
- Pruebas: 4 pasan (`pytest` en `backend/`, con un venv fuera del repo).
- `docker-compose.yml` en la raíz (Postgres en puerto 5433, API en 8010) y `backend/Dockerfile`. Validado con `docker compose config`; **no levantado** porque Docker no estaba corriendo.
- Subido a `origin/main` en el commit `9fc5cd3`.

Estado al cierre de esta sesión (2026-12-06):
- **Clerk:** aplicación de desarrollo creada. Clave pública guardada en `C:\dev\MesaLista\.env` (gitignored) como `CLERK_PUBLISHABLE_KEY` (`pk_test_...`). Validado: el backend deriva el emisor de Clerk. La clave secreta (`sk_...`) **no** está en el repo ni en el chat: va solo como variable en Railway.
- **Backend:** `database_url()` convierte `postgresql://` a `postgresql+psycopg://` (Railway entrega el primero). 4 pruebas pasan.
- **Railway:** proyecto creado desde GitHub (`Ebertlabs/MesaLista`). Servicio de la API con **Root Directory = `backend`**. Base de datos **PostgreSQL** agregada (servicio llamado `Postgres`). Se acumularon 5 cambios pendientes de aplicar.
- **Railway (API):** configurado. Variables `ENV`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` (secreta, solo en Railway), `FRONTEND_ORIGINS` y `DATABASE_URL=${{Postgres.DATABASE_URL}}`. Dominio generado y deploy correcto (2026-12-06).
- **GitHub:** el backend, `docker-compose.yml`, `.gitignore` y `.env.example` ya están en `origin/main` (commit `9fc5cd3`). Railway puede construir desde GitHub.
- **Docker local:** no se ha levantado `docker compose up --build` (Docker no estaba corriendo). Sigue pendiente.

Lo que falta y depende de ti:
- Revisar el despliegue de la API en Railway (logs del build y de `alembic upgrade head`) y probar `/health`.
- Terminar las variables de Railway y generar el dominio.
- Crear el bucket de Cloudflare R2 (fase 3).

Reglas nuevas:
- `planner/CLAUDE.md` pide no desplegar fuera sin permiso. Esa regla es de Eloplans; para MesaLista el despliegue a Railway fue decidido por el usuario.
- Nunca commitear `.env` ni claves. Las bases `*.db` están en `.gitignore`.

## Pendientes

- **Probar en navegador y en iPhone** las funciones de ensaladas y momentos múltiples.
- **Aviso de instalación para iOS:** Safari no permite un aviso automático. Propuesta: banner propio en Safari de iPhone con los pasos *Compartir → Añadir a pantalla de inicio*, con opción de cerrarlo.
- **Compartir e importar (opción 1 de compartir):** implementado en `app.js` como archivos `mesalista-share` (JSON con fotos en base64). Pendiente: probar en navegador e iPhone. Limitaciones: no incluye plan, despensa ni compras; si un menú ya existe (mismo id), se omite y no se actualiza.
- **Respaldo completo:** el botón Exportar de Menús guarda menús y ensaladas, pero no plan ni despensa. Falta incluirlos.
- **Nube (Railway + R2 + Clerk), activada en código:** `API_URL` en `auth.js` apunta a `https://mesalista-production-36965957.up.railway.app` (`/health` responde y `/menus` sin sesión da 401). Falta: probar con una cuenta real de Clerk en `mesalista.ebertlast.com` y probar la subida de fotos a R2 con sesión.
- **Pendiente de la nube:** videos (solo se suben imágenes JPG, PNG y WebP; los videos se quedan en el dispositivo), resolución de conflictos fina (hoy gana el último cambio que llega al servidor), y sincronizar plan, despensa y compras (hoy solo se sincronizan menús y ensaladas).
- **Textos de Clerk:** el panel de inicio de sesión ya sale en español; revisar que los mensajes de error también.
- **Privacidad del repo:** el repo es público. Cloudflare Pages permite repos privados si se quiere cambiar.

## Decisiones de diseño

- Menús y ensaladas comparten una lista `state.menus`, distinguidos por `kind`: `'plato'` o `'ensalada'`.
- Un plato tiene `categories` (lista de `desayuno`, `almuerzo`, `cena`, `merienda`; al menos una). Una ensalada no tiene categorías.
- Un plato tiene `allSalads` (booleano, combina con todas las ensaladas, incluidas las futuras) y `saladIds` (ensaladas escogidas).
- La ruleta tiene la casilla *Sumar una ensalada*: escoge una ensalada compatible con el menú que salió.
- El plan semanal y los filtros por momento solo muestran platos.
- Los datos antiguos se migran al cargar (`category` → `categories`).

## Bitácora

### 2026-12-06
- Se publicó el código en `Ebertlabs/MesaLista` y se preparó GitHub Pages con dominio propio.
- El CNAME `mesalista` en Dongee resuelve correctamente (`ebertlabs.github.io`). La caché del router local tardó en actualizarse.
- GitHub Pages quedó configurado con `mesalista.ebertlast.com` y HTTPS forzado.
- Plan semanal configurable de 1 a 7 menús, sin repetir dentro de la semana.
- Se implementaron ensaladas separadas, momentos múltiples y la opción de sumar ensalada en la ruleta. Service worker actualizado a `mesalista-shell-v2`. README actualizado.
- Se creó este archivo (`agent.md`) y `CLAUDE.md` para mantener el contexto entre chats.
- Se agregó aviso de actualización: el service worker ya no activa la versión nueva sola (`skipWaiting` removido). Al detectar una versión en espera, la app muestra el banner "Hay una versión nueva" con *Actualizar*, que activa la versión y recarga. Se revisa si hay actualización al volver a la app. Service worker en `mesalista-shell-v3`. Pendiente de subir a GitHub.
- Se implementó compartir e importar menús y ensaladas (archivo JSON, botón *Compartir* en el detalle, *Exportar* e *Importar* en Menús). Al compartir un menú viajan también sus ensaladas. Service worker en `mesalista-shell-v4`. Sin probar en navegador ni commit.
- Se agregaron ingredientes opcionales a menús y ensaladas. Se escriben con "(opcional)" al final en el formulario. Se guardan en `optionalIngredients` (subconjunto de `ingredients`). Solo los obligatorios cuentan para faltantes, para "lo tienes todo" y para "añadir faltantes a compras". Service worker en `mesalista-shell-v5`. Sin probar en navegador ni commit.
- La ruleta muestra la foto del menú (y de la ensalada, si sumó una y tiene foto) cuando se detiene. Se oculta al girar otra vez. Service worker en `mesalista-shell-v6`. Sin probar en navegador ni commit.
- Bug reportado: al ir a Despensa, marcar ingredientes y volver a Menús, las fotos ya no se veían. Causa no confirmada (no se reproduce leyendo el código; probablemente las URL temporales de las fotos se invalidan en iOS). Mitigación: si una foto o video no carga, la app vuelve a crear su URL desde el archivo guardado (listener de `error` en captura). Service worker en `mesalista-shell-v7`. Pendiente confirmar en iPhone.
- Bug de fotos rotas al volver de Despensa: la solución de recreación de URL (v7) no bastó. Hipótesis: cada cambio en la despensa reescribía el estado completo con los archivos de las fotos dentro, y en iOS esa reescritura corrompe los archivos. Cambio: las fotos y videos se guardan en el almacén IndexedDB `media` (BD versión 2) y solo se escriben al agregar o quitar. El estado guardado no lleva archivos. Al cargar, los archivos pasan a memoria; las versiones anteriores se migran solas. Service worker en `mesalista-shell-v8`. Pendiente confirmar en iPhone. Las fotos que ya estaban rotas probablemente se corrompieron antes y hay que volver a agregarlas.
- Railway: se revisó el estado. El backend ya estaba en `origin/main` desde el commit `9fc5cd3`; `agent.md` decía lo contrario y se corrigió. No hay CLI de Railway en esta máquina, así que las variables, el dominio y el despliegue se configuran en el panel de Railway. Después se configuraron las variables de la API, se generó el dominio y el deploy quedó bien.
- Cloudflare R2: bucket `mesalista-fotos` creado en la cuenta de Cloudflare. Variables `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY` cargadas en Railway (la secreta solo vive ahí).
- Backend: `app/storage.py` (cliente de R2 con boto3) y dos rutas en `app/main.py`: `POST /fotos` (JPG, PNG o WebP, máximo 5 MB, guarda bajo el hogar del usuario y devuelve URL firmada de 1 hora) y `GET /fotos/{hogar}/{nombre}` (solo para miembros del hogar). Sin cambios de base de datos. 11 pruebas pasan con almacenamiento simulado; la subida real a R2 no se ha probado aún. Falta probarla en Railway con una sesión de Clerk, que la app todavía no tiene.
- Inicio de sesión con Clerk en la app: botón de cuenta en la cabecera que abre un diálogo. Clerk JS se carga desde `central-mayfly-846.clerk.accounts.dev` (instancia de desarrollo, `pk_test_`). Nuevo `auth.js`, independiente de `app.js`. Expone `window.mesalistaAuth` con `getToken` y `apiFetch`. Botón *Probar conexión con la API* llama a `/me`, pero solo aparece cuando `API_URL` en `auth.js` tiene la dirección de Railway (hoy vacía). Service worker en `mesalista-shell-v9`. Probado en local: el diálogo muestra el inicio de sesión. Pendiente: probar entrar con una cuenta real en `mesalista.ebertlast.com`, traducir el panel de Clerk al español y pasar a una instancia de producción de Clerk antes de usarlo en serio.
- Se ajustó el diálogo de Clerk para eliminar la tarjeta interna duplicada y se cargó la localización oficial `es-ES` de `@clerk/localizations`. El SDK bloqueaba el login por usar Core 2 (`clerk-js` 5), así que se fijó Core 3 (`@clerk/clerk-js` 6.50.1) y su UI compatible 1.47.2; también se agregaron alertas visibles para errores de Clerk. Service worker actualizado a `mesalista-shell-v11`. Verificado en navegador local con Clerk 6.50.1.
- El panel autenticado ahora muestra la foto o iniciales, el nombre y el correo principal de Clerk, y el botón de la cabecera refleja el avatar del usuario. Los textos actuales de la app usan la palabra dispositivo. Service worker actualizado a `mesalista-shell-v14`.
- Nube de menús y compartir (2026-12-07). Backend: tablas `menus`, `menu_photos`, `household_invites`, `menu_shares` y columna `users.active_household_id` (migración `b7c2d9e41f03`). Rutas en `app/nube.py`: `GET/PUT/DELETE /menus`, `POST /hogar/invitacion`, `POST /invitaciones/{código}/aceptar`, `POST /menus/{id}/compartir`, `POST /compartidos/{código}/aceptar`. Decisiones: unirse a un hogar copia los menús propios de la persona al hogar nuevo (ids nuevos); compartir un menú copia también sus ensaladas (`allSalads` se vuelve lista fija); el acceso a una foto se comprueba con la fila `menu_photos` del hogar. 21 pruebas del backend pasan. Migración probada en SQLite (subir, bajar y subir).
  Frontend: `sync.js` nuevo (sube cambios, baja cambios, sube fotos pendientes, descarga fotos que faltan, enlaces de invitación y de menú). `app.js` solo tiene ganchos (`window.mesalistaStore`, avisos al guardar, borrar, marcar preparado e importar) y el botón *Enviar enlace* en el detalle. `auth.js`: panel con *Sincronizar ahora* e *Invitar a mi hogar*. Service worker en `mesalista-shell-v12` (la rama tenía v11 al tocar el archivo; se subió una vez más).
  Probado de punta a punta en navegador contra la API local con sesión simulada (sin Clerk): subida de menú, bajada de cambios de otra persona, borrado, invitación aceptada, y enlace de un menú aceptado. No probado: subida de fotos a R2 y el inicio de sesión real.
- Papelera de menús (2026-12-07). Al borrar un menú ya no se pierde: queda 7 días en la papelera (`deleted_at`, migración `c4d8e2a71b95`). `GET /menus/papelera` lista los que siguen, `POST /menus/{id}/restaurar` los recupera. Un proceso dentro de la API (`papelera.py`, al arrancar y cada hora) borra de verdad los que pasaron 7 días: el menú y sus fotos. La foto se borra de R2 solo si ningún menú del hogar la sigue usando (incluidos los de la papelera) y si ningún otro hogar tiene una copia. Antes, borrar un menú no tocaba la foto. Panel de cuenta: botón *Papelera de menús* con *Recuperar*. Service worker en `mesalista-shell-v16`. 29 pruebas del backend pasan. No probado en navegador: la papelera en pantalla, y la purga real contra R2.
- Corrección en la sincronización: el cursor (`ahora`) de `GET /menus` se retrasa 30 segundos. Antes, un cambio confirmado con una hora anterior a la del cursor podía perderse para siempre. Lo detectó una prueba que falló de forma intermitente.
- Lista de compras (2026-12-07). Agregar un producto no funcionaba: `form.elements.item` devuelve el método nativo `item()` del formulario, no el campo. Ahora se usa `namedItem('item')`. Nuevas sugerencias: al enfocar el campo aparecen los ingredientes de tus menús, y se filtran al escribir; tocar una sugerencia llena el campo. Si el producto no está, se puede escribir libremente. Service worker en `mesalista-shell-v19`. Probado en navegador; pendiente probar en iPhone.
- Despensa: "Ideas para preparar" mostraba todos los menús, incluidas las ensaladas, aunque no tuvieran nada que ver con lo marcado. Ahora: por defecto solo platos; el casillero *Tomar en cuenta las ensaladas* (apagado por defecto, guardado en `state.pantryWithSalads`) suma las ensaladas; y si hay ingredientes marcados, solo aparecen los menús que usan al menos uno. Service worker en `mesalista-shell-v20`. Probado en navegador con datos de prueba.
- Plan semanal: se agregó el botón *Aleatorio*, que asigna platos sin repetir a los espacios configurados y conserva los días escogidos por el usuario; las selecciones siguen siendo editables. Si hay menos platos que espacios, completa los disponibles y lo informa. Service worker en `mesalista-shell-v21`.
- Invitaciones al hogar: la creación del enlace ya no queda bloqueada por un fallo temporal al sincronizar menús o fotos; intenta sincronizar primero y, aunque falle, continúa con `POST /hogar/invitacion`. En iPhone, si compartir o copiar pierde el gesto del usuario, se muestra el enlace con un botón para copiarlo manualmente. El estado confirma que el enlace quedó creado aunque queden cambios por sincronizar. Service worker en `mesalista-shell-v23`.
- Formulario de ensaladas: al crear una ensalada, ahora el botón dice *Guardar ensalada*, la recuperación tras un error conserva esa etiqueta y la confirmación dice *Ensalada guardada*. También se corrigieron *Ver ensalada*, *Nombre del menú* y *Crear primera ensalada*. Service worker en `mesalista-shell-v24`.
- Plan semanal: las filas cuya fecha es hoy se resaltan con borde, fondo verde y distintivo *Hoy*; el indicador también se actualiza al cambiar el día manualmente. El color no es la única señal de estado. Service worker en `mesalista-shell-v25`.
- Nota para la primera actualización: los dispositivos con la v2 todavía no tienen el banner. La v3 se instala en espera y se activa al cerrar la app por completo; después, los avisos aparecen solos.
- Sincronización desde PWA/iPhone: ante un 401, el cliente fuerza un token nuevo de Clerk (`skipCache`) y reintenta una vez. Los errores de Railway ahora conservan el detalle de la API y el panel diferencia sesión vencida, falta de conexión y fallo del servidor en vez de mostrar siempre un mensaje genérico. Service worker actualizado a `mesalista-shell-v18`.
- Sincronización atascada con "No se pudo sincronizar: No encontrado.": al subir borrados pendientes, `sync.js` ignoraba el 404 buscando el texto "404" en el mensaje, pero el mensaje es el detalle del servidor ("No encontrado."). Un borrado de un menu que la nube ya no tenía (o que ya estaba en papelera) detenía toda la sincronización: no subían menús nuevos y el otro dispositivo no recibía nada. Ahora se revisa `error.status === 404`. El mismo error estaba en el aviso de enlace inválido. Service worker en `mesalista-shell-v26`. Pendiente: probar en el teléfono y en el otro dispositivo (la sincronización se reintenta sola y el borrado pendiente se limpia).
- Sincronización con "Field required": no se logró reproducir con datos locales (el `FormData` de la foto y el `PUT` llegan bien a la API local; producción responde bien a peticiones correctas). Para saber qué petición falla, los errores de validación de la API ahora indican el campo y la ruta, por ejemplo `Field required (archivo) [POST /fotos]`. Service worker en `mesalista-shell-v27`. Pendiente: que el usuario pase el mensaje nuevo para localizar la petición exacta.
- Diagnóstico temporal: el estado de sincronización muestra `[debug] código método ruta → respuesta` cuando la API rechaza una petición. El mensaje "Field required" sin corchetes indicaba que el teléfono seguía con código anterior. Service worker en `mesalista-shell-v28`. Quitar el bloque marcado TEMPORAL en `auth.js` y `sync.js` cuando se resuelva.
- Causa del "Field required": el teléfono enviaba la foto como `FormData` y la API no recibía el campo `archivo` (error 422 en `POST /fotos`). Ahora la app sube los bytes directamente a `POST /fotos/subida` (tipo en `Content-Type`, nombre en `X-Nombre`). El endpoint `POST /fotos` se mantiene. Pruebas del backend: 31 pasan. Service worker en `mesalista-shell-v29`. Pendiente: que Railway termine el despliegue antes de probar en el teléfono.
- Laptop: "No hay conexión con la nube" mientras el teléfono ya sincronizó. La API de producción solo permite CORS desde `https://mesalista.ebertlast.com` (`FRONTEND_ORIGINS`); `localhost:8000` responde 400 en preflight. Si el laptop abre la app desde otro origen, el navegador bloquea las peticiones con `Failed to fetch`. Se agregó al estado el origen desde el que se abrió la app, como diagnóstico temporal. Service worker en `mesalista-shell-v30`.
