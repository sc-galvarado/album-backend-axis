# Objetivo
Tres cambios en la tómbola y el panel de sorteos:
1. Los premios no se ven antes de su ganador, en ningún modo.
2. Se quita **"Volver a sortear el bloque"**.
3. Un aviso **`Bloque N en turno`** antes de la primera tirada de cada bloque.

# Contexto
- Leé `docs/project-context.md` (funcionalidades 15 y 16: "Los premios no se ven antes de sortear", "Aviso del bloque en turno" y "Sin volver a sortear"), `docs/frontend-arquitectura.md` y `docs/prompts/equipo-fullstack.md`.
- Es la **feature 6, fase 1**. Todo lo anterior está en producción, con los sorteos reales de la cena.
- El backend solo retira `POST /api/bloques/:bloqueId/anular`. Esperá su `CAMBIO DE CONTRATO` y respondé `OK`. **La respuesta de la tómbola no cambia.**
- **Lo que pasa hoy** (revisado por el líder el 2026-12-16):
  - **Completo (bombo):** debajo de `Bloque N` el subtítulo lista los premios (`10 premios para 10 personas · Parrilla · TV ×2 · …`, de `summarizePrizes`).
  - **1 a 1 (rodillo):** el subtítulo tiene la misma lista, y `OneByOneStage` muestra la foto y el nombre del **próximo premio** (`siguientePremio`) antes de girar y mientras gira.
  - **5 a 5:** ya está bien. El subtítulo dice solo `Sorteo 5 a 5 · N premios, de a 5`, y cada fila muestra su premio al frenar. Es el modelo a seguir.

# Tareas
1. **Premios ocultos hasta el ganador** (`src/components/tombola/draw-screen.tsx`, `one-by-one-stage.tsx`, `src/features/raffles/draw-screen.ts`):
   - **Subtítulo de un bloque pendiente:**
     - Completo: `Sorteo completo · N premios`.
     - 1 a 1: `Sorteo 1 a 1 · N premios, uno por tirada`.
     - 5 a 5: igual que hoy.
     - Ninguno lista nombres de premios.
   - **Un bloque sorteado** sigue igual (`Este bloque ya se sorteó` y sus ganadores con su premio).
   - **Rodillo 1 a 1:**
     - Antes de girar y mientras gira, el centro muestra el ícono de regalo y `Premio 3 de 10`, **sin foto ni nombre**.
     - Cuando frena el rodillo aparecen el premio (foto y nombre) y el ganador, a la vez.
     - Sin rastro del nombre en el DOM antes de tiempo: ni oculto con CSS ni en un `aria-label`.
   - **Bombo:** los premios aparecen solo en la revelación de cada ganador y en la lista de ganadores revelados, como hoy.
   - Si `summarizePrizes` queda sin uso fuera de los bloques sorteados, dejá solo lo que se use.
2. **Quitar "Volver a sortear el bloque":**
   - **Tómbola:** el botón, `annul-confirm.tsx`, `confirmAnnul`, el estado `confirmingAnnul` y sus guardas de teclado.
   - **Panel** (`blocks-workspace.tsx`): el botón `Volver a sortear el bloque` y su diálogo de confirmación.
   - **Capas:** la mutation, el service, `anularDataSchema` y su tipo, `applyAnnul`, el handler de MSW y las pruebas que lo cubrían.
   - **Copia del contrato:** marcá `POST /anular` como retirado en el comentario de la sección del schema.
   - **e2e:** si alguno usa volver a sortear, ajustalo. **No los corras** (están pausados).
3. **Aviso `Bloque N en turno`** (componente nuevo en `src/components/tombola/`):
   - **Dónde:** dentro del escenario, como hacía la confirmación de volver a sortear. Un diálogo común se pintaría fuera del escenario escalado y en pantalla completa no se vería.
   - **Contenido:**
     - Arriba, chico: `En turno`.
     - En grande: `Bloque N`.
     - Debajo, el juego y la cantidad: `Sorteo completo · 10 premios`, `Sorteo 1 a 1 · 10 premios` o `Sorteo 5 a 5 · 17 premios, de a 5`.
     - **Ningún nombre de premio.**
   - **Botones:**
     - `Sortear Bloque N`: el principal, amarillo con texto azul UNO, con el foco al abrir.
     - `Todavía no`.
   - **Teclado:**
     - `Espacio` y `Enter` sortean.
     - `Esc` cierra.
     - Mientras está abierto, `↑`/`↓` y el resto de las teclas de la tómbola no hacen nada.
     - Evitá que el mismo `Espacio` que abrió el aviso lo confirme. Con `event.repeat` y el `keyup` del botón enfocado, como ya hace la pantalla, no se sortea dos veces.
   - **Cuándo aparece:**
     - **Al pasar solo al siguiente bloque.** Cuando un bloque termina (se cierra la revelación del bombo, o se ve la última tirada de un 1 a 1 o un 5 a 5) y la pantalla pasa al siguiente pendiente, el aviso se abre enseguida. Esto incluye el `Espacio` que hoy hace `goNext` después de un 5 a 5 terminado.
     - **Al tocar SORTEAR** (botón o `Espacio`) en un bloque pendiente, **sin ganadores** y que todavía no se anunció: aparece el aviso en lugar de sortear. Pasa con el primer bloque de la noche y con uno elegido con `↑`/`↓`.
     - **Solo moverse con `↑`/`↓` no lo abre.**
     - Las tiradas siguientes de un 1 a 1 o un 5 a 5 a medias **no** lo muestran.
   - **Al cerrarlo con `Todavía no`:** el bloque queda anunciado y el próximo SORTEAR sortea directo. Un bloque anunciado se recuerda en la pantalla, no en el servidor: al recargar se vuelve a anunciar.
   - **Sin bloques pendientes:** no aparece.
   - **Celular** (layout apilado de menos de 900 px): el aviso ocupa el ancho, con los botones uno debajo del otro y un alto mínimo de 44 px.
   - **Movimiento reducido** (`prefers-reduced-motion`): sin animación de entrada.

# Restricciones
- Mobile first. Los colores salen de los tokens del tema, sin hex en componentes. Nada de texto blanco sobre amarillo ni sobre azul acento.
- Nada de `any`.
- **Tests:**
  - **Premios ocultos:**
    - En cada modo (Completo, 1 a 1 y 5 a 5) con un bloque pendiente, ningún nombre de premio está en el DOM.
    - En un 1 a 1 se ve `Premio 1 de N` sin el nombre, y al frenar aparecen el nombre del premio y el ganador.
    - Un bloque sorteado sigue mostrando sus premios.
  - **Volver a sortear:** no hay botón en la tómbola ni en el panel.
  - **Aviso:**
    - SORTEAR en un bloque nuevo abre el aviso sin llamar a la API.
    - `Sortear Bloque N` sortea.
    - `Todavía no` cierra el aviso y el siguiente SORTEAR sortea directo.
    - Al terminar un bloque, el aviso aparece con el número del siguiente.
    - La segunda tirada de un 1 a 1 no lo muestra.
    - `Esc` lo cierra.
    - `↑`/`↓` no lo abre.
    - El aviso no tiene nombres de premios.
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
