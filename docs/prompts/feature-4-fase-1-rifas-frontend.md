# Objetivo
Las pantallas de rifas del Admin, primera parte:
- **`/admin/rifas`:** las rifas de un evento, con alta, edición, cambio de estado y borrado.
- **`/admin/rifas/$id/bloques`:** la pantalla de la rifa con su **inventario de premios** (nombre, cantidad, foto y orden). Los bloques se suman a esta misma pantalla en la fase 2.

# Contexto
- Leé `docs/project-context.md` ("Dominio > Rifas", "Funcionalidades > Rifas > 12 a 14", "Decididas para la feature 4" y "Diseño"), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y las "Reglas que no se discuten" del `CLAUDE.md`.
- **Diseño:** la vista "admin" de `docs/design/sorteo-bloques.html` (`<section id="admin">`). Tiene:
  - el eyebrow `Rifa · 12 Dic 2026`, el nombre de la rifa y el botón `▶ Abrir pantalla de sorteo`;
  - el resumen;
  - la tarjeta **Inventario de premios** con ▲▼ para reordenar.
  
  Va dentro del panel del Admin que ya existe (sidebar azul UNO, como Eventos y Participantes), con su estética. En esta fase **no** van la barra "Premios por bloque", la columna de bloques ni las columnas "En bloques" y "Libres" del inventario: llegan en la fase 2.
- Es la **fase 1 de 4** de la feature 4 "Rifas". En `dev` ya están:
  - el panel, con Eventos (cada tarjeta tiene su menú ⋮) y Participantes (con el selector de evento en `?evento=`);
  - `/admin/rifas` y `/admin/rifas/$id/bloques`, que son "Próximamente".
- **Decisiones (2026-12-11):**
  - Estados de la rifa: `borrador`, `abierta` y `cerrada`. Una rifa cerrada deja el inventario en solo lectura, y se puede volver a abrir.
  - La fecha de la rifa es, por defecto, la del evento.
  - Cada premio tiene nombre, cantidad (1 a 1000), foto opcional y orden.
- **El contrato** lo publica backend en `docs/api/contratos.md`, sección "Feature 4, fase 1: rifas e inventario", con el mensaje `CONTRATO rifas`. Mientras llega, usá `docs/prompts/feature-4-fase-1-rifas.md`.

# Tareas
1. **Capas:** esquemas, tipos, service, queries y mutaciones de rifas y premios. Las mutaciones actualizan la caché de la rifa y de la lista.
2. **`/admin/rifas`:**
   - **Selector de evento:** el mismo patrón que Participantes, con `?evento=` y recordando el último evento elegido.
   - **Encabezado:** el eyebrow con el nombre y la fecha del evento, y el botón **Nueva rifa**.
   - **Una tarjeta por rifa** con:
     - el nombre y la fecha;
     - la marca de estado: `Borrador` neutra, `Abierta` en azul UNO y `Cerrada` atenuada;
     - `N premios · M lugares`;
     - las acciones **Abrir**, que va a `/admin/rifas/<id>/bloques`, y un menú ⋮ con **Editar**, **Cambiar estado** y **Eliminar**.
   - **Alta y edición:** en un modal con React Hook Form: nombre, descripción opcional y fecha, que por defecto es la del evento.
   - **Eliminar:** pide confirmación con `Se elimina la rifa "<nombre>" con su inventario. No se puede deshacer.`.
   - **Estados de la pantalla:** esqueletos mientras carga; vacío (`Este evento todavía no tiene rifas.` con el botón `Crear rifa`); error con `Reintentar`; y sin eventos, con un enlace a Eventos.
3. **Entrada desde Eventos:** el menú ⋮ de cada tarjeta suma **"Rifas"**, que va a `/admin/rifas?evento=<id>`.
4. **`/admin/rifas/$id/bloques`**, según el mockup:
   - **Encabezado:**
     - el eyebrow `Rifa · <fecha>` y el nombre;
     - el estado con un selector, que es un segmentado `Borrador / Abierta / Cerrada`;
     - **Editar**;
     - un enlace para volver a las rifas del evento.
     
     El botón `▶ Abrir pantalla de sorteo` **no va** en esta fase.
   - **Resumen:** `Premios`, `Lugares` y `Elegibles`, este último con la ayuda `presentes que no están excluidos`.
   - **Tarjeta "Inventario de premios":**
     - el subtítulo `El orden define cómo se reparten (▲▼ para reordenar)`;
     - **una fila por premio** con: la miniatura de la foto o un marcador neutro, el nombre, la cantidad, los botones ▲ y ▼, y un menú ⋮ con **Editar**, **Cambiar foto**, **Quitar foto** y **Eliminar**;
     - al pie, un formulario para **Agregar premio** con nombre y cantidad.
     
     Detalles:
     - **Reordenar:** ▲▼ actualiza al instante, con un cambio optimista que vuelve atrás si falla, y manda el orden completo. **No uses arrastrar y soltar**, porque en el celular no funciona bien.
     - **Foto:** se elige un archivo de imagen, se ve una vista previa y se sube. Mientras sube, la fila muestra su estado.
     - **Eliminar un premio:** pide confirmación con `Se elimina "<nombre>" (×<cantidad>) del inventario.`.
   - **Rifa `cerrada`:** el inventario queda en solo lectura. Las acciones se ocultan y se ve un aviso: `La rifa está cerrada. Volvé a abrirla para cambiar el inventario.`.
   - **Mobile first:** en el celular, la tabla pasa a tarjetas, con áreas de 44 px.
5. **Mocks (MSW)** con los ejemplos del contrato, incluidos los errores (`409` de una rifa cerrada, `415` de la foto).
6. **Pruebas de componente:**
   - el selector de evento y la URL;
   - crear, editar y borrar una rifa;
   - cambiar el estado;
   - agregar, editar y borrar un premio;
   - reordenar con ▲▼, de forma optimista y también con error;
   - subir y quitar la foto;
   - la rifa cerrada en solo lectura;
   - los estados vacío y de error.

# Restricciones
- Colores solo de tokens UNO. Nada de texto blanco sobre amarillo ni sobre `azul-acento`. Logo oficial. Nada de `any`.
- Sin dependencias nuevas.
- No hagas bloques, sorteo ni resultados (fases 2 a 4).
- **No hagas commits ni push. No corras `pnpm test:e2e`:** los e2e están pausados por el usuario.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde. Integración manual contra la API real (backend en `localhost:3000`).

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
