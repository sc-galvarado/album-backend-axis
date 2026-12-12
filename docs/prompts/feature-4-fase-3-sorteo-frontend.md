# Objetivo
La **pantalla de sorteo** para proyectar, en `/sorteo/$rifaId`. Tiene:
- la lista de bloques;
- el bloque actual con su tómbola y el botón **SORTEAR BLOQUE**;
- los ganadores;
- la **revelación de a uno** con confeti.

Se maneja con el teclado o con un control de presentaciones. En el panel de la rifa se suma el botón **▶ Abrir pantalla de sorteo**, y los chips de los bloques sorteados muestran quién ganó.

# Contexto
- Leé `docs/project-context.md` ("Funcionalidades > Rifas > 15 y 16", "Diseño > Pantalla de sorteo", "Decididas para la feature 4" y "Criterios de aceptación" 4 y 5), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- **Diseño:** la vista "show" de `docs/design/sorteo-bloques.html` (`<section id="show">`, su CSS y su JS: `drawBlock`, `revealStep`, el `keydown` y `fit`), más `docs/design/sorteo-mockup.html`. La pantalla tiene:
  - **Escenario:** 1920×1080 escalado (`fit`), con el logo oficial (no el "LOGO UNO" de relleno).
  - **Arriba:** el eyebrow y el nombre de la rifa, y las cifras `Participantes` (los elegibles), `Premios por sortear` y `Ganadores`.
  - **A la izquierda:** los **Bloques** con su estado y la ayuda `↑ ↓ para elegir`.
  - **Al centro:** `Se sortea`, el bloque con el resumen de premios, la **tómbola** y **Sortear bloque** (`Espacio`).
  - **A la derecha:** los **Ganadores**.
  - **Revelación:** un overlay con `¡Felicidades!`, el contador, la bola grande con el número, el nombre y el premio, la lista del bloque y el confeti.
- Es la **fase 3 de 4** de la feature 4. En `dev` ya están las fases 1 y 2 (la lista de rifas y el panel de la rifa con inventario y bloques).
- **Decisiones (2026-12-11):**
  - Los premios se reparten al azar, así que cada bola sale con el premio que le tocó.
  - La pantalla se maneja **desde la misma computadora** que proyecta: sin control remoto ni tiempo real.
  - Solo se sortea una rifa `abierta`.
- **El sorteo lo hace el backend.** Cuando se presiona SORTEAR, el resultado ya está guardado. La animación **solo muestra** lo que devolvió `POST /api/bloques/:bloqueId/sortear`. **Nunca se elige nada al azar en el frontend.**
- El contrato lo publica backend en `docs/api/contratos.md` ("Feature 4, fase 3: sorteo"), con `CONTRATO sorteo`. Mientras llega, usá `docs/prompts/feature-4-fase-3-sorteo.md`.

# Tareas
1. **Capas:**
   - el esquema de la pantalla de sorteo y la mutación `sortear`;
   - `ganadores` en los bloques del detalle de la rifa.
2. **Ruta `/sorteo/$rifaId`:**
   - con el guarda del Admin;
   - a pantalla completa y **fuera del panel**, sin sidebar;
   - si la rifa no existe, el toast `Esa rifa ya no existe.` y la vuelta a `/admin/rifas`.
3. **Entrada:** en `/admin/rifas/$id/bloques`, el botón **▶ Abrir pantalla de sorteo** del mockup abre `/sorteo/<id>` en una **pestaña nueva**. Los chips de un bloque sorteado muestran `<premio> → <nombre>`, como `chip won` en el mockup.
4. **Escenario:**
   - En 900 px o más, el layout de 1920×1080 se escala con `transform: scale` según la ventana, como `fit()`, y funciona igual en 1280×720.
   - En menos de 900 px, el layout se apila: el bloque actual con la tómbola, y el botón fijo abajo.
5. **Bloques (izquierda):**
   - Cada bloque se ve como `Bloque N`, con su cantidad y la marca `Siguiente`, `Pendiente` o `Sorteado`.
   - Al abrir, queda elegido el siguiente pendiente.
   - `↑` y `↓` cambian el bloque elegido, y también se puede hacer click.
   - **Un bloque sorteado** muestra su lista de ganadores completa, con nombres, y el botón dice `Sorteado`, deshabilitado.
6. **Sortear:**
   - Se sortea con **Sortear bloque** o `Espacio`, cuando no hay revelación abierta.
   - **Deshabilitado** en estos casos:
     - mientras hay un request en curso o una animación;
     - si la rifa no está `abierta`; en ese caso hay un aviso `La rifa está en <estado>. Abrila desde el panel para sortear.`;
     - si el bloque está vacío o ya se sorteó.
   - Un `409` `Faltan participantes` muestra su mensaje en grande en el centro, sin animación.
   - **Si la respuesta se pierde** (error de red), volvé a pedir la pantalla. Si el bloque quedó sorteado, mostrá directamente la revelación con los ganadores guardados. **Nunca reintentes el `POST`.**
7. **Tómbola** (componente propio, canvas o CSS, sin dependencias):
   - El bombo gira unos **4 segundos**. Después salen **las N bolas una tras otra**, con el número de boleto en 3 dígitos (`047`), en el orden de `ganadores`.
   - Cada bola que sale agrega una fila a la lista de la derecha con **el número y el premio, sin el nombre**.
   - Un bloque de 10 dura unos **12 segundos**. El total, desde la tecla hasta la última bola, tiene que ser **menos de 15 segundos** (criterio de aceptación 5). Ajustá el ritmo según N, para que un bloque grande no se haga eterno.
   - Con `prefers-reduced-motion`, sin giro: las bolas aparecen con un fundido corto.
8. **Revelación de a uno:** al terminar la tómbola se abre el overlay.
   - En grande, la bola, el **nombre** y el **premio** (con su foto si tiene), con una animación de entrada y **confeti** (canvas propio, sin dependencias).
   - Al costado, la lista del bloque: los revelados con su nombre, el actual resaltado y los que faltan con `?`.
   - El contador muestra `3 de 10`.
   - `Espacio` y `→` revelan el siguiente, y `←` vuelve al anterior. Después del último, `Espacio` cierra el overlay. Al cerrar, la lista de la derecha muestra los nombres y queda elegido el siguiente bloque pendiente.
9. **Cifras:** `Participantes`, `Premios por sortear` y `Ganadores` se actualizan después de cada sorteo con la respuesta y con una nueva lectura de la pantalla.
10. **Teclado y control de presentaciones:** `Espacio` y `→` sortean o avanzan, `←` retrocede, `↑` y `↓` cambian de bloque, y `F` activa la pantalla completa. Ninguna tecla funciona mientras corre la tómbola.
11. **Mocks (MSW):** con los ejemplos del contrato, incluido un sorteo con 10 ganadores y los `409`.
12. **Pruebas de componente,** con timers falsos:
    - `Espacio` sortea una sola vez, aunque se presione dos veces;
    - la tómbola muestra las bolas en orden, sin nombres, y dura menos de 15 s con 10 premios;
    - la revelación de a uno con `→`, `←` y el cierre;
    - `↑` y `↓` cambian de bloque, y un bloque sorteado muestra sus ganadores;
    - el botón deshabilitado si la rifa no está abierta o si el bloque está vacío;
    - el `409` de faltan participantes;
    - la respuesta perdida, que recarga y revela lo guardado;
    - en el panel, el botón de abrir y los chips `premio → nombre`.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. **Logo oficial**, sin redibujarlo. Nada de `any`.
- **Nada de `Math.random` para decidir ganadores ni premios.** Solo se puede usar para el movimiento decorativo del bombo y del confeti.
- Sin dependencias nuevas.
- No hagas la vista de resultados ni los ganadores en Participantes (fase 4).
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
