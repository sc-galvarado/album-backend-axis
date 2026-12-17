# Contratos de la API

Todas las respuestas de la API siguen la convención `ApiResponse` / `ApiError` descrita en `docs/project-context.md` (sección "Convenciones"): los éxitos son `{ statusCode, title, message, success: true, data, warnings? }` y los errores son `{ statusCode, title, message, success: false, data }` (lo que devuelve `ApiError.getResponse()`). El `statusCode` del cuerpo coincide siempre con el status HTTP y el `requestId` viaja en el header `x-request-id` (si el request lo trae, se devuelve el mismo; si no, lo genera el servidor). Este documento no repite esa convención: cada endpoint describe solo su `data`, sus status y sus errores.

**Errores comunes a toda la API** (valen para cualquier endpoint, también los de fases siguientes):

| Status | `title` | Cuándo | `data` |
|---|---|---|---|
| 400 | `Solicitud inválida` | El body no es un JSON válido. | `null` |
| 400 | `Datos inválidos` | Falla la validación zod de params, query o body. | `[{ path, message }]`, un elemento por campo (`path` con puntos: `"campo.sub"`; `""` si el problema es del objeto entero). |
| 404 | `No encontrado` | La ruta no existe. El `message` nombra el método y la ruta. | `null` |
| 413 | `Solicitud demasiado grande` | El body JSON supera 1 MB. | `null` |
| 500 | `Error interno` | Error inesperado. El mensaje es genérico; nunca trae stack ni detalles internos. | `null` |

Ejemplo de ruta inexistente (`GET /api/no-existe`), que sirve de referencia de la forma de `ApiError`:

```http
HTTP/1.1 404 Not Found
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "message": "No existe la ruta GET /api/no-existe.",
  "data": null,
  "title": "No encontrado",
  "success": false,
  "statusCode": 404
}
```

Ejemplo de error inesperado:

```json
{
  "message": "Ocurrió un error inesperado. Intenta de nuevo en unos minutos.",
  "data": null,
  "title": "Error interno",
  "success": false,
  "statusCode": 500
}
```

Ejemplo de error de validación (ilustrativo: en la fase 1 ningún endpoint recibe datos):

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "nombre", "message": "Requerido" },
    { "path": "contacto.correo", "message": "Correo inválido" }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

---

## Fase 1: health

Pantalla: ninguna propia. El frontend la usa para verificar la conexión con la API (por ejemplo, un indicador de estado o la verificación de integración). Módulo: `core` (`src/modules/core/routes.ts`).

Esquemas zod de `data` (copiados textual de `src/modules/core/validators.ts`). Ninguno de los dos endpoints recibe params, query ni body.

```ts
import { z } from 'zod';

/** `data` de GET /api/health/live */
export const healthLiveDataSchema = z.object({
    status: z.literal('live'),
    uptimeSeconds: z.number().int().nonnegative()
});
export type HealthLiveData = z.infer<typeof healthLiveDataSchema>;

/** Ambiente en el que corre el backend (`APP_ENV`). Desde la fase 2. */
export const appEnvSchema = z.enum(['local', 'pruebas', 'prod']);
export type AppEnv = z.infer<typeof appEnvSchema>;

/** `data` de GET /api/health (200 con la base arriba, 503 con la base caída) */
export const healthDataSchema = z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), db: z.literal('ok'), appEnv: appEnvSchema }),
    z.object({ status: z.literal('degraded'), db: z.literal('down'), appEnv: appEnvSchema })
]);
export type HealthData = z.infer<typeof healthDataSchema>;
```

### `GET /api/health/live`

- **Acceso:** público, sin autenticación.
- **Qué hace:** liveness puro. **No toca la base ni ningún servicio externo**, así que responde 200 aun con la base caída. Lo usan el `HEALTHCHECK` de Docker y el deploy, que buscan el texto `"uptimeSeconds":<entero>` en el JSON.
- **Params / query / body:** ninguno.
- **Éxito:** `200`, `data: { status: "live", uptimeSeconds }`, donde `uptimeSeconds` es un entero (segundos desde que arrancó el proceso, `Math.round(process.uptime())`).

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 200,
  "title": "Servicio activo",
  "message": "El servicio está en funcionamiento.",
  "success": true,
  "data": { "status": "live", "uptimeSeconds": 42 }
}
```

- **Errores:** solo los comunes (en la práctica, ninguno).
- **Tiempo real:** no emite eventos.

### `GET /api/health`

- **Acceso:** público, sin autenticación.
- **Qué hace:** diagnóstico con la base: ejecuta `SELECT 1` contra PostgreSQL. No se usa para el healthcheck de Docker.
- **Params / query / body:** ninguno.
- **Éxito (base arriba):** `200`, `data: { status: "ok", db: "ok", appEnv }`. `appEnv` (agregado en la fase 2) es el `APP_ENV` del backend: `local`, `pruebas` o `prod`.

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 200,
  "title": "Servicio operativo",
  "message": "El servicio y la base de datos responden correctamente.",
  "success": true,
  "data": { "status": "ok", "db": "ok", "appEnv": "local" }
}
```

- **Base caída:** `503` con `success: false` y `data: { status: "degraded", db: "down", appEnv }`. Es un **estado informado** (un `ApiResponse` con `success: false`), no un error lanzado: a diferencia de los `ApiError`, aquí `data` **no** es `null` sino el estado. El cliente HTTP del frontend, como todo `success: false`, lo convierte en `ApiClientError`; el `data` del error trae `{ status: "degraded", db: "down", appEnv }`.

```http
HTTP/1.1 503 Service Unavailable
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 503,
  "title": "Servicio degradado",
  "message": "La base de datos no responde. Algunas funciones no están disponibles.",
  "success": false,
  "data": { "status": "degraded", "db": "down", "appEnv": "local" }
}
```

- **Errores:** además del 503 de arriba, solo los comunes.
- **Tiempo real:** no emite eventos.

**Probar a mano** (backend en `localhost:3000`):

```bash
curl -i http://localhost:3000/api/health/live
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/api/no-existe
```

---

## Fase 2: despliegue

Pantalla: ninguna. En esta fase el "contrato" son los acuerdos entre los dos contenedores de un mismo ambiente: el del backend (stack `album-backend-<APP_ENV>`) y el nginx del frontend (stack `album-frontend-<APP_ENV>`). Los dos stacks usan su propio `compose.deploy.yaml` y el mismo valor de `APP_ENV`.

### Ambientes (`APP_ENV`)

| Valor | Dónde | Desde |
|---|---|---|
| `local` | Desarrollo (`pnpm dev`). Es el valor por defecto si la variable no está. | cualquiera |
| `pruebas` | Solo el ensayo local de los `compose.deploy.yaml` (no hay ambiente de pruebas en el servidor). | local |
| `prod` | Stacks `album-backend-prod` y `album-frontend-prod`. | `main` |

Ningún otro valor es válido: el backend no arranca con otro (`APP_ENV: Tiene que ser local, pruebas o prod` en el log) y los dos `compose.deploy.yaml` no levantan si falta.

### Red compartida

- Nombre: **`album-${APP_ENV}-net`** → `album-pruebas-net` y `album-prod-net`. Driver `bridge`.
- **La crea el stack del backend** (red `app-net` con `name: album-${APP_ENV}-net`). El stack del frontend la declara `external: true` con el mismo nombre. Por eso el stack del backend de un ambiente se levanta **antes** que el del frontend.
- En esa red, el backend es **`backend:3000`** (nombre del servicio de compose y puerto interno; HTTP, sin TLS). El upstream por defecto del nginx es `http://backend:3000`.
- `postgres` y `migrator` también están en esa red, pero el frontend no les habla. PostgreSQL no publica puerto en el host.
- El backend no publica puerto en el host (Axis): el health del deploy (runner) y el nginx del frontend lo alcanzan por la red interna (`backend:3000`). Los usuarios entran siempre por el frontend.

### Proxy de `/api` (nginx → backend)

| Acuerdo | Valor |
|---|---|
| Rutas | `location /api/` → `http://backend:3000` **sin reescribir el path** (el backend sirve todo bajo `/api`: `/api/health/live` llega como `/api/health/live`). |
| Resolución | `resolver 127.0.0.11` y upstream en una variable: nginx arranca aunque el backend todavía no exista y lo encuentra cuando aparece. Mientras no está, `/api/*` responde 502 de nginx (no es un `ApiResponse`). |
| Headers que reenvía nginx | `Host` (`$host`), `X-Forwarded-For` (`$proxy_add_x_forwarded_for`), `X-Forwarded-Proto` (`$scheme`), `X-Request-Id` (el que trae el cliente; si no trae, `$request_id` de nginx). |
| `X-Request-Id` | El backend acepta un id entrante que cumpla `^[\w.:-]{1,128}$` (el `$request_id` de nginx, 32 hex, cumple), lo usa en sus logs y lo devuelve en el header `x-request-id` de la respuesta. Si no es válido, genera un UUID. |
| `TRUST_PROXY` | El backend corre con `TRUST_PROXY=1` (un salto: el nginx). Así `req.ip` y `req.protocol` salen de `X-Forwarded-For` / `X-Forwarded-Proto`. |
| Límite de body | nginx: `client_max_body_size 25m`. El backend: JSON hasta 1 MB (413 `Solicitud demasiado grande` del backend) y, cuando exista la subida de fotos, un límite por request **menor o igual a 25 MB**. Si alguna vez el backend necesita más, se cambia primero el nginx (`CAMBIO DE CONTRATO despliegue`). Un body de más de 25 MB lo corta nginx con su propio 413 (no es un `ApiResponse`). |
| Buffering y timeouts | `/api/` **sin buffering** (`proxy_buffering off`, `proxy_request_buffering off`), `proxy_http_version 1.1` con `Connection ""`, y `proxy_read_timeout` / `proxy_send_timeout` de **3600 s** (conexiones SSE de hasta 1 hora). |
| SSE | Cuando se implemente el tiempo real, el backend manda `X-Accel-Buffering: no` en cada respuesta SSE (y `Cache-Control: no-cache`). |

### Health

- `GET /api/health/live`: lo usan el `HEALTHCHECK` del contenedor del backend (`http://localhost:3000/api/health/live`), el deploy del backend (`HEALTH_URL` del repo backend, contra el puerto publicado) y el deploy del frontend (el origen de su `HEALTH_URL` + `/api/health/live`, a través de nginx). No toca la base. Sin cambios respecto de la fase 1.
- `GET /api/health`: desde esta fase `data` incluye **`appEnv`** (el `APP_ENV` del backend). Ver "Fase 1: health". Es un campo agregado: no cambia ni quita los existentes.

### Mismo origen

En pruebas y producción el navegador habla solo con el nginx del frontend (`/api` es relativo), así que no hay CORS ni cookies entre sitios. Igual, el backend exige `CORS_ORIGINS` (la URL pública del frontend de ese ambiente) y `PUBLIC_BASE_URL` (la misma URL: a donde apuntan los QR).

---

## Fase 3: autenticación

Pantalla: **`/admin/login`** (login del Admin), más la protección de todo `/admin/*` y `/sorteo/*`, "Cerrar sesión" y el modal "Sesión expirada". Módulo: `core` (`src/modules/core/auth-routes.ts`).

Hay un solo rol de gestión: **Admin**. No hay roles ni permisos por pantalla: con sesión de Admin se puede todo lo de gestión.

### La sesión: cookie `album_admin`

El frontend **nunca ve ni manda el token**: lo pone y lo lee el navegador. Para saber si hay sesión, pregunta `GET /api/auth/me`. Axios tiene que ir con `withCredentials: true` (mismo origen: proxy de Vite en desarrollo, nginx en producción).

| Atributo | Valor |
|---|---|
| Nombre | `album_admin` |
| Valor | `base64url(JSON{ sub, username, exp })` + `.` + firma HMAC-SHA256 con `SESSION_SECRET` (base64url). Es opaco para el frontend. |
| `HttpOnly` | Sí (JavaScript no la puede leer). |
| `SameSite` | `Lax` |
| `Path` | `/api` |
| `Max-Age` | `43200` (**12 horas**). El vencimiento también va firmado dentro del valor (`exp`): el servidor no confía solo en el `Max-Age`. |
| `Secure` | **Solo si el request llegó por HTTPS** (`req.secure`: con `TRUST_PROXY=1`, cuando nginx manda `X-Forwarded-Proto: https`). Hoy producción es HTTP, así que la cookie sale **sin** `Secure`; cuando haya HTTPS se vuelve `Secure` sola. |

- La sesión **no se renueva**: dura 12 horas desde el login. Al vencer, cualquier ruta de gestión responde `401` `Sesión expirada` y hay que volver a entrar.
- No hay tabla de sesiones: "Cerrar sesión" borra la cookie del navegador, pero una cookie ya emitida no se puede revocar desde el servidor (para invalidarlas todas se cambia `SESSION_SECRET`).

Esquemas zod (copiados textual de `src/modules/core/validators.ts`):

```ts
import { z } from 'zod';

/**
 * Usuario del Admin, normalizado como se guarda en `admin_users.username`:
 * sin espacios en los extremos y en minúsculas (" Admin " entra como "admin").
 */
export const usernameSchema = z
    .string({ message: 'Escribí tu usuario' })
    .trim()
    .toLowerCase()
    .min(1, { message: 'Escribí tu usuario' });

/** Body de POST /api/auth/login */
export const loginBodySchema = z.object(
    {
        username: usernameSchema,
        // La contraseña no se recorta ni se normaliza: se compara tal cual.
        password: z.string({ message: 'Escribí tu contraseña' }).min(1, { message: 'Escribí tu contraseña' })
    },
    { message: 'Enviá el usuario y la contraseña' }
);
export type LoginBody = z.infer<typeof loginBodySchema>;

/** El Admin con sesión. */
export const sessionAdminSchema = z.object({
    id: z.uuid(),
    username: z.string()
});
export type SessionAdmin = z.infer<typeof sessionAdminSchema>;

/** `data` de POST /api/auth/login y de GET /api/auth/me */
export const authSessionDataSchema = z.object({
    admin: sessionAdminSchema,
    /** Cuándo vence la sesión (ISO 8601 en UTC): 12 horas después del login. */
    expiresAt: z.iso.datetime()
});
export type AuthSessionData = z.infer<typeof authSessionDataSchema>;
```

### `POST /api/auth/login`

- **Acceso:** público.
- **Qué hace:** verifica usuario y contraseña. Si son correctos, pone la cookie `album_admin`, actualiza el último acceso del Admin y devuelve el Admin y el vencimiento de la sesión. Si ya había una sesión, la reemplaza.
- **Body:** `loginBodySchema`. El `username` se normaliza (`trim` + minúsculas) antes de buscarlo: `" ADMIN "` entra igual que `"admin"`. La contraseña se compara tal cual.
- **Éxito:** `200`, `data: AuthSessionData`, con el header `Set-Cookie`.

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
Set-Cookie: album_admin=eyJzdWIiOi...Q.Zk3x...; Max-Age=43200; Path=/api; Expires=Tue, 08 Dec 2026 22:30:00 GMT; HttpOnly; SameSite=Lax
```
```json
{
  "statusCode": 200,
  "title": "Sesión iniciada",
  "message": "Ingresaste correctamente.",
  "success": true,
  "data": {
    "admin": { "id": "0b8f6a52-3c1e-4d7a-9f2b-6e5d4c3b2a10", "username": "admin" },
    "expiresAt": "2026-12-08T22:30:00.000Z"
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Falta el usuario o la contraseña, vienen vacíos (el usuario, después del `trim`) o no son texto. | `[{ path, message }]` con `path` = `"username"` y/o `"password"`. Si el body no es un objeto (o no hay body): un solo elemento con `path: ""`. |
| 401 | `Credenciales incorrectas` | `El usuario o la contraseña no son correctos.` | El usuario no existe **o** la contraseña no coincide. Es el mismo error para los dos casos (y tarda lo mismo): no revela si el usuario existe. | `null` |
| 429 | `Demasiados intentos` | `Esperá un minuto y volvé a probar.` | Se pasó el límite de intentos fallidos (ver abajo). | `null` |

  Más los comunes (400 `Solicitud inválida` por JSON roto, 413, 500).

- **Límite de intentos:** **5 intentos fallidos por minuto por IP** (la IP es `req.ip`, que detrás de nginx sale de `X-Forwarded-For`). Cuenta como fallido cualquier respuesta `4xx` (401 y también 400); un login correcto **no cuenta**. Ventana fija de 60 s desde el primer intento contado: el 6.º intento dentro de la ventana (aunque traiga la clave correcta) responde `429` hasta que la ventana termina. La respuesta `429` trae el header `Retry-After` (segundos que faltan). El contador vive en la memoria del proceso: se reinicia si se reinicia el backend.

Ejemplo de `400` (los dos campos vacíos):

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "username", "message": "Escribí tu usuario" },
    { "path": "password", "message": "Escribí tu contraseña" }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `400` sin body:

```json
{
  "message": "Revisa los campos marcados.",
  "data": [{ "path": "", "message": "Enviá el usuario y la contraseña" }],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `401`:

```json
{
  "message": "El usuario o la contraseña no son correctos.",
  "data": null,
  "title": "Credenciales incorrectas",
  "success": false,
  "statusCode": 401
}
```

Ejemplo de `429`:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 42
```
```json
{
  "message": "Esperá un minuto y volvé a probar.",
  "data": null,
  "title": "Demasiados intentos",
  "success": false,
  "statusCode": 429
}
```

- **Tiempo real:** no emite eventos.

### `POST /api/auth/logout`

- **Acceso:** público (funciona con o sin sesión).
- **Qué hace:** borra la cookie: la devuelve vacía con los mismos atributos y `Max-Age=0`. Responde `200` **siempre**, haya sesión o no (también con una cookie vencida o inválida).
- **Body:** ninguno.
- **Éxito:** `200`, `data: null`.

```http
HTTP/1.1 200 OK
Set-Cookie: album_admin=; Max-Age=0; Path=/api; Expires=Tue, 08 Dec 2026 10:30:00 GMT; HttpOnly; SameSite=Lax
```
```json
{
  "statusCode": 200,
  "title": "Sesión cerrada",
  "message": "Cerraste sesión.",
  "success": true,
  "data": null
}
```

- **Errores:** solo los comunes (en la práctica, ninguno).
- **Tiempo real:** no emite eventos.

### `GET /api/auth/me`

- **Acceso:** Admin (cookie `album_admin`).
- **Qué hace:** dice si hay sesión y de quién. Verifica la firma y el vencimiento de la cookie **y además que el Admin siga existiendo** en la base. Es el endpoint que usa el frontend al cargar (guards de `/admin/*` y `/sorteo/*`, y `/admin/login` para saltarse el formulario si ya hay sesión). No renueva la sesión.
- **Params / query / body:** ninguno.
- **Éxito:** `200`, `data: AuthSessionData` (el `expiresAt` es el de la cookie, el mismo que devolvió el login).

```json
{
  "statusCode": 200,
  "title": "Sesión activa",
  "message": "Tenés una sesión iniciada.",
  "success": true,
  "data": {
    "admin": { "id": "0b8f6a52-3c1e-4d7a-9f2b-6e5d4c3b2a10", "username": "admin" },
    "expiresAt": "2026-12-08T22:30:00.000Z"
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Sesión no iniciada` | `Iniciá sesión para continuar.` | No hay cookie, la firma no es válida, el valor está roto, la sesión venció o el Admin ya no existe. | `null` |

```json
{
  "message": "Iniciá sesión para continuar.",
  "data": null,
  "title": "Sesión no iniciada",
  "success": false,
  "statusCode": 401
}
```

  El frontend no muestra el modal "Sesión expirada" por este 401: es la forma normal de saber que no hay sesión.

- **Tiempo real:** no emite eventos.

### Rutas de gestión: `requireAdmin`

Todas las rutas de gestión de las fases siguientes (lo que usan `/admin/*` y `/sorteo/*`) pasan por el middleware `requireAdmin` (exportado por `src/modules/core/index.ts`; es la única forma en que los otros módulos lo usan). En el contrato de cada endpoint de gestión dice **"Acceso: Admin (cookie `album_admin`, `requireAdmin`)"** y vale esto:

- Verifica solo la cookie (firma y vencimiento), **sin consultar la base** en cada request. Si es válida, el handler recibe el Admin en `req.admin = { id, username }`.
- Si no hay cookie, la firma no es válida, el valor está roto o la sesión venció: **`401`**, sin llegar al handler:

```json
{
  "message": "Tu sesión terminó. Iniciá sesión nuevamente.",
  "data": null,
  "title": "Sesión expirada",
  "success": false,
  "statusCode": 401
}
```

- El frontend, ante un `401` de cualquier endpoint de gestión (todos salvo `/auth/login` y `/auth/me`), abre el modal "Sesión expirada" con ese `title` y `message`.
- Un Admin borrado de la base con una cookie todavía vigente sigue pasando `requireAdmin` hasta que la cookie vence (pero `GET /api/auth/me` ya le responde `401`). En esta fase no hay gestión de admins, así que en la práctica no pasa.

### Datos de prueba

- Al arrancar, si la tabla `admin_users` está vacía, el backend crea el **admin inicial** con `ADMIN_INITIAL_USERNAME` y `ADMIN_INITIAL_PASSWORD` del `.env` (el usuario se guarda normalizado). Si ya hay un admin, no hace nada (no cambia su clave).
- En desarrollo, el admin de prueba es el del `.env` del backend (ver el README del backend). En modo mocks (MSW), los ejemplos de este contrato usan `admin` / `clave-de-ejemplo` como login válido.

**Probar a mano** (backend en `localhost:3000`; `-c`/`-b` guardan y mandan la cookie):

```bash
# Login correcto: 200 y Set-Cookie
curl -i -c cookies.txt -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
# Login incorrecto: 401
curl -i -H 'content-type: application/json' -d '{"username":"admin","password":"mala"}' http://localhost:3000/api/auth/login
# Body inválido: 400 con path
curl -i -H 'content-type: application/json' -d '{"username":"  ","password":""}' http://localhost:3000/api/auth/login
# Con sesión: 200
curl -i -b cookies.txt http://localhost:3000/api/auth/me
# Sin sesión: 401
curl -i http://localhost:3000/api/auth/me
# Logout: 200 y Set-Cookie con Max-Age=0
curl -i -b cookies.txt -c cookies.txt -X POST http://localhost:3000/api/auth/logout
```

---

## Fase 4: registro del invitado

Pantalla: **`/`** (registro del invitado con nombre e identidad; con el teléfono ya registrado, más adelante, el listado de álbumes). Además, la base de todo lo que el participante hace en los eventos (feature 2). Módulo: `core` (`src/modules/core/participant-routes.ts`).

El invitado se registra **una sola vez** en la raíz. El token que recibe es **del contacto, no de un evento**: con él entra a todos los eventos. Si lo pierde (borró los datos del navegador, cambió de teléfono), se vuelve a registrar con la misma identidad y recupera el mismo contacto.

### El token de dispositivo: header `X-Device-Token`

| Acuerdo | Valor |
|---|---|
| Qué es | 32 bytes aleatorios en base64url (**43 caracteres** `[A-Za-z0-9_-]`). Es opaco para el frontend. |
| Cuándo se recibe | **Solo** en la respuesta de `POST /api/participantes/registro` (`data.token`). No hay otra forma de volver a verlo: el servidor guarda únicamente su SHA-256. |
| Dónde lo guarda el frontend | En el almacenamiento del navegador (por ejemplo `localStorage`), para que sobreviva a recargas y cortes de señal. |
| Cómo viaja | En el header **`X-Device-Token: <token>`** de cada request del participante. **No es una cookie** (no se mezcla con la cookie `album_admin` del Admin). Axios lo agrega en la instancia única si lo tiene guardado. |
| Vencimiento | No vence. Un contacto puede tener varios tokens válidos a la vez (uno por teléfono o por cada vez que se registró). |
| Cuándo deja de servir | Si se borra el contacto (fase 5): sus sesiones se borran con él y el token responde `401`. Desactivar un contacto **no** invalida el token (el estado solo cuenta para los sorteos). |
| Logs | El header se redacta en los logs del backend (`[REDACTED]`). |

### La identidad

- Número de identidad de Honduras: 13 dígitos, formato **`0000-0000-00000`** (4-4-5).
- Se acepta con o sin guiones (cada guion, si viene, tiene que estar en su lugar) y con espacios alrededor. Se guarda, se compara y se devuelve **siempre con guiones**: `"0801199704643"`, `"0801-1997-04643"` y `" 0801-1997-04643 "` son el mismo contacto, `"0801-1997-04643"`.
- Cualquier otra cosa da `400` con `path: "identidad"`: 12 o 14 dígitos, letras, guiones en otro lugar (`"080-11997-04643"`), espacios en el medio, o un valor que no es texto.
- El esquema es el mismo que va a usar la gestión de contactos del Admin (fase 5).

Esquemas zod (copiados textual de `src/modules/core/validators.ts`):

```ts
import { z } from 'zod';

export const IDENTIDAD_MESSAGE = 'Escribí una identidad válida (0000-0000-00000).';
export const NAME_MESSAGE = 'Escribí tu nombre.';

/**
 * Identidad de Honduras (13 dígitos, 4-4-5). Acepta los 13 dígitos con o sin guiones en su lugar
 * (y espacios alrededor) y la transforma a la forma con guiones, que es como se guarda y se compara:
 * "0801199704643", "0801-1997-04643" y " 0801-1997-04643 " → "0801-1997-04643".
 */
export const identidadSchema = z
    .string({ message: IDENTIDAD_MESSAGE })
    .trim()
    .regex(/^\d{4}-?\d{4}-?\d{5}$/, { message: IDENTIDAD_MESSAGE })
    .transform((value) => {
        const digits = value.replaceAll('-', '');
        return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
    });

/** Nombre de un contacto: sin espacios en los extremos, entre 2 y 100 caracteres. */
export const contactNameSchema = z
    .string({ message: NAME_MESSAGE })
    .trim()
    .min(2, { message: NAME_MESSAGE })
    .max(100, { message: NAME_MESSAGE });

/** Body de POST /api/participantes/registro */
export const registroBodySchema = z.object(
    {
        name: contactNameSchema,
        identidad: identidadSchema
    },
    { message: 'Enviá tu nombre y tu identidad.' }
);
export type RegistroBody = z.infer<typeof registroBodySchema>;

/** El participante registrado (un contacto). `identidad` siempre con guiones. */
export const participanteSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/)
});
export type Participante = z.infer<typeof participanteSchema>;

/** `data` de POST /api/participantes/registro */
export const registroDataSchema = z.object({
    participante: participanteSchema,
    /** Token del dispositivo. Se devuelve solo acá: el frontend lo guarda y lo manda en `X-Device-Token`. */
    token: z.string().min(1)
});
export type RegistroData = z.infer<typeof registroDataSchema>;

/** `data` de GET /api/participantes/me */
export const participanteMeDataSchema = z.object({
    participante: participanteSchema
});
export type ParticipanteMeData = z.infer<typeof participanteMeDataSchema>;
```

Nota para el formulario: como `registroBodySchema` transforma la identidad, en React Hook Form el valor que llega al `onSubmit` ya viene con guiones. Se puede mandar así o tal cual lo escribió la persona: el backend normaliza igual.

### `POST /api/participantes/registro`

> **Cambió en la feature 5, fase 4** (ver esa sección, al final): el body es solo `{ identidad }` (un `name` se ignora), ya no crea personas, **no responde `201`** y una identidad que no existe da **`404`**. Lo que sigue describe la versión anterior.

- **Acceso:** público (no hace falta token; si viene `X-Device-Token`, se ignora).
- **Qué hace:** busca el contacto por la identidad normalizada.
  - Si **no existe**, lo crea (origen `registro`, estado `activo`) y responde **`201`**.
  - Si **ya existe**, lo reutiliza y responde **`200`**. **Conserva el nombre guardado**: el `name` del body no pisa el existente, y la respuesta trae el nombre guardado (el frontend tiene que mostrar ese, no el que escribió la persona).
  - En los dos casos crea una **sesión de dispositivo nueva** y devuelve su token. Los tokens anteriores del mismo contacto siguen sirviendo.
  - Un contacto `desactivado` se registra igual (el estado solo cuenta para los sorteos).
  - Dos registros simultáneos con la misma identidad nueva crean **un solo** contacto (uno responde `201` y el otro `200`, o los dos `200` si ya existía); ninguno falla.
- **Body:** `registroBodySchema`.
- **Éxito:** `201` (contacto nuevo) o `200` (contacto existente), `data: RegistroData`. Mismo `title` en los dos; cambia el `message`.

Contacto nuevo:

```http
HTTP/1.1 201 Created
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 201,
  "title": "Registro listo",
  "message": "Te registraste correctamente.",
  "success": true,
  "data": {
    "participante": {
      "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
      "name": "María López",
      "identidad": "0801-1997-04643"
    },
    "token": "q3V9mXr2LkT8wZp0Yb4NcHd6Js1Ue7Gf5Ai2Ro9Ql8M"
  }
}
```

Contacto existente (misma identidad, escrita sin guiones y con otro nombre: vuelve el nombre guardado y un token nuevo):

```http
HTTP/1.1 200 OK
x-request-id: 4f3c2a1e-9b7d-4c1a-8e2f-0a1b2c3d4e5f
```
```json
{
  "statusCode": 200,
  "title": "Registro listo",
  "message": "Recuperamos tu registro.",
  "success": true,
  "data": {
    "participante": {
      "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
      "name": "María López",
      "identidad": "0801-1997-04643"
    },
    "token": "Zx8Wq1Ev2Rb3Tn4Ym5Uh6Ij7Ok8Pl9As0Dd1Ff2Gg3h"
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Falta el nombre o la identidad, no son texto, el nombre tiene menos de 2 o más de 100 caracteres (después del `trim`) o la identidad no tiene el formato. | `[{ path, message }]` con `path` = `"name"` (message `Escribí tu nombre.`) y/o `"identidad"` (message `Escribí una identidad válida (0000-0000-00000).`). Si el body no es un objeto (o no hay body): un solo elemento con `path: ""` y message `Enviá tu nombre y tu identidad.`. |
| 429 | `Demasiados intentos` | `Esperá un minuto y volvé a probar.` | Se pasó el límite de registros por IP (ver abajo). | `null` |

  Más los comunes (400 `Solicitud inválida` por JSON roto, 413, 500).

- **Límite:** **20 registros por minuto por IP** (`req.ip`; detrás de nginx sale de `X-Forwarded-For`). Cuentan **todos** los intentos: los exitosos y los fallidos (también los `400`). Ventana fija de 60 s desde el primer intento: el 21.º intento dentro de la ventana responde `429` hasta que la ventana termina, con el header `Retry-After` (segundos que faltan). El contador vive en la memoria del proceso. Ojo: en un evento muchos invitados pueden compartir la IP pública del wifi; 20 por minuto es el valor de esta fase y se puede subir si hace falta.

Ejemplo de `400` (nombre de una letra e identidad de 12 dígitos):

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "name", "message": "Escribí tu nombre." },
    { "path": "identidad", "message": "Escribí una identidad válida (0000-0000-00000)." }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `400` sin body:

```json
{
  "message": "Revisa los campos marcados.",
  "data": [{ "path": "", "message": "Enviá tu nombre y tu identidad." }],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

Ejemplo de `429`:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 37
```
```json
{
  "message": "Esperá un minuto y volvé a probar.",
  "data": null,
  "title": "Demasiados intentos",
  "success": false,
  "statusCode": 429
}
```

- **Tiempo real:** no emite eventos.

### `GET /api/participantes/me`

- **Acceso:** participante (header `X-Device-Token`).
- **Qué hace:** dice de quién es el token de este teléfono. Además registra el último uso de la sesión (`last_seen_at`). Es lo que usa el frontend al cargar `/` (y los guards de las páginas de eventos) para saber si el teléfono ya está registrado.
- **Params / query / body:** ninguno.
- **Éxito:** `200`, `data: ParticipanteMeData`.

```json
{
  "statusCode": 200,
  "title": "Registro activo",
  "message": "Este teléfono está registrado.",
  "success": true,
  "data": {
    "participante": {
      "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
      "name": "María López",
      "identidad": "0801-1997-04643"
    }
  }
}
```

- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | No viene el header, viene vacío o con un token que no existe (inventado, mal copiado o de un contacto borrado). | `null` |

```json
{
  "message": "Registrate para continuar.",
  "data": null,
  "title": "Registro no encontrado",
  "success": false,
  "statusCode": 401
}
```

  Ante este `401` el frontend borra el token guardado y muestra el formulario de registro (en `/`) o manda a `/?redirect=...` (desde un evento).

- **Tiempo real:** no emite eventos.

### Rutas del participante: `requireParticipant`

Todas las rutas del participante de las features siguientes (listado de álbumes, entrar a un evento, boleto, subida, galería, presentación) pasan por el middleware `requireParticipant` (exportado por `src/modules/core/index.ts`). En el contrato de cada una dice **"Acceso: participante (`X-Device-Token`, `requireParticipant`)"** y vale esto:

- Lee `X-Device-Token`, busca la sesión por el SHA-256 del token **en la base** (el token no está firmado, así que siempre se consulta) y deja al handler el contacto en `req.participante = { id, name, identidad }`.
- Sin header, con un token que no existe o de un contacto borrado: **`401`** con el mismo cuerpo de `GET /api/participantes/me` (`Registro no encontrado` / `Registrate para continuar.`), sin llegar al handler.
- No actualiza `last_seen_at` (eso lo hace solo `GET /api/participantes/me`).
- El frontend, ante un `401` de una ruta del participante, borra el token del teléfono y manda al registro de la raíz (`/?redirect=<la página que se quería abrir>`).

### Datos de prueba

- No hace falta ningún dato previo: cualquier identidad válida crea un contacto nuevo. En desarrollo, por ejemplo, `0801-1997-04643`.
- En modo mocks (MSW): los mocks guardan los registros en memoria por identidad. `POST` con una identidad nueva responde `201` con el nombre enviado; con una identidad ya registrada (de entrada, `0801-1997-04643` / `María López`) responde `200` con el nombre guardado y un token nuevo. `GET /me` con un token que emitió el mock responde `200` con ese participante; sin token o con uno desconocido, `401`. Como el backend, el 21.º intento de registro en un minuto da `429`.

**Probar a mano** (backend en `localhost:3000`):

```bash
# Registro nuevo: 201 y token (copialo)
curl -i -H 'content-type: application/json' \
  -d '{"name":"María López","identidad":"0801199704643"}' http://localhost:3000/api/participantes/registro
# Misma identidad, otro formato y otro nombre: 200, mismo id, nombre original y token nuevo
curl -i -H 'content-type: application/json' \
  -d '{"name":"Otra","identidad":" 0801-1997-04643 "}' http://localhost:3000/api/participantes/registro
# Datos inválidos: 400 con path name e identidad
curl -i -H 'content-type: application/json' -d '{"name":"M","identidad":"080119970464"}' http://localhost:3000/api/participantes/registro
# Con token: 200
curl -i -H 'X-Device-Token: <token>' http://localhost:3000/api/participantes/me
# Sin token o con uno inventado: 401
curl -i http://localhost:3000/api/participantes/me
curl -i -H 'X-Device-Token: inventado' http://localhost:3000/api/participantes/me
```

---

## Fase 5: contactos del Admin

> **RETIRADA en la feature 2, fase 2.** Ningún endpoint de `/api/contactos` existe ya (responden `404 No encontrado`) y los contactos perdieron el estado global (activo/desactivado). Se deja como historial; lo vigente está en "Feature 2, fase 2: participantes del evento", más abajo.

Pantalla: **`/admin/contactos`** (lista con resumen, búsqueda, filtro y paginación; alta, edición, desactivar/reactivar, eliminar e importación masiva con avance en vivo). Módulo: `core` (`src/modules/core/contact-routes.ts`, `contact-service.ts`, `contact-import.ts`; el helper SSE es `src/shared/http/sse.ts`).

**Acceso de todas las rutas:** Admin (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (igual que la fase 3, `data: null`). Se omite de las tablas de errores de abajo.

Esquemas zod: salen de `src/modules/core/validators.ts` (sección "Fase 5"). El nombre y la identidad son los mismos de la fase 4 (`contactNameSchema`, `identidadSchema`): la identidad acepta 13 dígitos con o sin guiones y se guarda y devuelve **siempre con guiones**.

### Esquemas

```ts
/** Contacto en todas las respuestas. Fechas en ISO 8601 UTC. */
export const contactoSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/),
    status: z.enum(['activo', 'desactivado']),
    deactivationKind: z.enum(['manual', 'premio']).nullable(),
    deactivationReason: z.string().nullable(),
    deactivatedAt: z.iso.datetime().nullable(),
    origin: z.enum(['registro', 'manual', 'importacion']),
    createdAt: z.iso.datetime()
});
export const contactoDataSchema = z.object({ contacto: contactoSchema });

export const contactoIdParamsSchema = z.object({
    id: z.uuid({ message: 'El id del contacto no es válido.' })
});

export const listarContactosQuerySchema = z.object({
    buscar: z.string().trim().max(100, { message: 'La búsqueda admite hasta 100 caracteres.' }).optional(),
    estado: z.enum(['todos', 'activos', 'desactivados'], { message: 'El estado debe ser todos, activos o desactivados.' }).default('todos'),
    pagina: z.coerce.number({ message: 'La página debe ser un número.' }).int().min(1, { message: 'La página mínima es 1.' }).default(1),
    porPagina: z.coerce.number({ message: 'El tamaño de página debe ser un número.' }).int()
        .min(1, { message: 'El tamaño de página mínimo es 1.' })
        .max(100, { message: 'El tamaño de página máximo es 100.' }).default(50)
});

export const listarContactosDataSchema = z.object({
    contactos: z.array(contactoSchema),
    paginacion: z.object({ pagina: z.number().int(), porPagina: z.number().int(), total: z.number().int(), totalPaginas: z.number().int() }),
    resumen: z.object({ total: z.number().int(), activos: z.number().int(), desactivados: z.number().int(), desactivadosPorPremio: z.number().int() })
});

export const crearContactoBodySchema = z.object(
    { name: contactNameSchema, identidad: identidadSchema },
    { message: 'Enviá el nombre y la identidad.' }
);

export const editarContactoBodySchema = z
    .object({ name: contactNameSchema.optional(), identidad: identidadSchema.optional() }, { message: 'Enviá el nombre o la identidad.' })
    .refine((body) => body.name !== undefined || body.identidad !== undefined, { message: 'Enviá el nombre o la identidad.' });

export const reactivarContactoBodySchema = z
    .object({ confirmar: z.boolean({ message: 'confirmar debe ser verdadero o falso.' }).optional() })
    .optional();

// Heredados de la fase 4:
//   contactNameSchema = z.string({ message: 'Escribí tu nombre.' }).trim().min(2, { message: 'Escribí tu nombre.' }).max(100, { message: 'Escribí tu nombre.' })
//   identidadSchema   = z.string({ message: IDENTIDAD_MESSAGE }).trim().regex(/^\d{4}-?\d{4}-?\d{5}$/, { message: IDENTIDAD_MESSAGE }).transform(→ con guiones)
//   IDENTIDAD_MESSAGE = 'Escribí una identidad válida (0000-0000-00000).'

/** Valor crudo de una celda de la planilla: el backend valida cada fila, no el frontend. */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();

export const importarContactosBodySchema = z.object(
    {
        nombreArchivo: z.string({ message: 'Enviá el nombre del archivo.' }).trim()
            .min(1, { message: 'Enviá el nombre del archivo.' }).max(255, { message: 'El nombre del archivo es demasiado largo.' }),
        filas: z.array(
            z.object({
                fila: z.number().int().min(1), // número de fila en la planilla (encabezado = 1)
                name: celdaSchema,
                identidad: celdaSchema
            }),
            { message: 'Enviá las filas de la planilla.' }
        )
            .min(1, { message: 'La planilla no tiene filas para importar.' })
            .max(50_000, { message: 'Podés importar hasta 50.000 filas por vez.' })
    },
    { message: 'Enviá el nombre del archivo y las filas.' }
);

export const importacionEstadoSchema = z.enum(['procesando', 'terminada', 'fallida']);

/** `data.importacion` de los eventos `progreso`. */
export const importacionProgresoSchema = z.object({
    id: z.string(),
    estado: importacionEstadoSchema,
    total: z.number().int(),
    procesadas: z.number().int(),
    creadas: z.number().int(),
    yaExistian: z.number().int(),
    invalidas: z.number().int(),
    repetidas: z.number().int()
});

/** `data.importacion` de `fin`, `fallo` y de GET /api/contactos/importaciones/:id. */
export const importacionSchema = importacionProgresoSchema.extend({
    nombreArchivo: z.string(),
    avisosOmitidos: z.number().int() // avisos que no entraron en `warnings` por pasar el máximo de 1.000
});
export const importacionDataSchema = z.object({ importacion: importacionSchema });
export const importacionProgresoDataSchema = z.object({ importacion: importacionProgresoSchema });

export const importacionAvisoSchema = z.object({ fila: z.number().int(), identidad: z.string(), motivo: z.string() });

/** `data` de POST /api/contactos/importaciones (202) y del 409 `Importación en curso` (ahí solo trae `id`). */
export const importacionIniciadaDataSchema = z.object({ importacion: z.object({ id: z.string(), total: z.number().int() }) });
```

Ejemplo de contacto (así viene en todas las respuestas; los campos de desactivación son `null` si está activo):

```json
{
  "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
  "name": "María López",
  "identidad": "0801-1997-04643",
  "status": "desactivado",
  "deactivationKind": "manual",
  "deactivationReason": "Desactivado manualmente",
  "deactivatedAt": "2026-12-09T15:04:05.123Z",
  "origin": "importacion",
  "createdAt": "2026-12-01T10:00:00.000Z"
}
```

Reglas del contacto:
- `status = 'activo'` ⇔ `deactivationKind`, `deactivationReason` y `deactivatedAt` son `null` (también lo exige un `CHECK` en la base).
- `deactivationKind = 'manual'` lo escribe el Admin con "desactivar" (`deactivationReason` = `Desactivado manualmente`). `'premio'` lo va a escribir el módulo Sorteos (todavía no existe; el `deactivationReason` lo arma Sorteos, por ejemplo `Ganó "Smart TV" en el sorteo de fin de año`).
- `origin`: `registro` (el invitado se registró en `/`), `manual` (alta del Admin), `importacion`.

### `GET /api/contactos`

- **Qué hace:** lista paginada, con búsqueda y filtro de estado, más el resumen de toda la lista.
- **Query:** `listarContactosQuerySchema`.
  - `buscar` (opcional): busca en el nombre sin distinguir mayúsculas ni tildes (`jose` encuentra `José`) y, si trae dígitos, también en la identidad sin guiones (`0801199` encuentra `0801-1997-04643`). `%` y `_` se toman literalmente. Vacío = sin búsqueda.
  - `estado`: `todos` (default), `activos`, `desactivados`.
  - `pagina` (default 1) y `porPagina` (default 50, entre 1 y 100).
- **Orden:** por nombre (sin tildes ni mayúsculas, ascendente) y después `id`: estable entre páginas.
- **Éxito:** `200`, `data: ListarContactosData`. El **`resumen` es de toda la lista** (no cambia con `buscar` ni `estado`); `paginacion.total` es el del filtro actual. `totalPaginas` es `0` si no hay resultados. Una página más allá de la última devuelve `contactos: []` (no es error). `desactivados` incluye a los de premio (`desactivadosPorPremio` es un subconjunto).

```json
{
  "statusCode": 200,
  "title": "Contactos",
  "message": "Lista de contactos.",
  "success": true,
  "data": {
    "contactos": [
      {
        "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c",
        "name": "María López",
        "identidad": "0801-1997-04643",
        "status": "activo",
        "deactivationKind": null,
        "deactivationReason": null,
        "deactivatedAt": null,
        "origin": "registro",
        "createdAt": "2026-12-01T10:00:00.000Z"
      }
    ],
    "paginacion": { "pagina": 1, "porPagina": 50, "total": 1, "totalPaginas": 1 },
    "resumen": { "total": 1250, "activos": 1230, "desactivados": 20, "desactivadosPorPremio": 12 }
  }
}
```

| Status | `title` | Cuándo | `data` |
|---|---|---|---|
| 400 | `Datos inválidos` | `estado` desconocido, `pagina` < 1 o no numérica, `porPagina` fuera de 1–100, `buscar` de más de 100 caracteres. | `[{ path: "estado" \| "pagina" \| "porPagina" \| "buscar", message }]` |

### `POST /api/contactos`

- **Body:** `crearContactoBodySchema`. Crea el contacto `activo` con `origin = 'manual'`.
- **Éxito:** `201`, `data: ContactoData`.

```json
{
  "statusCode": 201,
  "title": "Contacto agregado",
  "message": "Contacto agregado.",
  "success": true,
  "data": { "contacto": { "id": "6a1f0c3e-2b4d-4e8f-9a7c-1d2e3f4a5b6c", "name": "María López", "identidad": "0801-1997-04643", "status": "activo", "deactivationKind": null, "deactivationReason": null, "deactivatedAt": null, "origin": "manual", "createdAt": "2026-12-09T15:04:05.123Z" } }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Nombre de menos de 2 o más de 100 caracteres, identidad con formato inválido, body que no es un objeto. | `[{ path: "name" \| "identidad" \| "", message }]` (mensajes como en el registro; con body vacío un elemento con `path: ""` y `Enviá el nombre y la identidad.`) |
| 409 | `Identidad repetida` | `Ya hay un contacto con esa identidad: María López.` | Ya existe un contacto con esa identidad (en cualquier formato). Sin carreras: nunca es un `500`. | `{ "path": ["identidad"] }` (el frontend lo pone como error del campo `identidad`) |

```json
{
  "message": "Ya hay un contacto con esa identidad: María López.",
  "data": { "path": ["identidad"] },
  "title": "Identidad repetida",
  "success": false,
  "statusCode": 409
}
```

### `PATCH /api/contactos/:id`

- **Params:** `contactoIdParamsSchema`. **Body:** `editarContactoBodySchema` (al menos uno de `name`, `identidad`; el que no viene no cambia). No toca el estado ni el origen.
- **Éxito:** `200`, `title: "Contacto actualizado"`, `message: "Contacto actualizado."`, `data: ContactoData` (con el contacto ya actualizado).
- **Errores:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `id` no es uuid (`path: "id"`), nombre o identidad inválidos, body vacío (`path: ""`, `Enviá el nombre o la identidad.`). | `[{ path, message }]` |
| 404 | `Contacto no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | No existe un contacto con ese id. | `null` |
| 409 | `Identidad repetida` | `Ya hay un contacto con esa identidad: {nombre}.` | La identidad es de **otro** contacto (la propia no da conflicto). | `{ "path": ["identidad"] }` |

### `POST /api/contactos/:id/desactivar`

- **Params:** `contactoIdParamsSchema`. Sin body. Deja `status = 'desactivado'`, `deactivationKind = 'manual'`, `deactivationReason = 'Desactivado manualmente'`, `deactivatedAt = ahora`.
- **Éxito:** `200`, `title: "Contacto desactivado"`, `message: "Contacto desactivado."`, `data: ContactoData`.
- **Errores:** `400` (id inválido), `404 Contacto no encontrado` (igual que arriba) y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `Ya está desactivado` | `Este contacto ya estaba desactivado.` | Ya estaba desactivado (no se pisa el motivo, por ejemplo el de un premio). | `null` |

### `POST /api/contactos/:id/reactivar`

- **Params:** `contactoIdParamsSchema`. **Body (opcional):** `reactivarContactoBodySchema`, `{ confirmar?: boolean }`. Limpia `status`, `deactivationKind`, `deactivationReason` y `deactivatedAt`.
- Si el contacto está desactivado por **premio** (`deactivationKind = 'premio'`), hace falta `confirmar: true`: sin él, `409` con `data.requiereConfirmacion`. El frontend muestra un `AlertDialog` con el `message` y `motivo` y, si el Admin acepta, repite el request con `{ "confirmar": true }`. Para los desactivados a mano no se pide confirmación.
- **Éxito:** `200`, `title: "Contacto reactivado"`, `message: "Contacto reactivado."`, `data: ContactoData`.
- **Errores:** `400`, `404 Contacto no encontrado` y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `Confirmación necesaria` | `{nombre} ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.` | `deactivationKind = 'premio'` y no vino `confirmar: true`. | `{ "requiereConfirmacion": true, "motivo": "<deactivationReason>" }` |
| 409 | `Ya está activo` | `Este contacto ya estaba activo.` | Ya estaba activo. | `null` |

```json
{
  "message": "Ana Pérez ganó un premio. Si lo reactivás, vuelve a entrar en los sorteos.",
  "data": { "requiereConfirmacion": true, "motivo": "Ganó \"Smart TV\" en el sorteo de fin de año" },
  "title": "Confirmación necesaria",
  "success": false,
  "statusCode": 409
}
```

### `DELETE /api/contactos/:id`

- **Params:** `contactoIdParamsSchema`. Borra el contacto; sus sesiones de dispositivo se borran con él (el token de ese teléfono pasa a responder `401` en `GET /api/participantes/me`).
- **Éxito:** `200`, `title: "Contacto eliminado"`, `message: "Contacto eliminado."`, `data: null`.
- **Errores:** `400`, `404 Contacto no encontrado` y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `No se puede eliminar` | `Este contacto tiene un premio asignado. Desactivalo en su lugar.` | La base rechaza el borrado por una clave foránea (ganadores de Sorteos, a futuro). | `null` |

### Importación masiva

**Flujo que sigue el frontend:** el navegador lee el Excel/CSV y manda **todas las filas crudas** en un solo `POST` → recibe `202` con el `id` → abre el stream SSE de esa importación y muestra el avance → al llegar `fin`, refresca la lista y muestra el resumen y los avisos.

#### Ciclo de vida

1. `POST /api/contactos/importaciones` valida el body completo (nombre de archivo y 1–50.000 filas). Si hay otra importación en curso: `409`. Si no, crea la importación en memoria (`estado: 'procesando'`) y responde `202` **antes** de procesar.
2. En segundo plano procesa por **lotes de 500 filas**. Cada fila se valida con los esquemas de la fase 4 (nombre e identidad). La **primera** aparición de una identidad dentro del archivo gana; las siguientes son `repetidas`. Las filas válidas se insertan con `origin = 'importacion'` (una transacción por lote, `ON CONFLICT (identidad) DO NOTHING`): las que ya existían en la lista cuentan como `yaExistian` y **el contacto existente no se toca** (ni nombre ni estado ni origen). Entre lote y lote se cede el event loop (el resto de la API sigue respondiendo).
3. Termina en `terminada` (aunque haya filas inválidas: esas solo se avisan) o en `fallida` (error inesperado; lo creado hasta ese momento **queda** en la lista).
4. El estado **vive en la memoria del backend** (corre en una sola instancia) y se conserva **15 minutos** después de terminar; pasado ese tiempo, el `id` responde `404`.
5. **Una sola importación a la vez.** Mientras una está `procesando`, otro `POST` responde `409` con el `id` de la que corre (el frontend se reengancha a su stream).
6. **Si el backend se reinicia a mitad de camino** se pierde el estado (el `id` responde `404` y el stream se corta): lo creado hasta ahí queda en la lista y **reimportar el mismo archivo es seguro**, porque lo existente se saltea (`yaExistian`).

**Contadores:** `procesadas = creadas + yaExistian + invalidas + repetidas` (al terminar cada lote). `total` = cantidad de filas enviadas.

**Avisos (`warnings`):** una entrada por fila **inválida o repetida**, `{ fila, identidad, motivo }`, en el orden del archivo. `fila` es el número de la planilla que mandó el frontend. `identidad` es el valor tal como vino (recortado) si es inválida, o ya normalizada si es repetida. Motivos posibles (texto fijo en español):

| `motivo` | Cuándo |
|---|---|
| `Identidad inválida` | La identidad no cumple el formato (se avisa esta aunque el nombre también falle). |
| `Nombre vacío o muy corto` | El nombre tiene menos de 2 caracteres. |
| `Nombre demasiado largo` | El nombre tiene más de 100 caracteres. |
| `Repetida en la fila 12` | Esa identidad ya apareció antes en el archivo (el número es la fila original que ganó). |

Las filas que **ya existían** en la lista **no** se listan (solo se cuentan en `yaExistian`): reimportar la lista completa no devuelve miles de avisos. Máximo **1.000 avisos**; si hay más, el resto se cuenta en `importacion.avisosOmitidos`.

#### `POST /api/contactos/importaciones`

- **Body:** `importarContactosBodySchema`. **Esta ruta acepta hasta 10 MB de JSON** (el resto de la API sigue en 1 MB). Los valores llegan crudos: una celda puede ser texto, número o `null`/ausente (se trata como vacía).
- **Éxito:** `202`, `title: "Importación iniciada"`, `message: "Importación iniciada."`, `data: ImportacionIniciadaData`.

```json
{
  "statusCode": 202,
  "title": "Importación iniciada",
  "message": "Importación iniciada.",
  "success": true,
  "data": { "importacion": { "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b", "total": 12000 } }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Sin `nombreArchivo`, `filas` ausente o vacía (`path: "filas"`, `La planilla no tiene filas para importar.`), más de 50.000 filas (`Podés importar hasta 50.000 filas por vez.`), una fila sin `fila` numérica (`path: "filas.3.fila"`). | `[{ path, message }]` |
| 409 | `Importación en curso` | `Esperá a que termine la importación anterior.` | Ya hay una `procesando`. | `{ "importacion": { "id": "..." } }` |
| 413 | `Solicitud demasiado grande` | `El cuerpo de la solicitud supera el tamaño permitido.` | El JSON pasa de 10 MB. | `null` |

```json
{
  "message": "Esperá a que termine la importación anterior.",
  "data": { "importacion": { "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b" } },
  "title": "Importación en curso",
  "success": false,
  "statusCode": 409
}
```

#### `GET /api/contactos/importaciones/:id`

- **Qué hace:** el mismo estado que el stream, como `ApiResponse` normal. El frontend lo usa si el stream se corta y para que un `401` pase por Axios y abra el modal de sesión expirada. `warnings` trae los avisos acumulados hasta ese momento (en una `procesando`, los de los lotes ya procesados).
- **Éxito:** `200`, `title: "Importación"`, `data: ImportacionData` (cualquier `estado`, incluida `fallida`).
- **Errores:** `404 Importación no encontrada` / `Puede que haya vencido o que el servidor se haya reiniciado.` (`data: null`).

```json
{
  "statusCode": 200,
  "title": "Importación",
  "message": "Procesadas 12000 de 12000 filas.",
  "success": true,
  "data": {
    "importacion": {
      "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b",
      "nombreArchivo": "contactos.xlsx",
      "estado": "terminada",
      "total": 12000,
      "procesadas": 12000,
      "creadas": 11500,
      "yaExistian": 480,
      "invalidas": 12,
      "repetidas": 8,
      "avisosOmitidos": 0
    }
  },
  "warnings": [
    { "fila": 15, "identidad": "0801-1997-0464", "motivo": "Identidad inválida" },
    { "fila": 230, "identidad": "0801-1990-00001", "motivo": "Repetida en la fila 12" }
  ]
}
```

#### `GET /api/contactos/importaciones/:id/eventos` (SSE)

- **Acceso:** Admin (la cookie viaja con `new EventSource(url, { withCredentials: true })`; con el proxy de Vite en dev es el mismo origen). Los errores **antes** de abrir el stream son `ApiError` JSON normales: `401 Sesión expirada` y `404 Importación no encontrada` (`Puede que haya vencido o que el servidor se haya reiniciado.`). `EventSource` no deja leer el cuerpo: ante un error de conexión, el frontend consulta `GET /api/contactos/importaciones/:id` (que sí pasa por Axios) para distinguir el `401`/`404`.
- **Headers de la respuesta:** `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Eventos.** Cada evento trae `event:` (nombre), `id:` (entero incremental por conexión, desde 1) y `data:` (**una línea** de JSON con el cuerpo `ApiResponse`/`ApiError` completo, con `statusCode`, `title`, `message`, `success`, `data`). Al conectarse, el servidor manda **enseguida** el estado actual (un `progreso` si sigue `procesando`; `fin` o `fallo` si ya terminó).

| Evento | Cuándo | Cuerpo (`data` del evento) |
|---|---|---|
| `progreso` | Al conectarse (si sigue procesando) y después de **cada lote**. | `ApiResponse` `200` `Importando contactos`, message `Procesadas {procesadas} de {total} filas.`, `data: { importacion: ImportacionProgreso }` |
| `fin` | La importación terminó. Después el servidor **cierra** el stream. | `ApiResponse` `200` `Importación terminada`, message (ver abajo), `data: ImportacionData`, `warnings: ImportacionAviso[]` |
| `fallo` | Error inesperado a mitad de camino. Lo creado queda. Después el servidor cierra el stream. | `ApiError` `500` `La importación se interrumpió`, message `Se agregaron {creadas} contactos antes de que se interrumpiera. Podés volver a importar el mismo archivo: lo que ya existe se saltea.`, `data: ImportacionData` (con lo creado hasta ahí), sin `warnings` |

No existe un evento llamado `error` (chocaría con el evento de conexión de `EventSource`). Cada ~15 segundos el servidor manda un comentario `: ping` (sin `event:` ni `data:`; `EventSource` lo ignora) para que nginx y los proxies no cierren la conexión inactiva.

**Mensaje de `fin`:** `Se agregaron {creadas} contactos. {yaExistian} ya existían y {invalidas + repetidas} filas se saltearon.`, en singular/plural y **sin las partes en cero**:
- `Se agregaron 11500 contactos. 480 ya existían y 20 filas se saltearon.`
- `Se agregó 1 contacto. 1 ya existía y 1 fila se salteó.`
- `Se agregaron 30 contactos. 5 ya existían.`
- `Se agregaron 30 contactos.`
- `No se agregó ningún contacto. 480 ya existían.`
- `No se agregó ningún contacto.` (por ejemplo si todas las filas eran inválidas, junto con las filas salteadas: `No se agregó ningún contacto. 20 filas se saltearon.`)

**Ejemplo crudo del stream** (lo que se ve con `curl -N`; los `data:` van en una sola línea, acá se cortan por legibilidad):

```
event: progreso
id: 1
data: {"statusCode":200,"title":"Importando contactos","message":"Procesadas 500 de 1200 filas.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","estado":"procesando","total":1200,"procesadas":500,"creadas":490,"yaExistian":6,"invalidas":3,"repetidas":1}}}

event: progreso
id: 2
data: {"statusCode":200,"title":"Importando contactos","message":"Procesadas 1000 de 1200 filas.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","estado":"procesando","total":1200,"procesadas":1000,"creadas":985,"yaExistian":9,"invalidas":4,"repetidas":2}}}

: ping

event: fin
id: 3
data: {"statusCode":200,"title":"Importación terminada","message":"Se agregaron 1180 contactos. 11 ya existían y 9 filas se saltearon.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","nombreArchivo":"contactos.xlsx","estado":"terminada","total":1200,"procesadas":1200,"creadas":1180,"yaExistian":11,"invalidas":6,"repetidas":3,"avisosOmitidos":0}},"warnings":[{"fila":15,"identidad":"0801-1997-0464","motivo":"Identidad inválida"}]}

```

Después de `fin` (o `fallo`) el servidor cierra la conexión: `EventSource` intentaría reconectar, así que el frontend tiene que llamar `close()` apenas recibe `fin` o `fallo`. Si se reconecta a una importación ya terminada, recibe `fin` directo y el cierre.

### Datos de prueba y modo mocks

- Hace falta la cookie de admin (login con el usuario inicial, fase 3). Un archivo de prueba mínimo es `{"nombreArchivo":"prueba.csv","filas":[{"fila":2,"name":"Ana Pérez","identidad":"0801199900001"},{"fila":3,"name":"X","identidad":"123"}]}`: crea 1 contacto y avisa 1 fila (`Identidad inválida`; el nombre de 1 letra no se avisa, porque se avisa primero la identidad).
- En mocks (MSW): los handlers pueden devolver los ejemplos de arriba; para el stream, un handler que emita los eventos con los `data` de ejemplo.

**Probar a mano** (backend en `localhost:3000`; la cookie sale del login con las credenciales `ADMIN_INITIAL_*` del `.env`):

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt 'http://localhost:3000/api/contactos?buscar=jose&estado=activos&pagina=1&porPagina=50'
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' http://localhost:3000/api/contactos
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"name":"Ana P."}' http://localhost:3000/api/contactos/<id>
curl -b cookies.txt -X POST http://localhost:3000/api/contactos/<id>/desactivar
curl -b cookies.txt -X POST -H 'content-type: application/json' -d '{"confirmar":true}' http://localhost:3000/api/contactos/<id>/reactivar
curl -b cookies.txt -X DELETE http://localhost:3000/api/contactos/<id>
curl -b cookies.txt -H 'content-type: application/json' -d @importacion.json http://localhost:3000/api/contactos/importaciones
curl -N -b cookies.txt http://localhost:3000/api/contactos/importaciones/<importacionId>/eventos
curl -b cookies.txt http://localhost:3000/api/contactos/importaciones/<importacionId>
```

---

## Feature 2, fase 1: eventos

Eventos del Admin en Core. Todos los endpoints exigen la **cookie de sesión del Admin** (`requireAdmin`); sin ella, `401 Sesión expirada`, igual que las demás rutas del Admin (en el QR también es JSON). No hay rutas públicas del evento en esta fase.

### Esquemas

Copiados textual de `src/modules/core/validators.ts`.

```ts
export const EVENT_NAME_MESSAGE = 'Escribí el nombre del evento (3 a 120 caracteres).';
export const EVENT_DATE_MESSAGE = 'Elegí la fecha del evento.';
export const EVENT_SLUG_MESSAGE = 'Usá solo minúsculas, números y guiones (3 a 60).';
export const RESERVED_SLUGS = ['admin', 'api', 'nuevo'] as const;

export const eventNameSchema = z
    .string({ message: EVENT_NAME_MESSAGE })
    .trim()
    .min(3, { message: EVENT_NAME_MESSAGE })
    .max(120, { message: EVENT_NAME_MESSAGE });

/** Descripción opcional: recortada; vacía se guarda como `null`. */
export const eventDescriptionSchema = z
    .string({ message: 'La descripción admite hasta 500 caracteres.' })
    .trim()
    .max(500, { message: 'La descripción admite hasta 500 caracteres.' })
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** `YYYY-MM-DD` y que sea una fecha real del calendario. */
export const eventDateSchema = z
    .string({ message: EVENT_DATE_MESSAGE })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: EVENT_DATE_MESSAGE })
    .refine(/* fecha real del calendario (2026-02-30 es inválida) */, { message: EVENT_DATE_MESSAGE });

export const eventSlugSchema = z
    .string({ message: EVENT_SLUG_MESSAGE })
    .min(3, { message: EVENT_SLUG_MESSAGE })
    .max(60, { message: EVENT_SLUG_MESSAGE })
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: EVENT_SLUG_MESSAGE })
    .refine((value) => !RESERVED_SLUGS.includes(value), { message: EVENT_SLUG_MESSAGE });

/** Evento en las respuestas del Admin (un solo serializador). Fechas de auditoría en ISO 8601 UTC. */
export const eventoSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // fecha sin hora, tal cual: "2026-12-20"
    slug: z.string(),
    url: z.string(), // PUBLIC_BASE_URL + '/evento/' + slug
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime()
});

export const eventoDataSchema = z.object({ evento: eventoSchema });
export const listarEventosDataSchema = z.object({ eventos: z.array(eventoSchema) });
export const eventoIdParamsSchema = z.object({ id: z.uuid({ message: 'El id del evento no es válido.' }) });

/** Body de POST /api/eventos */
export const crearEventoBodySchema = z.object(
    {
        name: eventNameSchema,
        description: eventDescriptionSchema.optional(), // "" o null => se guarda null
        eventDate: eventDateSchema,
        slug: eventSlugSchema.optional()
    },
    { message: 'Enviá el nombre y la fecha del evento.' }
);

/** Body de PATCH /api/eventos/:id (al menos un campo). */
export const editarEventoBodySchema = z
    .object(
        {
            name: eventNameSchema.optional(),
            description: eventDescriptionSchema.optional(),
            eventDate: eventDateSchema.optional(),
            slug: eventSlugSchema.optional()
        },
        { message: 'Enviá al menos un campo para editar.' }
    )
    .refine((body) => Object.values(body).some((value) => value !== undefined), {
        message: 'Enviá al menos un campo para editar.'
    });

/** Query de GET /api/eventos/:id/qr */
export const qrQuerySchema = z.object({
    formato: z.enum(['png', 'svg'], { message: 'El formato debe ser png o svg.' }).default('png')
});
```

Ejemplo de `Evento` (así viene siempre):

```json
{
  "id": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
  "name": "Fiesta de Fin de Año 2026",
  "description": null,
  "eventDate": "2026-12-20",
  "slug": "fiesta-de-fin-de-ano-2026",
  "url": "http://localhost:5173/evento/fiesta-de-fin-de-ano-2026",
  "createdAt": "2026-12-09T15:04:05.123Z",
  "updatedAt": "2026-12-09T15:04:05.123Z"
}
```

### El slug y la `url`

- `url = PUBLIC_BASE_URL + '/evento/' + slug` (sin doble barra si `PUBLIC_BASE_URL` termina en `/`). El frontend la muestra tal cual, no la arma.
- **Slug automático** (si `POST` no manda `slug`), a partir de `name`: `normalize('NFD')` y se quitan las marcas de tilde (la `ñ` queda `n`), minúsculas, todo lo que no sea `[a-z0-9]` pasa a `-`, guiones colapsados y sin guion en los extremos, recortado a 60. Ejemplo: `"Fiesta de Fin de Año 2026"` -> `fiesta-de-fin-de-ano-2026`.
  - Si el resultado tiene menos de 3 caracteres o es una palabra reservada, se le antepone `evento-` (`"Admin"` -> `evento-admin`).
  - Si ya existe, se prueba `-2`, `-3`... (el sufijo cabe dentro de los 60). Sin carreras: dos `POST` en paralelo con el mismo nombre dan dos eventos con slugs distintos, nunca un `500`.
- **Slug explícito repetido:** `409` (ver `POST`). Reservados (`admin`, `api`, `nuevo`) y formatos inválidos: `400` con `path: "slug"`.
- **Cambiar el slug cambia la URL**: los QR impresos antes dejan de funcionar (el `PATCH` avisa con `warnings`).

### `GET /api/eventos`

- Todos los eventos, del más reciente al más viejo (`eventDate` desc, después `createdAt` desc). Sin paginación.
- **Éxito:** `200`, `title: "Eventos"`, `message: "Lista de eventos."`, `data: { eventos: Evento[] }` (vacío: `{ "eventos": [] }`).

### `POST /api/eventos`

- **Body:** `crearEventoBodySchema`. **Éxito:** `201`, `title: "Evento creado"`, `message: "Evento creado."`, `data: { evento }`.

```json
{
  "statusCode": 201,
  "title": "Evento creado",
  "message": "Evento creado.",
  "success": true,
  "data": {
    "evento": {
      "id": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
      "name": "Fiesta de Fin de Año 2026",
      "description": null,
      "eventDate": "2026-12-20",
      "slug": "fiesta-de-fin-de-ano-2026",
      "url": "http://localhost:5173/evento/fiesta-de-fin-de-ano-2026",
      "createdAt": "2026-12-09T15:04:05.123Z",
      "updatedAt": "2026-12-09T15:04:05.123Z"
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Nombre corto/largo (`name`), descripción de más de 500 (`description`), fecha inválida o ausente (`eventDate`), slug inválido o reservado (`slug`), body que no es un objeto (`path: ""`, `Enviá el nombre y la fecha del evento.`). | `[{ path: "name" \| "description" \| "eventDate" \| "slug" \| "", message }]` |
| 401 | `Sesión expirada` | `Tu sesión terminó. Iniciá sesión nuevamente.` | Sin cookie de Admin válida. | `null` |
| 409 | `Slug repetido` | `Ya hay un evento con ese enlace. Elegí otro.` | El `slug` explícito ya lo usa otro evento. | `{ "path": ["slug"] }` (el frontend lo pone como error del campo `slug`) |

```json
{
  "message": "Ya hay un evento con ese enlace. Elegí otro.",
  "data": { "path": ["slug"] },
  "title": "Slug repetido",
  "success": false,
  "statusCode": 409
}
```

```json
{
  "message": "Revisa los campos marcados.",
  "data": [
    { "path": "name", "message": "Escribí el nombre del evento (3 a 120 caracteres)." },
    { "path": "eventDate", "message": "Elegí la fecha del evento." }
  ],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

### `GET /api/eventos/:id`

- **Params:** `eventoIdParamsSchema`. **Éxito:** `200`, `title: "Evento"`, `message: "Detalle del evento."`, `data: { evento }`.
- **Errores:** `400 Datos inválidos` (`path: "id"`, `El id del evento no es válido.`), `401`, y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | No existe un evento con ese id. | `null` |

```json
{
  "message": "Puede que lo hayan eliminado. Actualizá la lista.",
  "data": null,
  "title": "Evento no encontrado",
  "success": false,
  "statusCode": 404
}
```

### `PATCH /api/eventos/:id`

- **Params:** `eventoIdParamsSchema`. **Body:** `editarEventoBodySchema` (al menos un campo; el que no viene no cambia; `description: ""` o `null` la deja en `null`).
- **Éxito:** `200`, `title: "Evento actualizado"`, `message: "Evento actualizado."`, `data: { evento }` (ya actualizado). **Solo si el slug cambió** el `ApiResponse` trae además:

```json
{
  "statusCode": 200,
  "title": "Evento actualizado",
  "message": "Evento actualizado.",
  "success": true,
  "data": { "evento": { "...": "..." } },
  "warnings": ["El enlace del evento cambió: los QR impresos antes dejan de funcionar."]
}
```

  Si el body trae el mismo slug que ya tiene, no hay `warnings`. Sin cambio de slug, la clave `warnings` no aparece.
- **Errores:** `400 Datos inválidos` (id inválido `path: "id"`; campos como en `POST`; body vacío o sin campos: `path: ""`, `Enviá al menos un campo para editar.`), `401`, `404 Evento no encontrado` (igual que arriba), `409 Slug repetido` (el slug es de **otro** evento; `data: { path: ["slug"] }`).

### `DELETE /api/eventos/:id`

- **Params:** `eventoIdParamsSchema`. **Éxito:** `200`, `title: "Evento eliminado"`, `message: "Evento eliminado."`, `data: null`.
- **Errores:** `400` (id inválido), `401`, `404 Evento no encontrado` y:

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `No se puede eliminar` | `El evento ya tiene participantes, fotos o sorteos.` | La base rechaza el borrado por una clave foránea (a futuro: participantes, fotos, sorteos). | `null` |

### `GET /api/eventos/:id/qr?formato=png|svg`

- **Excepción a la convención: la respuesta de éxito NO es `ApiResponse`**, es el archivo binario. El frontend lo descarga con `responseType: 'blob'` (o con un `<a href download>` hacia la URL, que lleva la cookie).
- **Params:** `eventoIdParamsSchema`. **Query:** `qrQuerySchema` (`formato` por defecto `png`).
- Codifica la `url` del evento. PNG de 1024 px, margen 2, corrección de errores `M`, negro sobre blanco. Se genera en el momento (nada en disco).
- **Éxito:** `200` con los headers:

| `formato` | `Content-Type` | `Content-Disposition` | `Cache-Control` |
|---|---|---|---|
| `png` (default) | `image/png` | `attachment; filename="qr-<slug>.png"` | `no-store` |
| `svg` | `image/svg+xml` | `attachment; filename="qr-<slug>.svg"` | `no-store` |

- **Errores (JSON `ApiError`, como siempre):** `401 Sesión expirada`; `400 Datos inválidos` con `path: "formato"` (`El formato debe ser png o svg.`) o `path: "id"`; `404 Evento no encontrado`. Con `responseType: 'blob'`, en un error el `data` llega como `Blob` con ese JSON: hay que leerlo con `await blob.text()` y `JSON.parse`.

### Datos de prueba y modo mocks

El Admin de desarrollo sale de `ADMIN_INITIAL_USERNAME` / `ADMIN_INITIAL_PASSWORD` del `.env` del backend. Login: `POST /api/auth/login` guarda la cookie.

```bash
curl -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt http://localhost:3000/api/eventos
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Fiesta de Fin de Año 2026","eventDate":"2026-12-20"}' http://localhost:3000/api/eventos
curl -b cookies.txt http://localhost:3000/api/eventos/<id>
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"slug":"fiesta-2026"}' http://localhost:3000/api/eventos/<id>
curl -b cookies.txt -X DELETE http://localhost:3000/api/eventos/<id>
curl -b cookies.txt -o qr.png "http://localhost:3000/api/eventos/<id>/qr"
curl -b cookies.txt -OJ "http://localhost:3000/api/eventos/<id>/qr?formato=svg"
```

---

## Feature 2, fase 2: participantes del evento

Pantalla: **`/admin/participantes`**, ahora la lista de asistencia de **un evento**: se elige el evento, y se agrega, importa, pasa lista, excluye del sorteo y quita de la lista. Módulo: `core` (`event-participant-routes.ts`, `event-participant-service.ts`, `event-participant-repository.ts`, `event-participant-import.ts`; el helper SSE es `src/shared/http/sse.ts`).

**Cambios respecto de la feature 1:**
- Se **retira `/api/contactos`** completo (lista, alta, edición, desactivar, reactivar, borrar e importaciones): responde `404 No encontrado`. No queda ningún endpoint de personas sueltas.
- Las personas (`contacts`) **ya no tienen estado global**: se borran `status`, `deactivationKind`, `deactivationReason` y `deactivatedAt`. La asistencia y la exclusión del sorteo son **de cada evento**.
- El registro del participante (`/api/participantes/registro`, `/api/participantes/me`) **no cambia**.

**Acceso de todas las rutas:** Admin (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (`data: null`). Se omite de las tablas de errores.

**Errores que comparten todas las rutas `/api/eventos/:eventoId/participantes...`:**

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `eventoId` o `participanteId` que no son uuid (`path: "eventoId"` / `"participanteId"`), o body/query inválidos. | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe (el mismo error de `GET /api/eventos/:id`). | `null` |
| 404 | `Participante no encontrado` | `Puede que lo hayan quitado de la lista. Actualizá la lista.` | El participante no existe **en ese evento** (incluye el de otro evento). Solo en las rutas con `:participanteId`. | `null` |

### El boleto

- Se asigna **al entrar a la lista**, consecutivo por evento (1, 2, 3…), con un contador atómico (`events.last_ticket_number`) dentro de la misma transacción que el alta: dos altas simultáneas nunca repiten número.
- **Los números no se reutilizan.** Si se quita a alguien de la lista, su número queda libre para siempre; la próxima alta toma el siguiente del contador. Si esa persona se vuelve a agregar, recibe un boleto **nuevo**.
- Cada evento tiene su propia numeración.
- Viaja como **número** (`boleto: 12`). El formato `#012` (tres dígitos con ceros a la izquierda) lo arma el frontend.
- **Búsqueda por boleto:** `buscar` = `#12` o `#012` busca **solo** el boleto 12 (exacto). `12` o `012` (sin `#`) encuentra el boleto 12 además de lo que coincida por nombre o identidad parcial, y el del boleto exacto va primero.

### Esquemas

Copiados textual de `src/modules/core/validators.ts` (sección "Feature 2, fase 2"). El nombre (`contactNameSchema`: `trim`, 2 a 100) y la identidad (`identidadSchema`: 13 dígitos con o sin guiones, se devuelve **siempre con guiones**) son los de la fase 4.

```ts
export const IMPORT_MAX_ROWS = 50_000;
export const EXCLUSION_REASON_MESSAGE = 'Escribí el motivo (3 a 200 caracteres).';

export const participanteEventoSchema = z.object({
    id: z.uuid(),
    boleto: z.number().int().min(1),
    persona: z.object({
        id: z.uuid(),
        name: z.string(),
        identidad: z.string().regex(/^\d{4}-\d{4}-\d{5}$/)
    }),
    asistencia: z.enum(['invitado', 'presente']),
    presenteEn: z.iso.datetime().nullable(),
    presentePor: z.enum(['admin', 'qr']).nullable(),
    excluido: z.boolean(),
    exclusion: z.object({ motivo: z.string(), fecha: z.iso.datetime() }).nullable(),
    agregadoPor: z.enum(['importacion', 'manual', 'qr']),
    createdAt: z.iso.datetime()
});

export const participanteEventoDataSchema = z.object({ participante: participanteEventoSchema });

export const eventoParticipantesParamsSchema = z.object({
    eventoId: z.uuid({ message: 'El id del evento no es válido.' })
});
export const participanteEventoParamsSchema = z.object({
    eventoId: z.uuid({ message: 'El id del evento no es válido.' }),
    participanteId: z.uuid({ message: 'El id del participante no es válido.' })
});

export const listarParticipantesQuerySchema = z.object({
    buscar: z.string().trim().max(100, { message: 'La búsqueda admite hasta 100 caracteres.' }).optional(),
    estado: z
        .enum(['todos', 'invitados', 'presentes', 'excluidos'], {
            message: 'El estado debe ser todos, invitados, presentes o excluidos.'
        })
        .default('todos'),
    pagina: z.coerce.number({ message: 'La página debe ser un número.' }).int()
        .min(1, { message: 'La página mínima es 1.' }).default(1),
    porPagina: z.coerce.number({ message: 'El tamaño de página debe ser un número.' }).int()
        .min(1, { message: 'El tamaño de página mínimo es 1.' })
        .max(100, { message: 'El tamaño de página máximo es 100.' }).default(50)
});

export const listarParticipantesDataSchema = z.object({
    participantes: z.array(participanteEventoSchema),
    resumen: z.object({
        total: z.number().int(), invitados: z.number().int(),
        presentes: z.number().int(), excluidos: z.number().int()
    }),
    paginacion: z.object({
        pagina: z.number().int(), porPagina: z.number().int(),
        total: z.number().int(), totalPaginas: z.number().int()
    })
});

export const agregarParticipanteBodySchema = z.object(
    { name: contactNameSchema, identidad: identidadSchema },
    { message: 'Enviá el nombre y la identidad.' }
);

export const editarParticipanteBodySchema = z
    .object(
        { name: contactNameSchema.optional(), identidad: identidadSchema.optional() },
        { message: 'Enviá el nombre o la identidad.' }
    )
    .refine((body) => body.name !== undefined || body.identidad !== undefined, {
        message: 'Enviá el nombre o la identidad.'
    });

export const asistenciaBodySchema = z.object(
    { presente: z.boolean({ message: 'presente debe ser verdadero o falso.' }) },
    { message: 'Enviá si está presente o no.' }
);

export const exclusionBodySchema = z.discriminatedUnion(
    'excluido',
    [
        z.object({
            excluido: z.literal(true),
            motivo: z
                .string({ message: EXCLUSION_REASON_MESSAGE })
                .trim()
                .min(3, { message: EXCLUSION_REASON_MESSAGE })
                .max(200, { message: EXCLUSION_REASON_MESSAGE })
        }),
        z.object({ excluido: z.literal(false) })
    ],
    { message: 'excluido debe ser verdadero o falso.' }
);

/** Valor crudo de una celda de la planilla: el backend valida cada fila, no el frontend. */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();

export const importarParticipantesBodySchema = z.object(
    {
        filas: z
            .array(
                z.object({ fila: z.number().int().min(1), name: celdaSchema, identidad: celdaSchema }),
                { message: 'Enviá las filas de la planilla.' }
            )
            .min(1, { message: 'La planilla no tiene filas para importar.' })
            .max(IMPORT_MAX_ROWS, { message: 'Podés importar hasta 50.000 filas por vez.' })
    },
    { message: 'Enviá las filas de la planilla.' }
);

export const importacionIdParamsSchema = z.object({ id: z.string().min(1) });
export const importacionEstadoSchema = z.enum(['procesando', 'terminada', 'fallida']);

export const importacionProgresoSchema = z.object({
    id: z.string(),
    eventoId: z.uuid(),
    estado: importacionEstadoSchema,
    total: z.number().int(),
    procesadas: z.number().int(),
    agregados: z.number().int(),
    personasNuevas: z.number().int(),
    yaEnLista: z.number().int(),
    invalidas: z.number().int(),
    repetidas: z.number().int()
});
export const importacionAvisoSchema = z.object({
    fila: z.number().int(), identidad: z.string(), motivo: z.string()
});
export const importacionSchema = importacionProgresoSchema.extend({
    avisosOmitidos: z.number().int()
});
export const importacionDataSchema = z.object({ importacion: importacionSchema });
export const importacionProgresoDataSchema = z.object({ importacion: importacionProgresoSchema });
export const importacionIniciadaDataSchema = z.object({
    importacion: z.object({ id: z.string(), eventoId: z.uuid(), total: z.number().int() })
});
```

Un participante (el mismo en todas las respuestas; un presente por QR y excluido, a modo de ejemplo completo):

```json
{
  "id": "5d0c3a58-7f1e-4b6a-9a52-1c8e4d7b2f10",
  "boleto": 12,
  "persona": { "id": "a3b1c2d4-0e5f-4a6b-8c7d-9e0f1a2b3c4d", "name": "Ana Pérez", "identidad": "0801-1999-00001" },
  "asistencia": "presente",
  "presenteEn": "2026-12-20T19:42:10.000Z",
  "presentePor": "qr",
  "excluido": true,
  "exclusion": { "motivo": "Es parte del comité organizador", "fecha": "2026-12-20T20:01:33.000Z" },
  "agregadoPor": "importacion",
  "createdAt": "2026-12-09T15:04:05.123Z"
}
```

Un invitado normal lleva `asistencia: "invitado"`, `presenteEn: null`, `presentePor: null`, `excluido: false`, `exclusion: null`.

### `GET /api/eventos/:eventoId/participantes`

- **Query:** `listarParticipantesQuerySchema`. **Éxito:** `200`, `title: "Participantes"`, `message: "Lista de participantes del evento."`, `data: ListarParticipantesData`.
- **`buscar`:** si empieza con `#` (`#12`, `#012`) busca **solo por boleto** (coincidencia exacta del número; no mira nombre ni identidad; `#` sin un número no encuentra nada). Sin `#` es un OR entre nombre (sin tildes ni mayúsculas, coincidencia parcial; `%` y `_` son literales), identidad (con o sin guiones, coincidencia parcial) y boleto exacto (`12` o `012`).
- **`estado`:** `todos`; `invitados` y `presentes` filtran por asistencia (incluyan o no excluidos); `excluidos` lista los excluidos (presentes o no).
- **Orden:** boleto ascendente; si `buscar` coincide exactamente con un boleto, ese participante va primero.
- **`resumen`:** del evento completo (no depende de `buscar` ni de `estado`). `invitados + presentes = total`; `excluidos` se cuenta aparte.
- **`paginacion.total`** es el total con `buscar` y `estado` aplicados.

```json
{
  "statusCode": 200,
  "title": "Participantes",
  "message": "Lista de participantes del evento.",
  "success": true,
  "data": {
    "participantes": [
      {
        "id": "5d0c3a58-7f1e-4b6a-9a52-1c8e4d7b2f10",
        "boleto": 12,
        "persona": { "id": "a3b1c2d4-0e5f-4a6b-8c7d-9e0f1a2b3c4d", "name": "Ana Pérez", "identidad": "0801-1999-00001" },
        "asistencia": "invitado",
        "presenteEn": null,
        "presentePor": null,
        "excluido": false,
        "exclusion": null,
        "agregadoPor": "manual",
        "createdAt": "2026-12-09T15:04:05.123Z"
      }
    ],
    "resumen": { "total": 240, "invitados": 180, "presentes": 60, "excluidos": 3 },
    "paginacion": { "pagina": 1, "porPagina": 50, "total": 1, "totalPaginas": 1 }
  }
}
```

Errores propios: `400 Datos inválidos` con `path` `estado`, `pagina`, `porPagina` o `buscar`. Una lista vacía es `200` con `participantes: []`, `totalPaginas: 0`.

### `POST /api/eventos/:eventoId/participantes`

- **Body:** `agregarParticipanteBodySchema`. **Éxito:** `201`, `title: "Participante agregado"`, `message: "Participante agregado."`, `data: ParticipanteEventoData`.
- Si la persona no existe, se crea (`origin = 'manual'`). Si existe (por identidad, en cualquier formato), se reutiliza y **se conserva su nombre**; si el nombre mandado es distinto, la respuesta trae `warnings: ["Esa identidad ya estaba registrada como «<nombre>»; se conservó ese nombre."]`.
- Queda `invitado`, `agregadoPor: "manual"`, con el boleto siguiente.

```json
{
  "statusCode": 201,
  "title": "Participante agregado",
  "message": "Participante agregado.",
  "success": true,
  "data": {
    "participante": {
      "id": "5d0c3a58-7f1e-4b6a-9a52-1c8e4d7b2f10",
      "boleto": 13,
      "persona": { "id": "a3b1c2d4-0e5f-4a6b-8c7d-9e0f1a2b3c4d", "name": "Ana Pérez", "identidad": "0801-1999-00001" },
      "asistencia": "invitado",
      "presenteEn": null,
      "presentePor": null,
      "excluido": false,
      "exclusion": null,
      "agregadoPor": "manual",
      "createdAt": "2026-12-09T15:04:05.123Z"
    }
  },
  "warnings": ["Esa identidad ya estaba registrada como «Ana Pérez»; se conservó ese nombre."]
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Nombre (`name`) o identidad (`identidad`) inválidos, o body que no es un objeto (`path: ""`). | `[{ path, message }]` |
| 409 | `Ya está en la lista` | `<nombre> ya tiene el boleto #<n> en este evento.` (`n` con tres dígitos: `#012`) | Esa persona ya está en la lista del evento. | `{ "path": ["identidad"] }` |

```json
{
  "message": "Ana Pérez ya tiene el boleto #012 en este evento.",
  "data": { "path": ["identidad"] },
  "title": "Ya está en la lista",
  "success": false,
  "statusCode": 409
}
```

### `PATCH /api/eventos/:eventoId/participantes/:participanteId`

- **Body:** `editarParticipanteBodySchema`. **Éxito:** `200`, `title: "Participante actualizado"`, `message: "Participante actualizado."`, `data: ParticipanteEventoData`.
- Edita **a la persona** (es global: nombre e identidad no son de un evento). Si esa persona está en más de un evento, `warnings: ["El cambio se ve en los <n> eventos de esta persona."]` con `n` el total de eventos en los que está.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Body vacío (`path: ""`, `Enviá el nombre o la identidad.`), nombre o identidad inválidos. | `[{ path, message }]` |
| 409 | `Identidad repetida` | `Ya hay una persona con esa identidad: <nombre>.` | La identidad es de otra persona. | `{ "path": ["identidad"] }` |

### `PUT /api/eventos/:eventoId/participantes/:participanteId/asistencia`

- **Body:** `asistenciaBodySchema` (`{ "presente": true | false }`). **Éxito:** `200`, `data: ParticipanteEventoData`; `title`/`message`: `Marcado como presente` / `Marcado como invitado`.
- Marcar: `asistencia: "presente"`, `presenteEn = ahora`, `presentePor: "admin"`. **Idempotente:** marcar a alguien que ya está presente (también por QR) no cambia su hora ni su origen. Desmarcar: `invitado` con `presenteEn` y `presentePor` en `null`.
- Errores propios: `400 Datos inválidos` (`path: "presente"`).

### `PUT /api/eventos/:eventoId/participantes/:participanteId/exclusion`

- **Body:** `exclusionBodySchema`: `{ "excluido": true, "motivo": "..." }` o `{ "excluido": false }`. **Éxito:** `200`, `data: ParticipanteEventoData`; `title`/`message`: `Excluido del sorteo` / `Incluido en el sorteo`.
- Excluir: `excluido: true`, `exclusion: { motivo, fecha: ahora }`. Volver a excluir a un excluido actualiza el motivo y la fecha. Incluir limpia `exclusion` (`null`). Excluir no cambia la asistencia.
- Errores propios: `400 Datos inválidos`: sin `motivo` o fuera de 3 a 200 caracteres (`path: "motivo"`, `Escribí el motivo (3 a 200 caracteres).`); `excluido` ausente o no booleano (`path: "excluido"`).

### `DELETE /api/eventos/:eventoId/participantes/:participanteId`

- **Éxito:** `200`, `title: "Participante quitado de la lista"`, `message: "Participante quitado de la lista."`, sin `data` (`data: null`).
- **La persona no se borra:** queda para otros eventos y para volver a agregarla (con boleto nuevo).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 409 | `No se puede quitar de la lista` | `Tiene fotos o ganó un premio en este evento.` | Una clave foránea lo impide (tiene fotos en el álbum o ganó un premio en Sorteos). | `null` |

### Importación masiva por evento

**Flujo que sigue el frontend:** el navegador lee el Excel/CSV y manda **todas las filas crudas** en un solo `POST` → recibe `202` con el `id` → abre el stream SSE y muestra el avance → al llegar `fin`, refresca la lista del evento y muestra el resumen y los avisos.

**Ciclo de vida** (igual que la fase 5, adaptado a la lista de un evento):

1. `POST /api/eventos/:eventoId/participantes/importaciones` valida el body (1 a 50.000 filas) y que el evento exista. Si hay otra importación en curso **en todo el servidor**: `409`. Si no, crea la importación en memoria (`estado: 'procesando'`) y responde `202` **antes** de procesar.
2. En segundo plano procesa por **lotes de 500 filas**. Cada fila se valida con los esquemas de la fase 4. La **primera** aparición de una identidad dentro del archivo gana; las siguientes son `repetidas`. Por cada fila válida: crea la persona si no existe (`origin = 'importacion'`; **el nombre de las que ya existen se conserva**) y la agrega a la lista del evento (`agregadoPor: "importacion"`, con su boleto). **Solo se saltea si ya estaba en la lista de ese evento** (`yaEnLista`); una persona que existe pero no estaba en esta lista **sí se agrega**.
3. Los boletos de un lote se reservan con una sola actualización del contador y se asignan **en el orden de las filas** del archivo.
4. Termina en `terminada` (las filas inválidas solo se avisan) o en `fallida` (error inesperado; lo agregado hasta ahí **queda**). Si el evento se borrara a mitad de camino (no debería poder: la FK lo impide si ya tiene participantes), termina en `fallida` con un mensaje claro, nunca un `500`.
5. El estado **vive en memoria** (una sola instancia) y se conserva **15 minutos** después de terminar; pasado ese tiempo el `id` responde `404`.
6. **Una sola importación a la vez en todo el servidor** (aunque sea de otro evento). Si el backend se reinicia a mitad de camino se pierde el estado, pero lo agregado queda y **reimportar el mismo archivo es seguro** (lo que ya está en la lista se saltea).

**Contadores:** `procesadas = agregados + yaEnLista + invalidas + repetidas`. `personasNuevas <= agregados` (de los agregados, cuántos eran personas que no existían). `total` = filas enviadas.

**Avisos (`warnings`):** una entrada por fila **inválida o repetida en el archivo**, `{ fila, identidad, motivo }`, en el orden del archivo. Motivos (texto fijo): `Identidad inválida` (se avisa esta aunque el nombre también falle), `Nombre vacío o muy corto`, `Nombre demasiado largo`, `Repetida en la fila 12`. Las que ya estaban en la lista **no** se listan (solo se cuentan en `yaEnLista`). Máximo 1.000 avisos; el resto se cuenta en `importacion.avisosOmitidos`.

#### `POST /api/eventos/:eventoId/participantes/importaciones`

- **Body:** `importarParticipantesBodySchema` (no lleva nombre de archivo). **Esta ruta acepta hasta 10 MB de JSON** (el resto de la API sigue en 1 MB). Los valores llegan crudos: una celda puede ser texto, número o `null`/ausente (se trata como vacía).
- **Éxito:** `202`, `title: "Importación iniciada"`, `message: "Importación iniciada."`, `data: ImportacionIniciadaData`.

```json
{
  "statusCode": 202,
  "title": "Importación iniciada",
  "message": "Importación iniciada.",
  "success": true,
  "data": {
    "importacion": {
      "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b",
      "eventoId": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
      "total": 12000
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `filas` ausente o vacía (`path: "filas"`, `La planilla no tiene filas para importar.`), más de 50.000 (`Podés importar hasta 50.000 filas por vez.`), una fila sin `fila` numérica (`path: "filas.3.fila"`). | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe. | `null` |
| 409 | `Importación en curso` | `Esperá a que termine la importación anterior.` | Ya hay una `procesando` (de este u otro evento). | `{ "importacion": { "id": "...", "eventoId": "..." } }` (el `eventoId` es el de la que corre: el frontend lo usa para avisar de qué evento es y reengancharse a su stream) |
| 413 | `Solicitud demasiado grande` | `El cuerpo de la solicitud supera el tamaño permitido.` | El JSON pasa de 10 MB. | `null` |

```json
{
  "message": "Esperá a que termine la importación anterior.",
  "data": { "importacion": { "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b", "eventoId": "7a2d9e10-4c3b-4f8e-8d6a-5b1c0e9f3a21" } },
  "title": "Importación en curso",
  "success": false,
  "statusCode": 409
}
```

#### `GET /api/participantes/importaciones/:id`

- **Acceso:** Admin. No lleva el evento en la ruta: la importación ya sabe de qué evento es (`importacion.eventoId`).
- **Qué hace:** el mismo estado que el stream, como `ApiResponse` normal (sirve si el stream se corta y para que un `401` pase por Axios). `warnings` trae los avisos acumulados hasta ese momento.
- **Éxito:** `200`, `title: "Importación"`, `data: ImportacionData`. **Errores:** `404 Importación no encontrada` / `Puede que haya vencido o que el servidor se haya reiniciado.` (`data: null`).

```json
{
  "statusCode": 200,
  "title": "Importación",
  "message": "Procesadas 12000 de 12000 filas.",
  "success": true,
  "data": {
    "importacion": {
      "id": "0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b",
      "eventoId": "0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11",
      "estado": "terminada",
      "total": 12000,
      "procesadas": 12000,
      "agregados": 11500,
      "personasNuevas": 9800,
      "yaEnLista": 480,
      "invalidas": 12,
      "repetidas": 8,
      "avisosOmitidos": 0
    }
  },
  "warnings": [
    { "fila": 15, "identidad": "0801-1997-0464", "motivo": "Identidad inválida" },
    { "fila": 230, "identidad": "0801-1990-00001", "motivo": "Repetida en la fila 12" }
  ]
}
```

#### `GET /api/participantes/importaciones/:id/eventos` (SSE)

- **Acceso:** Admin (la cookie viaja con `new EventSource(url, { withCredentials: true })`). Los errores **antes** de abrir el stream son `ApiError` JSON normales: `401 Sesión expirada` y `404 Importación no encontrada`. Ante un error de conexión, el frontend consulta `GET /api/participantes/importaciones/:id` para distinguir `401`/`404`.
- **Headers:** `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Eventos.** Cada uno trae `event:`, `id:` (entero incremental por conexión, desde 1) y `data:` (**una línea** de JSON con el `ApiResponse`/`ApiError` completo). Al conectarse manda **enseguida** el estado actual (`progreso` si sigue procesando; `fin` o `fallo` si ya terminó).

| Evento | Cuándo | Cuerpo (`data` del evento) |
|---|---|---|
| `progreso` | Al conectarse (si sigue procesando) y después de **cada lote**. | `ApiResponse` `200` `Importando participantes`, message `Procesadas {procesadas} de {total} filas.`, `data: { importacion: ImportacionProgreso }` |
| `fin` | Terminó. Después el servidor **cierra** el stream. | `ApiResponse` `200` `Importación terminada`, message (ver abajo), `data: ImportacionData`, `warnings: ImportacionAviso[]` |
| `fallo` | Error inesperado. Lo agregado queda. Después el servidor cierra el stream. | `ApiError` `500` `La importación se interrumpió`, message `Se agregaron {agregados} participantes antes de que se interrumpiera. Podés volver a importar el mismo archivo: los que ya están en la lista se saltean.` (singular con 1; si el evento ya no existe: `El evento ya no existe. La importación se canceló.`), `data: ImportacionData`, sin `warnings` |

No existe un evento `error` (chocaría con el de conexión de `EventSource`). Cada ~15 segundos llega un comentario `: ping`. Después de `fin` o `fallo` el servidor cierra: el frontend llama `close()` apenas los recibe.

**Mensaje de `fin`:** `Se agregaron {agregados} participantes a la lista ({yaEnLista} ya estaban).`, en singular/plural y **sin la parte en cero** (si `yaEnLista` es 0 no lleva paréntesis; si `agregados` es 0 empieza con `No se agregó ningún participante`):
- `Se agregaron 11500 participantes a la lista (480 ya estaban).`
- `Se agregó 1 participante a la lista (1 ya estaba).`
- `Se agregaron 30 participantes a la lista.`
- `No se agregó ningún participante a la lista (480 ya estaban).`
- `No se agregó ningún participante a la lista.`

Las filas inválidas y repetidas no entran en el mensaje: van en `warnings` y en los contadores.

**Ejemplo crudo del stream** (`curl -N`; cada `data:` va en una sola línea, acá se corta por legibilidad):

```
event: progreso
id: 1
data: {"statusCode":200,"title":"Importando participantes","message":"Procesadas 500 de 1200 filas.","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","eventoId":"0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11","estado":"procesando","total":1200,"procesadas":500,"agregados":490,"personasNuevas":420,"yaEnLista":6,"invalidas":3,"repetidas":1}}}

: ping

event: fin
id: 2
data: {"statusCode":200,"title":"Importación terminada","message":"Se agregaron 1180 participantes a la lista (11 ya estaban).","success":true,"data":{"importacion":{"id":"0b7c1e52-3f0a-4d56-8a5e-9c1f2d3e4a5b","eventoId":"0b1f6c1e-5d0e-4a53-9a43-3d1d8f0f6a11","estado":"terminada","total":1200,"procesadas":1200,"agregados":1180,"personasNuevas":900,"yaEnLista":11,"invalidas":6,"repetidas":3,"avisosOmitidos":0}},"warnings":[{"fila":15,"identidad":"0801-1997-0464","motivo":"Identidad inválida"}]}
```

### Datos de prueba y modo mocks

- Hace falta la cookie de admin (login con el usuario inicial, fase 3) y un evento (`GET /api/eventos`; la base de desarrollo trae "CENA 2027").
- Archivo mínimo de importación: `{"filas":[{"fila":2,"name":"Ana Pérez","identidad":"0801199900001"},{"fila":3,"name":"X","identidad":"123"}]}`: agrega 1 participante y avisa 1 fila (`Identidad inválida`).
- En mocks (MSW): devolver los ejemplos de arriba; para el stream, un handler que emita los eventos de ejemplo. Incluir un presente por QR, un excluido y una importación con avisos.

**Probar a mano** (backend en `localhost:3000`; la cookie sale del login con las credenciales `ADMIN_INITIAL_*` del `.env`):

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
E=http://localhost:3000/api/eventos/<eventoId>/participantes
curl -b cookies.txt "$E?buscar=%23012&estado=todos&pagina=1&porPagina=50"
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' $E
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"name":"Ana P."}' $E/<participanteId>
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"presente":true}' $E/<participanteId>/asistencia
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"excluido":true,"motivo":"Es del comité"}' $E/<participanteId>/exclusion
curl -b cookies.txt -X DELETE $E/<participanteId>
curl -b cookies.txt -H 'content-type: application/json' -d @importacion.json $E/importaciones
curl -N -b cookies.txt http://localhost:3000/api/participantes/importaciones/<importacionId>/eventos
curl -b cookies.txt http://localhost:3000/api/participantes/importaciones/<importacionId>
```

## Feature 2, fase 3: entrada al evento

Pantallas: **`/`** (con el teléfono registrado, el listado de álbumes: los eventos en cuya lista está la persona) y **`/evento/<slug>`** (el destino del QR). Módulo: `core` (`participant-routes.ts`, `event-participant-repository.ts`).

**El flujo:**
- El invitado escanea el QR (`/evento/<slug>`). Si el teléfono no está registrado, el frontend lo manda al registro de `/` y después vuelve al evento. **El registro no cambia.**
- **La lista del Admin decide quién entra.** Si la persona del token está en la lista de ese evento, entra (`200`); si no, `403` y el frontend muestra el aviso. Quien no está en la lista igual queda registrado: si el Admin lo agrega después, entra sin volver a registrarse.
- **Entrar no marca presente ni suma a la lista.** "Presente" lo marca solo el Admin al pasar lista y solo cuenta para el sorteo. Las dos rutas son de **solo lectura**: no modifican `event_participants` (ni asistencia ni boleto) y no tocan `last_seen_at`.
- Los valores `qr` de `presentePor` y `agregadoPor` (contrato de la fase 2) ya no los produce nadie; siguen en el enum.
- Un participante **excluido del sorteo** entra igual y la respuesta **no** lo dice (ni la asistencia): el participante solo ve el evento y su boleto.

**Acceso de las dos rutas:** participante, header `X-Device-Token` (`requireParticipant`). Comparten este error (se omite de las tablas):

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Sin header, token inventado o persona borrada. En una ruta del evento, el frontend borra el registro del teléfono y manda a `/`. | `null` |

### Esquema

Copiado textual de `src/modules/core/validators.ts` (sección "Feature 2, fase 3"). Es lo que ve el participante: **sin** `id`, `url` ni fechas de auditoría, y **sin** asistencia ni exclusión. `boleto` es el número de la persona en ese evento (el frontend lo muestra como `#012`).

```ts
export const eventoParticipanteSchema = z.object({
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    boleto: z.number().int().min(1)
});

export const eventosParticipanteDataSchema = z.object({ eventos: z.array(eventoParticipanteSchema) });
export const eventoParticipanteDataSchema = z.object({ evento: eventoParticipanteSchema });
```

### `GET /api/participantes/me/eventos`

Los eventos en cuya lista está la persona del token, del más reciente al más viejo (`eventDate` desc, después fecha de creación desc). **Sin paginación.** Si la quitan de la lista de un evento, ese evento deja de aparecer. No hay params ni query.

`200` `Tus eventos` / `Eventos en los que estás en la lista.`:

```json
{
  "statusCode": 200,
  "title": "Tus eventos",
  "message": "Eventos en los que estás en la lista.",
  "success": true,
  "data": {
    "eventos": [
      {
        "slug": "fiesta-de-fin-de-ano-2026",
        "name": "Fiesta de Fin de Año 2026",
        "description": "Salón principal, 7 p. m.",
        "eventDate": "2026-12-20",
        "boleto": 12
      },
      {
        "slug": "cena-2026",
        "name": "Cena 2026",
        "description": null,
        "eventDate": "2026-06-05",
        "boleto": 3
      }
    ]
  }
}
```

Sin eventos (`200`, misma `title` y `message`):

```json
{
  "statusCode": 200,
  "title": "Tus eventos",
  "message": "Eventos en los que estás en la lista.",
  "success": true,
  "data": { "eventos": [] }
}
```

Errores: solo el `401` de arriba.

### `GET /api/participantes/me/eventos/:slug`

Entrar a un evento por su slug (el del QR). Param `slug`: **cualquier texto**; no se valida con 400.

`200` `Evento` / `Estás en la lista de este evento.`:

```json
{
  "statusCode": 200,
  "title": "Evento",
  "message": "Estás en la lista de este evento.",
  "success": true,
  "data": {
    "evento": {
      "slug": "fiesta-de-fin-de-ano-2026",
      "name": "Fiesta de Fin de Año 2026",
      "description": null,
      "eventDate": "2026-12-20",
      "boleto": 12
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | El evento existe pero la persona no está en su lista (nunca estuvo, o el Admin la quitó). | `null` |
| 404 | `Evento no disponible` | `Este evento ya no está disponible.` | No hay evento con ese slug. **Un slug con formato inválido (`ABC`, `a`) también es `404`, no `400`:** para el participante es una URL que no existe. | `null` |

```json
{
  "message": "Tu identidad no está en la lista de este evento. Hablá con el organizador.",
  "data": null,
  "title": "No estás en la lista",
  "success": false,
  "statusCode": 403
}
```

```json
{
  "message": "Este evento ya no está disponible.",
  "data": null,
  "title": "Evento no disponible",
  "success": false,
  "statusCode": 404
}
```

```json
{
  "message": "Registrate para continuar.",
  "data": null,
  "title": "Registro no encontrado",
  "success": false,
  "statusCode": 401
}
```

### Reglas

- La lista del Admin decide la entrada; entrar no marca presente, no suma a la lista ni cambia el boleto.
- Orden de las comprobaciones: `401` (token) → `404` (slug sin evento, incluido el de formato inválido) → `403` (no está en la lista) → `200`.
- Las respuestas nunca llevan la identidad de otras personas ni datos del Admin.

### Cambio de textos (Admin, fase 1 de la feature 2)

"dirección" pasa a "enlace" (ya actualizado arriba en la sección "Feature 2, fase 1: eventos"):
- `409` `Slug repetido`: `Ya hay un evento con ese enlace. Elegí otro.`
- `warnings` del `PATCH /api/eventos/:id` al cambiar el slug: `El enlace del evento cambió: los QR impresos antes dejan de funcionar.`

### Probar a mano

Un token de prueba: registrar a la persona (`POST /api/participantes/registro`, devuelve `data.token`), y con la cookie del Admin (login con `ADMIN_INITIAL_*` del `.env`) agregarla a la lista del evento (`POST /api/eventos/<eventoId>/participantes` con la misma identidad).

```bash
curl -s -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' http://localhost:3000/api/participantes/registro   # data.token
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"0801199900001"}' http://localhost:3000/api/eventos/<eventoId>/participantes
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/participantes/me/eventos
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/participantes/me/eventos/<slug>
```

## Feature 3, fase 1: subida de fotos

Pantallas: **`/evento/<slug>/subir`** (el participante elige fotos y se suben en segundo plano) y el borrado del Admin (la pantalla de moderación llega en la fase 3). Módulo: **`photos`** (`src/modules/photos`; solo importa de `core`).

### Reglas generales

- **Quién sube:** cualquier persona **de la lista del evento** (presente o no), en cualquier momento mientras el evento exista. Autenticación: header `X-Device-Token` (`requireParticipant`). Las rutas de `/api/album/:slug/...` comparten estos errores (se omiten de las tablas):

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Sin header, token inventado o persona borrada. | `null` |
| 404 | `Evento no disponible` | `Este evento ya no está disponible.` | No hay evento con ese slug (también con formato inválido). | `null` |
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | El evento existe pero la persona no está en su lista. | `null` |

  El orden es `401` → `429` (solo la subida) → `404` → `403` → el resto (archivo y campos). Se resuelve la lista **antes** de leer el archivo.
- **Una foto por request.** Cada archivo se sube con su propio `POST` y su propio `uploadId`.
- **Procesamiento del servidor (siempre vuelve a codificar):** se aplica la orientación EXIF; el lado mayor queda en **2560 px como máximo** (sin agrandar); sale **JPEG calidad 85 sin metadatos** (nada de GPS, ni EXIF, ni perfil); si el original tiene transparencia (PNG/WebP), el fondo es **blanco**. La miniatura es JPEG calidad 75 con el lado mayor de **640 px**. `ancho` y `alto` son los de la imagen ya procesada (y girada). Una imagen de más de 60 megapíxeles se rechaza con `415`.
- **El formato se detecta por el contenido**, no por la extensión ni por el `Content-Type` del archivo. Solo JPEG, PNG y WebP. Los GIF, HEIC, videos, PDF o un `.txt` renombrado a `.jpg` dan `415`.
- **Idempotencia:** `uploadId` (UUID) es **único en todo el sistema**.
  - Mismo `uploadId` de **la misma persona y el mismo evento**: `200` con la foto ya guardada (mismo `data` que el `201`), sin procesar ni guardar otra. El frontend reintenta con el mismo `uploadId` hasta tener respuesta.
  - Dos requests simultáneos con el mismo `uploadId`: una sola foto; el que pierde devuelve la existente (`200`).
  - `uploadId` que ya usó **otra persona u otro evento**: `409`.
- **Rate limit:** 60 subidas por minuto **por teléfono** (por el token, no por la IP: en un evento todos comparten el wifi). Cuentan todos los intentos. `429`.
- **Las imágenes no son JSON** (única excepción de la API, junto con el QR): `GET /api/fotos/:fotoId/imagen` y `.../miniatura` devuelven `image/jpeg`. Sus errores sí son `ApiError`.
- Las respuestas nunca llevan la identidad de nadie: el autor es solo `autor.nombre`.

### Esquemas

Copiados textual de `src/modules/photos/validators.ts`.

```ts
export const MAX_MB_PER_PHOTO = 15;
export const PHOTO_FORMATS = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const UPLOAD_ID_MESSAGE = 'El ID de subida no es válido.';
export const DESCRIPTION_MESSAGE = 'La descripción admite hasta 300 caracteres.';
export const PHOTO_FILE_MESSAGE = 'Elegí una foto para subir.';

/** Descripción: sin espacios en los extremos, hasta 300 caracteres; vacía se guarda `null`. */
export const descripcionSchema = z
    .string({ message: DESCRIPTION_MESSAGE })
    .trim()
    .max(300, { message: DESCRIPTION_MESSAGE })
    .transform((value) => (value === '' ? null : value));

export const fotoSchema = z.object({
    id: z.uuid(),
    descripcion: z.string().nullable(),
    ancho: z.number().int(),
    alto: z.number().int(),
    autor: z.object({ nombre: z.string() }),
    createdAt: z.iso.datetime(),
    urls: z.object({ imagen: z.string(), miniatura: z.string() })
});
export const fotoDataSchema = z.object({ foto: fotoSchema });

export const albumConfigDataSchema = z.object({
    maxFotosPorSubida: z.number().int().min(1),
    maxMbPorFoto: z.number().int().min(1),
    formatos: z.array(z.string())
});

/** Campos de texto del multipart de POST /api/album/:slug/fotos (el archivo `foto` se valida aparte). */
export const subirFotoBodySchema = z.object({
    uploadId: z.uuid({ message: UPLOAD_ID_MESSAGE }),
    descripcion: descripcionSchema.optional()
});

/** Body de PATCH /api/album/:slug/fotos/:fotoId */
export const editarFotoBodySchema = z.object(
    { descripcion: descripcionSchema.nullable() },
    { message: DESCRIPTION_MESSAGE }
);
```

`urls` son **rutas relativas** (`/api/fotos/<id>/imagen`, `/api/fotos/<id>/miniatura`): sirven tal cual en un `<img src>` (el navegador habla con el nginx del frontend, mismo origen).

### `GET /api/album/config` (público)

`200` `Configuración del álbum` / `Límites de la subida de fotos.` (el frontend lo usa para el contador y los avisos; `maxFotosPorSubida` sale de `MAX_PHOTOS_PER_UPLOAD`):

```json
{
  "statusCode": 200,
  "title": "Configuración del álbum",
  "message": "Límites de la subida de fotos.",
  "success": true,
  "data": {
    "maxFotosPorSubida": 4,
    "maxMbPorFoto": 15,
    "formatos": ["image/jpeg", "image/png", "image/webp"]
  }
}
```

### `POST /api/album/:slug/fotos` (participante en la lista)

`multipart/form-data` (no JSON; **no** pongas el `Content-Type` a mano: el navegador agrega el `boundary`):

| Campo | Tipo | Obligatorio | Notas |
|---|---|---|---|
| `foto` | archivo | sí | JPEG, PNG o WebP, hasta **15 MB**. Un solo archivo. |
| `uploadId` | texto (UUID) | sí | Lo genera el frontend por archivo (`crypto.randomUUID()`) y lo reusa en cada reintento. |
| `descripcion` | texto | no | Hasta 300 caracteres tras el `trim`; vacío = sin descripción. |

`201` `Foto compartida` / `Tu foto ya está en el álbum.` (el reintento de un `uploadId` ya guardado: `200`, mismo `data`):

```json
{
  "statusCode": 201,
  "title": "Foto compartida",
  "message": "Tu foto ya está en el álbum.",
  "success": true,
  "data": {
    "foto": {
      "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
      "descripcion": "El brindis",
      "ancho": 1920,
      "alto": 1280,
      "autor": { "nombre": "Ana Pérez" },
      "createdAt": "2026-12-20T20:15:42.123Z",
      "urls": {
        "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
        "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
      }
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Falta el archivo (`path: "foto"`, `Elegí una foto para subir.`; también si el archivo viene en otro campo), `uploadId` ausente o que no es UUID (`path: "uploadId"`), `descripcion` de más de 300 (`path: "descripcion"`). | `[{ path: "foto" \| "uploadId" \| "descripcion", message }]` |
| 409 | `ID de subida repetido` | `Generá un ID nuevo para esta foto.` | El `uploadId` ya lo usó otra persona u otro evento. | `null` |
| 413 | `Foto muy pesada` | `La foto supera los 15 MB.` | El archivo pesa más de 15 MB. | `null` |
| 415 | `Formato no soportado` | `Solo se pueden subir fotos JPEG, PNG o WebP.` | El contenido no es JPEG, PNG ni WebP, no se puede leer, o es de más de 60 megapíxeles. | `null` |
| 429 | `Demasiadas fotos` | `Esperá un minuto y volvé a probar.` | Más de 60 subidas en un minuto desde el mismo teléfono. | `null` |

```json
{ "message": "Solo se pueden subir fotos JPEG, PNG o WebP.", "data": null, "title": "Formato no soportado", "success": false, "statusCode": 415 }
```

```json
{
  "message": "Revisa los campos marcados.",
  "data": [{ "path": "foto", "message": "Elegí una foto para subir." }],
  "title": "Datos inválidos",
  "success": false,
  "statusCode": 400
}
```

### `PATCH /api/album/:slug/fotos/:fotoId` (participante en la lista, solo el autor)

Body JSON `{ "descripcion": "texto" | "" | null }` (la clave es obligatoria; `""` y `null` quitan la descripción). `fotoId` que no es UUID es un `404`.

`200` `Descripción guardada` / `Guardamos la descripción de tu foto.`, `data: { foto }` (la misma forma de arriba).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `descripcion` ausente, que no es texto ni `null`, o de más de 300 (`path: "descripcion"`). | `[{ path, message }]` |
| 403 | `No es tu foto` | `Solo quien subió la foto puede cambiar la descripción.` | La foto es de otro participante del evento. | `null` |
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | No hay foto con ese id **en ese evento** (incluye la de otro evento y la oculta por el Admin). | `null` |

### `GET /api/fotos/:fotoId/imagen` y `GET /api/fotos/:fotoId/miniatura` (públicos por id)

Sin autenticación: un `<img>` no manda el `X-Device-Token`, y el id es un UUID imposible de adivinar. `200` con el binario `image/jpeg` y los headers `Cache-Control: private, max-age=3600` y `X-Content-Type-Options: nosniff`. La imagen tiene el lado mayor ≤ 2560 px; la miniatura ≤ 640 px.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | No existe (o el id no es UUID), está oculta por el Admin o falta el archivo. **JSON** (`ApiError`), no imagen. | `null` |

### `DELETE /api/fotos/:fotoId` (Admin)

Cookie del Admin (`requireAdmin`). Borra la fila y los dos archivos (si un archivo ya no está, no es error). `200` `Foto eliminada` / `La foto se eliminó del álbum.`, `data: null`.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `fotoId` que no es UUID (`path: "fotoId"`). | `[{ path, message }]` |
| 401 | `Sesión expirada` | `Tu sesión terminó. Iniciá sesión nuevamente.` | Sin cookie de Admin válida. | `null` |
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | No existe. | `null` |

### Cambios en rutas existentes

- `DELETE /api/eventos/:eventoId/participantes/:participanteId`: el `409` pasa a `No se puede quitar de la lista` / `Tiene fotos o ganó un premio en este evento.` (ya actualizado arriba, en la fase 2 de la feature 2).
- `DELETE /api/eventos/:id` con fotos: sigue siendo el `409` de siempre (las fotos impiden borrar el evento).

### Probar a mano

Hace falta un token de alguien **en la lista de un evento**: registrar a la persona (`POST /api/participantes/registro`, `data.token`) y, con la cookie del Admin (`ADMIN_INITIAL_*` del `.env`), agregarla a la lista (`POST /api/eventos/<eventoId>/participantes`).

```bash
curl -s http://localhost:3000/api/album/config
curl -i -H 'X-Device-Token: <token>' -F "foto=@./foto.jpg" -F "uploadId=$(uuidgen)" -F "descripcion=El brindis" http://localhost:3000/api/album/<slug>/fotos
# Reintento con el mismo uploadId: 200 y la misma foto
curl -i -X PATCH -H 'X-Device-Token: <token>' -H 'content-type: application/json' -d '{"descripcion":"Nueva"}' http://localhost:3000/api/album/<slug>/fotos/<fotoId>
curl -o miniatura.jpg http://localhost:3000/api/fotos/<fotoId>/miniatura
curl -o imagen.jpg http://localhost:3000/api/fotos/<fotoId>/imagen
curl -i -b cookies.txt -X DELETE http://localhost:3000/api/fotos/<fotoId>
```

## Feature 3, fase 2: álbum en tiempo real

Pantallas: **`/evento/<slug>`** (el álbum: grilla con scroll infinito y tiempo real) y **`/f/<fotoId>`** (el detalle de una foto, también destino del QR de la foto). Módulo: `photos` (`src/modules/photos`).

### Reglas generales

- **Quién ve el álbum:** el participante **en la lista del evento** (header `X-Device-Token`, `requireParticipant`). Las rutas de `/api/album/:slug/...` comparten los mismos `401` / `404` / `403` de la fase 1 (`Registro no encontrado`, `Evento no disponible`, `No estás en la lista`), siempre en JSON y **antes** de abrir el stream. Las fotos **ocultas** (`hidden_at`) no aparecen en la lista, ni en el detalle, ni como vecinas, ni en la imagen o el QR: solo las ve el Admin (fase 3).
- **El token solo viaja en el header `X-Device-Token`**, también en el stream: el backend **no** lo acepta por query string ni por cookie. `EventSource` no puede mandar headers, así que el frontend lee el stream con `fetch` (cuerpo en streaming) y un parser SSE propio, y manda `Last-Event-ID` a mano al reconectar.
- **Orden del álbum:** de la más reciente a la más vieja (`created_at desc, id desc`).

### Esquemas

Copiados textual de `src/modules/photos/validators.ts` (sección "Fase 2"). `fotoSchema` es el de la fase 1.

```ts
export const ALBUM_PAGE_DEFAULT = 30;
export const ALBUM_PAGE_MAX = 60;
export const CURSOR_MESSAGE = 'El cursor no es válido.';
export const LIMIT_MESSAGE = 'El límite tiene que ser un número entre 1 y 60.';
export const SINCE_MESSAGE = 'El parámetro desde tiene que ser un número entero.';

/** Query de GET /api/album/:slug/fotos (el cursor es opaco: se manda tal cual lo devolvió el servidor). */
export const listarFotosQuerySchema = z.object({
    cursor: z.string({ message: CURSOR_MESSAGE }) /* se decodifica y valida; inválido => 400 path "cursor" */.optional(),
    limite: z.coerce
        .number({ message: LIMIT_MESSAGE })
        .int({ message: LIMIT_MESSAGE })
        .min(1, { message: LIMIT_MESSAGE })
        .max(ALBUM_PAGE_MAX, { message: LIMIT_MESSAGE })
        .default(ALBUM_PAGE_DEFAULT)
});

export const listarFotosDataSchema = z.object({
    fotos: z.array(fotoSchema),
    siguienteCursor: z.string().nullable(),
    total: z.number().int().min(0),
    ultimoCambio: z.number().int().min(0)
});

/** Query de GET /api/album/:slug/eventos (el `Last-Event-ID` va en el header). */
export const albumStreamQuerySchema = z.object({
    desde: z.coerce.number({ message: SINCE_MESSAGE }).int({ message: SINCE_MESSAGE }).min(0, { message: SINCE_MESSAGE }).optional()
});

export const detalleFotoDataSchema = z.object({
    foto: fotoSchema,
    evento: z.object({ slug: z.string(), name: z.string(), eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    anteriorId: z.uuid().nullable(),
    siguienteId: z.uuid().nullable(),
    esMia: z.boolean()
});

/** Payloads (`data:`) de los eventos SSE. */
export const albumEventoFotoSchema = z.object({ foto: fotoSchema, total: z.number().int().min(0) });
export const albumEventoIdSchema = z.object({ id: z.uuid(), total: z.number().int().min(0) });
export const albumResetSchema = z.object({ ultimoCambio: z.number().int().min(0) });

export const fotoQrQuerySchema = z.object({ formato: z.enum(['png', 'svg'], { message: 'El formato debe ser png o svg.' }).default('png') });
```

### `GET /api/album/:slug/fotos` (participante en la lista)

Las fotos **visibles** del evento con cursor. Query: `cursor` (opaco; se omite en la primera página) y `limite` (1 a 60, por defecto 30).

- `siguienteCursor` es `null` en la última página. Una página que justo agota las fotos también devuelve `null`.
- **El cursor es estable:** las fotos nuevas que llegan arriba mientras se pagina **no** duplican ni corren las páginas siguientes (el cursor apunta a "las anteriores a esta foto", no a un número de página).
- `total` es la cantidad de fotos visibles del evento (sin importar la página).
- **`ultimoCambio`** es el `id` del último cambio del álbum de ese evento (si el evento no tiene cambios guardados, el del último cambio purgado del sistema, o `0` en uno nuevo: es un número opaco que sirve igual para abrir el stream). Se lee **antes** de leer las fotos: el cliente abre el stream con `desde=<ultimoCambio>` (o `Last-Event-ID`) y así no queda hueco entre la lista y el canal (a lo sumo recibe por SSE una foto que ya vio en la lista: se descarta por `id`). Es el de la **primera** página; las siguientes lo devuelven pero el cliente puede ignorarlo.

`200` `Fotos del álbum` / `Fotos del evento, de la más reciente a la más vieja.`:

```json
{
  "statusCode": 200,
  "title": "Fotos del álbum",
  "message": "Fotos del evento, de la más reciente a la más vieja.",
  "success": true,
  "data": {
    "fotos": [
      {
        "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
        "descripcion": "El brindis",
        "ancho": 1920,
        "alto": 1280,
        "autor": { "nombre": "Ana Pérez" },
        "createdAt": "2026-12-20T20:15:42.123Z",
        "urls": {
          "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
          "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
        }
      }
    ],
    "siguienteCursor": "MjAyNi0xMi0yMCAyMDoxNTo0Mi4xMjM0NTYrMDB8NmYxZDNjNTItOGEwZS00YzU3LWIxZjQtMmQ5YTdlMWMzYjkw",
    "total": 87,
    "ultimoCambio": 412
  }
}
```

Álbum vacío: `{ "fotos": [], "siguienteCursor": null, "total": 0, "ultimoCambio": 0 }`.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `cursor` que no emitió el servidor (`path: "cursor"`, `El cursor no es válido.`), `limite` fuera de 1 a 60 o que no es un entero (`path: "limite"`). | `[{ path, message }]` |

### `GET /api/album/:slug/eventos` (SSE, participante en la lista)

Stream `text/event-stream` con los cambios del álbum en vivo. Headers de la respuesta: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`. Los errores `401`/`404`/`403` (y el `400` de `desde`) llegan como **JSON normal** antes de abrir el stream.

**Formato.** Cada evento es `event: <tipo>\nid: <n>\ndata: <json>\n\n`. Al abrir manda `retry: 3000` (el cliente espera 3 s antes de reconectar) y cada 15 s un comentario `: ping`. El `data` es **el payload tal cual** (JSON en una línea; **no** va envuelto en `ApiResponse`).

**El `id:` es el id del registro de cambios del evento** (no un contador del stream): crece, pero no es consecutivo (los cambios de otros eventos usan ids intermedios). El cliente guarda el último `id` que recibió y lo manda como `Last-Event-ID` al reconectar.

| `event:` | `data` | Cuándo |
|---|---|---|
| `foto-nueva` | `{ foto, total }` | Se subió una foto (solo la primera vez: el reintento idempotente de la subida **no** publica). |
| `foto-actualizada` | `{ foto, total }` | El autor cambió la descripción. |
| `foto-visible` | `{ foto, total }` | El Admin volvió a mostrar una foto oculta (fase 3). |
| `foto-oculta` | `{ id, total }` | El Admin ocultó una foto (fase 3): sacarla de la grilla, del detalle y de la presentación. |
| `foto-eliminada` | `{ id, total }` | El Admin eliminó una foto: igual que `foto-oculta`. |
| `reset` | `{ ultimoCambio }` | El servidor no puede reenviar lo perdido: **volver a cargar el álbum desde cero** (ver abajo). Su `id:` es el `ultimoCambio`. |

`total` es la cantidad de fotos visibles del evento **al momento de armar el evento** (en un reenvío, la de ese momento, no la de cuando ocurrió el cambio original). `foto` es el serializador de siempre, con `autor.nombre` (nunca la identidad). Un `foto-nueva` o `foto-actualizada` de una foto que ya está oculta o eliminada **no se reenvía** (los cambios posteriores la sacan igual).

Ejemplo:

```
retry: 3000

event: foto-nueva
id: 413
data: {"foto":{"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","descripcion":null,"ancho":1920,"alto":1280,"autor":{"nombre":"Ana Pérez"},"createdAt":"2026-12-20T20:15:42.123Z","urls":{"imagen":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen","miniatura":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"}},"total":88}

: ping

event: foto-eliminada
id: 415
data: {"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","total":87}

event: reset
id: 420
data: {"ultimoCambio":420}
```

**Cómo se usa y se reconecta:**
1. Cargar la primera página de `GET /api/album/:slug/fotos` y guardar `ultimoCambio`.
2. Abrir el stream con `fetch` y el header `X-Device-Token`, **con `Last-Event-ID: <ultimoCambio>`** (o el query `?desde=<ultimoCambio>`; el header manda si vienen los dos). El servidor manda primero, en orden, los cambios con `id` mayor, y sigue con los nuevos, sin repetir ni perder ninguno (se suscribe antes de leer los pendientes).
3. Cada evento que llega actualiza el `Last-Event-ID` guardado. Al cortarse la conexión, reconectar con ese valor (esperando los 3 s de `retry`).
4. **Sin `Last-Event-ID` ni `desde`**, solo llegan los cambios nuevos (no hay reenvío).
5. **`reset`** en lugar del reenvío cuando: el id es **más viejo** que lo que guarda el servidor (los cambios se conservan 48 horas y se purgan cada hora), es **mayor** que el último que existe, o hay **más de 500** cambios pendientes. El cliente descarta su estado, vuelve a cargar el álbum (paso 1) y reabre el stream. Un `Last-Event-ID` que no es un número se ignora (como si no viniera); un `desde` que no es un entero da `400`.
6. Los `403`/`404`/`401` al reconectar (te quitaron de la lista, el evento se borró, se perdió el registro) llegan como JSON antes del stream: el frontend deja de reconectar y muestra el aviso que corresponde.

Errores (JSON, antes del stream):

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `desde` que no es un entero mayor o igual a 0 (`path: "desde"`). | `[{ path, message }]` |

### `GET /api/fotos/:fotoId` (participante en la lista del evento de la foto)

El detalle. Hay que estar **en la lista del evento al que pertenece la foto**. `anteriorId` es la foto visible **más nueva** que esta y `siguienteId` la **más vieja** (el orden del álbum; saltan las ocultas): el frontend las usa para deslizar. `esMia` dice si la subió la persona del token (puede editar la descripción con el `PATCH` de la fase 1).

`200` `Foto` / `Detalle de la foto.`:

```json
{
  "statusCode": 200,
  "title": "Foto",
  "message": "Detalle de la foto.",
  "success": true,
  "data": {
    "foto": {
      "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
      "descripcion": "El brindis",
      "ancho": 1920,
      "alto": 1280,
      "autor": { "nombre": "Ana Pérez" },
      "createdAt": "2026-12-20T20:15:42.123Z",
      "urls": {
        "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
        "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
      }
    },
    "evento": { "slug": "fiesta-de-fin-de-ano-2026", "name": "Fiesta de Fin de Año 2026", "eventDate": "2026-12-20" },
    "anteriorId": "0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f",
    "siguienteId": null,
    "esMia": false
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Sin header, token inventado o persona borrada. | `null` |
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | La foto existe pero la persona no está en la lista de su evento. | `null` |
| 404 | `Foto no disponible` | `Esta foto ya no está disponible.` | No existe (o el id no es UUID) o está oculta. Se comprueba antes que el `403`. | `null` |

### Descarga y QR (públicos por id)

- **`GET /api/fotos/:fotoId/imagen?descargar=1`:** igual que en la fase 1 pero con `Content-Disposition: attachment; filename="<slug>-<primeros 8 del id>.jpg"` (por ejemplo `fiesta-de-fin-de-ano-2026-6f1d3c52.jpg`). Sin `descargar=1` es la imagen de siempre (sin `Content-Disposition`).
- **`GET /api/fotos/:fotoId/qr?formato=svg|png`** (por defecto `png`): el QR de `PUBLIC_BASE_URL/f/<fotoId>`, con las mismas opciones que el QR del evento (negro sobre blanco, margen 2, corrección M; PNG de 1024 px). `Content-Type: image/svg+xml` o `image/png`, `Content-Disposition: inline` (se muestra en la página), `Cache-Control: private, max-age=3600`. Una foto oculta o inexistente da el `404` de la fase 1 (`Foto no encontrada`, JSON); `formato` inválido da `400` (`path: "formato"`).

### Datos de prueba y modo mocks

- Un token de alguien **en la lista de un evento** (ver "Probar a mano" de la fase 1) y fotos subidas con `POST /api/album/<slug>/fotos`.
- En mocks (MSW): devolver los ejemplos de arriba; para el stream, un handler que emita cada tipo de evento y un `reset`.

### Probar a mano

```bash
curl -H 'X-Device-Token: <token>' "http://localhost:3000/api/album/<slug>/fotos?limite=30"
curl -H 'X-Device-Token: <token>' "http://localhost:3000/api/album/<slug>/fotos?cursor=<siguienteCursor>"
curl -N -H 'X-Device-Token: <token>' http://localhost:3000/api/album/<slug>/eventos
curl -N -H 'X-Device-Token: <token>' -H 'Last-Event-ID: <ultimoCambio>' http://localhost:3000/api/album/<slug>/eventos
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/fotos/<fotoId>
curl -OJ "http://localhost:3000/api/fotos/<fotoId>/imagen?descargar=1"
curl -o qr.svg "http://localhost:3000/api/fotos/<fotoId>/qr?formato=svg"
```

## Feature 3, fase 3: moderación y ZIP

Pantalla: **`/admin/eventos/:id/fotos`** (moderación: todas las fotos del evento, ocultar y volver a mostrar, eliminar, descargar el ZIP). Módulo: `photos`.

### Reglas generales

- **Todas las rutas son del Admin** (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (`data: null`). Se omite de las tablas de errores.
- **Ocultar** no pide motivo y se puede deshacer; **eliminar** (`DELETE /api/fotos/:fotoId`, fase 1) es definitivo (fila y archivos). Las fotos **ocultas solo las ve el Admin**: ni su autor. Desaparecen del álbum, del detalle (`404`), de las vecinas, del `total` y de las imágenes públicas del participante. El ZIP lleva **solo las visibles**.
- Los errores `400` de validación de `:eventoId` y `:fotoId` que no son UUID usan `Datos inválidos` con `path: "eventoId"` / `"fotoId"`.
- `404` `Evento no encontrado` / `Puede que lo hayan eliminado. Actualizá la lista.` si el evento no existe (el mismo de `GET /api/eventos/:id`), en las rutas `/api/eventos/:eventoId/fotos...`.

### Esquemas

Copiados textual de `src/modules/photos/validators.ts` (sección "Fase 3"). `fotoSchema` es el de la fase 1.

```ts
export const ADMIN_PAGE_DEFAULT = 50;
export const ADMIN_PAGE_MAX = 100;
export const ADMIN_LIMIT_MESSAGE = 'El límite tiene que ser un número entre 1 y 100.';
export const ESTADO_MESSAGE = 'El estado tiene que ser todas, visibles u ocultas.';
export const VISIBILITY_MESSAGE = 'Indicá si la foto va oculta (true) o visible (false).';
export const ESTADOS_FOTO = ['todas', 'visibles', 'ocultas'] as const;

/** La foto para el Admin: la de siempre más si está oculta y el boleto del autor (`Ana Torres · #047`). */
export const fotoAdminSchema = fotoSchema.extend({
    oculta: z.boolean(),
    ocultaEn: z.iso.datetime().nullable(),
    autor: z.object({ nombre: z.string(), boleto: z.number().int().min(1) })
});
export const fotoAdminDataSchema = z.object({ foto: fotoAdminSchema });

export const resumenFotosSchema = z.object({
    total: z.number().int().min(0),
    visibles: z.number().int().min(0),
    ocultas: z.number().int().min(0)
});

/** Query de GET /api/eventos/:eventoId/fotos (el cursor es opaco, el mismo formato que el del álbum). */
export const listarFotosAdminQuerySchema = z.object({
    estado: z.enum(ESTADOS_FOTO, { message: ESTADO_MESSAGE }).default('todas'),
    cursor: z.string() /* se decodifica y valida; inválido => 400 path "cursor" */.optional(),
    limite: z.coerce.number().int().min(1).max(ADMIN_PAGE_MAX).default(ADMIN_PAGE_DEFAULT) /* mensaje: ADMIN_LIMIT_MESSAGE */
});

export const listarFotosAdminDataSchema = z.object({
    fotos: z.array(fotoAdminSchema),
    siguienteCursor: z.string().nullable(),
    resumen: resumenFotosSchema,
    ultimoCambio: z.number().int().min(0)
});

/** Body de PUT /api/fotos/:fotoId/visibilidad */
export const visibilidadBodySchema = z.object({ oculta: z.boolean({ message: VISIBILITY_MESSAGE }) }, { message: VISIBILITY_MESSAGE });

/** Payloads (`data:`) del SSE del Admin. */
export const adminEventoFotoSchema = z.object({ foto: fotoAdminSchema, resumen: resumenFotosSchema });
export const adminEventoIdSchema = z.object({ id: z.uuid(), resumen: resumenFotosSchema });
```

`autor.boleto` es el boleto de esa persona **en ese evento**: el frontend arma `Ana Torres · #047`. Solo el Admin recibe el boleto (las respuestas del participante siguen con `autor: { nombre }`).

### `GET /api/eventos/:eventoId/fotos`

Las fotos del evento, de la más reciente a la más vieja (`created_at desc, id desc`), con cursor (estable, igual que el del álbum). Query: `estado` (`todas` por defecto, `visibles` u `ocultas`), `cursor` (omitirlo en la primera página) y `limite` (1 a 100, 50 por defecto).

- `resumen` es del **evento completo** (no cambia con `estado` ni con la página): `total = visibles + ocultas`.
- `ultimoCambio` se usa igual que en el álbum: el frontend abre el SSE del Admin con `Last-Event-ID: <ultimoCambio>` (ver abajo). Se lee antes de las fotos.

`200` `Fotos del evento` / `Fotos del evento, visibles y ocultas.`:

```json
{
  "statusCode": 200,
  "title": "Fotos del evento",
  "message": "Fotos del evento, visibles y ocultas.",
  "success": true,
  "data": {
    "fotos": [
      {
        "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
        "descripcion": "El brindis",
        "ancho": 1920,
        "alto": 1280,
        "autor": { "nombre": "Ana Torres", "boleto": 47 },
        "createdAt": "2026-12-20T20:15:42.123Z",
        "urls": {
          "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
          "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
        },
        "oculta": true,
        "ocultaEn": "2026-12-20T21:02:10.000Z"
      }
    ],
    "siguienteCursor": "MjAyNi0xMi0yMCAyMDoxNTo0Mi4xMjM0NTYrMDB8NmYxZDNjNTItOGEwZS00YzU3LWIxZjQtMmQ5YTdlMWMzYjkw",
    "resumen": { "total": 88, "visibles": 85, "ocultas": 3 },
    "ultimoCambio": 412
  }
}
```

Evento sin fotos: `{ "fotos": [], "siguienteCursor": null, "resumen": { "total": 0, "visibles": 0, "ocultas": 0 }, "ultimoCambio": 0 }` (`ultimoCambio` puede ser un número mayor que 0: es opaco, ver la fase 2).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `eventoId` que no es UUID, `estado` fuera de la lista (`path: "estado"`), `cursor` inválido (`path: "cursor"`, `El cursor no es válido.`), `limite` fuera de 1 a 100 (`path: "limite"`). | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe. | `null` |

### `PUT /api/fotos/:fotoId/visibilidad`

Body `{ "oculta": true | false }` (obligatorio y booleano). **Ocultar** pone `hidden_at` y publica `foto-oculta`; **mostrar** lo quita y publica `foto-visible`. Los dos cambios (la foto y el registro del cambio) van en la misma transacción. **Idempotente:** repetir el mismo estado no cambia nada, no publica nada y responde igual.

`200` `Foto oculta` / `La foto ya no se ve en el álbum.` (oculta) o `Foto visible` / `La foto vuelve a verse en el álbum.` (mostrar), `data: { foto: FotoAdmin }`:

```json
{
  "statusCode": 200,
  "title": "Foto oculta",
  "message": "La foto ya no se ve en el álbum.",
  "success": true,
  "data": {
    "foto": {
      "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
      "descripcion": "El brindis",
      "ancho": 1920,
      "alto": 1280,
      "autor": { "nombre": "Ana Torres", "boleto": 47 },
      "createdAt": "2026-12-20T20:15:42.123Z",
      "urls": {
        "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
        "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
      },
      "oculta": true,
      "ocultaEn": "2026-12-20T21:02:10.000Z"
    }
  }
}
```

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `fotoId` que no es UUID (`path: "fotoId"`), o `oculta` ausente o que no es booleano (`path: "oculta"`). | `[{ path, message }]` |
| 404 | `Foto no encontrada` | `Puede que la hayan eliminado.` | La foto no existe. | `null` |

### Imágenes ocultas para el Admin

`GET /api/fotos/:fotoId/imagen`, `/miniatura` y `/qr` (fases 1 y 2) siguen dando `404` `Foto no encontrada` **al público** cuando la foto está oculta. **Con la cookie del Admin responden `200`** (para la pantalla de moderación), y esa respuesta lleva `Cache-Control: private, no-store` (así una foto que se vuelve a ocultar o a mostrar no queda en la caché del navegador). Las fotos visibles se sirven igual que antes (también con la cookie).

### `GET /api/eventos/:eventoId/fotos/eventos` (SSE, Admin)

El mismo canal que el del participante (`GET /api/album/:slug/eventos`, fase 2: mismo formato de eventos, `retry: 3000`, ping, `id:` = id del registro de cambios, `reset`), pero para el Admin y con **`FotoAdmin`** en los payloads. Autenticación: **la cookie** (`EventSource` la manda sola, igual que el `Last-Event-ID` al reconectar; también vale `?desde=<n>`; el header manda). Los errores (`401`, `404`, `400` de `desde` o `eventoId`) llegan en JSON antes del stream.

| `event:` | `data` | Cuándo |
|---|---|---|
| `foto-nueva` | `{ foto: FotoAdmin, resumen }` | Se subió una foto. |
| `foto-actualizada` | `{ foto: FotoAdmin, resumen }` | El autor cambió la descripción. |
| `foto-oculta` | `{ foto: FotoAdmin, resumen }` | Se ocultó (desde cualquier pestaña): `foto.oculta` es `true`. |
| `foto-visible` | `{ foto: FotoAdmin, resumen }` | Se volvió a mostrar: `foto.oculta` es `false`. |
| `foto-eliminada` | `{ id, resumen }` | Se eliminó. |
| `reset` | `{ ultimoCambio }` | Igual que en la fase 2: volver a cargar la lista desde cero. |

Diferencias con el canal del participante: el Admin **no** recibe `total` sino `resumen` (`{ total, visibles, ocultas }` del evento **en el momento del cambio**: se guarda con el cambio en la misma transacción, así que también es exacto en un reenvío; el `total` del participante igual. Solo los cambios guardados antes de la migración `0008` lo calculan al armar el mensaje), y recibe también `foto-oculta` con la foto completa. En un reenvío, un `foto-nueva`, `foto-actualizada`, `foto-oculta` o `foto-visible` de una foto que ya no existe se omite (el `foto-eliminada` posterior la saca igual).

```
event: foto-oculta
id: 421
data: {"foto":{"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","descripcion":null,"ancho":1920,"alto":1280,"autor":{"nombre":"Ana Torres","boleto":47},"createdAt":"2026-12-20T20:15:42.123Z","urls":{"imagen":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen","miniatura":"/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"},"oculta":true,"ocultaEn":"2026-12-20T21:02:10.000Z"},"resumen":{"total":88,"visibles":84,"ocultas":4}}

event: foto-eliminada
id: 422
data: {"id":"6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90","resumen":{"total":87,"visibles":84,"ocultas":3}}
```

Los cambios que hace el Admin (ocultar, mostrar, eliminar) llegan por este canal a **todas sus pestañas** y por el del participante a los participantes: `foto-oculta` `{ id, total }` y `foto-visible` `{ foto, total }` (fase 2).

### `GET /api/eventos/:eventoId/fotos/zip`

Descarga el álbum en un **ZIP en streaming**, con las fotos **visibles en el momento de pedirlo**, de la más vieja a la más nueva, **sin recomprimir** (método `store`: ya son JPEG). `Content-Type: application/zip`, `Content-Disposition: attachment; filename="<slug>-fotos.zip"`. El frontend lo descarga con un enlace (`<a href>`; la cookie viaja sola).

Contenido:
- **`fotos.csv`**: UTF-8 **con BOM** (para Excel), separado por comas, con una fila por foto y las columnas `archivo,autor,boleto,descripcion,subida,nota`. `subida` es ISO 8601 UTC. Los textos que empiezan con `=`, `+`, `-` o `@` llevan un apóstrofo delante (para que Excel no los tome por una fórmula).
- **Una imagen por foto**, con el nombre `NNNN-<boleto con 3 dígitos>-<primeros 8 del id>.jpg`, por ejemplo `0001-047-5d0c3a58.jpg` (`NNNN` es la posición, de 0001 en adelante, para que ordenen bien).
- Si el archivo de una foto falta en el disco, se **saltea**: no está en el ZIP, su fila del CSV queda con `nota` = `falta el archivo` y la descarga no se corta.

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `eventoId` que no es UUID. | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | El evento no existe. | `null` |
| 409 | `No hay fotos para descargar` | `El álbum todavía no tiene fotos visibles.` | No hay fotos visibles (JSON, antes de empezar). | `null` |

Si el cliente corta la descarga, el servidor aborta el ZIP y libera los archivos abiertos.

### Datos de prueba y modo mocks

- Cookie del Admin (login con `ADMIN_INITIAL_*`) y un evento con fotos (ver "Probar a mano" de la fase 1).
- En mocks (MSW): los ejemplos de arriba, un stream del Admin que emita cada tipo de evento y un `reset`, y un ZIP mínimo.

### Probar a mano

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
E=http://localhost:3000/api/eventos/<eventoId>/fotos
curl -b cookies.txt "$E?estado=ocultas&limite=50"
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"oculta":true}' http://localhost:3000/api/fotos/<fotoId>/visibilidad
curl -b cookies.txt -o oculta.jpg http://localhost:3000/api/fotos/<fotoId>/miniatura   # 200 solo con la cookie
curl -N -b cookies.txt $E/eventos
curl -N -b cookies.txt -H 'Last-Event-ID: <ultimoCambio>' $E/eventos
curl -b cookies.txt -o fotos.zip $E/zip
```


## Feature 3, fase 4: presentación

Pantalla: **la presentación** (slideshow a pantalla completa de las fotos del evento, para proyectar). Módulo: `photos`. **No hay canal nuevo**: el tiempo real usa los SSE de la fase 2 (participante) y de la fase 3 (Admin).

### Reglas generales

- **Dos puertas al mismo dato:**
  - **Participante** en la lista del evento: `GET /api/album/:slug/presentacion` (header `X-Device-Token`). Comparte los `401` / `404` / `403` de `GET /api/album/:slug/fotos` (`Registro no encontrado`, `Evento no disponible`, `No estás en la lista`), siempre en JSON.
  - **Admin**: `GET /api/eventos/:eventoId/presentacion` (cookie `album_admin`, `requireAdmin`). La computadora que proyecta **no** necesita estar registrada como participante. Sin sesión válida: `401` `Sesión expirada` (se omite de la tabla). `eventoId` que no es UUID: `400` `Datos inválidos` con `path: "eventoId"`.
- **Solo fotos visibles**, también para el Admin (las ocultas y las eliminadas no salen). Con la descripción y el nombre del autor (`autor.nombre`, nunca el boleto ni la identidad).
- **Orden:** de la **más vieja a la más nueva** (`created_at asc, id asc`), al revés que el álbum.
- **Sin paginación, con tope de seguridad de 2000 fotos.** Si el evento tiene más de 2000 visibles, se devuelven las **2000 más recientes** (igual en orden ascendente) y `recortada: true`; si no, `recortada: false`. `total` es siempre `fotos.length` (lo que viene en la respuesta, no el total del evento).
- **`ultimoCambio`** se lee **antes** que las fotos (igual que `GET /api/album/:slug/fotos`): abrir el stream desde ahí no deja hueco. Puede llegar por SSE una foto que ya viene en la lista: se descarta por `id`.
- La forma `Foto` es la de la fase 1 (`id`, `descripcion`, `ancho`, `alto`, `autor: { nombre }`, `createdAt`, `urls: { imagen, miniatura }`). Las `urls` son relativas y las imágenes visibles son públicas por id.

### Esquemas

De `src/modules/photos/validators.ts` (sección "Fase 4"). `fotoSchema` es el de la fase 1; el param del Admin es `eventoFotosParamsSchema` (fase 3).

```ts
export const PRESENTATION_MAX_PHOTOS = 2000;

export const presentacionDataSchema = z.object({
    evento: z.object({ slug: z.string(), name: z.string(), eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    fotos: z.array(fotoSchema),
    total: z.number().int().min(0),
    recortada: z.boolean(),
    ultimoCambio: z.number().int().min(0)
});
```

### `GET /api/album/:slug/presentacion` y `GET /api/eventos/:eventoId/presentacion`

Sin query ni body. Misma respuesta en las dos. `200` `Presentación` / `Fotos del evento para la presentación.`:

```json
{
  "statusCode": 200,
  "title": "Presentación",
  "message": "Fotos del evento para la presentación.",
  "success": true,
  "data": {
    "evento": { "slug": "fiesta-de-fin-de-ano-2026", "name": "Fiesta de Fin de Año 2026", "eventDate": "2026-12-20" },
    "fotos": [
      {
        "id": "0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f",
        "descripcion": null,
        "ancho": 1280,
        "alto": 1920,
        "autor": { "nombre": "Luis Gómez" },
        "createdAt": "2026-12-20T20:01:10.001Z",
        "urls": {
          "imagen": "/api/fotos/0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f/imagen",
          "miniatura": "/api/fotos/0c9e1a7e-52b4-4f0e-8d36-7a1b2c3d4e5f/miniatura"
        }
      },
      {
        "id": "6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90",
        "descripcion": "El brindis",
        "ancho": 1920,
        "alto": 1280,
        "autor": { "nombre": "Ana Pérez" },
        "createdAt": "2026-12-20T20:15:42.123Z",
        "urls": {
          "imagen": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/imagen",
          "miniatura": "/api/fotos/6f1d3c52-8a0e-4c57-b1f4-2d9a7e1c3b90/miniatura"
        }
      }
    ],
    "total": 2,
    "recortada": false,
    "ultimoCambio": 418
  }
}
```

Un evento sin fotos visibles devuelve `fotos: []`, `total: 0`, `recortada: false` (el frontend muestra el estado vacío y queda a la espera de `foto-nueva`).

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Solo Admin: `eventoId` que no es UUID (`path: "eventoId"`). | `[{ path, message }]` |
| 401 | `Registro no encontrado` | `Registrate para continuar.` | Solo participante: sin header, token inventado o persona borrada. | `null` |
| 403 | `No estás en la lista` | `Tu identidad no está en la lista de este evento. Hablá con el organizador.` | Solo participante: existe el evento pero no está en su lista. | `null` |
| 404 | `Evento no disponible` | `Este evento ya no está disponible.` | Solo participante: el slug no existe o es inválido. | `null` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | Solo Admin: el evento no existe. | `null` |

### Cómo se mantiene en vivo (sin endpoints nuevos)

1. Cargar la presentación y guardar `ultimoCambio`.
2. Abrir el SSE **desde ahí**:
   - participante: `GET /api/album/:slug/eventos?desde=<ultimoCambio>` (header `X-Device-Token`; leer con `fetch` en streaming), o `Last-Event-ID: <ultimoCambio>`;
   - Admin: `GET /api/eventos/:eventoId/fotos/eventos?desde=<ultimoCambio>` (cookie; `EventSource` sirve).
   El formato, el `retry`, el ping y la reconexión con `Last-Event-ID` son los de las fases 2 y 3.
3. Qué hace la presentación con cada evento. El `foto` del canal del Admin es `FotoAdmin` (trae campos extra: usar solo los de `Foto` y **ignorar `oculta`/`ocultaEn`/boleto**, no mostrarlos):

| `event:` | Qué hace la presentación |
|---|---|
| `foto-nueva` | **Agrega** la foto al final (es la más nueva). Si el `id` ya está, la ignora. |
| `foto-visible` | **Agrega** la foto (se volvió a mostrar). Ya no es necesariamente la más nueva: **insertarla ordenada** por `createdAt` y `id` (si el `id` ya está, ignorarla). |
| `foto-actualizada` | **Cambia la descripción** de la foto con ese `id` (si no la tiene, la ignora). |
| `foto-oculta` | **Quita** la foto con ese `id` (en el canal del Admin viene `foto`: usar `foto.id`; en el del participante, `id`). |
| `foto-eliminada` | **Quita** la foto con ese `id` (`id` en los dos canales). |
| `reset` | **Recarga la presentación** (vuelve al paso 1 con el nuevo `ultimoCambio` y reabre el stream). |

Si la lista llegó `recortada: true`, las fotos más viejas que no entraron simplemente no están; las nuevas se siguen agregando (la lista puede crecer pasado el tope hasta el próximo `reset` o recarga).

### Datos de prueba y modo mocks

- Participante: un token de alguien en la lista del evento con fotos subidas (ver "Probar a mano" de las fases 1 y 2). Admin: la cookie del login.
- En mocks (MSW): el ejemplo de arriba para las dos rutas, el estado vacío, `recortada: true`, y los errores; para el stream, los handlers de las fases 2 y 3.

### Probar a mano

```bash
curl -H 'X-Device-Token: <token>' http://localhost:3000/api/album/<slug>/presentacion
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<ADMIN_INITIAL_USERNAME>","password":"<ADMIN_INITIAL_PASSWORD>"}' http://localhost:3000/api/auth/login
curl -b cookies.txt http://localhost:3000/api/eventos/<eventoId>/presentacion
# En vivo, desde el ultimoCambio recibido:
curl -N -H 'X-Device-Token: <token>' "http://localhost:3000/api/album/<slug>/eventos?desde=<ultimoCambio>"
curl -N -b cookies.txt "http://localhost:3000/api/eventos/<eventoId>/fotos/eventos?desde=<ultimoCambio>"
```


## Feature 4: sorteos (antes Rifas)

> **Hasta el 2026-12-12 se llamaba Rifas.** Las secciones de la feature 4 (fases 1 a 5) usan los nombres nuevos: `rifa` -> `sorteo` (rutas, claves JSON, mensajes y estados `abierto`/`cerrado`), y la pantalla que se proyecta ahora es la **tómbola**. Las rutas con `rifas` ya no existen (`404`).

| Antes | Ahora |
|---|---|
| `GET` / `POST /api/eventos/:eventoId/rifas` | `GET` / `POST /api/eventos/:eventoId/sorteos` |
| `/api/rifas/:rifaId` (`GET`, `PATCH`, `DELETE`) y `/estado`, `/premios`, `/premios/orden`, `/bloques`, `/bloques/dividir`, `/bloques/orden`, `/resultados`, `/resultados.csv` | `/api/sorteos/:sorteoId...` (los mismos sufijos) |
| `GET /api/rifas/:rifaId/sorteo` (pantalla proyectada) | `GET /api/sorteos/:sorteoId/tombola` |
| Claves `rifa`, `rifas`, `rifaId`; en `/ganadores`, `rifa: { id, nombre }` | `sorteo`, `sorteos`, `sorteoId`; `sorteo: { id, nombre }` |
| Estados `borrador` / `abierta` / `cerrada` | `borrador` / `abierto` / `cerrado` |
| `Rifa no encontrada` / `La rifa está cerrada` / `La rifa no está abierta` / `La rifa ya tiene ganadores` | `Sorteo no encontrado` / `El sorteo está cerrado` / `El sorteo no está abierto` / `El sorteo ya tiene ganadores` |
| `Rifa creada`, `Rifa guardada`, `Rifa eliminada`, `Rifas del evento` | `Sorteo creado`, `Sorteo guardado`, `Sorteo eliminado`, `Sorteos del evento` |
| `Sorteo` / `Datos de la pantalla de sorteo.` | `Tómbola` / `Datos de la tómbola.` |

No cambian: `/api/premios/...`, `/api/bloques/:bloqueId/{sortear,anular}`, `/api/lugares/...` y `/api/eventos/:eventoId/ganadores`.

## Feature 4, fase 1: sorteos e inventario

Pantallas del Admin: la lista de sorteos del evento, el detalle de un sorteo con su **inventario de premios** (alta, edición, orden, foto) y el cambio de estado. Módulo: `raffles` (`src/modules/raffles`). Esta fase no incluye bloques, lugares, sorteos ni ganadores.

### Reglas generales

- **Todas las rutas son del Admin** (cookie `album_admin`, `requireAdmin`). Sin sesión válida: `401` `Sesión expirada` / `Tu sesión terminó. Iniciá sesión nuevamente.` (`data: null`). Se omite de las tablas de errores.
- **Estados del sorteo:** `borrador` (se arma; no se sortea), `abierto` (se puede sortear) y `cerrado` (ya no se sortea; solo resultados). Los cambia el Admin con `PUT /api/sorteos/:sorteoId/estado`; **cualquier cambio entre los tres está permitido** (una cerrado se puede volver a abrir).
- **Sorteo `cerrado` = solo lectura.** Editar el sorteo, borrarla, y crear, editar, borrar, reordenar premios o tocar su foto responde `409`: `El sorteo está cerrado` / `Volvé a abrirlo para cambiar el inventario.` Cambiar el estado sí se puede. Las lecturas siguen funcionando.
- **Sorteo:** pertenece a un evento; tiene `nombre`, `descripcion` opcional, `fecha` (si no se manda al crear, la del evento) y `estado`. `premios` es la cantidad de premios distintos y `lugares` la suma de las cantidades (cada unidad de un premio será un lugar en las fases siguientes).
- **Premio:** `nombre`, `cantidad` (1 a 1000), `orden` (1..n, sin huecos; el nuevo va al final) y una foto opcional. `fotoUrl` es `null` si no tiene foto; si tiene, es una URL relativa (`/api/premios/:premioId/foto?v=<versión>`): el `v` cambia al reemplazar la foto, así que el navegador no muestra una vieja. La imagen **solo se sirve con la cookie del Admin**.
- **Foto del premio:** JPEG, PNG o WebP de hasta 15 MB. Se vuelve a codificar a JPEG **sin metadatos** (EXIF), enderezada, con el lado mayor de 800 px (sin agrandar). Reemplaza a la anterior.
- **Elegibles** (`resumen.elegibles`): los participantes del evento **presentes y no excluidos**. Un invitado (no marcado como presente) o un excluido no cuentan. En la fase 3 se les restan los ganadores.
- **Borrar:** un sorteo se borra con sus premios y las fotos de sus premios en disco. (Desde la fase 3 se va a bloquear si el sorteo tiene ganadores.) **Un evento con sorteos no se puede eliminar:** `DELETE /api/eventos/:id` responde el `409` `No se puede eliminar` de siempre (`El evento ya tiene participantes, fotos o sorteos.`).
- Los `400` de validación usan `Datos inválidos` con `path` en `data`: `eventoId`, `sorteoId`, `premioId`, `nombre`, `descripcion`, `fecha`, `estado`, `cantidad`, `premioIds`, `foto`.

### Esquemas

Copiados textual de `src/modules/raffles/validators.ts` (sección "Feature 4, fase 1").

```ts
export const RAFFLE_NAME_MESSAGE = 'Escribí el nombre del sorteo (3 a 120 caracteres).';
export const RAFFLE_DESCRIPTION_MESSAGE = 'La descripción admite hasta 500 caracteres.';
export const RAFFLE_DATE_MESSAGE = 'Elegí la fecha del sorteo.';
export const RAFFLE_STATE_MESSAGE = 'El estado tiene que ser borrador, abierto o cerrado.';
export const PRIZE_NAME_MESSAGE = 'Escribí el nombre del premio (2 a 120 caracteres).';
export const PRIZE_QUANTITY_MESSAGE = 'La cantidad tiene que ser un número entero entre 1 y 1000.';
export const PRIZE_ORDER_MESSAGE = 'Mandá exactamente los premios del sorteo, sin repetir ninguno.';
export const PRIZE_PHOTO_MESSAGE = 'Subí una foto JPEG, PNG o WebP en el campo foto.';
export const ESTADOS_SORTEO = ['borrador', 'abierto', 'cerrado'] as const;
export const PRIZE_QUANTITY_MAX = 1000;
export const MAX_PRIZE_PHOTO_BYTES = 15 * 1024 * 1024;
export const PRIZE_PHOTO_SIDE = 800;

const nameSchema = z
    .string({ message: RAFFLE_NAME_MESSAGE })
    .trim()
    .min(3, { message: RAFFLE_NAME_MESSAGE })
    .max(120, { message: RAFFLE_NAME_MESSAGE });

/** Descripción opcional: recortada; vacía se guarda como `null`. */
const descriptionSchema = z
    .string({ message: RAFFLE_DESCRIPTION_MESSAGE })
    .trim()
    .max(500, { message: RAFFLE_DESCRIPTION_MESSAGE })
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** `YYYY-MM-DD` y que sea una fecha real del calendario. */
const dateSchema = z
    .string({ message: RAFFLE_DATE_MESSAGE })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: RAFFLE_DATE_MESSAGE })
    .refine(
        (value) => {
            const [y, m, d] = value.split('-').map(Number) as [number, number, number];
            const date = new Date(Date.UTC(y, m - 1, d));
            return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
        },
        { message: RAFFLE_DATE_MESSAGE }
    );

const prizeNameSchema = z
    .string({ message: PRIZE_NAME_MESSAGE })
    .trim()
    .min(2, { message: PRIZE_NAME_MESSAGE })
    .max(120, { message: PRIZE_NAME_MESSAGE });

const quantitySchema = z
    .number({ message: PRIZE_QUANTITY_MESSAGE })
    .int({ message: PRIZE_QUANTITY_MESSAGE })
    .min(1, { message: PRIZE_QUANTITY_MESSAGE })
    .max(PRIZE_QUANTITY_MAX, { message: PRIZE_QUANTITY_MESSAGE });

/** Params de las rutas. */
export const eventoSorteosParamsSchema = z.object({ eventoId: z.uuid({ message: 'El id del evento no es válido.' }) });
export const sorteoParamsSchema = z.object({ sorteoId: z.uuid({ message: 'El id del sorteo no es válido.' }) });
export const premioParamsSchema = z.object({ premioId: z.uuid({ message: 'El id del premio no es válido.' }) });

/** Body de POST /api/eventos/:eventoId/sorteos (sin `fecha` se usa la del evento). */
export const crearSorteoBodySchema = z.object({
    nombre: nameSchema,
    descripcion: descriptionSchema.optional(),
    fecha: dateSchema.optional()
});

/** Body de PATCH /api/sorteos/:sorteoId */
export const editarSorteoBodySchema = z.object({
    nombre: nameSchema.optional(),
    descripcion: descriptionSchema.optional(),
    fecha: dateSchema.optional()
});

/** Body de PUT /api/sorteos/:sorteoId/estado */
export const estadoSorteoBodySchema = z.object({
    estado: z.enum(ESTADOS_SORTEO, { message: RAFFLE_STATE_MESSAGE })
});

/** Body de POST /api/sorteos/:sorteoId/premios */
export const crearPremioBodySchema = z.object({ nombre: prizeNameSchema, cantidad: quantitySchema });

/** Body de PATCH /api/premios/:premioId */
export const editarPremioBodySchema = z.object({
    nombre: prizeNameSchema.optional(),
    cantidad: quantitySchema.optional()
});

/** Body de PUT /api/sorteos/:sorteoId/premios/orden (exactamente los premios del sorteo; el orden lo da la posición). */
export const ordenPremiosBodySchema = z.object({
    premioIds: z.array(z.uuid({ message: PRIZE_ORDER_MESSAGE }), { message: PRIZE_ORDER_MESSAGE })
});

/** El sorteo en las respuestas del Admin (un solo serializador). */
export const sorteoSchema = z.object({
    id: z.uuid(),
    nombre: z.string(),
    descripcion: z.string().nullable(),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    estado: z.enum(ESTADOS_SORTEO),
    premios: z.number().int().min(0),
    lugares: z.number().int().min(0)
});

export const premioSchema = z.object({
    id: z.uuid(),
    nombre: z.string(),
    cantidad: z.number().int().min(1),
    orden: z.number().int().min(1),
    fotoUrl: z.string().nullable()
});

/** `data` de cada respuesta. */
export const sorteosDataSchema = z.object({ sorteos: z.array(sorteoSchema) });
export const sorteoDataSchema = z.object({ sorteo: sorteoSchema });
export const detalleSorteoDataSchema = z.object({
    sorteo: sorteoSchema,
    evento: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), slug: z.string() }),
    premios: z.array(premioSchema),
    resumen: z.object({
        premios: z.number().int().min(0),
        lugares: z.number().int().min(0),
        elegibles: z.number().int().min(0)
    })
});
export const premioDataSchema = z.object({ premio: premioSchema });
export const premiosDataSchema = z.object({ premios: z.array(premioSchema) });
```

### Endpoints

Todos devuelven `ApiResponse`; abajo, `data`. `Sorteo` y `Premio` son los de los esquemas.

| Método y ruta | Body | `200` / `201` y `data` |
|---|---|---|
| `GET /api/eventos/:eventoId/sorteos` | — | `200` `{ sorteos: Sorteo[] }`, de la más nueva a la más vieja |
| `POST /api/eventos/:eventoId/sorteos` | `crearSorteoBodySchema` | `201` `{ sorteo }` |
| `GET /api/sorteos/:sorteoId` | — | `200` `{ sorteo, evento: { id, nombre, fecha, slug }, premios: Premio[], resumen: { premios, lugares, elegibles } }` (premios en orden) |
| `PATCH /api/sorteos/:sorteoId` | `editarSorteoBodySchema` | `200` `{ sorteo }` |
| `PUT /api/sorteos/:sorteoId/estado` | `estadoSorteoBodySchema` | `200` `{ sorteo }` (idempotente: el mismo estado responde igual, sin error) |
| `DELETE /api/sorteos/:sorteoId` | — | `200` `data: null` |
| `POST /api/sorteos/:sorteoId/premios` | `crearPremioBodySchema` | `201` `{ premio }` (va al final del orden) |
| `PATCH /api/premios/:premioId` | `editarPremioBodySchema` | `200` `{ premio }` |
| `DELETE /api/premios/:premioId` | — | `200` `data: null`; los demás premios se recompactan (1..n) |
| `PUT /api/sorteos/:sorteoId/premios/orden` | `ordenPremiosBodySchema` | `200` `{ premios: Premio[] }` en el nuevo orden |
| `PUT /api/premios/:premioId/foto` | multipart, campo `foto` | `200` `{ premio }` |
| `DELETE /api/premios/:premioId/foto` | — | `200` `{ premio }` (con `fotoUrl: null`; sin foto es idempotente) |
| `GET /api/premios/:premioId/foto` | — | `200` imagen `image/jpeg` con `Cache-Control: private, max-age=300` |

Ejemplo, `GET /api/sorteos/:sorteoId` (`200` `Sorteo` / `Detalle del sorteo.`):

```json
{
  "statusCode": 200,
  "title": "Sorteo",
  "message": "Detalle del sorteo.",
  "success": true,
  "data": {
    "sorteo": {
      "id": "b6a1f0de-3c1b-4f0e-9a52-0d2f6f6a8c11",
      "nombre": "Sorteo de cierre",
      "descripcion": "Premios de los patrocinadores",
      "fecha": "2026-12-20",
      "estado": "borrador",
      "premios": 2,
      "lugares": 4
    },
    "evento": {
      "id": "2f0c9a7e-52b4-4f0e-8d36-7a1b2c3d4e5f",
      "nombre": "Fiesta de Fin de Año 2026",
      "fecha": "2026-12-20",
      "slug": "fiesta-de-fin-de-ano-2026"
    },
    "premios": [
      {
        "id": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01",
        "nombre": "Smart TV 50\"",
        "cantidad": 1,
        "orden": 1,
        "fotoUrl": "/api/premios/9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01/foto?v=4fa91c2e"
      },
      {
        "id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
        "nombre": "Vale de compras",
        "cantidad": 3,
        "orden": 2,
        "fotoUrl": null
      }
    ],
    "resumen": { "premios": 2, "lugares": 4, "elegibles": 87 }
  }
}
```

Títulos y mensajes de éxito (para los toasts): crear sorteo `Sorteo creado` / `El sorteo quedó en borrador.`; editar `Sorteo guardado`; estado `Estado actualizado` / `El sorteo quedó <estado>.`; borrar `Sorteo eliminado`; crear premio `Premio agregado`; editar `Premio guardado`; borrar `Premio eliminado`; orden `Orden guardado`; foto `Foto guardada` / `Foto eliminada`.

### Errores

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Body, query o ids con problemas. El orden con un id que falta, sobra o se repite da `path: "premioIds"` / `Mandá exactamente los premios del sorteo, sin repetir ninguno.` Sin archivo `foto`: `path: "foto"`. | `[{ path, message }]` |
| 404 | `Evento no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `eventoId` inexistente. | `null` |
| 404 | `Sorteo no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `sorteoId` inexistente. | `null` |
| 404 | `Premio no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `premioId` inexistente. | `null` |
| 404 | `El premio no tiene foto` | `Subí una foto para este premio.` | Solo `GET /api/premios/:premioId/foto` sin foto (o con el archivo perdido). | `null` |
| 409 | `El sorteo está cerrado` | `Volvé a abrirlo para cambiar el inventario.` | Cualquier cambio de datos, premios, orden o foto en un sorteo `cerrado` (no el estado). | `null` |
| 413 | `Foto muy pesada` | `La foto supera los 15 MB.` | Foto de más de 15 MB. | `null` |
| 415 | `Formato no soportado` | `Solo se pueden subir fotos JPEG, PNG o WebP.` | El archivo no es una imagen JPEG, PNG o WebP legible. | `null` |

### Datos de prueba y modo mocks

- Cookie del Admin (login con `ADMIN_INITIAL_*`, ver "Probar a mano" de la fase 1 de la feature 3) y un evento; para que `elegibles` sea mayor que 0, marcar presentes a participantes del evento.
- En mocks (MSW): el ejemplo de arriba, la lista, los `409` de sorteo cerrado y los `400`/`415`.

### Probar a mano

```bash
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<usuario>","password":"<clave>"}' http://localhost:3000/api/auth/login
A=http://localhost:3000/api
curl -b cookies.txt $A/eventos/<eventoId>/sorteos
curl -b cookies.txt -H 'content-type: application/json' -d '{"nombre":"Sorteo de cierre"}' $A/eventos/<eventoId>/sorteos
curl -b cookies.txt $A/sorteos/<sorteoId>
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"descripcion":"Premios de los patrocinadores"}' $A/sorteos/<sorteoId>
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"estado":"abierto"}' $A/sorteos/<sorteoId>/estado
curl -b cookies.txt -H 'content-type: application/json' -d '{"nombre":"Smart TV","cantidad":1}' $A/sorteos/<sorteoId>/premios
curl -b cookies.txt -X PATCH -H 'content-type: application/json' -d '{"cantidad":2}' $A/premios/<premioId>
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"premioIds":["<premioId1>","<premioId2>"]}' $A/sorteos/<sorteoId>/premios/orden
curl -b cookies.txt -X PUT -F foto=@premio.jpg $A/premios/<premioId>/foto
curl -b cookies.txt -o premio.jpg $A/premios/<premioId>/foto
curl -b cookies.txt -X DELETE $A/premios/<premioId>/foto
curl -b cookies.txt -X DELETE $A/premios/<premioId>
curl -b cookies.txt -X DELETE $A/sorteos/<sorteoId>
```


## Feature 4, fase 2: bloques

Pantalla del Admin: el **detalle del sorteo** gana la pestaña de bloques (repartir los lugares en bloques, mover lugares, crear, borrar y reordenar bloques). Módulo: `raffles`. Esta fase no incluye el sorteo, la tómbola ni los ganadores (fases 3 y 4).

### Reglas generales

- **Todas las rutas son del Admin** (cookie, `requireAdmin`; el `401` se omite de las tablas). Los `400` de validación usan `Datos inválidos` con `path` en `data`: `sorteoId`, `bloqueId`, `lugarId`, `tamano`, `bloqueIds`, `bloqueId`.
- **Lugar:** cada **unidad** de un premio es un lugar. `premio.cantidad` es siempre igual a la cantidad de lugares de ese premio (el backend lo mantiene en la misma transacción). Un lugar está **sin asignar** (`bloqueId` null) o dentro de **un** bloque.
- **Bloque:** un conjunto de lugares que se sortea junto en la fase 3. Estados: `pendiente` o `sorteado`. **Dentro de un bloque no hay orden**: en el sorteo los premios del bloque se reparten al azar entre los ganadores; el frontend muestra los lugares **agrupados por premio** (el orden del inventario). Lo que sí tiene orden es el de los **bloques**: `numero` 1..n. `siguiente` es `true` solo en el primer bloque pendiente (el que se va a sortear).
- **Los bloques sorteados son intocables** y siempre quedan **antes** de los pendientes: no se pueden borrar, ni sacar ni meter lugares, ni reordenar. Cambia con la fase 3; en esta fase se marcan solo en la base (pruebas).
- **Todas las operaciones de esta sección responden `200` con el detalle completo del sorteo** (la misma forma que `GET /api/sorteos/:sorteoId`): el frontend reemplaza su caché de una vez. Cada operación corre en una transacción con el sorteo bloqueado, así que dos operaciones en paralelo no dejan lugares duplicados ni perdidos.
- **Sorteo `cerrado`:** todas estas operaciones (y los cambios de premios) responden el `409` `El sorteo está cerrado` / `Volvé a abrirlo para cambiar el inventario.` de la fase 1. El `GET` sigue funcionando.

### Cambios en lo de la fase 1

- **`Premio`** suma `enBloques` y `libres` (`enBloques + libres = cantidad`) en **todas** las respuestas que lo devuelven (detalle, crear, editar, orden, foto).
- **`GET /api/sorteos/:sorteoId`** suma `bloques: Bloque[]` (en orden), `sinAsignar: Lugar[]` y, en `resumen`, `bloques`, `sorteados` y `sinAsignar` (`premios`, `lugares` y `elegibles` siguen igual). `sorteo.lugares` y `resumen.lugares` son la cantidad total de lugares.
- **`POST /api/sorteos/:sorteoId/premios`** crea también sus lugares (sin asignar).
- **`PATCH /api/premios/:premioId`** con `cantidad`: **subir** agrega lugares sin asignar; **bajar** saca primero lugares sin asignar. Si no alcanzan: `409` `Hay lugares en bloques` / `Quitá <n> lugar(es) de "<premio>" de los bloques antes de bajar la cantidad.` (no cambia nada).
- **`DELETE /api/premios/:premioId`** borra también sus lugares (los que estén en bloques pendientes salen del bloque). Si el premio tiene un lugar en un bloque **sorteado**: `409` `El premio ya se sorteó` / `Tiene lugares en un bloque sorteado.`
- Las respuestas de crear, editar y borrar un premio **no** cambian de forma (siguen devolviendo `{ premio }` / `null`); para ver los bloques actualizados, volver a pedir el detalle.

### Esquemas

Copiados textual de `src/modules/raffles/validators.ts` (los de la fase 1 que no cambian están en la sección anterior).

```ts
export const ESTADOS_BLOQUE = ['pendiente', 'sorteado'] as const;

export const BLOCK_SIZE_MESSAGE = 'El tamaño del bloque tiene que ser un número entero entre 1 y 100.';

export const BLOCK_ORDER_MESSAGE = 'Mandá exactamente los bloques pendientes, sin repetir ninguno.';

export const SLOT_BLOCK_MESSAGE = 'Mandá el id del bloque o null para dejar el lugar sin asignar.';

/** Params de las rutas de bloques y lugares. */
export const bloqueParamsSchema = z.object({ bloqueId: z.uuid({ message: 'El id del bloque no es válido.' }) });

export const lugarParamsSchema = z.object({ lugarId: z.uuid({ message: 'El id del lugar no es válido.' }) });

/** Body de POST /api/sorteos/:sorteoId/bloques/dividir */
export const dividirBodySchema = z.object({
    tamano: z
        .number({ message: BLOCK_SIZE_MESSAGE })
        .int({ message: BLOCK_SIZE_MESSAGE })
        .min(1, { message: BLOCK_SIZE_MESSAGE })
        .max(100, { message: BLOCK_SIZE_MESSAGE })
});

/** Body de PUT /api/sorteos/:sorteoId/bloques/orden (exactamente los bloques pendientes; van después de los sorteados). */
export const ordenBloquesBodySchema = z.object({
    bloqueIds: z.array(z.uuid({ message: BLOCK_ORDER_MESSAGE }), { message: BLOCK_ORDER_MESSAGE })
});

/** Body de PUT /api/lugares/:lugarId/bloque (`null` lo deja sin asignar). */
export const moverLugarBodySchema = z.object({
    bloqueId: z.uuid({ message: SLOT_BLOCK_MESSAGE }).nullable()
});

/** `enBloques` y `libres` suman `cantidad`: los lugares del premio que están en un bloque y los que no. */
export const premioSchema = z.object({
    id: z.uuid(),
    nombre: z.string(),
    cantidad: z.number().int().min(1),
    orden: z.number().int().min(1),
    fotoUrl: z.string().nullable(),
    enBloques: z.number().int().min(0),
    libres: z.number().int().min(0)
});

/** Un lugar: una unidad de un premio. Dentro de un bloque no tiene orden (los premios se reparten al azar). */
export const lugarSchema = z.object({ id: z.uuid(), premioId: z.uuid() });

/** `siguiente` es `true` solo en el primer bloque pendiente. Los lugares van agrupados por el orden del inventario. */
export const bloqueSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    estado: z.enum(ESTADOS_BLOQUE),
    sorteadoEn: z.iso.datetime().nullable(),
    lugares: z.array(lugarSchema),
    siguiente: z.boolean()
});

/** `data` de GET /api/sorteos/:sorteoId y de todas las operaciones de bloques y lugares. */
export const detalleSorteoDataSchema = z.object({
    sorteo: sorteoSchema,
    evento: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), slug: z.string() }),
    premios: z.array(premioSchema),
    bloques: z.array(bloqueSchema),
    sinAsignar: z.array(lugarSchema),
    resumen: z.object({
        premios: z.number().int().min(0),
        lugares: z.number().int().min(0),
        elegibles: z.number().int().min(0),
        bloques: z.number().int().min(0),
        sorteados: z.number().int().min(0),
        sinAsignar: z.number().int().min(0)
    })
});
```

### Endpoints

Todos responden `200` con `data` = el detalle completo (`detalleSorteoDataSchema`).

| Método y ruta | Body | Qué hace |
|---|---|---|
| `POST /api/sorteos/:sorteoId/bloques/dividir` | `dividirBodySchema` | Borra los bloques **pendientes**, toma todos los lugares que no están en un bloque sorteado, los ordena según el inventario (orden del premio y después el id del lugar) y arma bloques nuevos de `tamano` lugares, **después** de los sorteados. El último puede quedar más chico. Los sorteados no se tocan. Volver a dividir no duplica lugares. |
| `POST /api/sorteos/:sorteoId/bloques` | — | Crea un bloque vacío al final. |
| `DELETE /api/bloques/:bloqueId` | — | Borra un bloque **pendiente**: sus lugares vuelven a sin asignar y las posiciones se recompactan. |
| `PUT /api/sorteos/:sorteoId/bloques/orden` | `ordenBloquesBodySchema` | Reordena los pendientes entre sí (van siempre después de los sorteados). Tiene que traer **exactamente** los bloques pendientes. |
| `PUT /api/lugares/:lugarId/bloque` | `moverLugarBodySchema` | Mueve el lugar a ese bloque, o lo deja sin asignar con `null`. Mover al mismo lugar donde está no cambia nada. |
| `DELETE /api/lugares/:lugarId` | — | Borra un lugar **sin asignar**: baja en 1 la cantidad del premio; si era el último lugar, borra el premio (con su foto) y recompacta el orden del inventario. |

Mensajes de éxito: dividir `Bloques armados`; crear `Bloque agregado`; borrar bloque `Bloque eliminado`; orden `Orden guardado`; mover `Lugar movido`; borrar lugar `Lugar eliminado`.

Ejemplo, `data` de `GET /api/sorteos/:sorteoId` con un bloque sorteado, uno pendiente y un lugar sin asignar (`Sorteo` / `Detalle del sorteo.`):

```json
{
  "statusCode": 200,
  "title": "Sorteo",
  "message": "Detalle del sorteo.",
  "success": true,
  "data": {
    "sorteo": {
      "id": "b6a1f0de-3c1b-4f0e-9a52-0d2f6f6a8c11",
      "nombre": "Sorteo de cierre",
      "descripcion": null,
      "fecha": "2026-12-20",
      "estado": "abierto",
      "premios": 2,
      "lugares": 4
    },
    "evento": {
      "id": "2f0c9a7e-52b4-4f0e-8d36-7a1b2c3d4e5f",
      "nombre": "Fiesta de Fin de Año 2026",
      "fecha": "2026-12-20",
      "slug": "fiesta-de-fin-de-ano-2026"
    },
    "premios": [
      { "id": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01", "nombre": "Smart TV", "cantidad": 1, "orden": 1, "fotoUrl": null, "enBloques": 1, "libres": 0 },
      { "id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "nombre": "Vale de compras", "cantidad": 3, "orden": 2, "fotoUrl": null, "enBloques": 2, "libres": 1 }
    ],
    "bloques": [
      {
        "id": "a1000000-0000-4000-8000-000000000001",
        "numero": 1,
        "estado": "sorteado",
        "sorteadoEn": "2026-12-20T21:00:00.000Z",
        "lugares": [{ "id": "c1000000-0000-4000-8000-000000000001", "premioId": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01" }],
        "siguiente": false
      },
      {
        "id": "a1000000-0000-4000-8000-000000000002",
        "numero": 2,
        "estado": "pendiente",
        "sorteadoEn": null,
        "lugares": [
          { "id": "c1000000-0000-4000-8000-000000000002", "premioId": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f" },
          { "id": "c1000000-0000-4000-8000-000000000003", "premioId": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f" }
        ],
        "siguiente": true
      }
    ],
    "sinAsignar": [{ "id": "c1000000-0000-4000-8000-000000000004", "premioId": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f" }],
    "resumen": { "premios": 2, "lugares": 4, "elegibles": 87, "bloques": 2, "sorteados": 1, "sinAsignar": 1 }
  }
}
```

### Errores

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Body o ids con problemas. El orden con un bloque que falta, sobra, se repite o es sorteado: `path: "bloqueIds"` / `Mandá exactamente los bloques pendientes, sin repetir ninguno.` | `[{ path, message }]` |
| 404 | `Sorteo no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `sorteoId` inexistente. | `null` |
| 404 | `Bloque no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `bloqueId` inexistente, o (al mover) de otro sorteo. | `null` |
| 404 | `Lugar no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `lugarId` inexistente. | `null` |
| 409 | `El sorteo está cerrado` | `Volvé a abrirlo para cambiar el inventario.` | Cualquier operación sobre un sorteo `cerrado`. | `null` |
| 409 | `No hay premios para repartir` | `Agregá premios al inventario antes de armar los bloques.` | `dividir` sin lugares fuera de bloques sorteados. | `null` |
| 409 | `El bloque ya se sorteó` | `Los lugares de un bloque sorteado no se pueden cambiar.` | Borrar un bloque sorteado, o mover un lugar desde o hacia uno. | `null` |
| 409 | `Sacalo del bloque primero` | `Solo se puede eliminar un lugar que no está en un bloque.` | `DELETE /api/lugares/:lugarId` de un lugar en un bloque. | `null` |
| 409 | `Hay lugares en bloques` | `Quitá <n> lugar(es) de "<premio>" de los bloques antes de bajar la cantidad.` | Bajar la cantidad de un premio sin suficientes lugares sin asignar. | `null` |
| 409 | `El premio ya se sorteó` | `Tiene lugares en un bloque sorteado.` | Borrar un premio con lugares en un bloque sorteado. | `null` |

### Datos de prueba y modo mocks

- Cookie del Admin y un sorteo con premios (fase 1). Los bloques sorteados todavía no se pueden crear por la API: en mocks (MSW), devolver el ejemplo de arriba y los `409`.

### Probar a mano

```bash
A=http://localhost:3000/api
curl -b cookies.txt -H 'content-type: application/json' -d '{"tamano":5}' $A/sorteos/<sorteoId>/bloques/dividir
curl -b cookies.txt -X POST $A/sorteos/<sorteoId>/bloques
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"bloqueIds":["<bloque1>","<bloque2>"]}' $A/sorteos/<sorteoId>/bloques/orden
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"bloqueId":"<bloqueId>"}' $A/lugares/<lugarId>/bloque
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"bloqueId":null}' $A/lugares/<lugarId>/bloque
curl -b cookies.txt -X DELETE $A/lugares/<lugarId>
curl -b cookies.txt -X DELETE $A/bloques/<bloqueId>
curl -b cookies.txt $A/sorteos/<sorteoId>
```


## Feature 4, fase 3: sorteo

Pantalla del Admin: la **tómbola** de un sorteo (se sortea un bloque completo con un solo request) y los ganadores en el detalle del sorteo. Módulo: `raffles`. Esta fase no incluye la vista de resultados ni los ganadores en Participantes (fase 4).

### Reglas generales

- **Las dos rutas son del Admin** (cookie, `requireAdmin`; el `401` se omite de las tablas). `400` de validación con `path` `bloqueId` o `sorteoId`.
- **Elegible** = participante del evento **presente, no excluido y sin premio en ese evento** (en cualquier sorteo del evento). Es **el único cálculo** y lo usan `resumen.elegibles` del detalle, `elegibles` de la tómbola y la respuesta del sorteo.
- **Sorteo de un bloque (`POST /api/bloques/:bloqueId/sortear`):** una sola transacción. Elige al azar (`crypto.randomInt`, solo en el backend) N participantes elegibles distintos, donde N es la cantidad de lugares del bloque, y **reparte al azar los premios del bloque entre ellos**. Guarda los ganadores y deja el bloque `sorteado`. **El resultado ya está decidido cuando responde**: el frontend solo anima. Un participante gana **a lo sumo un premio por evento**.
- **`orden`** es el orden de salida de la bola (1..N) y es el orden del arreglo `ganadores`. Para animar, recorrer `ganadores` en ese orden.
- **Doble click o dos pantallas abiertos:** el segundo request recibe el `409` `El bloque ya se sorteó`; nunca hay un segundo sorteo. Dos sorteos del mismo evento (de sorteos distintas) se serializan: nunca se repite un ganador.
- **Solo se sortea un sorteo `abierto`.** Un ganador que no se presenta no se registra (no hay "re-sorteo" en esta fase).
- **Con ganadores:** `DELETE /api/sorteos/:sorteoId` responde `409`; mover, borrar y bajar la cantidad de lugares de un bloque sorteado siguen bloqueados (fase 2); quitar de la lista de un evento a un ganador responde el `409` de Core de siempre (`Tiene fotos o ganó un premio en este evento.`).

### Cambios en lo de la fase 2

- **`Bloque`** (en `GET /api/sorteos/:sorteoId` y en todas las operaciones de bloques) suma `ganadores: Ganador[]`: en el orden de salida si el bloque está `sorteado`, y `[]` si está `pendiente`.
- **`resumen.elegibles`** ahora **resta a los ganadores** del evento.

### Esquemas

Copiados textual de `src/modules/raffles/validators.ts` (sección "Feature 4, fase 3" y `ganadorSchema`).

```ts
/** El premio de un ganador. */
export const premioGanadorSchema = z.object({ id: z.uuid(), nombre: z.string(), fotoUrl: z.string().nullable() });

/** Un ganador, en el orden de salida (`orden` 1..N). */
export const ganadorSchema = z.object({
    orden: z.number().int().min(1),
    boleto: z.number().int().min(1),
    nombre: z.string(),
    premio: premioGanadorSchema
});

/** `siguiente` es `true` solo en el primer bloque pendiente. Los lugares van agrupados por el orden del inventario. `ganadores` es `[]` si el bloque está pendiente. */
export const bloqueSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    estado: z.enum(ESTADOS_BLOQUE),
    sorteadoEn: z.iso.datetime().nullable(),
    lugares: z.array(lugarSchema),
    siguiente: z.boolean(),
    ganadores: z.array(ganadorSchema)
});

/** `data` de POST /api/bloques/:bloqueId/sortear */
export const sortearDataSchema = z.object({
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1), sorteadoEn: z.iso.datetime() }),
    ganadores: z.array(ganadorSchema),
    elegibles: z.number().int().min(0)
});

/** Los lugares de un bloque agrupados por premio, en el orden del inventario. */
export const premioDeBloqueSchema = z.object({
    premioId: z.uuid(),
    nombre: z.string(),
    fotoUrl: z.string().nullable(),
    cantidad: z.number().int().min(1)
});

export const bloqueTombolaSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    estado: z.enum(ESTADOS_BLOQUE),
    sorteadoEn: z.iso.datetime().nullable(),
    siguiente: z.boolean(),
    premios: z.array(premioDeBloqueSchema),
    ganadores: z.array(ganadorSchema)
});

/** `data` de GET /api/sorteos/:sorteoId/tombola */
export const tombolaDataSchema = z.object({
    sorteo: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), estado: z.enum(ESTADOS_SORTEO) }),
    evento: z.object({ id: z.uuid(), nombre: z.string() }),
    elegibles: z.number().int().min(0),
    premiosPorSortear: z.number().int().min(0),
    ganadoresTotal: z.number().int().min(0),
    bloques: z.array(bloqueTombolaSchema)
});
```

### Endpoints

#### `POST /api/bloques/:bloqueId/sortear` (Admin, sin body)

Responde `200` `Bloque sorteado` / `Sorteamos el bloque <numero>.` con `data` = `sortearDataSchema`. `elegibles` son los que **quedan** después del sorteo. `ganadores` va en el orden de salida y trae el premio ya asignado.

```json
{
  "statusCode": 200,
  "title": "Bloque sorteado",
  "message": "Sorteamos el bloque 2.",
  "success": true,
  "data": {
    "bloque": { "id": "a1000000-0000-4000-8000-000000000002", "numero": 2, "sorteadoEn": "2026-12-20T21:15:00.000Z" },
    "ganadores": [
      { "orden": 1, "boleto": 41, "nombre": "Ana Pérez", "premio": { "id": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "nombre": "Vale de compras", "fotoUrl": null } },
      { "orden": 2, "boleto": 7, "nombre": "Luis Gómez", "premio": { "id": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01", "nombre": "Smart TV", "fotoUrl": "/api/premios/9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01/foto?v=1a2b3c4d" } }
    ],
    "elegibles": 83
  }
}
```

#### `GET /api/sorteos/:sorteoId/tombola` (Admin)

Responde `200` `Tómbola` / `Datos de la tómbola.` con `data` = `tombolaDataSchema`. Los bloques van en orden e **incluyen los vacíos** (`premios: []`). `premios` agrupa los lugares del bloque por premio, en el orden del inventario. `ganadores` es `[]` si el bloque está pendiente. `premiosPorSortear` = lugares en bloques pendientes. `ganadoresTotal` = ganadores de **este** sorteo. `elegibles` = elegibles del **evento** ahora. Funciona en cualquier estado del sorteo (también `cerrado`).

```json
{
  "statusCode": 200,
  "title": "Tómbola",
  "message": "Datos de la tómbola.",
  "success": true,
  "data": {
    "sorteo": { "id": "b6a1f0de-3c1b-4f0e-9a52-0d2f6f6a8c11", "nombre": "Sorteo de cierre", "fecha": "2026-12-20", "estado": "abierto" },
    "evento": { "id": "2f0c9a7e-52b4-4f0e-8d36-7a1b2c3d4e5f", "nombre": "Fiesta de Fin de Año 2026" },
    "elegibles": 83,
    "premiosPorSortear": 2,
    "ganadoresTotal": 2,
    "bloques": [
      {
        "id": "a1000000-0000-4000-8000-000000000001",
        "numero": 1,
        "estado": "sorteado",
        "sorteadoEn": "2026-12-20T21:00:00.000Z",
        "siguiente": false,
        "premios": [{ "premioId": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01", "nombre": "Smart TV", "fotoUrl": null, "cantidad": 1 }],
        "ganadores": [
          { "orden": 1, "boleto": 7, "nombre": "Luis Gómez", "premio": { "id": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01", "nombre": "Smart TV", "fotoUrl": null } }
        ]
      },
      {
        "id": "a1000000-0000-4000-8000-000000000002",
        "numero": 2,
        "estado": "pendiente",
        "sorteadoEn": null,
        "siguiente": true,
        "premios": [{ "premioId": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "nombre": "Vale de compras", "fotoUrl": null, "cantidad": 2 }],
        "ganadores": []
      }
    ]
  }
}
```

### Errores

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | `bloqueId` / `sorteoId` no es un uuid. | `[{ path, message }]` |
| 404 | `Bloque no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `sortear` con `bloqueId` inexistente. | `null` |
| 404 | `Sorteo no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `GET .../tombola` con `sorteoId` inexistente. | `null` |
| 409 | `El sorteo no está abierto` | `Abrilo para sortear.` | `sortear` con el sorteo en `borrador` o `cerrado`. | `null` |
| 409 | `El bloque ya se sorteó` | `Los lugares de un bloque sorteado no se pueden cambiar.` | `sortear` un bloque ya sorteado (también el segundo de dos requests en paralelo). | `null` |
| 409 | `El bloque está vacío` | `Agregá lugares al bloque antes de sortearlo.` | `sortear` un bloque sin lugares. | `null` |
| 409 | `Faltan participantes` | `Hay <N> premios y solo <M> participantes elegibles.` | Hay menos elegibles que lugares en el bloque. **No se sortea nada.** | `{ premios: N, elegibles: M }` |
| 409 | `El sorteo ya tiene ganadores` | `No se puede eliminar un sorteo con ganadores.` | `DELETE /api/sorteos/:sorteoId` con algún ganador. | `null` |

### Datos de prueba y modo mocks

- Cookie del Admin, un evento con participantes **presentes** (marcar presencia desde Participantes), un sorteo `abierto` con premios y bloques armados (fases 1 y 2).
- En mocks (MSW): los ejemplos de arriba y los `409`. El resultado del sorteo lo decide el mock; la animación recorre `ganadores` por `orden`.

### Probar a mano

```bash
A=http://localhost:3000/api
curl -i -c cookies.txt -H 'content-type: application/json' -d '{"username":"<usuario>","password":"<clave>"}' $A/auth/login
curl -b cookies.txt -X PUT -H 'content-type: application/json' -d '{"estado":"abierto"}' $A/sorteos/<sorteoId>/estado
curl -b cookies.txt $A/sorteos/<sorteoId>/tombola
curl -b cookies.txt -X POST $A/bloques/<bloqueId>/sortear
curl -b cookies.txt $A/sorteos/<sorteoId>
```


## Feature 4, fase 4: resultados y repetir sorteo

Pantallas del Admin: **resultados** de un sorteo (con descarga CSV), **repetir el sorteo de un bloque** (tómbola y panel del sorteo) y los **ganadores en Participantes** (filtro y marca "Ganó"). Módulo: `raffles`.

### Reglas generales

- **Todas las rutas son del Admin** (cookie; el `401` se omite). `400` de validación con `path` `bloqueId`, `sorteoId` o `eventoId`.
- **Repetir el sorteo (`anular`)** **Retirado en la feature 6, fase 1.** Ya no existe. Antes anula el bloque **completo**: borra sus ganadores **sin dejar registro**, el bloque vuelve a `pendiente` (`sorteadoEn` null) y sus lugares siguen en él. Quienes ganaron vuelven a ser elegibles y pueden salir de nuevo. Solo con el sorteo `abierto`. Corre con los mismos bloqueos que el sorteo: un `anular` y un `sortear` del mismo bloque en paralelo se serializan y nunca hay más de un sorteo vigente. Después se sortea con `POST /api/bloques/:bloqueId/sortear` como cualquier bloque pendiente.
- **Totales de resultados:** `premios` = lugares del sorteo; `sorteados` = lugares en bloques sorteados; `sinSortear` = `premios - sorteados`; `ganadores` = ganadores del sorteo (igual a `sorteados`).
- **`sinSortear`:** los lugares que no están en un bloque sorteado (en bloques pendientes o sin asignar), agrupados por premio en el orden del inventario.
- **Identidad:** `identidad` (documento del participante) solo viaja en los resultados del Admin y en el CSV.
- Los resultados funcionan en cualquier estado del sorteo (también `cerrado`).

### Esquemas

Copiados textual de `src/modules/raffles/validators.ts` (sección "Feature 4, fase 4"). `ganadorSchema` es el de la fase 3.

```ts
/** (RETIRADO en la feature 6, fase 1) `data` de POST /api/bloques/:bloqueId/anular */
export const anularDataSchema = z.object({
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1) }),
    elegibles: z.number().int().min(0)
});

/** Un ganador en los resultados: suma la identidad (sirve para entregar el premio). */
export const ganadorResultadoSchema = ganadorSchema.extend({ identidad: z.string() });

export const bloqueResultadoSchema = z.object({
    id: z.uuid(),
    numero: z.number().int().min(1),
    sorteadoEn: z.iso.datetime(),
    ganadores: z.array(ganadorResultadoSchema)
});

/** Lugares que todavía no se sortearon, agrupados por premio en el orden del inventario. */
export const premioSinSortearSchema = z.object({
    premioId: z.uuid(),
    nombre: z.string(),
    cantidad: z.number().int().min(1)
});

/** `data` de GET /api/sorteos/:sorteoId/resultados */
export const resultadosDataSchema = z.object({
    sorteo: z.object({ id: z.uuid(), nombre: z.string(), fecha: z.string(), estado: z.enum(ESTADOS_SORTEO) }),
    evento: z.object({ id: z.uuid(), nombre: z.string() }),
    totales: z.object({
        premios: z.number().int().min(0),
        sorteados: z.number().int().min(0),
        sinSortear: z.number().int().min(0),
        ganadores: z.number().int().min(0)
    }),
    bloques: z.array(bloqueResultadoSchema),
    sinSortear: z.array(premioSinSortearSchema)
});

/** `data` de GET /api/eventos/:eventoId/ganadores */
export const ganadorEventoSchema = z.object({
    eventParticipantId: z.uuid(),
    boleto: z.number().int().min(1),
    nombre: z.string(),
    premio: z.object({ id: z.uuid(), nombre: z.string() }),
    sorteo: z.object({ id: z.uuid(), nombre: z.string() }),
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1) }),
    sorteadoEn: z.iso.datetime()
});
export const ganadoresEventoDataSchema = z.object({
    ganadores: z.array(ganadorEventoSchema),
    total: z.number().int().min(0)
});
```

### Endpoints

#### `POST /api/bloques/:bloqueId/anular` (sin body)

**Retirado en la feature 6, fase 1:** la ruta ya no existe (responde `404` de ruta inexistente). Lo de abajo queda solo como historia.

`200` `Sorteo anulado` / `Anulamos el sorteo del bloque <numero>.` con `data` = `anularDataSchema` (`elegibles` = los elegibles del evento ya con los anulados de vuelta).

```json
{ "statusCode": 200, "title": "Sorteo anulado", "message": "Anulamos el sorteo del bloque 1.", "success": true,
  "data": { "bloque": { "id": "a1000000-0000-4000-8000-000000000001", "numero": 1 }, "elegibles": 86 } }
```

#### `GET /api/sorteos/:sorteoId/resultados`

`200` `Resultados` / `Resultados del sorteo.` con `data` = `resultadosDataSchema`. `bloques` son **solo los sorteados**, en orden; `ganadores` por `orden`.

```json
{
  "statusCode": 200, "title": "Resultados", "message": "Resultados del sorteo.", "success": true,
  "data": {
    "sorteo": { "id": "b6a1f0de-3c1b-4f0e-9a52-0d2f6f6a8c11", "nombre": "Sorteo de cierre", "fecha": "2026-12-20", "estado": "abierto" },
    "evento": { "id": "2f0c9a7e-52b4-4f0e-8d36-7a1b2c3d4e5f", "nombre": "Fiesta de Fin de Año 2026" },
    "totales": { "premios": 4, "sorteados": 1, "sinSortear": 3, "ganadores": 1 },
    "bloques": [
      {
        "id": "a1000000-0000-4000-8000-000000000001", "numero": 1, "sorteadoEn": "2026-12-20T21:00:00.000Z",
        "ganadores": [
          { "orden": 1, "boleto": 7, "nombre": "Luis Gómez", "identidad": "0801-1990-12345",
            "premio": { "id": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01", "nombre": "Smart TV", "fotoUrl": null } }
        ]
      }
    ],
    "sinSortear": [{ "premioId": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", "nombre": "Vale de compras", "cantidad": 3 }]
  }
}
```

#### `GET /api/sorteos/:sorteoId/resultados.csv`

`200` **no es JSON**: `text/csv; charset=utf-8`, con BOM, `Content-Disposition: attachment; filename="<sorteo>-resultados.csv"` (nombre de archivo en minúsculas, sin acentos ni símbolos). Columnas: `bloque,orden,boleto,nombre,identidad,premio,sorteado` (`sorteado` en ISO). Las celdas que empiezan con `= + - @` llevan un `'` delante (anti fórmulas). Sin ganadores: solo el encabezado. Los errores (`401`, `404`) sí son JSON. Descargar con un enlace/`window.location` (la cookie viaja sola).

#### `GET /api/eventos/:eventoId/ganadores`

`200` `Ganadores del evento` / `Ganadores de todos los sorteos del evento.` con `data` = `ganadoresEventoDataSchema`, ordenados por `sorteadoEn` y después por `orden` del bloque. `eventParticipantId` es el `id` del participante en `GET /api/eventos/:eventoId/participantes`. Sin ganadores: `{ ganadores: [], total: 0 }`.

```json
{ "statusCode": 200, "title": "Ganadores del evento", "message": "Ganadores de todos los sorteos del evento.", "success": true,
  "data": { "ganadores": [ {
      "eventParticipantId": "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "boleto": 7, "nombre": "Luis Gómez",
      "premio": { "id": "9d3e5c1a-7b44-4c1e-a0f2-5b6c7d8e9f01", "nombre": "Smart TV" },
      "sorteo": { "id": "b6a1f0de-3c1b-4f0e-9a52-0d2f6f6a8c11", "nombre": "Sorteo de cierre" },
      "bloque": { "id": "a1000000-0000-4000-8000-000000000001", "numero": 1 },
      "sorteadoEn": "2026-12-20T21:00:00.000Z" } ], "total": 1 } }
```

### Errores

| Status | `title` | `message` | Cuándo | `data` |
|---|---|---|---|---|
| 400 | `Datos inválidos` | `Revisa los campos marcados.` | Id que no es uuid. | `[{ path, message }]` |
| 404 | `Bloque no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | (RETIRADO) `anular` con `bloqueId` inexistente. | `null` |
| 404 | `Sorteo no encontrado` | `Puede que lo hayan eliminado. Actualizá la lista.` | `resultados` / `resultados.csv` con `sorteoId` inexistente. | `null` |
| 404 | `Evento no encontrado` | (el de Core) | `ganadores` con `eventoId` inexistente. | `null` |
| 409 | `El sorteo no está abierto` | `Abrilo para sortear.` | (RETIRADO) `anular` con el sorteo en `borrador` o `cerrado`. | `null` |
| 409 | `El bloque no está sorteado` | `Solo se puede volver a sortear un bloque sorteado.` | (RETIRADO) `anular` un bloque pendiente (también el segundo de dos `anular` en paralelo). | `null` |

### Datos de prueba y modo mocks

- Un sorteo abierto con bloques sorteados (fase 3). En mocks: los ejemplos de arriba; el CSV como texto con BOM.

### Probar a mano

```bash
A=http://localhost:3000/api
curl -b cookies.txt -X POST $A/bloques/<bloqueId>/anular
curl -b cookies.txt $A/sorteos/<sorteoId>/resultados
curl -b cookies.txt -OJ $A/sorteos/<sorteoId>/resultados.csv
curl -b cookies.txt $A/eventos/<eventoId>/ganadores
```

---

## Feature 5, fase 1: bloques 1 a 1

> **Reemplazado en la fase 5:** `bloque.unoAUno` (detalle y tómbola) pasa a `bloque.modo`, y `PUT /api/bloques/:bloqueId/uno-a-uno` se **retira** (ver `PUT /api/bloques/:bloqueId/modo` en "Feature 5, fase 5"). Lo demás de esta sección sigue igual.

Un bloque con el switch **1 a 1** se sortea **de a un premio por tirada**. Módulo: `raffles`. Todas las rutas son del Admin (cookie; el `401` se omite). Los bloques normales no cambian.

### Reglas generales

- **Switch:** `bloque.unoAUno` (por defecto `false`). Se cambia con `PUT /api/bloques/:bloqueId/uno-a-uno` mientras el bloque **no tiene ganadores**.
- **Tirada 1 a 1** (`POST /api/bloques/:bloqueId/sortear` sobre un bloque 1 a 1): saca **un** ganador para el **siguiente lugar sin ganador** del bloque, en el orden del inventario (posición del premio y después el lugar; es el mismo orden en que `lugares` y `premios` del bloque se ven). El ganador sale por `crypto.randomInt` entre los elegibles de ese momento; alcanza con **uno**. `orden` del ganador = 1, 2, 3… (tirada). Cada tirada es su propia transacción, con los mismos bloqueos que el sorteo normal. Al sortear el último lugar el bloque pasa a `sorteado` (`sorteadoEn` con la fecha de esa tirada); mientras tanto sigue `pendiente`.
- **Bloque a medias** (1 a 1 con ganadores y lugares sin ganador): queda bloqueado igual que uno sorteado: no se le mueven ni quitan lugares (`PUT /api/lugares/:lugarId/bloque` desde o hacia él), no se borra, no se reordena (los bloques con ganadores van primero y en su orden; los demás después), no entra en "dividir automáticamente" (se conserva con sus lugares) y no se cambia el switch. Esas operaciones dan `409`. No se puede eliminar un premio con lugares en un bloque con ganadores.
- **Anular** (`POST /api/bloques/:bloqueId/anular`, **retirado en la feature 6, fase 1**) también funciona con un bloque a medias: borra todos sus ganadores y lo deja `pendiente`. El `409` sale solo si el bloque no tiene ganadores.
- **Detalle (`bloques[]`) y tómbola:** cada bloque suma `unoAUno`. En un bloque a medias, `estado` es `pendiente`, `sorteadoEn` es `null` y `ganadores` trae los que ya salieron.
- **Tómbola:** cada bloque suma `siguientePremio`: para un bloque 1 a 1 **no terminado** es el próximo lugar a sortear; para cualquier otro es `null`. `numero` es el de la tirada (1..`total`) y `total` los lugares del bloque. `premiosPorSortear` descuenta los lugares ya sorteados de bloques a medias. `premios` del bloque sigue listando todos los lugares del bloque.
- **Resultados:** un bloque a medias aparece en `bloques` con los ganadores que ya tiene, `completo: false` y `sorteadoEn: null`. Los demás tienen `completo: true`. `sinSortear` y `totales` cuentan solo los lugares sin ganador. El CSV incluye esos ganadores (columna `sorteado`: la fecha de la tirada de cada uno).

### Esquemas

Copiados textual de `src/modules/raffles/validators.ts` (sección "Feature 5, fase 1").

```ts
/** Body de PUT /api/bloques/:bloqueId/uno-a-uno */
export const unoAUnoBodySchema = z.object({
    unoAUno: z.boolean({ message: 'Indicá si el bloque se sortea 1 a 1.' })
});

/** Cambios en esquemas existentes (el resto queda igual): */
// bloqueSchema (detalle)        + unoAUno: z.boolean()
// bloqueTombolaSchema (tómbola) + unoAUno: z.boolean(), siguientePremio: siguientePremioSchema.nullable()
// bloqueResultadoSchema         sorteadoEn: z.iso.datetime().nullable(), + completo: z.boolean(), + total: z.number().int().min(0) (lugares del bloque)
// tombolaDataSchema (raíz)      + boletoMaximo: z.number().int().min(0) (boleto más alto asignado en el evento; 0 si no hay)

export const siguientePremioSchema = z.object({
    lugarId: z.uuid(),
    premio: premioGanadorSchema, // { id, nombre, fotoUrl }
    numero: z.number().int().min(1),
    total: z.number().int().min(1)
});

/** `data` de POST /api/bloques/:bloqueId/sortear (los campos nuevos solo vienen en un bloque 1 a 1). */
export const sortearDataSchema = z.object({
    bloque: z.object({ id: z.uuid(), numero: z.number().int().min(1), sorteadoEn: z.iso.datetime() }),
    ganadores: z.array(ganadorSchema),
    elegibles: z.number().int().min(0),
    terminado: z.boolean().optional(),
    restantes: z.number().int().min(0).optional()
});
```

### Endpoints

#### `PUT /api/bloques/:bloqueId/uno-a-uno` (Admin)

Body `{ "unoAUno": true }`. Responde `200` con el **detalle completo del sorteo** (igual que las demás operaciones de bloques, `data` = `detalleSorteoDataSchema`), con `bloques[i].unoAUno` actualizado. Repetir el mismo valor no cambia nada.

#### `POST /api/bloques/:bloqueId/sortear` con un bloque 1 a 1

Sin body. `200`, `data`:

```json
{
  "bloque": { "id": "…", "numero": 2, "sorteadoEn": "2026-12-13T20:15:00.000Z" },
  "ganadores": [
    { "orden": 1, "boleto": 41, "nombre": "Ana Pérez", "premio": { "id": "…", "nombre": "Vale", "fotoUrl": null } }
  ],
  "elegibles": 17,
  "terminado": false,
  "restantes": 2
}
```

Diferencias con el sorteo normal: `ganadores` trae **un** elemento (el de esta tirada, con su `orden` global en el bloque); `elegibles` son los que quedan después de esta tirada; `bloque.sorteadoEn` es la fecha de esta tirada (el bloque solo queda `sorteado` cuando `terminado` es `true`); `terminado` y `restantes` (lugares que quedan por sortear) existen **solo** en bloques 1 a 1 (en los normales no vienen).

### Errores

| Status | title | Cuándo |
|---|---|---|
| 400 | Datos inválidos | `bloqueId` no es uuid o `unoAUno` no es booleano (`path`: `bloqueId`, `unoAUno`). |
| 404 | Bloque no encontrado | El bloque no existe. |
| 409 | El sorteo está cerrado | `PUT uno-a-uno` con el sorteo `cerrado` (como las demás operaciones de bloques). |
| 409 | El bloque ya empezó a sortearse | `PUT uno-a-uno` con un bloque con ganadores (`message`: `El bloque ya empezó a sortearse.`). También: mover o quitar lugares, eliminar o dividir sobre un bloque a medias. |
| 409 | El sorteo no está abierto | `sortear` (y `anular`, retirado en la feature 6 fase 1) con el sorteo no `abierto`. |
| 409 | El bloque ya se sorteó | `sortear` un bloque `sorteado`. |
| 409 | El bloque está vacío | `sortear` un bloque sin lugares. |
| 409 | No hay elegibles | Tirada 1 a 1 sin participantes elegibles (`message`: `No quedan participantes elegibles.`). |
| 409 | El bloque no está sorteado | (RETIRADO, feature 6 fase 1) `anular` un bloque sin ganadores. |

### Datos de prueba y modo mocks

Un sorteo `abierto` con un bloque de 3 lugares y 3 o más participantes presentes. Con mocks: una tirada devuelve `terminado: false` y `restantes: 2`; la tercera, `terminado: true` y `restantes: 0`.

### Probar a mano

Con la cookie de sesión del Admin en `cookies.txt` (`curl -c cookies.txt -X POST localhost:3000/api/auth/login ...`):

```bash
# Prender el 1 a 1 (detalle completo en la respuesta)
curl -b cookies.txt -X PUT localhost:3000/api/bloques/$BLOQUE/uno-a-uno -H 'Content-Type: application/json' -d '{"unoAUno":true}'
# Una tirada (repetir hasta terminado: true)
curl -b cookies.txt -X POST localhost:3000/api/bloques/$BLOQUE/sortear
# Tómbola: bloques[].unoAUno y bloques[].siguientePremio
curl -b cookies.txt localhost:3000/api/sorteos/$SORTEO/tombola
# (RETIRADO, feature 6 fase 1: la ruta anular da 404) Bloque a medias: anular y resultados (completo: false)
curl -b cookies.txt -X POST localhost:3000/api/bloques/$BLOQUE/anular
curl -b cookies.txt localhost:3000/api/sorteos/$SORTEO/resultados
```

---

## Feature 5, fase 2: identidad libre

La identidad pasa a ser **texto libre, sin máscara**. Esta sección **reemplaza** el formato `0000-0000-00000` y el mensaje con formato de las secciones anteriores (registro del invitado, alta manual, edición, importación, ganadores y resultados). Todo lo demás de esos endpoints queda igual. Módulo: `core`.

### Regla de la identidad

- **Caracteres:** letras (`A-Z`, sin tildes), dígitos y guiones (`-`), de **1 a 30** caracteres, contados sobre el texto ya recortado y **con** los guiones. Tiene que haber al menos una letra o un dígito (`---` no vale). Los espacios en el medio no valen.
- **Se guarda como se escribió**, sin espacios al principio ni al final y **en mayúsculas**: `" 01-2507-2005-00044 "` -> `"01-2507-2005-00044"`, `"ab-123"` -> `"AB-123"`. **Ya no se agregan ni se mueven guiones.** Las identidades existentes quedan como estaban (`0801-1997-04643`).
- **Unicidad:** se compara **sin guiones ni espacios** y en mayúsculas. `0801199704643` y `0801-1997-04643` son la misma persona. En el registro (`POST /api/participantes/registro`), el alta manual, la edición y la importación se reutiliza a la persona existente con esa comparación; la persona conserva la identidad **con la que se guardó primero**.
- **Búsqueda** (`buscar` de la lista de participantes y pasar lista): encuentra por identidad con o sin guiones, por coincidencia parcial (`080119` o `0801-1997` encuentran `0801-1997-04643`; `2507` encuentra `01-2507-2005-00044`). Sigue buscando también por nombre y por boleto (`#12`).
- **Importación:** cada fila se valida con la misma regla. Si la celda viene como número, se toma su texto entero (sin notación científica); los ceros a la izquierda solo se conservan si el archivo los trae como texto.

### Esquema

Copiado textual de `src/modules/core/validators.ts`.

```ts
export const IDENTIDAD_MESSAGE = 'Escribí una identidad válida.';

export const identidadSchema = z
    .string({ message: IDENTIDAD_MESSAGE })
    .trim()
    // Una sola regla (un solo error por campo): 1 a 30 caracteres, solo letras, dígitos y guiones, con alguna letra o dígito.
    .refine((value) => value.length <= 30 && /^[A-Za-z0-9-]+$/.test(value) && /[A-Za-z0-9]/.test(value), {
        message: IDENTIDAD_MESSAGE
    })
    .transform((value) => value.toUpperCase());
```

### Cambios en las respuestas

- Donde las respuestas decían `identidad` con formato `0000-0000-00000` (`participante.identidad`, `persona.identidad`, `identidad` de los resultados del sorteo y de los avisos de la importación), ahora es **`z.string()` sin formato**. Ninguna respuesta cambia de forma.
- `400` de validación: `path: "identidad"` con `message` **`Escribí una identidad válida.`** (sin el formato) en el registro, el alta manual, la edición y la importación (el aviso `Identidad inválida`). Falla por caracteres fuera de los permitidos, más de 30 caracteres, vacío o valor que no es texto.
- `409 Identidad repetida` (alta manual y edición): ahora también cuando la otra persona tiene la misma identidad **sin contar guiones ni espacios**.
- Los avisos de la importación devuelven la identidad ya normalizada (mayúsculas, sin espacios en los extremos) si la fila es repetida, y el valor tal como vino si es inválida (sin cambios).

### Probar a mano

```bash
curl -i -H 'content-type: application/json' -d '{"name":"Ana Pérez","identidad":"01-2507-2005-00044"}' http://localhost:3000/api/participantes/registro
# Misma persona sin guiones: 200, mismo id
curl -i -H 'content-type: application/json' -d '{"name":"Otra","identidad":"0125072005 00044"}' http://localhost:3000/api/participantes/registro   # 400 (espacio en el medio)
curl -i -H 'content-type: application/json' -d '{"name":"Otra","identidad":"012507200500044"}' http://localhost:3000/api/participantes/registro   # 200, misma persona
```

---

## Feature 5, fase 3: fotos sin límite

Un participante **no tiene tope de fotos**, ni por subida ni en total (decidido 2026-12-14). Módulo: `photos`. Se elimina la variable `MAX_PHOTOS_PER_UPLOAD`.

### Cambio

`GET /api/album/config` (público) deja de traer `maxFotosPorSubida`. Conserva `maxMbPorFoto` y `formatos`:

```ts
export const albumConfigDataSchema = z.object({
    maxMbPorFoto: z.number().int().min(1),
    formatos: z.array(z.string())
});
```

```json
{
  "statusCode": 200,
  "title": "Configuración del álbum",
  "message": "Límites de la subida de fotos.",
  "success": true,
  "data": { "maxMbPorFoto": 15, "formatos": ["image/jpeg", "image/png", "image/webp"] }
}
```

### Lo que no cambia

- `POST /api/album/:slug/fotos` (una foto por request) no cuenta fotos: ya no hay `409`/`413` por cantidad, porque nunca los hubo en el servidor (el tope era solo del cliente).
- El límite de ritmo por dispositivo (60 subidas por minuto, `UPLOAD_MAX_PER_WINDOW`) sigue: al pasarse responde `429` con `Retry-After`, y el cliente reintenta solo.
- Esta sección reemplaza al `maxFotosPorSubida` de las secciones anteriores.


---

## Feature 5, fase 4: registro solo con identidad y "Agregar premios"

### 1. `POST /api/participantes/registro` (público)

El invitado **ya no escribe su nombre**: el nombre sale de la lista que cargó el Admin. El registro **no crea personas**.

- **Body:** `{ identidad }`. Si llega `name` (un cliente viejo), se **ignora**: no es un error.

```ts
/** Body de POST /api/participantes/registro */
export const registroBodySchema = z.object(
    { identidad: identidadSchema },
    { message: 'Enviá tu identidad.' }
);
```

- **La persona existe** (se compara sin guiones ni espacios, ver "identidad libre"): se abre una sesión de dispositivo nueva y responde **`200`**, título `Registro listo`, mensaje `Te registraste correctamente.`, con el mismo `data` de siempre: `{ participante: { id, name, identidad }, token }`. El `name` es el guardado; no se toca. Los tokens anteriores siguen sirviendo.
- **La persona no existe:** **`404`**, título `Identidad no encontrada`, mensaje `No encontramos tu identidad. Pedile al organizador que te agregue.`, `data: null`. No se crea nada.
- **Ya no existe el `201`.**
- **Errores:** `400` con `path: "identidad"` y `Escribí una identidad válida.`; con un body que no es un objeto, un solo elemento con `path: ""` y `Enviá tu identidad.`. `429` (20 por minuto por IP; **cuenta también los `404`**).
- Los contactos viejos con origen `registro` se conservan.
- **Mocks:** `POST` con una identidad conocida (de entrada, `0801-1997-04643` / `María López`) responde `200` con el nombre guardado y un token nuevo; con cualquier otra, `404`. Nunca `201`.

Ejemplo `404`:

```json
{
  "statusCode": 404,
  "title": "Identidad no encontrada",
  "message": "No encontramos tu identidad. Pedile al organizador que te agregue.",
  "success": false,
  "data": null
}
```

### 2. `POST /api/bloques/:bloqueId/lugares` (Admin)

Agrega varias unidades de varios premios a un bloque en un solo pedido. **Sin tope** de lugares por bloque (sirve para sumar un premio rechazado a un bloque de 10).

```ts
/** Body de POST /api/bloques/:bloqueId/lugares */
export const agregarLugaresBodySchema = z.object({
    premios: z
        .array(
            z.object({
                premioId: z.uuid({ message: 'El id del premio no es válido.' }),
                cantidad: z.number().int().min(1).max(500)
            })
        )
        .min(1)
        .max(100)
        // sin premioId repetidos
});
```

- **Reglas:** 1 a 100 elementos; `premioId` uuid y sin repetir en el body; `cantidad` entero de 1 a 500 (`400` con `path` `premios`, `premios.0.cantidad`, etc.).
- **Una sola transacción**, con los mismos candados y reglas que mover un lugar (`PUT /api/lugares/:lugarId/bloque`).
- **Cada premio** tiene que ser de ese sorteo (si no, `404`). Toma `cantidad` lugares **sin asignar** de ese premio y los pone en el bloque. Dentro del bloque los lugares **siguen el orden del inventario** (posición del premio y después el lugar), como siempre: así es el orden de las tiradas de un bloque 1 a 1.
- **Respuesta:** `200`, título `Premios agregados`, mensaje `Agregamos N premios al bloque.` (N = total de lugares agregados), `data` = el **detalle completo del sorteo** (`detalleSorteoDataSchema`), como las demás operaciones de bloques.

| Status | title | Cuándo |
|---|---|---|
| 400 | Datos inválidos | Body mal formado, `premioId` repetido o `bloqueId` inválido. |
| 404 | Bloque no encontrado | El bloque no existe. |
| 404 | Premio no encontrado | Algún `premioId` no es de este sorteo (no se agrega nada). |
| 409 | El sorteo está cerrado | Sorteo `cerrado`. |
| 409 | El bloque ya se sorteó | Bloque `sorteado`. |
| 409 | El bloque ya empezó a sortearse | Bloque 1 a 1 con ganadores. |
| 409 | No alcanzan los premios | `cantidad` mayor a los lugares sin asignar: `De "<nombre>" quedan N sin asignar.` No se agrega nada de ningún premio. |

### Probar a mano

```bash
curl -i -H 'content-type: application/json' -d '{"identidad":"0801199704643"}' http://localhost:3000/api/participantes/registro   # 200 o 404
curl -b cookies.txt -X POST -H 'content-type: application/json' -d '{"premios":[{"premioId":"<uuid>","cantidad":2}]}' http://localhost:3000/api/bloques/$BLOQUE/lugares
```

---

## Feature 5, fase 5: bloques 5 a 5, dividir en cascada e importar premios

Módulo: `raffles`. Todas las rutas son del Admin (cookie; el `401` se omite). **Rompe la compatibilidad** con la fase 1 y con "dividir" de la fase 2: `unoAUno`, `PUT /uno-a-uno` y el body `{ tamano }` ya no existen.

### Reglas generales

- **Modo del bloque:** `bloque.modo` (`'completo' | 'uno-a-uno' | 'cinco-a-cinco'`) **reemplaza** a `unoAUno` en el detalle del sorteo (`bloques[]`) y en la tómbola. Los bloques que eran 1 a 1 quedan `uno-a-uno`; los demás `completo`. Crear un bloque vacío (`POST /sorteos/:id/bloques`) lo deja `completo`.
- **5 a 5 (fijo, de a 5):** cada `POST /api/bloques/:bloqueId/sortear` toma los **5 lugares siguientes sin ganador** del bloque (orden del inventario, el mismo del 1 a 1) y **reparte esos premios al azar** entre 5 ganadores distintos. La última tirada puede ser más corta (12 lugares = 5, 5 y 2). `orden` de los ganadores sigue la numeración del bloque (1, 2, 3…, continúa entre tiradas) y es el orden en que la tómbola los revela. Al sortear la última tirada el bloque pasa a `sorteado`.
- **A medias:** un bloque 5 a 5 con ganadores y lugares sin ganador se comporta igual que un 1 a 1 a medias (bloqueado para mover/quitar/agregar lugares, borrar, reordenar, cambiar el modo; `estado: pendiente`; en resultados `completo: false`). "Anular" lo devuelve a `pendiente` sin ganadores.
- **La tómbola no adelanta qué premios salen** en un 5 a 5: solo dice cuántos ganadores saca la próxima tirada (`siguienteTirada`). `siguientePremio` sigue siendo solo del 1 a 1.

### Esquemas

Copiados textual de `src/modules/raffles/validators.ts`.

```ts
export const MODOS_BLOQUE = ['completo', 'uno-a-uno', 'cinco-a-cinco'] as const;
export const BLOCK_MODE_MESSAGE = 'Elegí cómo se sortea el bloque.';
export const BLOCK_STEPS_MESSAGE = 'Armá de 1 a 5 escalones.';
const modoSchema = z.enum(MODOS_BLOQUE, { message: BLOCK_MODE_MESSAGE });

/** Body de PUT /api/bloques/:bloqueId/modo (reemplaza a /uno-a-uno). */
export const modoBodySchema = z.object({ modo: modoSchema });

/** Body de POST /api/sorteos/:sorteoId/bloques/dividir (reemplaza al body { tamano }). */
export const dividirBodySchema = z.object({
    escalones: z
        .array(
            z.object({
                tamano: z.number().int().min(1).max(100), // mensaje: BLOCK_SIZE_MESSAGE = 'El tamaño del bloque tiene que ser un número entero entre 1 y 100.'
                modo: modoSchema
            }),
            { message: BLOCK_STEPS_MESSAGE }
        )
        .min(1, { message: BLOCK_STEPS_MESSAGE })
        .max(5, { message: BLOCK_STEPS_MESSAGE }),
    sobrantes: modoSchema
});

/** Cambios en esquemas existentes (el resto queda igual): */
// bloqueSchema (detalle)        - unoAUno  + modo: modoSchema
// bloqueTombolaSchema (tómbola) - unoAUno  + modo: modoSchema, + siguienteTirada: siguienteTiradaSchema.nullable()
// sortearDataSchema             terminado y restantes también vienen en un bloque 5 a 5

/** La tirada que sigue de un bloque 5 a 5 que no terminó: `numero` de 1 a `total`, `cantidad` de ganadores que saca. */
export const siguienteTiradaSchema = z.object({
    numero: z.number().int().min(1),
    total: z.number().int().min(1),
    cantidad: z.number().int().min(1).max(5)
});

/** Body de POST /api/sorteos/:sorteoId/premios/importar (hasta 5 MB de JSON). */
const celdaSchema = z.union([z.string(), z.number(), z.null()]).optional();
export const importarPremiosBodySchema = z
    .object({
        archivo: z.string().trim().min(1).max(255),
        hojas: z
            .array(
                z.object({
                    nombre: z.string().trim().min(1).max(255),
                    filas: z
                        .array(
                            z.object({
                                fila: z.number().int().min(1), // fila de la hoja (el encabezado es la 1)
                                cantidad: celdaSchema,
                                descripcion: celdaSchema
                            })
                        )
                        .max(2000) // puede ser []: la hoja se saltea con un aviso
                })
            )
            .min(1)
            .max(200)
    })
    .refine((body) => /* total de filas */ <= 20000, { message: 'Podés importar hasta 20.000 filas por vez.', path: ['hojas'] });
// Todos los mensajes del body son 'Enviá las hojas del archivo con sus filas.' salvo el del tope de filas.
```

### Endpoints

#### `PUT /api/bloques/:bloqueId/modo` (reemplaza a `PUT /uno-a-uno`)

Body `{ "modo": "cinco-a-cinco" }`. Responde `200` (título `Bloque actualizado`) con el **detalle completo del sorteo** (`detalleSorteoDataSchema`), con `bloques[i].modo` actualizado. Repetir el mismo modo no cambia nada. Mismas reglas que el switch: `409` si el sorteo está cerrado o si el bloque tiene ganadores (`El bloque ya empezó a sortearse.`).

#### `POST /api/bloques/:bloqueId/sortear` con un bloque 5 a 5

Sin body. `200`, la misma forma que la tirada 1 a 1, con `ganadores` de **hasta 5** elementos (en el orden de salida, con su `orden` global en el bloque):

```json
{
  "bloque": { "id": "…", "numero": 2, "sorteadoEn": "2026-12-15T20:15:00.000Z" },
  "ganadores": [
    { "orden": 6, "boleto": 41, "nombre": "Ana Pérez", "premio": { "id": "…", "nombre": "Vale", "fotoUrl": null } },
    { "orden": 7, "boleto": 12, "nombre": "Luis Gómez", "premio": { "id": "…", "nombre": "Termo", "fotoUrl": null } }
  ],
  "elegibles": 17,
  "terminado": false,
  "restantes": 2
}
```

`elegibles` son los que quedan después de la tirada; `bloque.sorteadoEn` es la fecha de esta tirada; `terminado` es `true` solo con la última tirada (el bloque queda `sorteado`); `restantes` son los lugares que quedan por sortear. Título/mensaje: tirada intermedia `Premios sorteados` / `Sorteamos N premios del bloque X.`; última tirada `Bloque sorteado` / `Sorteamos el bloque X.`.

#### `GET /api/sorteos/:sorteoId/tombola`

Cada bloque suma `modo` (en lugar de `unoAUno`) y `siguienteTirada`:

- **5 a 5 no terminado:** `{ numero, total, cantidad }`: `numero` es la tirada que sigue (1..`total`), `total` es `ceil(lugares / 5)` y `cantidad` es `min(5, lugares sin ganador)`.
- **Cualquier otro bloque** (completo, 1 a 1, o un 5 a 5 ya sorteado): `null`.

```json
{ "id": "…", "numero": 2, "estado": "pendiente", "modo": "cinco-a-cinco",
  "siguientePremio": null, "siguienteTirada": { "numero": 3, "total": 3, "cantidad": 2 }, "…": "…" }
```

#### `POST /api/sorteos/:sorteoId/bloques/dividir` en cascada

Body `{ "escalones": [{ "tamano": 10, "modo": "completo" }, { "tamano": 5, "modo": "cinco-a-cinco" }], "sobrantes": "uno-a-uno" }`. El body viejo `{ tamano }` da `400`.

1. Borra los bloques pendientes **sin ganadores**.
2. Toma los lugares que no están en un bloque con ganadores, en el orden del inventario.
3. Para cada escalón, en orden, arma bloques de `tamano` con su `modo` **mientras queden al menos `tamano` lugares**.
4. Si quedan lugares, arma **un** bloque más con ellos y el modo de `sobrantes`.

Los bloques nuevos van después de los que tienen ganadores. Ejemplos: 57 lugares con `[10 completo, 5 cinco-a-cinco]` y sobrantes `uno-a-uno` → 10, 10, 10, 10, 10, 5 (5 a 5) y 2 (1 a 1); 7 con `[10 completo]` y sobrantes `completo` → un bloque de 7; 6 con `[3 uno-a-uno]` → 3 y 3, sin bloque de sobrantes. Responde `200` `Bloques armados` con el detalle completo. `409` `No hay premios para repartir` si no hay lugares libres.

#### `POST /api/sorteos/:sorteoId/premios/importar` (Admin)

Carga inicial de un sorteo **sin premios** desde un Excel. El **navegador** lee el libro y manda las filas crudas (no se sube el archivo). Cada hoja es un bloque, en el orden del libro.

- **Cada fila:** `cantidad` es un entero de 1 a 500 (`"3"` y `3` valen, `3.5` no; mensaje `La cantidad tiene que ser un número entero entre 1 y 500.`); `descripcion` es el nombre del premio (2 a 120 caracteres, recortado; mensaje `Escribí el nombre del premio (2 a 120 caracteres).`). Una fila con `cantidad` y `descripcion` vacías (`null`, `undefined`, `""` o solo espacios) se **ignora**; con solo una de las dos vacías es un error de esa celda. Una hoja que se queda sin filas (también con `filas: []`) se **saltea**, con un aviso en `warnings`.
- **Todo o nada.** Una sola transacción. **Tope de 10.000 lugares** en total (la suma de todas las cantidades): si se pasa, `400` `Revisá el archivo` con `message` `El archivo suma N premios y el máximo es 10.000.`, `data: null`, y no se crea nada.
- **Inventario:** un premio por descripción distinta (sin mayúsculas, sin tildes, sin espacios repetidos; se guarda el nombre de la primera aparición, en el orden de la primera aparición); la cantidad es la suma de todas las hojas; sin foto. La misma descripción dos veces en la misma hoja se suma en ese bloque.
- **Bloques:** uno por hoja con filas, en el orden de las hojas, `pendiente` y `completo`. No quedan lugares "Sin asignar". El sorteo queda como estaba (`borrador`/`abierto`).

Éxito: `201`, título `Premios importados`, mensaje `Importamos N premios en M bloques.` (N = lugares, M = bloques), `data` = detalle completo del sorteo. Con hojas salteadas: `warnings: ['La hoja "Hoja 3" no tiene premios y se salteó.']`.

Error de filas, `400`, título `Revisá el archivo`, mensaje `El archivo tiene filas con errores. No se importó nada.`:

```json
{
  "statusCode": 400,
  "title": "Revisá el archivo",
  "message": "El archivo tiene filas con errores. No se importó nada.",
  "success": false,
  "data": {
    "errores": [
      { "hoja": "Hoja 3", "fila": 7, "campo": "cantidad", "mensaje": "La cantidad tiene que ser un número entero entre 1 y 500." }
    ],
    "totalErrores": 1
  }
}
```

`errores` va ordenado por hoja (orden del libro) y fila, hasta 100; `totalErrores` es el total real. `hoja` es el **nombre** de la hoja, `campo` es `cantidad` o `descripcion`.

### Errores

| Status | title | Cuándo |
|---|---|---|
| 400 | Datos inválidos | `bloqueId`/`sorteoId` no uuid; `modo` o `sobrantes` fuera de los tres; `escalones` vacío, con más de 5 o con `tamano` inválido (`path`: `modo`, `escalones`, `escalones.0.tamano`, `escalones.0.modo`, `sobrantes`); body del importar mal formado (`path`: `archivo`, `hojas`, `hojas.0.nombre`, `hojas.0.filas`, …). |
| 400 | Revisá el archivo | Importar: filas inválidas (`data.errores`), ninguna hoja con filas (`El archivo no tiene premios.`) o más de 10.000 lugares en total (`El archivo suma N premios y el máximo es 10.000.`); los dos últimos con `data: null`. |
| 404 | Bloque no encontrado / Sorteo no encontrado | No existe. |
| 409 | El sorteo está cerrado | `modo`, `dividir` e `importar` con el sorteo `cerrado`. |
| 409 | El bloque ya empezó a sortearse | `PUT modo` con un bloque con ganadores. |
| 409 | El sorteo ya tiene premios | Importar sobre un sorteo con premios (`La importación es para cargar los premios de un sorteo vacío.`). |
| 409 | Faltan participantes | `sortear` un 5 a 5 con menos elegibles que los lugares de la tirada: `Hay N premios y solo M participantes elegibles.`, `data: { premios, elegibles }` (N = `cantidad` de la tirada). Los demás `409` de `sortear` no cambian. |
| 409 | No hay premios para repartir | `dividir` sin lugares libres. |

### Datos de prueba y modo mocks

Un sorteo `abierto` con un bloque 5 a 5 de 12 lugares y 12 o más participantes presentes. Con mocks: la tirada 1 devuelve 5 ganadores (`terminado: false`, `restantes: 7`), la 2 otros 5 (`restantes: 2`) y la 3 dos (`terminado: true`, `restantes: 0`); `siguienteTirada` va `{1,3,5}`, `{2,3,5}`, `{3,3,2}`, `null`.

### Probar a mano

```bash
curl -b cookies.txt -X PUT localhost:3000/api/bloques/$BLOQUE/modo -H 'Content-Type: application/json' -d '{"modo":"cinco-a-cinco"}'
curl -b cookies.txt -X POST localhost:3000/api/bloques/$BLOQUE/sortear     # repetir hasta terminado: true
curl -b cookies.txt localhost:3000/api/sorteos/$SORTEO/tombola             # bloques[].modo y siguienteTirada
curl -b cookies.txt -X POST localhost:3000/api/sorteos/$SORTEO/bloques/dividir -H 'Content-Type: application/json' \
  -d '{"escalones":[{"tamano":10,"modo":"completo"},{"tamano":5,"modo":"cinco-a-cinco"}],"sobrantes":"uno-a-uno"}'
curl -b cookies.txt -X POST localhost:3000/api/sorteos/$SORTEO/premios/importar -H 'Content-Type: application/json' \
  -d '{"archivo":"premios.xlsx","hojas":[{"nombre":"Bloque 1","filas":[{"fila":2,"cantidad":3,"descripcion":"Termo"}]}]}'
```

### Ranking de fotos: `GET /api/eventos/:eventoId/fotos/ranking` (Admin, módulo `photos`)

El **top 10** de participantes del evento por fotos **visibles**. Las ocultas no suman (pero se informan) y las eliminadas no existen. Solo entran quienes tienen al menos una foto visible; sin fotos visibles `ranking` es `[]`. **Desempate:** con la misma cantidad va primero quien llegó antes, es decir, el que tiene la última foto visible más vieja. `posicion` es 1..10 y **no repite** posiciones en un empate (sigue el orden del desempate). Una sola consulta agregada.

```ts
/** `data` de GET /api/eventos/:eventoId/fotos/ranking */
export const rankingFotosDataSchema = z.object({
    ranking: z.array(
        z.object({
            posicion: z.number().int().min(1),
            participante: z.object({ id: z.uuid(), nombre: z.string(), boleto: z.number().int().min(1) }), // id = id del participante del evento
            visibles: z.number().int().min(1),
            ocultas: z.number().int().min(0) // sus fotos ocultas que no se eliminaron
        })
    )
});
```

```json
{
  "statusCode": 200, "title": "Ranking de fotos", "message": "Los que más fotos subieron.", "success": true,
  "data": { "ranking": [
    { "posicion": 1, "participante": { "id": "…", "nombre": "Ana Pérez", "boleto": 41 }, "visibles": 12, "ocultas": 1 },
    { "posicion": 2, "participante": { "id": "…", "nombre": "Luis Gómez", "boleto": 7 }, "visibles": 9, "ocultas": 0 }
  ] }
}
```

| Status | title | Cuándo |
|---|---|---|
| 400 | Datos inválidos | `eventoId` no es uuid (`path`: `eventoId`). |
| 401 | — | Sin cookie del Admin. |
| 404 | Evento no encontrado | El evento no existe. |

**Tiempo real:** no hay evento SSE nuevo. La moderación vuelve a pedir el ranking cuando llegan los eventos SSE que ya existen (`GET /api/eventos/:eventoId/fotos/eventos`: foto nueva, oculta, visible o eliminada).

Probar a mano: `curl -b cookies.txt localhost:3000/api/eventos/$EVENTO/fotos/ranking`

---

## Feature 6, fase 1: sin volver a sortear

Se retira **"Volver a sortear el bloque"**. Un bloque sorteado queda firme: sus ganadores no se borran ni el bloque vuelve a `pendiente`.

### Cambios

- **Se retira** `POST /api/bloques/:bloqueId/anular`, con su schema `anularDataSchema` / `AnularData` y sus errores (`409 El bloque no está sorteado`, y el `409 El sorteo no está abierto` y `404 Bloque no encontrado` que salían de esa ruta). Sin la ruta, el pedido responde el `404` de ruta inexistente de siempre, sin aviso especial.
- **No cambia nada más.** `POST /api/bloques/:bloqueId/sortear`, `GET /api/sorteos/:sorteoId/tombola` (incluidos `premios` de cada bloque y `siguientePremio`), `resultados`, el CSV y los ganadores del evento siguen igual. No hay migraciones.
- La sección "Feature 4, fase 4" conserva el endpoint y su schema marcados como retirados.

### Probar a mano

`curl -b cookies.txt -X POST localhost:3000/api/bloques/$BLOQUE/anular` responde `404` y el bloque sigue `sorteado`.

---

## Feature 6, fase 3: bloques en orden

Los bloques de un sorteo se sortean **en orden**: solo se puede sortear el **bloque en turno**.

### Regla del bloque en turno

Es el **primer bloque `pendiente` con al menos un lugar**, según la posición del bloque (la del ▲▼ del panel, calculada al momento de sortear). Un bloque 1 a 1 o 5 a 5 a medias sigue `pendiente`, así que sigue en turno hasta su última tirada. Un bloque pendiente sin lugares se saltea. Si no hay ninguno, no hay bloque en turno. Una sola función del backend decide el turno, y la usan los dos puntos de abajo.

### Cambios

- **`POST /api/bloques/:bloqueId/sortear`** (todos los modos y cada tirada): si el bloque es `pendiente`, tiene lugares y no es el bloque en turno, responde:

| Status | title | message | data |
|---|---|---|---|
| 409 | `Todavía no es su turno` | `Primero sorteá el Bloque N.` (N = número del bloque en turno, el mismo `numero` que muestran el panel y la tómbola) | `null` |

  Se chequea dentro de la misma transacción y con los mismos candados del sorteo, así que dos pedidos en paralelo no se saltean el orden. Prioridad entre errores (sin cambios salvo el nuevo): sorteo no abierto, bloque ya sorteado, bloque vacío (`El bloque está vacío`), **Todavía no es su turno**, y después los de elegibles y demás.
- **`GET /api/sorteos/:sorteoId/tombola`:** `bloques[].siguiente` es `true` solo en el bloque en turno, con la misma regla (antes tomaba el primer pendiente aunque estuviera vacío). El resto de la respuesta no cambia.
- No hay schemas nuevos ni migraciones. El panel (▲▼ y detalle del sorteo) no cambia.

### Probar a mano

Con los bloques 1, 2 y 3 pendientes: `curl -b cookies.txt -X POST localhost:3000/api/bloques/$BLOQUE2/sortear` responde `409` `Primero sorteá el Bloque 1.`; sortear el 1 funciona y después el 2 queda en turno.

---

## Feature 6, fase 4: finalizar evento

El Admin puede **finalizar** un evento y también **reabrirlo**. Con el evento finalizado ya no se suben fotos ni se editan descripciones. Todo lo demás sigue igual: álbum, presentación, boleto, registro, moderación, ZIP y sorteos. Migración `0016`: `events.finalized_at` (`timestamptz`, nullable; solo agrega una columna, no toca datos).

### Campo nuevo: `finalizadoEn`

`finalizadoEn: string | null` (ISO 8601; `null` = abierto) en **todas** las respuestas que devuelven el evento:

- **Admin** (`eventoSchema`): `GET /api/eventos` (lista), `GET /api/eventos/:id`, `POST /api/eventos`, `PATCH /api/eventos/:id` y los dos endpoints nuevos.
- **Participante** (`eventoParticipanteSchema`): cada evento de `GET /api/participantes/me/eventos` (el listado de `/`) y el `evento` de `GET /api/participantes/me/eventos/:slug` (la entrada `/evento/$slug`, `myEvent`).

```ts
// eventoSchema y eventoParticipanteSchema suman:
finalizadoEn: z.iso.datetime().nullable()
```

### Endpoints (Admin, cookie; el `401` se omite)

#### `POST /api/eventos/:id/finalizar` (sin body)

`200` `Evento finalizado` / `Ya no se pueden subir fotos.` con `data` = `eventoDataSchema` (`{ evento }`, `finalizadoEn` con la fecha). **Idempotente:** si ya estaba finalizado responde `200` igual y no cambia la fecha.

#### `POST /api/eventos/:id/reabrir` (sin body)

`200` `Evento reabierto` / `Ya se pueden subir fotos otra vez.` con `data` = `{ evento }` (`finalizadoEn: null`). Si no estaba finalizado responde `200` igual.

Errores de los dos: `400` con `path` `id` si no es un UUID; `404` `Evento no encontrado` / `Puede que lo hayan eliminado. Actualizá la lista.` con `data: null`.

### Bloqueo en fotos (409)

| Endpoint | Status | title | message | data |
|---|---|---|---|---|
| `POST /api/album/:slug/fotos` (subir) | 409 | `Evento finalizado` | `Este evento ya terminó: no se pueden subir más fotos.` | `null` |
| `PATCH /api/album/:slug/fotos/:fotoId` (descripción) | 409 | `Evento finalizado` | `Este evento ya terminó: no se pueden editar las fotos.` | `null` |

- **Idempotencia primero:** una subida repetida (mismo `uploadId` de una foto ya guardada, de la misma persona) sigue respondiendo `200` con la foto guardada aunque el evento esté finalizado; el `409` solo corta las subidas nuevas.
- El `409` cuenta para el límite de 60 subidas por minuto (el límite va antes de resolver el evento).
- **Sigue funcionando** con el evento finalizado: el álbum, la presentación, el detalle de la foto, el ZIP, la moderación del Admin (ocultar, mostrar, eliminar), el registro, el boleto y los sorteos.
- Reabrir el evento vuelve a permitir subir y editar.

### Probar a mano

```bash
curl -b cookies.txt -X POST localhost:3000/api/eventos/$EVENTO/finalizar   # 200, finalizadoEn con fecha
# con el token del participante: subir una foto nueva -> 409 Evento finalizado
curl -b cookies.txt -X POST localhost:3000/api/eventos/$EVENTO/reabrir     # 200, finalizadoEn null
```
