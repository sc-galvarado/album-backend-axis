# Objetivo
En `/evento/$slug/subir`, elegir o sacar fotos **ya no las sube**. Las fotos esperan en la pantalla hasta que la persona toca **Subir N fotos**.

# Contexto
- Leé `docs/project-context.md` (funcionalidad 8, "Botón Subir") y `docs/frontend-arquitectura.md`.
- Es la **feature 6, fase 2**. Solo frontend: el backend y el contrato no cambian.
- **Lo que pasa hoy:** `onPick` y `onDrop` de `src/pages/evento-subir-page.tsx` llaman a `uploadRunner.addFiles`, que mete las fotos a la cola en estado `preparando` y las empieza a subir enseguida.
- **Decisiones del usuario (2026-12-16):**
  - Hace falta un botón para subir, porque hoy las fotos se suben apenas se eligen.
  - Si la persona sale de la pantalla sin tocar Subir, **las fotos elegidas quedan guardadas** y las vuelve a ver al entrar.

# Tareas
1. **Estado nuevo en la cola** (`src/store/upload-queue.store.ts` y `src/features/uploads/upload-runner.ts`):
   - Agregá un estado previo, `elegida`.
   - Elegir, sacar o arrastrar fotos las agrega en `elegida`. No se achican ni se suben hasta confirmar.
   - Una acción nueva del runner, `submit(slug)` o el nombre que prefieras, pasa todas las `elegida` de ese evento a la cola normal. Desde ahí sigue todo como hoy: achicar de a una, subir de a una, reintentos, límite por minuto e ID de subida por archivo.
   - **La vista previa** de una `elegida` tiene que verse sin achicar la foto completa: un object URL o una miniatura liviana. Cuidá la memoria en teléfonos viejos con muchas fotos, y liberá los object URL al quitar una foto o al terminar.
   - **La descripción** se puede escribir mientras está `elegida` y viaja con la subida, si el endpoint la acepta al subir. Si no, se guarda como hoy después de subir.
   - **Quitar** una `elegida` la saca sin tocar el servidor.
   - **Las `elegida` no cuentan como subidas pendientes.** No disparan el progreso global ni avisos de "subiendo", y el aviso final "N fotos compartidas" cuenta solo las que se subieron.
   - **Permanencia:** viven en la cola en memoria, igual que hoy. Siguen ahí al navegar a otra página del evento y volver, y se pierden al recargar la página. No hace falta persistir archivos.
2. **Pantalla Subir fotos:**
   - Las filas de las `elegida` muestran la vista previa, la descripción opcional, `Quitar` y el estado **`Lista para subir`**.
   - **Botón principal: `Subir N fotos`** (`Subir 1 foto` con una sola). Va en el pie fijo en móvil y al final en escritorio, en el lugar de `Listo, volver al álbum` mientras haya fotos `elegida`.
     - Al tocarlo, las fotos pasan a la cola y el botón vuelve a ser `Listo, volver al álbum`.
     - Mientras hay fotos esperando, `Volver al álbum` queda como acción secundaria, en un botón outline o un link debajo.
   - **El contador** (`upload-count`) separa las cosas: `3 fotos · 2 listas para subir · 1 subiendo`. Usá el texto que se lea mejor, sin mezclar elegidas con pendientes.
   - **Sin fotos:** la pantalla queda como hoy.
   - **Textos:**
     - El aviso del pie dice `Las fotos siguen subiendo aunque salgas de esta pantalla.` Mostralo solo cuando hay fotos subiendo.
     - Con fotos `elegida`, el pie dice `Tocá Subir para compartirlas.`
3. **Fuera de la pantalla:** si alguna parte del evento mostraba el progreso de las subidas (el botón fijo del álbum, la cabecera), que no trate a las `elegida` como "subiendo". Si es fácil, el botón "Subir fotos" del álbum puede mostrar un punto o un número con las fotos que esperan.

# Restricciones
- Mobile first: el participante entra desde el celular. El botón tiene un alto mínimo de 44 px y queda al alcance del pulgar.
- Los colores salen de los tokens del tema, sin hex en componentes. Nada de texto blanco sobre amarillo ni sobre azul acento.
- Nada de `any`.
- **Tests (vitest + Testing Library, con MSW):**
  - Elegir 3 fotos no llama a la API y muestra `Subir 3 fotos`.
  - Tocar `Subir 3 fotos` las sube, y el botón vuelve a `Listo, volver al álbum`.
  - `Quitar` una elegida la saca sin llamar a la API, y el botón pasa a `Subir 2 fotos`.
  - Una descripción escrita antes de subir queda en la foto subida.
  - Salir de la pantalla y volver conserva las elegidas.
  - Sumar más fotos antes de tocar Subir suma al contador.
  - Las elegidas no cuentan como pendientes en el progreso.
  - Siguen pasando los tests actuales de la cola: reintentos, ID de subida y límite por minuto.
- Ajustá los e2e de subida si hace falta, pero **no los corras** (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
