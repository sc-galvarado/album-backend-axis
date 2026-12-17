# Contexto del proyecto: album-backend

## Descripción
Backend de una plataforma para **eventos internos** de la empresa. El centro es el **evento** y su **lista de participantes** (la lista de asistencia), y sobre eso funcionan dos módulos:

- **Eventos y participantes** (en Core): el Admin crea el evento y carga la lista de invitados (importación o alta manual). **La lista decide quién entra al evento.** Durante el evento **pasa lista** y marca a los presentes: solo los presentes entran en los sorteos. El QR no marca presente ni suma gente a la lista.
- **Fotos:** los invitados se registran **una sola vez** en la raíz del sitio (`/`) **solo con su identidad** (tiene que estar cargada por el Admin en alguna lista), y desde ahí ven el listado de sus álbumes. Se entra a un evento con su URL o su QR, solo si su identidad está en la lista del evento; ahí ven su boleto y suben fotos, ven la galería, descargan fotos y ven la presentación. **El álbum es en tiempo real.**
- **Sorteos** (antes "rifas"): cada sorteo es **de un evento**: un inventario de premios que se sortea por bloques entre los **presentes** de ese evento. Quien gana no vuelve a ganar en ese evento (en otro evento sí puede).

La **persona** (nombre e identidad, única en todo el sistema) se guarda una sola vez y se reutiliza entre eventos: quien se registra en un álbum es la misma persona que figura en la lista del evento y que entra en sus sorteos.

Este repo es solo el **backend (API REST)**. El frontend es un proyecto aparte que consume esta API.

| Repo | Carpeta local | Qué tiene |
|---|---|---|
| `album-backend` | `C:/Users/galvarado/Documents/Proyectos/Proyectos-backend/album-backend` | API, base de datos, migraciones y `docs/` (contexto, prompts, diseño y contratos de la API). |
| `album-frontend` | `C:/Users/galvarado/Documents/Proyectos/Proyectos-frontend/album-frontend` | SPA React. |

La documentación vive solo en `album-backend/docs/`, incluido el registro de contratos de la API (`docs/api/contratos.md`) que comparten los dos repos.

**Roadmap:** las features, sus fases y el estado de cada una están en `docs/roadmap.md`.

## Arquitectura por módulos
| Módulo | Qué contiene | Cuándo |
|---|---|---|
| **Core** | Personas (contactos), usuario Admin, autenticación, sesión de dispositivo, **eventos** (slug y QR) y **participantes del evento** (invitados, presentes, excluidos del sorteo, boleto), generación de QR, canal de tiempo real (SSE). | Primero |
| **Fotos** | Fotos de un evento, subida, moderación, descarga y ZIP, presentación, álbum en tiempo real. | Después de eventos y participantes |
| **Sorteos** (código: `raffles`) | Sorteos de un evento, inventario de premios, bloques, tómbola y ganadores. | Después |

**Reglas:**
- Fotos y Sorteos dependen solo de Core. **Fotos y Sorteos no dependen entre sí.** Los eventos y sus participantes viven en Core porque los usan los dos.
- Lo que comparten (personas, eventos y participantes del evento) se lee siempre a través del servicio de Core, nunca desde las tablas de otro módulo.
- Estructura sugerida: `src/modules/core`, `src/modules/photos` y `src/modules/raffles`, cada uno con sus rutas, servicios, repositorios y migraciones.

## Stack
### Backend (este repo)
| Capa | Tecnología |
|---|---|
| Lenguaje | **TypeScript** (modo `strict`) |
| Gestor de paquetes | **pnpm**, fijado con `"packageManager"` en `package.json` (lo usan corepack, Docker y GitHub Actions). Mismo criterio en el frontend. |
| Runtime / framework | Node.js + Express |
| Base de datos | PostgreSQL |
| Acceso a datos | **Drizzle ORM** y migraciones con `drizzle-kit`. Las operaciones críticas (sorteo, registro con boleto, subida idempotente) van en transacciones, con bloqueos de fila o restricciones únicas. |
| Validación | `zod` en cada endpoint (body, params y query). Los mismos esquemas sirven para los tipos. |
| Pruebas | `vitest` y `supertest`, contra una base PostgreSQL de prueba. |
| Almacenamiento de imágenes | Disco local del servidor (carpeta configurable por variable de entorno) |
| Autenticación | Admin: login con usuario y contraseña. Participantes de eventos: registro sin contraseña y token de sesión del dispositivo. |
| Tiempo real | Canal en Core por **SSE** (helper en `src/shared/http/sse.ts`, lo estrenó la importación de la feature 1, fase 5). Lo usa la importación y lo van a usar el álbum (fotos nuevas, ocultas y borradas) y, si hace falta, la tómbola. Decidido: SSE también para el álbum (sin WebSocket). |

Por defecto, salvo que una feature diga otra cosa: `multer` para la subida, `sharp` para volver a codificar las fotos y generar las miniaturas, `qrcode` para los QR, `archiver` para el ZIP (en streaming), `argon2` para el hash de contraseñas, sesión del Admin en una cookie `httpOnly` de **12 horas** (`Secure` solo cuando el sitio tenga HTTPS: hoy producción es HTTP y el navegador no guardaría la cookie). **La sesión vive solo en la cookie, firmada con `SESSION_SECRET`** (sin tabla de sesiones): vale hasta que vence; "Cerrar sesión" la borra del navegador, pero una cookie ya emitida no se puede revocar desde el servidor (para invalidarlas todas, se cambia `SESSION_SECRET`) y logs con `pino`.

### Frontend (proyecto aparte, como referencia)
- **Vite + React + TypeScript** (`strict`), SPA. En desarrollo, Vite hace de proxy de `/api` hacia el backend (`http://localhost:3000`), así el navegador ve un solo origen y la cookie de sesión funciona igual que en los ambientes desplegados.
- **TanStack Router**, para el ruteo, con rutas tipadas y parámetros de búsqueda validados.
- **Arquitectura del frontend:** `docs/frontend-arquitectura.md` (estructura del kit de proyectos admin de la empresa: Axios, Zustand, modal 401, capas `services` → `queries`/`mutation` → `pages`, adaptada a la sesión por cookie). Manda sobre la estructura de la fase 1.
- **TanStack Query**, para el fetching, el infinite scroll de las fotos (`useInfiniteQuery`), las subidas en segundo plano y la caché que actualiza el tiempo real.
- Rutas previstas del frontend (orientan el diseño de la API):

| Ruta | Pantalla | Acceso |
|---|---|---|
| `/` | Registro del invitado (solo identidad); con el teléfono registrado, el listado de álbumes | Público / Participante |
| `/evento/$slug` | Entrada del evento (valida la lista y lleva al álbum) | Participante en la lista del evento |
| `/evento/$slug/boleto` | Boleto | Participante en la lista del evento |
| `/evento/$slug/album` | Álbum en tiempo real | Participante en la lista del evento |
| `/evento/$slug/subir` | Subir fotos | Participante en la lista del evento |
| `/evento/$slug/presentacion` | Presentación | Participante en la lista del evento |
| `/f/$photoId` | Foto (destino del QR de la foto) | Participante del evento de la foto |
| `/admin/login` | Login del Admin | Público |
| `/admin/eventos`, `/admin/eventos/$id/fotos` | Eventos y moderación de fotos | Admin |
| `/admin/participantes` | Participantes de un evento (se elige el evento): invitados, presentes, pasar lista, excluidos y, con Sorteos, ganadores | Admin |
| `/admin/sorteos`, `/admin/sorteos/$id/bloques`, `/admin/sorteos/$id/resultados` | Sorteos de un evento, inventario, bloques y resultados | Admin |
| `/tombola/$sorteoId` | Tómbola (pantalla para proyectar el sorteo) | Admin |
- React Hook Form, para los formularios (con `zod` vía `@hookform/resolvers`, usando los mismos esquemas que valida la API).
- Tailwind CSS.
- **shadcn/ui** como librería de componentes. Los componentes se copian al proyecto y se adaptan a la marca UNO a través de las variables del tema:

| Variable de shadcn | Token UNO | Valor |
|---|---|---|
| `--background` / `--card` / `--popover` | `blanco` | #FFFFFF |
| `--foreground` (y `*-foreground` de las superficies) | `noche` | #101820 |
| `--primary` / `--primary-foreground` | `amarillo` / `azul-uno` | #FFD100 / #002E6D |
| `--secondary` / `--secondary-foreground` | `azul-medio` / `blanco` | #005895 / #FFFFFF |
| `--muted` / `--muted-foreground` | `hielo` / `texto-secundario` | #E2EAF2 / #4A5867 |
| `--accent` / `--accent-foreground` | `hielo` / `azul-uno` | #E2EAF2 / #002E6D |
| `--destructive` | `error` | #B42318 |
| `--border` | `gris-uno` | #BDC5CA |
| `--input` | `borde-control` | #7A8793 |
| `--ring` | `azul-acento` | #0087CC |
| `--radius` | `radius-md` | 10px (los botones se ajustan a píldora con `rounded-full` en sus variantes) |
| `--sidebar` (panel admin) | `azul-uno`, con `amarillo` para el ítem activo (texto `azul-uno` sobre amarillo) | #002E6D / #FFD100 |

  - **Componentes previstos:** `Button`, `Input`, `Form` (React Hook Form), `Card`, `Badge`, `Dialog`, `AlertDialog` (confirmaciones: eliminar, quitar de la lista), `Sheet` (menús y "mover premio" en móvil), `Table` (participantes y moderación; la paginación y los filtros son del servidor), `Tabs` / `ToggleGroup` (filtros), `Skeleton` (carga del álbum), `Progress` (subidas), `Sonner` (avisos como "3 fotos compartidas"), `DropdownMenu` y `Sidebar` (panel admin).
  - **No se usa** un `Button` amarillo con texto blanco ni `azul-acento` como fondo con texto blanco: no cumplen el contraste mínimo (ver el sistema de diseño).
  - La tómbola, la revelación de ganadores y la grilla masonry son componentes propios, no de shadcn.
- Diseño: sistema de diseño basado en el Brandbook UNO (https://claude.ai/artifact/A9Ug7h9PUZXrR9ZNKkQxkK). Mockups: `docs/design/mockup.html` (álbum) y `docs/design/sorteo-bloques.html` (sorteos: bloques, contactos y tómbola; su vista "Contactos" es la base visual de Participantes).
- **Todo es responsive, mobile first.** Los participantes entran desde el celular (QR), así que el diseño base es para 390px y se amplía para tablet (≥720px) y escritorio (≥1100px):
  - **Álbum:** 2 columnas de fotos en móvil, 3 en tablet y 4 en escritorio. En móvil, el botón "Subir fotos" queda fijo abajo, junto con el progreso de las subidas en curso. "Subir fotos" ofrece "Tomar foto" y "Elegir de la galería".
  - **Admin (fotos, bloques y participantes):** pasar lista se hace desde el celular, con la búsqueda y un botón "Presente" grande por persona. las tablas pasan a tarjetas en móvil. Como arrastrar y soltar no funciona en pantallas táctiles, los premios también se mueven **tocándolos** y eligiendo el bloque de destino en una lista.
  - **Tómbola (pantalla para proyectar):** en un proyector o una pantalla de 900px o más conserva el layout de 1920×1080, escalado. Por debajo de 900px pasa a un layout apilado (el bloque actual con la tómbola y el botón fijo abajo, y los ganadores debajo cuando los hay), y la revelación 1 a 1 se acomoda a una columna.
  - Controles táctiles de al menos 44px.

## Ambientes y despliegue
Se sigue **tal cual** la guía de despliegue de la empresa (*Despliegue automático: GitHub Actions → self-hosted runner → Portainer*): un solo ambiente en el servidor, producción. Las pruebas se hacen en local.

| Ambiente | Rama | Cuándo se despliega | Para qué |
|---|---|---|---|
| Local | `dev` (o cualquiera) | `pnpm dev` + PostgreSQL en Docker | Desarrollo y pruebas de la rama `dev`. **El CI no corre sobre `dev`.** |
| **Producción** | `main` | Automático, al hacer merge a `main` (job `deploy`, GitHub Environment `production`) | El evento real. |

- **Esquema** (según la guía de despliegue reutilizable de la empresa): GitHub Actions corre las pruebas y el build de Docker en cada PR. Al hacer merge, un job corre en un **runner self-hosted** dentro de la red interna, dispara el **webhook de Portainer** del stack y espera a que el contenedor nuevo responda en su health. Portainer clona el repo y buildea en el servidor: no hay registry de imágenes.
- **Un stack de Portainer por repo:** `album-backend-prod` y `album-frontend-prod`, con `compose.deploy.yaml` desde `refs/heads/main`. El compose está parametrizado con `APP_ENV` (en el servidor, `prod`; `pruebas` queda solo para el ensayo local del compose).
- **El frontend es un contenedor nginx** que sirve el build de Vite y hace de proxy de `/api` hacia el backend, por una red de Docker compartida (`album-prod-net`). Resultado: **un solo origen**, sin problemas de CORS ni de cookies entre sitios. nginx no bufferea `/api` (lo necesita el tiempo real por SSE) y acepta bodies del tamaño de las subidas.
- **Health:**
  - `GET /api/health/live`: liveness puro, **no toca la base**, devuelve `uptimeSeconds`. Lo usan el `HEALTHCHECK` de Docker y el job de deploy.
  - `GET /api/health`: diagnóstico con la base (no se usa para el healthcheck).
  - En el frontend, `/version.json` con `builtAt` (segundos desde epoch). El deploy del frontend se confirma cuando `builtAt` es posterior al disparo del webhook.
- **Migraciones:** un servicio `migrator` corre `pnpm db:migrate` una vez por deploy, antes de que arranque el backend. Los seeds que pisan datos van detrás de `SEED=false` por defecto: en producción, nunca se activan (solo en local).
- **Fotos:** la carpeta de uploads es un **volumen con nombre** del stack. El respaldo de la base y de ese volumen es responsabilidad de operación (ver el runbook `docs/despliegue.md`).
- **Variables del servidor** (cargadas en cada stack de Portainer): `APP_ENV=prod`, `PUBLIC_BASE_URL` (los QR apuntan a la URL del frontend, puerto **10076**), `SESSION_SECRET`, las credenciales de PostgreSQL y del admin inicial, y los puertos publicados. El valor `pruebas` de `APP_ENV` sigue existiendo en el código (franja "Ambiente de pruebas") para el ensayo local del compose, pero no hay ambiente de pruebas en el servidor.

## Forma de trabajo: equipo backend + frontend
Cada fase la implementa un **equipo de agentes** (agent teams de Claude Code): el líder y dos compañeros, **backend** (dueño de `album-backend`, salvo `docs/`) y **frontend** (dueño de `album-frontend`). Trabajan **pantalla por pantalla**: el backend publica el contrato de los endpoints de la pantalla, el frontend lo acepta o pide cambios, los dos implementan en paralelo y el frontend lo integra contra la API real. El protocolo completo está en `docs/prompts/equipo-fullstack.md`.

## Principio rector
> **El participante hace una sola cosa, una sola vez, en menos de 20 segundos.** El sistema o el admin resuelven todo lo demás.

Sin contraseña para los participantes, sin app que descargar y sin pasos extra. Si se cae la señal no se pierde nada.

## Roles
- **Admin (con login):** es el **único rol de gestión** (no hay Operador). Hace todo: crea los eventos (y sus álbumes), carga la lista de participantes de cada evento y **pasa lista**, modera las fotos (las oculta, las vuelve a mostrar y las elimina), descarga el ZIP y la presentación, y en Sorteos crea los sorteos de un evento, carga el inventario de premios y los bloques, y **sortea los bloques** desde la tómbola.
- **Participante (registrado, sin contraseña):** se registra una vez en `/` solo con su identidad, que tiene que estar cargada por el Admin. Entra a un evento (URL o QR) **solo si su identidad está en la lista** que carga el Admin, y ahí ve su boleto. Sube fotos, ve la galería, descarga fotos de a una y ve la presentación. **No puede borrar fotos.** Entra en los sorteos de ese evento cuando el Admin lo marca **presente** al pasar lista.
- **Visitante (sin registrarse):** no ve nada de los eventos ni el listado de álbumes. Cualquier página de un evento lo lleva al registro de la raíz (`/`).

## Dominio
### Core
- **Persona (contacto):** una persona (empleado, invitado o proveedor). Tiene nombre e **identidad, única en todo el sistema**. La identidad es **texto libre, sin máscara** (decidido 2026-12-14): hay identidades con otros formatos, como `01-2507-2005-00044`. Acepta letras, dígitos y guiones, de 1 a 30 caracteres. Se guarda tal como se escribió, sin espacios al principio ni al final y en mayúsculas. La unicidad se compara **sin guiones ni espacios**, así `0801199704643` y `0801-1997-04643` siguen siendo la misma persona. No se pide correo. Además tiene la fecha de alta y su origen (registro, alta manual o importación). **Se guarda una sola vez y se reutiliza en todos los eventos**, pero no tiene pantalla propia: el Admin la ve a través de la lista de cada evento.
  - Si alguien se registra o se importa con una identidad que ya existe, se reutiliza la misma persona: no se duplica.
  - **El registro ya no crea personas (decidido 2026-12-14):** solo las crean la importación y el alta manual. Los contactos viejos con origen "registro" se conservan.
  - Si el nombre llega distinto, se conserva el existente (ver "Decisiones pendientes").
  - **No tiene estado global.** Lo que antes era "activo/desactivado" del contacto pasa a ser **por evento** (ver "Participante del evento"). Las columnas `status`, `deactivation_*` de `contacts` (feature 1, fase 5) se retiran en la feature 2, fase 2.
- **Usuario Admin:** usuario y contraseña (hash). No es una persona de los eventos. El primero se crea con las variables `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD`.
- **Evento:** nombre, descripción, fecha, identificador público para la URL (slug) y fecha de creación. Tiene una URL pública y un QR. Cada evento tiene su lista de participantes, su álbum de fotos y sus sorteos. **Se puede finalizar (decidido 2026-12-17):** el Admin finaliza el evento y ya no se suben fotos ni se editan descripciones; el álbum, la presentación, el boleto, el registro, la moderación y los sorteos siguen funcionando. Se puede **reabrir**.
- **Participante del evento (lista de asistencia):** une una persona con un evento. Una persona está a lo sumo una vez en la lista de cada evento.
  - **Boleto:** número consecutivo dentro del evento (#001, #002…), asignado cuando el Admin suma a la persona a la lista (por importación o alta manual). Es el mismo número que se ve en las bolas de la tómbola.
  - **Asistencia:** `invitado` (cargado por el Admin, todavía no llegó) o `presente` (con la fecha y hora en que el Admin lo marcó al pasar lista). El Admin puede desmarcar a un presente. **Solo sirve para el sorteo:** entrar al evento depende de estar en la lista, no de estar presente. El QR no marca presente (los valores `qr` de `present_by` y `added_via` quedan en la base sin uso).
  - **Excluido del sorteo:** el Admin puede excluir a alguien de los sorteos **de ese evento**, con un motivo, y volver a incluirlo. No afecta otros eventos.
  - **Ganador:** si ganó en algún sorteo del evento (lo escribe el sorteo de un bloque, feature de Sorteos). No vuelve a ganar en ese evento; en otros eventos sí puede.
  - **Elegible para los sorteos del evento:** presente, no excluido y sin premio en ese evento.
- **Sesión de dispositivo:** un token que se genera al registrarse en `/` y se guarda en el navegador. Es **del contacto, no de un evento**: con el mismo token entra a todos los eventos. Si el participante vuelve a escanear un QR, entra directo (si está en la lista de ese evento). Si el token se pierde, se vuelve a registrar en `/` con la misma identidad y recupera su contacto y sus boletos. **Sin registro en ese teléfono no se puede ver nada:** el listado de álbumes, y en los eventos el álbum, el boleto, la subida, la presentación y la foto de un QR, redirigen al registro (`/?redirect=...`) y, al registrarse, vuelven a la página que se quería abrir.

### Fotos
- **Foto:** pertenece a un evento y al participante del evento que la subió. Tiene su propia URL pública. **El QR de la foto no se muestra** (decidido 2026-12-14): en el detalle no hay botón QR; el QR que se usa es el del evento. Guarda en disco la imagen (ya achicada) y su **miniatura**, y en la BD sus rutas, el ancho y el alto, el **ID de subida** que manda el teléfono (para que un reintento no la duplique), una **descripción opcional** (la puede editar quien la subió), la fecha de creación y `hidden_at` (si está oculta). **Quien la subió se muestra en el detalle de la foto** ("Subida por Ana Pérez"), no en la grilla. Solo fotos: no hay videos.

### Sorteos
- **Sorteo:** pertenece a **un evento**. Nombre, descripción opcional, fecha y estado (`borrador`, `abierto` o `cerrado`). Un evento puede tener varios sorteos. Hasta el 2026-12-12 se llamaba **rifa**; en el código y la base sigue en inglés (`raffle`).
- **Premio (inventario):** pertenece a un sorteo. Tiene nombre, foto opcional, cantidad y **orden** dentro del inventario. Cada unidad de un premio es un **lugar** que se sortea por separado: "Audífonos ×8" son 8 lugares.
- **Bloque:** pertenece a un sorteo. Es un grupo ordenado de lugares (por ejemplo 10 de 50) que **se sortea completo de una sola vez**. Tiene su posición en la secuencia del sorteo y un estado (`pendiente` o `sorteado`). Un bloque sorteado queda bloqueado: no se le pueden mover premios ni cambiar de lugar. Cada bloque tiene un **modo** (decidido 2026-12-15): **Completo** (se sortea todo de una vez), **1 a 1** (de a un premio, con el rodillo) o **5 a 5** (de a cinco premios, con cinco filas de rodillos). Ver funcionalidad 15. **El modo define el juego de la tómbola** y no se elige aparte: Completo usa el bombo, 1 a 1 el rodillo y 5 a 5 los cinco rodillos. Los otros prototipos de `docs/design/juegos-5a5/` (cartas, nombres, ruleta y plinko) quedan como ideas.
- **Participantes del sorteo:** no hay una lista aparte: son los **participantes elegibles del evento** (presentes, no excluidos y sin premio en el evento) en el momento de sortear. La bola de la tómbola muestra su **número de boleto**.
- **Ganador:** el lugar (premio), el bloque, el participante del evento y la fecha y hora del sorteo. Un participante gana a lo sumo un premio por evento (restricción única en la base).

## Funcionalidades
### Core
1. **Participantes del evento (Admin, `/admin/participantes`):** la lista de asistencia de un evento. Se entra eligiendo el evento.
   - **Antes del evento, cargar a los invitados:** importar Excel o CSV (en segundo plano, con barra de avance por SSE; los encabezados `Nombre` e `Identidad` pueden estar en cualquiera de las primeras 20 filas, con filas vacías o títulos arriba, y las demás columnas se ignoran) o agregar a mano (nombre e identidad, en texto libre). Si la persona ya existe en el sistema, se suma a la lista del evento; solo se saltea si ya estaba en esa lista.
   - **Durante el evento, pasar lista:** buscar por nombre, identidad o boleto y marcar **Presente** (y desmarcar). Solo el Admin marca presentes: entrar con el QR no cuenta como asistencia.
   - Ver la lista con un resumen (invitados, presentes, excluidos y, con Sorteos, ganadores) y filtrar por Todos, Invitados, Presentes, Excluidos y Ganadores.
   - **Excluir del sorteo** a alguien de ese evento, con un motivo, y volver a incluirlo.
   - Editar el nombre o la identidad de una persona, y **quitarla de la lista** del evento (no se puede si ganó un premio en ese evento, para no perder el historial).
   - **Ganadores (con Sorteos):** en la lista, cada ganador muestra su premio, el sorteo y el bloque; y hay una vista de ganadores del evento.
2. **QR:** el backend genera el QR del evento, que se ve y se descarga para imprimir desde Admin > Eventos ("Ver QR"). El QR de cada foto ya no se muestra en el frontend (decidido 2026-12-14). **Un QR funciona mientras exista lo que apunta**, sin horario. Si ya no existe, la URL responde con un "ya no está disponible" claro.
3. **Tiempo real:** un canal que empuja cambios a los clientes conectados.
4. **Acceso del Admin:** login con usuario y contraseña. Todo lo de `/admin` y la tómbola piden la sesión del Admin. No hay otros roles de gestión.

### Fotos
5. **Inicio = formulario de registro en la raíz (`/`):** es la ruta principal del sitio, y también adonde redirige cualquier página de un evento si el teléfono no está registrado. Pide **solo la Identidad** (decidido 2026-12-14: ya no se pide el nombre; el nombre sale de la lista que cargó el Admin), y en el mismo formulario muestra el aviso de privacidad: *"Las fotos que compartas serán visibles para los asistentes de los eventos."* **Solo reutiliza** un contacto que ya existe (cargado por importación o alta manual en alguna lista): si la identidad no existe en el sistema, no se registra y muestra *"No encontramos tu identidad. Pedile al organizador que te agregue."* Genera el token del dispositivo y lleva al `redirect` (la página del evento que se quería abrir) o al listado de álbumes. Si el teléfono ya está registrado, `/` no muestra el formulario: muestra el listado.
   - **Entrada a un evento (`/evento/$slug`, la URL y el QR del evento):** sin registro en el teléfono, primero el formulario de `/` y después vuelve al evento. Con el teléfono registrado, valida que la identidad esté en la **lista del evento**: si está, entra al álbum; si no, muestra "No estás en la lista de este evento" (con "¿No sos vos? Cambiar de persona"). Quien no está en la lista igual queda registrado: si el Admin lo agrega después, al volver a escanear entra sin llenar nada. Entrar no marca presente ni suma a la lista. En todas las páginas del evento se ve un chip con el boleto (`Boleto #012`) que abre `/evento/$slug/boleto`.
6. **Listado de álbumes (`/`, con el teléfono registrado):** muestra **solo los eventos en cuya lista está la persona**, del más reciente al más viejo; al tocar uno, entra al evento. Sin eventos: "Todavía no estás en ningún evento".
7. **Vista de álbum (tiempo real):** fotos con **infinite scroll**, de la más reciente a la más vieja, sin otros filtros. La API las entrega paginadas, con cursor. Las fotos ocultas solo las ve el Admin.
   - **Tiempo real:** todos los que tienen el álbum abierto reciben al instante las fotos nuevas, las que se ocultan y las que se borran, sin recargar la página. Se ve un indicador **"En vivo"**.
   - **Foto nueva:** si la persona está arriba del todo, la foto aparece al principio de la grilla con una animación corta. Si bajó a ver fotos más viejas, la grilla **no se mueve**: aparece una píldora "↑ 3 fotos nuevas" y, al tocarla, sube y las muestra.
   - **Foto oculta o borrada:** desaparece de la grilla (y de la presentación) de todos al instante. Si alguien la tenía abierta en su detalle, ve "Esta foto ya no está disponible".
   - **Reconexión:** si se corta la conexión, el indicador cambia a "Reconectando…". Al volver, el cliente pide al servidor lo que cambió desde el último evento que recibió (con `Last-Event-ID` en SSE) y no se pierde ninguna foto.
   - El cursor de la paginación (scroll hacia abajo) y los eventos en tiempo real (fotos arriba) no se pisan: una foto nueva nunca se duplica ni cambia lo que ya se cargó hacia abajo.
8. **Subida de fotos (en segundo plano):**
   - Puede subir fotos **cualquier persona de la lista del evento** (presente o no), en cualquier momento mientras el evento exista.
   - **Botón Subir (decidido 2026-12-16):** elegir o sacar fotos **no las sube**. Quedan en la pantalla esperando, con su vista previa, la descripción opcional y Quitar, y se suben al tocar **Subir N fotos**. Se pueden seguir sumando fotos antes de tocarlo. Si la persona sale de la pantalla sin tocarlo, las fotos elegidas quedan guardadas y las vuelve a ver al entrar (mientras no recargue la página: los archivos no se guardan en el teléfono).
   - Se pueden elegir varias fotos a la vez, **sin límite** (decidido 2026-12-14: un participante no tiene tope de fotos, ni por vez ni en total). Se suben de a una; si el servidor frena por el límite de 60 subidas por minuto por teléfono, la cola espera y sigue sola.
   - **El navegador achica cada foto antes de subirla** (lado mayor de 2560 px, JPEG): sube rápido con datos móviles. El servidor la vuelve a codificar sin metadatos (sin la ubicación GPS) y genera la **miniatura** para la grilla. La descarga es esa imagen, no el original del teléfono.
   - **Solo fotos:** JPEG, PNG y WebP (las HEIC del iPhone llegan convertidas por el teléfono o por el navegador). Los videos y otros archivos se rechazan con un aviso claro.
   - **Cada foto se sube en su propio request**, con progreso individual. Si falla por la red, el frontend reintenta solo. El participante puede seguir navegando mientras tanto.
   - El endpoint tiene que aguantar reintentos sin duplicar fotos.
   - La descripción es opcional y no bloquea la subida.
   - Al terminar se muestra el aviso "3 fotos compartidas".
9. **Moderación (Admin):** oculta, vuelve a mostrar y elimina fotos.
   - **Los que más fotos subieron (decidido 2026-12-15):** en la moderación del evento, un recuadro con el **top 10** de participantes por fotos **visibles** (las ocultas no suman y las eliminadas no cuentan): posición, nombre, boleto, fotos visibles y, al lado, cuántas tiene ocultas si tiene alguna. Empates: primero quien llegó antes a esa cantidad (su última foto visible es más vieja). Solo lo ve el Admin y se actualiza con los cambios en tiempo real de la moderación.
10. **Descarga:** participantes y visitantes descargan de a una foto. El Admin descarga todas las fotos visibles del álbum en un ZIP.
11. **Presentación:** la API entrega las fotos visibles, ordenadas, para el slideshow. La abren **el Admin** (desde el panel, con su sesión: la computadora que proyecta no necesita estar registrada) **y los participantes de la lista** (desde el álbum).

### Sorteos
12. **Crear el sorteo (Admin):** dentro de un evento: nombre, fecha e **inventario de premios** (nombre, foto, cantidad), reordenable.
    - **Importar los premios (decidido 2026-12-15):** la carga inicial de un sorteo **sin premios** se hace desde un Excel (`.xlsx`) donde **cada hoja es un bloque**, en el orden de las hojas, con las columnas **Cantidad** y **Descripción** (los encabezados pueden estar en cualquiera de las primeras 20 filas; las demás columnas se ignoran). El import crea el inventario y los bloques de una vez: cada Descripción es un premio (la misma descripción en varias hojas es el mismo premio y se suman las cantidades; el orden del inventario es el de la primera aparición), y cada hoja, un bloque pendiente en modo **Completo** con esas unidades. Si alguna fila tiene error, no se importa nada y se listan los errores con hoja y fila; las hojas sin datos se saltean con un aviso. Con premios ya cargados no se puede importar. Después, el administrador de bloques sirve para **reconfigurar** los bloques (modo de cada uno, Agregar premios, mover, dividir en cascada). La foto de cada premio se agrega después en el inventario.
13. **Participantes del sorteo:** no se arma una lista: entran los elegibles del evento (presentes, no excluidos y sin premio en el evento). La pantalla muestra cuántos son en cada momento.
14. **Administrar bloques (Admin):**
    - **Dividir automáticamente, en cascada (decidido 2026-12-15):** el Admin arma **escalones** en orden, cada uno con un tamaño y un modo (por ejemplo `10 · Completo` → `5 · 5 a 5`), y elige el modo de los **sobrantes**. El sistema toma todos los lugares **que todavía no se sortearon**, en el orden del inventario, y llena el primer escalón con todos los bloques completos que alcancen, después el segundo, y así; lo que queda forma un último bloque con el modo de los sobrantes. Ejemplo: 57 premios con `10 · Completo`, `5 · 5 a 5` y sobrantes `1 a 1` → 5 bloques de 10, 1 de 5 y 1 de 2. Los escalones se agregan, se quitan y se cambian (sirve también para armar bloques 1 a 1 de cualquier tamaño). Por defecto, un escalón `10 · Completo` y sobrantes `Completo` (lo de antes). Los bloques con ganadores no se tocan.
    - Mover lugares entre bloques arrastrándolos, crear bloques vacíos, eliminar bloques pendientes (sus premios vuelven a "Sin asignar") y reordenar la secuencia de bloques.
    - **Agregar premios a un bloque (decidido 2026-12-14):** cada bloque pendiente tiene el botón **Agregar premios**, que abre la lista de los premios con unidades sin asignar (en el orden del inventario) y deja elegir cuántas de cada uno. Se agregan todas juntas. No tiene tope: sirve para sumar un premio rechazado a un bloque que ya tiene 10 (primero se sube la cantidad del premio en el inventario). Es la forma principal; arrastrar y "Mover a…" siguen.
    - **Quitar un premio de un bloque** (✕ en el premio): vuelve a "Sin asignar".
    - **Eliminar un premio del inventario** (✕ en "Sin asignar"): baja en 1 la cantidad total de ese premio, previa confirmación.
    - No se puede cambiar nada de un bloque sorteado.
    - Resumen: total de premios, bloques, bloques sorteados, premios sin asignar y participantes elegibles. Avisa si un bloque tiene más premios que participantes elegibles.
15. **Sortear un bloque (Admin):**
    - El Admin elige el bloque (por defecto el siguiente pendiente) y presiona **SORTEAR BLOQUE**.
    - El **backend**, en **una sola transacción**, elige al azar (con `crypto.randomInt`, nunca en el frontend) **N participantes elegibles distintos** (N = lugares del bloque), le asigna a cada uno un lugar del bloque (queda como **ganador en ese evento**, así sale de los sorteos siguientes del evento) y marca el bloque como `sorteado`. El resultado completo se guarda **antes** de que empiece la animación.
    - Si hay menos participantes elegibles que lugares en el bloque, el sorteo no se ejecuta y avisa.
    - Un bloque se sortea una sola vez. Dos clicks seguidos o dos pantallas abiertas no pueden sortear el mismo bloque dos veces (bloqueo de fila o una condición de estado en el `UPDATE`).
    - **Bloque 1 a 1 (decidido 2026-12-13):** el bloque tiene un switch **"Sorteo 1 a 1"**, que se cambia mientras el bloque no tiene ganadores. Cada "Sortear" saca **un solo ganador** para el **siguiente premio del bloque, en el orden en que se ven** (el del inventario: el Admin pone el premio mayor al final con ▲▼). Cada tirada es su propia transacción con `crypto.randomInt` entre los elegibles de ese momento (hace falta al menos uno). Con el primer ganador el bloque queda bloqueado (no se mueven lugares ni se cambia el switch) y pasa a `sorteado` con el último. En la tómbola, un bloque 1 a 1 usa el **rodillo de dígitos** (tipo tragamonedas: un rodillo por dígito del boleto, que frenan de izquierda a derecha) y al frenar revela nombre y premio con confeti.
    - **Bloque 5 a 5 (decidido 2026-12-15):** el modo del bloque se elige entre Completo, 1 a 1 y 5 a 5 (reemplaza al switch "Sorteo 1 a 1"), mientras el bloque no tiene ganadores. Cada "Sortear" saca **5 ganadores** para los **5 premios siguientes del bloque**, en el orden del inventario, y **reparte esos 5 premios al azar** entre los 5 ganadores (todo con `crypto.randomInt`, en una transacción por tirada). Si el bloque no es múltiplo de 5, **la última tirada es más corta** (12 premios = 5, 5 y 2). Cada tirada necesita tantos elegibles como premios saca. El bloqueo y el paso a `sorteado` con la última tirada funcionan como en el 1 a 1. En la tómbola usa **cinco filas de rodillos de dígitos** (una por ganador) que giran juntas y frenan de arriba a abajo; cada fila, al frenar, muestra el nombre y el premio con confeti. **Los premios no se muestran antes:** aparecen recién con cada ganador. Prototipo: `docs/design/juegos-5a5/rodillos.html`.
    - **Sin volver a sortear (decidido 2026-12-16):** se retira "Volver a sortear el bloque" (la tómbola, el panel y `POST /api/bloques/:id/anular`). **Un bloque sorteado queda firme**: sus ganadores no se borran ni se vuelven a sortear.
16. **Tómbola (pantalla para proyectar, `/tombola/$sorteoId`):** pantalla completa (1920×1080, se adapta a 1280×720) con la marca UNO:
    - **Los premios no se ven antes de sortear (decidido 2026-12-16), en ningún modo:** el bloque pendiente muestra su modo y cuántos premios tiene, nunca cuáles. Cada premio aparece recién con su ganador (en la revelación, al frenar el rodillo o al frenar cada fila del 5 a 5). En un 1 a 1 se ve `Premio 3 de 10`, sin el nombre ni la foto. Los bloques ya sorteados sí muestran sus premios y ganadores.
    - **Los bloques se sortean en orden (decidido 2026-12-16):** solo se puede sortear el **bloque en turno**: el primer bloque pendiente con premios, según el orden del sorteo (uno 1 a 1 o 5 a 5 a medias sigue en turno hasta terminar). Los bloques sin premios se saltean. El backend lo exige: sortear otro bloque responde 409. En la tómbola **no se puede adelantar**: `↓` llega como mucho al bloque en turno, y `↑` vuelve solo a los bloques ya sorteados, para ver sus ganadores. Los bloques pendientes que vienen después no se ven hasta que les toca.
    - **Aviso del bloque en turno (decidido 2026-12-16):** antes de la primera tirada de cada bloque hay una pausa: un aviso dentro del escenario, `Bloque N en turno`, con el juego y la cantidad de premios (sin decir cuáles). Aparece solo cuando la tómbola pasa al siguiente bloque después de terminar uno, y también al tocar SORTEAR en el bloque en turno si todavía no se anunció (el primero de la noche o después de recargar). `Sortear Bloque N` (o `Espacio`/`Enter`) empieza la tirada; `Todavía no` (o `Esc`) lo cierra y deja el bloque anunciado. Las tiradas siguientes de un 1 a 1 o un 5 a 5 no lo muestran.
    - **Sin columna de bloques (decidido 2026-12-14):** al centro, el bloque actual con el modo y la cantidad de premios, la **tómbola** y el botón **SORTEAR BLOQUE**. Después de sortear pasa solo al bloque en turno; con `↑`/`↓` se miran los bloques ya sorteados. A la derecha, la lista de ganadores del bloque, **solo cuando hay ganadores revelados**: mientras no los hay, no se muestra y la tómbola ocupa el ancho completo.
    - **Animación de tómbola:** el bombo gira unos 4 segundos y después salen **las N bolas una tras otra** (número del participante). Cada bola que sale agrega su ganador a la lista de la derecha. El bloque completo tarda unos 12 segundos.
    - **Lista de ganadores (decidido 2026-12-13):** muestra solo el **nombre y el premio**, sin el número de boleto, y **solo de los ganadores ya revelados** en el diálogo (en un bloque 1 a 1, cuando el rodillo termina). Mientras gira el bombo la lista del bloque queda vacía. Las bolas y el rodillo sí muestran el número.
    - **Revelación 1 a 1:** al terminar la tómbola se abre la pantalla de ganadores y se revelan **de a uno**:
      - En grande, la bola con el número, el nombre y el premio, con una animación de entrada y confeti.
      - Al costado, la lista del bloque se va completando: los revelados con su nombre, el actual resaltado y los que faltan con "?".
      - Se ve un contador "3 de 10".
      - `Espacio` o `→` revelan el siguiente y `←` vuelve al anterior. Después del último, `Espacio` cierra la pantalla.
    - La revelación es solo de presentación: todos los ganadores del bloque ya están guardados desde que se presionó SORTEAR.
    - Se maneja con teclado o con un control de presentaciones: `Espacio` sortea o avanza en la revelación, y `↑`/`↓` cambian de bloque.
17. **Resultados:** los ganadores del sorteo por bloque, con su premio y la hora del sorteo, más el inventario sin sortear.

## Criterios de aceptación de UX ("prueba de fuego")
1. Alguien de 60 años, con un teléfono viejo y poca señal, se registra y sube fotos sin pedir ayuda.
2. Si se cae internet 2 minutos no se pierde nada: las fotos se reintentan solas y el registro queda guardado en el teléfono.
3. Una foto subida aparece en los teléfonos que tienen el álbum abierto en menos de 2 segundos, sin recargar.
4. (Sorteos) Una misma persona nunca gana dos veces en el mismo evento, solo ganan presentes, un bloque nunca se sortea dos veces y nunca se asignan más premios que los del inventario.
5. (Sorteos) El Admin sortea un bloque de 10 premios con una sola tecla, y la animación completa dura menos de 15 segundos.

## Decisiones pendientes (a definir en cada feature)
_Decididas para la feature 3 (2026-12-10):_
- **Acceso y HTTPS:** los asistentes entran **también con datos móviles**. El sitio se publica en internet con dominio y HTTPS: **TI pone el dominio y el proxy con certificado**, que reenvía al puerto del frontend. La app se adapta en la feature 3, fase 5 (`X-Forwarded-Proto`, cookies `Secure`, `PUBLIC_BASE_URL`, SSE a través de los proxies).
- **Tiempo real:** **SSE** (los clientes solo reciben; las acciones van por REST; reconexión con `Last-Event-ID`). nginx y el proxy de TI no tienen que cortar ni bufferizar las conexiones largas.
- **Subidas idempotentes:** el frontend manda un ID por archivo (UUID); un reintento con el mismo ID devuelve la foto ya guardada.
- **Límites de subida:** solo fotos (JPEG, PNG, WebP), 15 MB por archivo como tope del servidor (el navegador ya las achica), sin tope de fotos por vez ni por participante (solo el límite de 60 subidas por minuto por teléfono, que la cola respeta sola).

_Decididas para la feature 4 (2026-12-11):_
- **Premios dentro del bloque:** el sorteo elige al azar los N ganadores **y reparte al azar los premios del bloque entre ellos** (todo con `crypto.randomInt`, en la misma transacción). El orden del bloque no decide quién gana qué; la tómbola muestra las bolas en el orden de salida, cada una con el premio que le tocó.
- **Ganador que no se presenta:** no se registra nada; el premio queda asignado y el Admin lo resuelve fuera del sistema. Por eso se pasa lista antes de sortear.
- **Control de la tómbola:** desde la misma computadora que proyecta (teclado o control de presentaciones). Sin control remoto ni tiempo real.
- **Estados del sorteo:** `borrador` (se arma; no se sortea), `abierto` (se puede sortear) y `cerrado` (ya no se sortea; solo resultados). Los cambia el Admin; uno cerrado se puede volver a abrir.

_Siguen pendientes:_
- **Nombre distinto para una identidad existente:** ¿se conserva el nombre guardado o se actualiza con el último?

## Convenciones
- API REST con respuestas JSON. **Todas las respuestas usan las clases `ApiResponse` y `ApiError`** de `src/shared/http/api-response.ts` (el código fuente es fijo, ver la especificación de la feature 1, fase 1):
  - **Éxito:** `{ statusCode, title, message, success: true, data, warnings? }`. `data` es `null` si no hay nada que devolver. `warnings` aparece solo cuando hay avisos que no impiden la operación (por ejemplo, las filas salteadas al importar contactos).
  - **Error:** `{ statusCode, title, message, success: false, data }`, que es lo que devuelve `ApiError.getResponse()`. En los errores de validación, `data` trae la lista de campos con problemas: `[{ path, message }]`.
  - `title` es un título corto para mostrar en la UI ("Datos inválidos", "No encontrado") y `message` explica qué pasó y qué hacer, **en español**.
  - El `statusCode` del cuerpo coincide siempre con el status HTTP.
  - El `requestId` no va en el cuerpo: viaja en el header `x-request-id`.
  - En el frontend, TanStack Query lee `data` en los éxitos y muestra `title` y `message` en los errores (con Sonner o junto al campo, según el caso).
- Código organizado por módulos (`core`, `photos`, `raffles`). Un módulo no importa nada de otro módulo que no sea Core.
- La configuración se lee de variables de entorno (`.env`): puerto, conexión a la BD, carpeta de uploads, secreto de sesión, credenciales iniciales del admin y URL base pública. El `.env` no se commitea.
- Cada feature se documenta en `docs/features/[nombre-feature].md`.

## Features implementadas
_Ninguna documentada todavía. La feature 1 tiene las fases 1 a 4 en producción y la 5 en `dev`: ver `docs/roadmap.md`._
