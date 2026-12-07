# MesaLista

Recetario PWA ligero para dispositivos móviles. No usa framework, servidor ni servicios externos: el código del sitio y los datos de cada usuario están separados.

## Qué incluye

- Colección de menús con uno o varios momentos (desayuno, almuerzo, cena, merienda): un mismo plato puede servir para desayuno y almuerzo.
- Ensaladas guardadas aparte, que cada menú puede combinar: con ensaladas escogidas o con “Todas las ensaladas”, incluidas las que se creen después.
- La ruleta puede sumar una ensalada compatible al menú que salga.
- Ingredientes sin cantidades, preparación opcional y varias fotos o videos escogidos desde el dispositivo.
- Registro de cuántas veces se prepara cada menú.
- Plan semanal configurable de 1 a 7 menús por semana; inicia en 1 y no permite repetir un menú dentro de esa semana.
- Despensa basada en todos los ingredientes guardados y sugerencias según lo que se marque como disponible.
- Lista de compras con ingredientes de los menús o productos escritos a mano.
- Ruleta aleatoria filtrada por categoría.
- Instalación como PWA y una copia de la interfaz para abrirla sin conexión.

## Datos y privacidad

Los menús, el plan, las selecciones de despensa, la lista de compras y los archivos adjuntos se guardan en IndexedDB dentro del navegador del dispositivo. No se suben a GitHub ni a esta página web. Si se abre MesaLista en otro dispositivo o se borra el almacenamiento del navegador, esos datos no aparecen allí. Fotos y videos usan el espacio del dispositivo; los navegadores pueden limitarlo o pedir que se libere.

El despliegue en la nube publica solo la aplicación. Para sincronizar recetas y medios entre varios dispositivos haría falta añadir una cuenta y una base de datos remota (por ejemplo, Supabase) y configurar sus permisos. Eso requiere crear un proyecto remoto; no se guarda ninguna clave secreta en este sitio estático.

## Abrir localmente

La PWA necesita un origen seguro (`https://`) para instalarse y habilitar el service worker. Para trabajar localmente, sirve esta carpeta en `localhost`, por ejemplo:

```powershell
python -m http.server 8000
```

Luego abre `http://localhost:8000`. También puedes usar la extensión Live Server de Visual Studio Code.

## Publicar en GitHub Pages

1. El repositorio público `Ebertlabs/MesaLista` ya está creado. Sube allí el contenido de esta carpeta. El repositorio contiene el código de la app; no recibe recetas ni fotos.
2. En **Settings → Pages**, configura la publicación desde la rama principal y la carpeta raíz (`/`).
3. En la configuración de Pages, agrega `mesalista.ebertlast.com` como dominio personalizado. El archivo `CNAME` ya usa ese subdominio.
4. En Dongee, entra a **Dominios → Administrar DNS** (o a **Zone Editor** en cPanel) y crea un `CNAME`: nombre `mesalista`, destino `ebertlabs.github.io`. Deja el TTL predeterminado. Guarda y luego activa **Enforce HTTPS** en Pages cuando aparezca disponible.
5. En el dispositivo, visita `https://mesalista.ebertlast.com`. En Safari: **Compartir → Añadir a pantalla de inicio**. En Chrome: abre el menú y elige **Instalar aplicación** o **Añadir a pantalla de inicio**.

GitHub Pages permite publicar el repositorio público con un dominio personalizado. Si más adelante prefieres mantener el código privado, Cloudflare Pages admite repositorios privados; en ese caso se usa el destino DNS que indique el proyecto de Cloudflare.

## Alcance actual

Esta primera versión no sincroniza ni respalda los datos en la nube. Mantén el sitio en el mismo origen y dispositivo para conservar el almacenamiento local; un cambio de dominio crea otro almacenamiento independiente del navegador.
