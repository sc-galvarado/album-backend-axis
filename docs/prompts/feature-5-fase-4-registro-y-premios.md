# Objetivo
Dos cambios en el backend: el registro del invitado pide **solo la identidad** y no crea personas, y un endpoint para **agregar varios premios a un bloque de una vez**.

# Contexto
- Leé `docs/project-context.md`: "Dominio > Persona (contacto)", la funcionalidad 5 (registro) y la 14 (administrar bloques). Leé también `docs/prompts/equipo-fullstack.md`.
- Es la **feature 5, fase 4**. Todo lo anterior está en producción, con datos reales.
- **Decisiones del usuario (2026-12-14):**
  - El invitado ya no escribe su nombre: el nombre sale de la lista que cargó el Admin. Si la identidad no existe en el sistema, el registro se rechaza.
  - En los bloques, los premios "Sin asignar" quedan lejos y arrastrarlos no sirve. La forma nueva es un botón **Agregar premios** en cada bloque, que agrega varias unidades de varios premios en un solo pedido. Sin tope por bloque: sirve para sumar un premio rechazado a un bloque de 10.

# Tareas
1. **`POST /api/participantes/registro`:**
   - **Body:** `{ identidad }`, con el `identidadSchema` actual. Si llega `name` (un cliente viejo), se ignora: no es un error. El mensaje del body inválido pasa a `Enviá tu identidad.`
   - **La persona existe** (comparando por `identidad_key`): abre una sesión de dispositivo nueva y responde **`200`**, título `Registro listo`, mensaje `Te registraste correctamente.`, con el mismo `data` de hoy (`{ participante, token }`). El nombre no se toca.
   - **La persona no existe:** **`404`**, título `Identidad no encontrada`, mensaje `No encontramos tu identidad. Pedile al organizador que te agregue.`, `data: null`. No se crea nada.
   - El registro ya no responde `201`. El límite por IP sigue igual y cuenta también los `404`.
   - Quitá el código que creaba el contacto desde el registro, si nadie más lo usa. Los contactos viejos con origen `registro` se conservan.
2. **`POST /api/bloques/:bloqueId/lugares`** (Admin):
   - **Body:** `{ premios: [{ premioId, cantidad }] }`.
     - De 1 a 100 elementos.
     - `premioId` es un uuid y no se repite en el body.
     - `cantidad` es un entero de 1 a 500.
   - Corre en **una sola transacción**, con los mismos candados y reglas que `moverLugar`:
     - Sorteo cerrado → el 409 de siempre.
     - Bloque inexistente → 404.
     - Bloque sorteado o con ganadores → el `lockedError` de siempre.
   - **Cada premio:**
     - Tiene que ser de ese sorteo. Si no, 404 `Premio no encontrado`.
     - Toma `cantidad` lugares **sin asignar** de ese premio y los pone en el bloque, **al final del orden del bloque** (respetá cómo se ordenan hoy los lugares dentro de un bloque; el 1 a 1 usa ese orden).
     - Si quedan menos sin asignar que `cantidad`: 409, título `No alcanzan los premios`, mensaje `De "<nombre>" quedan N sin asignar.`, y no se agrega nada de ningún premio.
   - **Sin tope** de lugares por bloque.
   - **Respuesta:** `200` con `DetalleSorteoData`, título `Premios agregados`, mensaje `Agregamos N premios al bloque.` (N es el total).
3. Actualizá `docs/api/contratos.md`:
   - Una sección "Feature 5, fase 4" con los dos contratos.
   - En "Fase 4: registro del invitado", marcá lo que cambió: sin `name`, sin `201`, y el `404`.
   - Actualizá la nota de los mocks.

# Restricciones
- Nada de `any` ni de `process.env` fuera de `src/config/env.ts`. Los módulos importan solo de `core`.
- No borres datos de `album_dev` que no hayas creado vos.
- **Tests:**
  - **Registro:**
    - Identidad existente → 200, sin cambiar el nombre.
    - Identidad existente escrita sin guiones → 200, la misma persona.
    - Identidad inexistente → 404, y no se crea ningún contacto.
    - Un body con `name` se ignora.
    - Un body sin identidad → 400.
  - **Agregar premios:**
    - Varios premios de una vez, en el orden correcto.
    - Más de 10 lugares en un bloque.
    - Más cantidad que la que queda sin asignar → 409, sin cambios a medias.
    - Premio de otro sorteo → 404.
    - Bloque sorteado → 409.
    - Bloque 1 a 1 con ganadores → 409.
    - Sorteo cerrado → 409.
    - Body inválido → 400.
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`. No corras los e2e.
