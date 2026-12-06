# MesaLista — bitácora y memoria del proyecto

Este archivo es la memoria compartida entre chats. Léelo completo antes de hacer cambios. Cada vez que se haga algo relevante, agrega una entrada al final de la bitácora.

## Proyecto

- **Qué es:** recetario PWA para teléfono (HTML, CSS y JavaScript sin framework). Menús, ensaladas, plan semanal, despensa, lista de compras y ruleta.
- **Carpeta local:** `C:\dev\MesaLista`
- **Repositorio:** `Ebertlabs/MesaLista` (público, rama `main`), vinculado con `gh` (cuenta `ebertlast`).
- **Sitio publicado:** `https://mesalista.ebertlast.com` (GitHub Pages, HTTPS forzado).
- **Datos:** menús, plan, despensa y compras se guardan en IndexedDB del navegador de cada teléfono. No se sincronizan con nada.

## Reglas de trabajo

1. Al iniciar un chat, leer este archivo y `CLAUDE.md` antes de tocar código.
2. Cada cambio relevante se documenta aquí con fecha, qué cambió y por qué. Así el contexto no se pierde entre chats.
3. Cada cambio en `app.js`, `styles.css` o `index.html` debe ir acompañado de subir `CACHE_NAME` en `sw.js` (`mesalista-shell-vN`). El service worker sirve primero la copia guardada, y sin ese cambio los teléfonos no ven la versión nueva.
4. No guardar datos personales (nombres, correos, claves) en el repositorio ni en este archivo.
5. Para subir cambios: `gh` está en `C:\Program Files\GitHub CLI\gh.exe` (no está en el PATH). Clonar o actualizar el repo en una carpeta temporal, copiar solo los archivos modificados, revisar `git status` y hacer commit y push a `main`.
6. Los commits que crea Claude llevan la línea `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`.

## Estado actual

- Ensaladas y momentos múltiples implementados (ver bitácora). Pendiente: probar en navegador y en iPhone.
- Dominio y Pages configurados; HTTPS activo.

## Pendientes

- **Probar en navegador y en iPhone** las funciones de ensaladas y momentos múltiples.
- **Aviso de instalación para iOS:** Safari no permite un aviso automático. Propuesta: banner propio en Safari de iPhone con los pasos *Compartir → Añadir a pantalla de inicio*, con opción de cerrarlo.
- **Respaldo y exportación de datos:** no existe. Propuesta: exportar e importar un JSON con menús, ensaladas, plan y despensa.
- **Sincronización entre dispositivos:** no implementada (requeriría Supabase o similar).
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
