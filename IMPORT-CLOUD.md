# busy-sync (all-in-one) — Importar en n8n Cloud

## a) Como importar el JSON
1. En n8n Cloud: menu superior derecho (los tres puntos `...`) -> **Import from File...** y selecciona el archivo, o pega el contenido completo de `combinedWorkflowJson`.
2. Se crea un unico workflow **"busy-sync (all-in-one)"** con los 27 nodos en un solo lienzo (ingest arriba-izquierda, fanout a la derecha). No requiere sub-workflows.
3. Guarda (**Save**).

## b) Credenciales a crear y donde asignarlas
Crea **2 credenciales** en **Credentials -> New**. Al importar, los nodos quedan con el TIPO de credencial fijado (`nodeCredentialType`) pero SIN una credencial concreta seleccionada: por eso aparecen pidiendo que elijas/crees una. Esto es esperado y NO rompe el import; simplemente no ejecutaran hasta seleccionarla.

- **Google Calendar OAuth2 API** (`googleCalendarOAuth2Api`). Scope: `https://www.googleapis.com/auth/calendar.events`. Asignala en:
  - `Google Calendar Trigger - Created`, `- Updated`, `- Cancelled`
  - `G1 Find Mirror`, `G1 DELETE mirror`, `G1 PATCH mirror`, `G1 CREATE mirror`
- **Microsoft Outlook OAuth2 API** (`microsoftOutlookOAuth2Api`). Scope delegado: `Calendars.ReadWrite` + `openid profile offline_access User.Read`. Asignala en:
  - `Graph calendarView delta`
  - `O1 Find Mirror`, `O1 DELETE mirror`, `O1 PATCH mirror`, `O1 CREATE mirror`

## c) Auto-rechazo: solo real en Google
- **Google (G1)**: auto-rechazo NATIVO. Espejo como `eventType: outOfOffice` + `autoDeclineMode: declineOnlyNewConflictingInvitations`. Restriccion de Google: OOO solo en `primary` y solo eventos con hora (no all-day).
- **Outlook/M365 (O1)**: NO hay auto-rechazo nativo. El espejo solo marca **Ocupado** (`showAs: busy`). Para auto-rechazo real haria falta una capa extra (Power Automate o Graph decline).

## d) Estado: inactivo hasta asignar credenciales
Se importa con `active: false`. Activalo solo tras asignar ambas credenciales en todos los nodos listados y verificar que no hay warnings rojos.

## e) Cambios respecto al borrador (importantes para edicion manual)
- Los `jsonBody` de los 4 nodos CREATE/PATCH se reescribieron como JSON limpio en una sola linea (se eliminaron los `\n` literales del borrador, que producian JSON invalido enviado a la API). Si editas estos bodies, manten JSON valido: el prefijo `=` los convierte en expresion y los `{{ ... }}` se resuelven; no insertes secuencias `\n` de escape, usa JSON normal.
- El header `Prefer` del nodo de delta ahora son DOS entradas separadas (`odata.maxpagesize=50` y `outlook.timezone="..."`) en lugar de una sola con coma.
- `O1 Find Mirror` ahora escapa comillas simples del `sourceId` en el literal OData con `String($json.sourceId).replace(/'/g, "''")`.

## f) Prueba rapida
Crea un evento con hora (no all-day) en G1: en ~1 min aparece "Ocupado" en O1. Crea uno en O1: en ~1 min aparece el OOO "Ocupado" en G1. El anti-bucle (doble guard por marca + titulo/eventType) evita que los espejos se reespejen.

## g) Riesgos residuales (ver residualRisks)
Borrados ambiguos en delta sin deltaLink persistido, posibles espejos duplicados por ejecuciones solapadas, y perdida del aislamiento por-item. Revisar antes de produccion.