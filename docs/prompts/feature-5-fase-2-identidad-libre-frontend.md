# Objetivo
Dos cambios en el frontend:
- La identidad pasa a ser **texto libre**, sin máscara.
- En la tómbola se quita la columna de bloques, y la lista de ganadores aparece solo cuando hay ganadores revelados.

# Contexto
- Leé `docs/project-context.md`:
  - "Dominio > Persona (contacto)".
  - La funcionalidad 16, "Tómbola".
  - "Tómbola (pantalla para proyectar)", en el diseño responsive.
- Leé también `docs/prompts/equipo-fullstack.md`.
- Es la **feature 5, fase 2**. Las decisiones son del usuario, del 2026-12-14.

# Tareas
1. **Identidad sin máscara:**
   - **Qué se acepta:** letras, dígitos y guiones, de 1 a 30 caracteres.
   - **Qué se saca:** `maskIdentidad`, `IDENTIDAD_DIGITS`, `IDENTIDAD_MASKED_LENGTH` y los regex `\d{4}-\d{4}-\d{5}`. Están en `src/lib/identidad.ts`, en los schemas zod (incluidos los de las respuestas), en el registro (`registro-page.tsx`), en el alta y la edición (`participant-form.tsx`), en la lectura del Excel o CSV (`participants-file.ts`) y en los handlers de MSW.
   - **Mientras se escribe:** se filtran los caracteres no permitidos, y no hay más guiones automáticos.
   - **El campo:** `inputMode="text"`, con un placeholder sin formato fijo, por ejemplo `Tu número de identidad`.
   - **El error:** `Escribí una identidad válida.`.
   - Las identidades se muestran tal como las devuelve la API.
2. **Tómbola sin columna de bloques:**
   - Sacá el `BlocksPanel` del layout, también en el layout apilado de menos de 900px (el carrusel de bloques).
   - El bloque se sigue cambiando con `↑`/`↓`, y después de sortear pasa solo al siguiente pendiente, como ahora.
   - Si `BlocksPanel` queda sin uso, borralo.
3. **Lista de ganadores solo con ganadores:**
   - El `WinnersPanel` **no se muestra** mientras el bloque actual no tiene ganadores revelados. Eso incluye que no se vea el texto de "vacío", tampoco mientras gira el bombo.
   - Aparece cuando se revela el primero: en el diálogo, o cuando frena el rodillo en un bloque 1 a 1.
   - Un bloque que ya estaba sorteado muestra su lista al elegirlo.
   - Sin la lista, la tómbola ocupa el ancho completo y queda centrada. Cuando la lista aparece, entra con una transición suave, que se desactiva con `prefers-reduced-motion`.
   - Sigue mostrando solo el nombre y el premio, sin boleto.
   - El layout de 1920×1080 no puede desbordar.
4. Actualizá los tests: tómbola, registro, participantes y lectura del archivo.

# Restricciones
- Los colores salen de los tokens del tema, sin hex. Nada de texto blanco sobre amarillo. Mobile first.
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`. No corras los e2e.
- Coordiná con `backend` el contrato de `identidad`: el formato y el mensaje de error.
