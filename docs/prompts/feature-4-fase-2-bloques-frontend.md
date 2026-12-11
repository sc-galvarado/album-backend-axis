# Objetivo
Sumar los **bloques** a la pantalla de la rifa (`/admin/rifas/$id/bloques`):
- la barra "Premios por bloque" con **Dividir automáticamente**;
- las columnas "En bloques" y "Libres" en el inventario;
- la zona **Sin asignar**;
- una tarjeta por bloque;
- mover premios entre bloques, tanto tocándolos como arrastrándolos;
- crear, borrar y reordenar bloques.

# Contexto
- Leé:
  - `docs/project-context.md`: "Funcionalidades > Rifas > 14", "Decididas para la feature 4" y "Diseño > Admin";
  - `docs/frontend-arquitectura.md`;
  - `docs/prompts/equipo-fullstack.md`;
  - las "Reglas que no se discuten" del `CLAUDE.md`.
- **Diseño:** la vista "admin" de `docs/design/sorteo-bloques.html` (`<section id="admin">` y su JS `renderAdmin`, `chip`, `openMove`). Muestra:
  - **El resumen:** `Premios` (son los lugares), `Bloques`, `Bloques sorteados`, `Sin asignar` (resaltado cuando no es 0) y `Elegibles`, que reemplaza a "Participantes activos". La tarjeta "Desactivados" del mockup **no va**.
  - **La barra:** "Premios por bloque" (por defecto 10) con **Dividir automáticamente** y su ayuda.
  - **El inventario:** `Premio · Total · En bloques · Libres`, con ▲▼ como en la fase 1.
  - **La zona "Sin asignar":** chips con ✕ para **eliminar del inventario**.
  - **Una tarjeta por bloque:** `Bloque N`, `N premios`, la marca `Siguiente`, `Pendiente` o `Sorteado`, ▲▼ para reordenar, la acción de borrar y chips con ✕ para **quitar del bloque**.
  - **Avisos y extras:** la línea de aviso `Hay N premios y solo M participantes elegibles.`, el botón **＋ Nuevo bloque** y el diálogo **Mover a…** que se abre al tocar un chip.
- Es la **fase 2 de 4** de la feature 4. En `dev` ya está la fase 1 (la lista de rifas y la pantalla de la rifa con el inventario).
- **Decisión (2026-12-11):** los premios del bloque se reparten al azar entre los ganadores. Por eso dentro de un bloque **no hay orden**: los chips se muestran agrupados por premio, en el orden del inventario. Se ordenan los **bloques**, no los chips.
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 4, fase 2: bloques") con `CONTRATO bloques`. Mientras llega, usá `docs/prompts/feature-4-fase-2-bloques.md`. **Cada operación de bloques responde con el detalle completo de la rifa**, que reemplaza la caché.

# Tareas
1. **Capas:**
   - actualizá el esquema del detalle (`bloques`, `sinAsignar`, `enBloques`, `libres` y el `resumen` nuevo);
   - agregá las mutaciones: dividir, nuevo bloque, borrar bloque, reordenar bloques, mover lugar y eliminar lugar;
   - cada mutación reemplaza la caché del detalle con la respuesta.
2. **Diseño de la pantalla:**
   - **En escritorio:** el inventario y "Sin asignar" a la izquierda, y los bloques a la derecha (`a-grid` del mockup).
   - **En el celular:** todo apilado.
3. **Dividir automáticamente:**
   - El tamaño se carga en un campo numérico de 1 a 100.
   - Si ya hay bloques pendientes, pide confirmación antes de dividir: `Se rearman los <n> bloques pendientes. Los sorteados no se tocan.`.
   - Muestra un toast con el resultado, por ejemplo `50 premios en 5 bloques`.
4. **Mover un lugar:**
   - **Tocando un chip** (en todos los dispositivos): se abre el diálogo **Mover "<premio>" a…**, con la lista de bloques pendientes (cada uno con su cantidad, y el actual marcado) más **Sin asignar**. En el celular, el diálogo es un `Sheet` desde abajo.
   - **Arrastrando** (en escritorio): arrastrar y soltar nativo de HTML5, sin dependencias, sobre un bloque pendiente o sobre "Sin asignar", con el resaltado `over` del mockup.
   - El cambio es **optimista**: se mueve al instante y vuelve atrás si la respuesta falla.
   - Áreas de 44 px en el celular.
5. **Chips:**
   - **✕ en un bloque:** el lugar vuelve a sin asignar.
   - **✕ en "Sin asignar":** elimina ese lugar del inventario, con la confirmación `¿Eliminar 1 "<premio>" del inventario? La cantidad baja de <n> a <n-1>.`. Si es el último, el texto es `Se elimina "<premio>" del inventario.`.
   - Si "Sin asignar" está vacío: `Todos los premios están en un bloque.`.
6. **Bloques:**
   - **＋ Nuevo bloque**.
   - **Borrar un bloque pendiente:** pide confirmación si tiene lugares (`Sus <n> premios vuelven a Sin asignar.`).
   - **▲▼:** reordena solo entre bloques pendientes. Se deshabilita en los bordes y cuando el vecino es un bloque sorteado.
   - **Un bloque sorteado** se ve bloqueado (atenuado, sin ✕, sin ▲▼ y sin poder soltar nada encima). En esta fase todavía no habrá ninguno, pero dejalo listo.
   - **Bloque vacío:** `Tocá un premio para moverlo aquí.`.
7. **Aviso de elegibles:** si un bloque pendiente tiene más lugares que elegibles, muestra la línea `Hay N premios y solo M participantes elegibles.`, con los tokens de aviso.
8. **Errores:**
   - **Al bajar la cantidad de un premio:** se ve el texto del backend (el `409` "Hay lugares en bloques") en el diálogo de edición del premio.
   - **Si la rifa está cerrada:** todo queda en solo lectura (como en la fase 1) y no se puede arrastrar.
9. **Mocks (MSW):** con los ejemplos del contrato y los `409`.
10. **Pruebas de componente:**
    - dividir, con y sin confirmación;
    - mover tocando, de forma optimista y también con error;
    - ✕ en un bloque y ✕ en "Sin asignar", incluido el último lugar;
    - crear, borrar y reordenar bloques;
    - que ▲▼ quede deshabilitado junto a un bloque sorteado;
    - el aviso de elegibles;
    - las columnas "En bloques" y "Libres";
    - el `409` al bajar la cantidad;
    - la rifa cerrada.
    
    El arrastre con eventos `dragstart`, `dragover` y `drop` simulados.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial. Nada de `any`.
- Sin dependencias nuevas (nada de librerías de arrastrar y soltar).
- No hagas la pantalla de sorteo, el botón para abrirla ni los resultados (fases 3 y 4).
- **No hagas commits ni push. No corras `pnpm test:e2e`.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde. Integración manual contra la API real.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
