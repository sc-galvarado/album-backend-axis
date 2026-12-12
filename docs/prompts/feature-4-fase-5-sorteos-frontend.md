# Objetivo
Renombrar **"rifa" a "sorteo"** en todo el frontend: textos, URLs, archivos, componentes, tipos y llamadas a la API. La pantalla que se proyecta pasa a llamarse **Tómbola**, y "Repetir sorteo" pasa a **Volver a sortear el bloque**. No se cambia ningún comportamiento ni ningún diseño.

# Contexto
- Leé `docs/project-context.md`, que ya usa los nombres nuevos (dominio "Sorteos", funcionalidades 12 a 17 y la tabla de rutas), `docs/frontend-arquitectura.md`, `docs/prompts/equipo-fullstack.md` y la spec del backend `docs/prompts/feature-4-fase-5-sorteos.md`, que define las rutas, las claves y los estados nuevos.
- Es la fase 5 de la feature 4, que ahora se llama "Sorteos". Nada de Rifas está en producción todavía, así que **no hacen falta redirecciones** desde las URLs viejas.
- El backend manda `CONTRATO sorteos` con la tabla de lo viejo → lo nuevo. Hasta que llegue, usá la spec del backend.

# Tareas
1. **URLs:**
   - `/admin/rifas` → `/admin/sorteos`.
   - `/admin/rifas/$id/bloques` → `/admin/sorteos/$id/bloques`.
   - `/admin/rifas/$id/resultados` → `/admin/sorteos/$id/resultados`.
   - `/sorteo/$rifaId` → **`/tombola/$sorteoId`**. Renombrá el layout de rutas que la envuelve.
   
   Regenerá `routeTree.gen.ts` y actualizá todos los `Link`, `navigate` y `window.open`.
2. **API:** las llamadas usan `/api/sorteos/...` y `/api/sorteos/:sorteoId/tombola`, con las claves nuevas (`sorteo`, `sorteos`, `sorteoId`) y los estados `borrador` / **`abierto`** / **`cerrado`**. Esquemas zod, tipos, services, queries, mutaciones y query keys.
3. **Textos.** "Rifa" pasa a "Sorteo" con la concordancia:
   - El menú "Rifas" pasa a **"Sorteos"**.
   - "Nueva rifa" pasa a "Nuevo sorteo", y "Esa rifa ya no existe." pasa a "Ese sorteo ya no existe.".
   - Las etiquetas de estado pasan a "Borrador" / "Abierto" / "Cerrado".
   - "Estado de la rifa" pasa a "Estado del sorteo", y "Volver a las rifas" a "Volver a los sorteos".
   - "Participa en las rifas" pasa a "Participa en los sorteos".
   - La columna "Rifa" de los ganadores pasa a "Sorteo", con la misma concordancia en los tooltips.
   - Revisá también los `aria-label`, los títulos de página, los toasts y los diálogos de confirmación.
4. **Tómbola:**
   - "▶ Abrir pantalla de sorteo" pasa a **"▶ Abrir tómbola"**, y el título de la pantalla y sus textos dejan de decir "pantalla de sorteo".
   - "Sortear bloque" sigue igual.
5. **Volver a sortear el bloque:**
   - El botón "Repetir sorteo", en la tómbola y en el panel, pasa a **"Volver a sortear el bloque"**.
   - La confirmación queda así: `¿Volver a sortear el Bloque N? Se borran sus <n> ganadores y vuelven a participar. No queda registro.`, con los botones **Volver a sortear** y **Cancelar**.
   - El comportamiento no cambia: sin atajo de teclado, el foco arranca en Cancelar y `Espacio` no confirma.
6. **Código:**
   - Los archivos, componentes, hooks, tipos y funciones con "rifa" pasan a "sorteo": `rifa-bloques-page` → `sorteo-bloques-page`, `components/rifas/` → `components/sorteos/`, `Rifa` → `Sorteo`, etc.
   - Lo que hoy es "sorteo" en el sentido de la pantalla pasa a "tombola": `sorteo-page` → `tombola-page`, `components/sorteo/` → `components/tombola/`, etc.
   - `features/raffles` y los nombres en inglés (`draw-screen`, `raffle-detail`) pueden quedar.
   - Al final, `grep -rniE "rifa" src e2e` tiene que quedar vacío.
7. **Pruebas:**
   - Adaptá las de componente y los mocks MSW, con las rutas, las claves y los estados nuevos.
   - Actualizá también los specs de Playwright en `e2e/` (rutas y textos), **sin correrlos**.
8. **Docs:** en `docs/frontend-arquitectura.md` (repo backend), reemplazá las menciones a rifas si quedara alguna. El líder ya actualizó la tabla de guardas.

# Restricciones
- **No cambia ningún comportamiento ni el diseño:** mismos componentes, estilos y flujos. Es solo un renombre.
- Colores solo de tokens UNO. Nada de `any`. Sin dependencias nuevas.
- **No hagas commits ni push. No corras `pnpm test:e2e`. No toques los servidores de desarrollo. En la integración, borrá solo los datos que crees vos.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde. Integración contra la API real: el CRUD de sorteos, los bloques, la tómbola con un sorteo y "Volver a sortear el bloque", los resultados, el CSV y los ganadores en Participantes.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
