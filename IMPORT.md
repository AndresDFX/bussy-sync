# busy-sync — Guia de importacion en n8n

Setup bidireccional de 2 calendarios: **G1** (Google Calendar, `primary`) <-> **O1** (Outlook/M365, `/me`).
Diseno stateless (sin DB), agnostico (agregar/quitar calendario = agregar/quitar una rama), con anti-bucle obligatorio.

Tres workflows:

- `fanout-busy.json` — sub-workflow compartido. Recibe `{op, sourceKey, sourceId, start, end, timeZone}` y replica el "Ocupado" a los demas calendarios. **Convierte zona horaria y formato de fecha al formato que exige cada plataforma destino** (ver seccion 3.4).
- `ingest-google.json` — triggers de Google (created/updated/cancelled), normaliza, llama a `fanout-busy`.
- `ingest-outlook.json` — schedule + Graph delta (con paginacion), normaliza, llama a `fanout-busy`.

---

## 1. Orden de importacion

Importa **primero** `fanout-busy.json` (los ingest lo referencian por ID).

1. En n8n: **Workflows -> Import from File...** -> selecciona `fanout-busy.json`. Guardalo.
2. Importa `ingest-google.json`.
3. Importa `ingest-outlook.json`.

> Cada nodo trae credenciales con `id` placeholder (`REPLACE_...`). Tras importar, n8n cargara el nodo pero la credencial quedara **sin resolver**: hay que reseleccionarla en la UI (ver paso 3).

---

## 2. Crear las credenciales OAuth (una vez)

En **Credentials -> New**:

- **Google G1** -> tipo `Google Calendar OAuth2 API` (credential type interno: `googleCalendarOAuth2Api`).
  Scopes recomendados: `https://www.googleapis.com/auth/calendar.events` (crear/editar/borrar OOO en `primary`).
- **Outlook O1** -> tipo `Microsoft Outlook OAuth2 API` (credential type interno: `microsoftOutlookOAuth2Api`).
  Scope delegado: `Calendars.ReadWrite` (cubre lectura, delta y escritura) + `openid profile offline_access User.Read`.

Nombra las credenciales literalmente **"Google G1"** y **"Outlook O1"** para que coincidan con la etiqueta de los nodos (el nombre es solo etiqueta; lo que enlaza de verdad es el `id`).

---

## 3. Reemplazar placeholders

### 3.1 IDs de credencial (en TODOS los nodos HTTP y en los triggers)

Busca y reemplaza estos tokens por el `id` real de tu credencial (lo ves en la URL al abrir la credencial, o reselecciona en cada nodo desde el dropdown, que reescribe el `id` automaticamente):

| Placeholder | Reemplazar por |
|---|---|
| `REPLACE_GOOGLE_G1_CRED_ID` | id de la credencial "Google G1" |
| `REPLACE_OUTLOOK_O1_CRED_ID` | id de la credencial "Outlook O1" |

Aparecen en:
- `fanout-busy.json`: `G1 Find Mirror`, `G1 DELETE/PATCH/CREATE mirror` (Google); `O1 Find Mirror`, `O1 DELETE/PATCH/CREATE mirror` (Outlook).
- `ingest-google.json`: los tres triggers de Google.
- `ingest-outlook.json`: `Graph calendarView delta`.

La forma mas segura: abrir cada nodo y **elegir la credencial en el dropdown** (n8n actualiza el `id`).

### 3.2 GUID de la extended property de Outlook

El id MAPI de la propiedad con nombre usa la plantilla `String {GUID} Name busySyncSourceId`. Debes usar **un GUID constante para tu app** (cualquier GUID v4 valido sirve, pero debe ser el MISMO en crear y en buscar).

Reemplaza el token `REPLACE_EXT_PROP_GUID` por tu GUID en `fanout-busy.json`, en **dos lugares** que deben coincidir exactamente:

- `O1 Find Mirror` -> dentro del query param `$filter`: `ep/id eq 'String {REPLACE_EXT_PROP_GUID} Name busySyncSourceId'`
- `O1 CREATE mirror` -> `"id": "String {REPLACE_EXT_PROP_GUID} Name busySyncSourceId"`

GUID de ejemplo valido y reutilizable: `a1b2c3d4-1111-2222-3333-444455556666`
-> quedaria `String {a1b2c3d4-1111-2222-3333-444455556666} Name busySyncSourceId`.

> Nota: en el filtro de Graph el `Name` (la parte despues de `Name`) es **case-sensitive**; el `value` filtrado es case-insensitive. Manten `busySyncSourceId` identico en ambos nodos. El `$filter` ahora va como **query parameter** (`sendQuery`), asi que n8n se encarga del URL-encoding (antes iba embebido en la URL sin codificar, lo que causaba `400 InvalidFilterClause`).

### 3.3 calendarId / emails / `/me`

- **G1**: este artefacto usa `calendarId = "primary"` en URLs y en los triggers. **El espejo Google se crea como `eventType: "outOfOffice"`, que Google SOLO permite en el calendario `primary`** (ver seccion 8). Si tu Google G1 NO es la cuenta primaria del usuario autenticado, NO uses OOO: cambia `primary` por el email del calendario Y cambia el body de `G1 CREATE/PATCH mirror` a un evento normal con `transparency: "opaque"` (sin `eventType`/`outOfOfficeProperties`). Lugares:
  - triggers `calendarId.value` (ingest-google.json) y
  - todas las URLs `.../calendars/primary/events` (fanout-busy.json, ramas G1).
- **O1**: usa `/me` (el buzon del usuario autenticado por la credencial Outlook O1). Si quieres apuntar a un buzon concreto, cambia `/me/` por `/users/{email}/` en las URLs de Graph (requiere permisos de aplicacion, no delegados).

### 3.4 Zona horaria y formato de fecha (CRITICO — conversion cross-plataforma)

Google y Graph usan formatos INCOMPATIBLES de zona y fecha. La conversion ya esta resuelta en los nodos **`G1 Prepare`** y **`O1 Prepare`** de `fanout-busy.json`; NO reenvies el valor crudo del origen al destino.

- **Google** exige `timeZone` **IANA** (ej. `America/Bogota`) y acepta `dateTime` de hora local. `G1 Prepare` convierte cualquier nombre Windows entrante a IANA (tabla `WIN_TO_IANA`) y deja el `dateTime` como hora local sin offset.
- **Graph** exige `timeZone` **nombre Windows** (ej. `SA Pacific Standard Time`) y `dateTime` **local SIN offset ni `Z`**. `O1 Prepare` convierte IANA->Windows (tabla `IANA_TO_WIN`) y hace strip del offset (`-05:00`/`Z`) del `dateTime`.
- Si manejas zonas distintas de Colombia, **amplia las tablas `WIN_TO_IANA` / `IANA_TO_WIN`** en los dos `Prepare`. El fallback es `America/Bogota` / `SA Pacific Standard Time`.
- Valida el string Windows contra `GET /me/outlook/supportedTimeZones` de tu buzon. **[SIN VERIFICAR]** que "SA Pacific Standard Time" exista identico en todos los buzones.
- El header `Prefer: outlook.timezone="SA Pacific Standard Time"` (en `O1 Find Mirror` y `Graph calendarView delta`) hace que Graph devuelva los `dateTime` con esa zona; ajustalo si tu zona base es otra.

---

## 4. Enlazar el Execute Workflow al ID real de fanout-busy

Tras importar `fanout-busy.json`, abre ese workflow y copia su **Workflow ID** (esta en la URL: `/workflow/<ID>`).

En `ingest-google.json` y en `ingest-outlook.json`, nodo **Execute fanout-busy**:

- Reemplaza el placeholder `REPLACE_FANOUT_BUSY_WORKFLOW_ID` por ese ID, **o** (recomendado) abre el nodo y selecciona `fanout-busy` en el dropdown "Workflow" — n8n reescribe `workflowId.value` con el ID correcto.

El nodo esta configurado con `source: "database"` y `mode: "each"` (una ejecucion del sub-workflow por cada item normalizado). El sub-workflow recibe los datos via el nodo **When Executed by Another Workflow** (`inputSource: "passthrough"`), por lo que el item llega tal cual; se elimino el bloque `workflowInputs` (mappingMode/value vacios) que confundia con un mapeo inexistente — con `passthrough` no hace falta.

---

## 5. Activar

1. Verifica que cada nodo HTTP/trigger tiene su credencial resuelta (sin warning rojo).
2. Activa `ingest-google` y `ingest-outlook` (toggle **Active**). `fanout-busy` NO necesita estar activo: se ejecuta on-demand desde los ingest.
3. Prueba creando un evento con hora (no all-day) en G1 -> en ~1 min debe aparecer "Ocupado" en O1, y viceversa.

---

## 6. Como funciona el anti-bucle (no lo rompas)

- Cada espejo lleva una **marca**:
  - Google: `extendedProperties.private.busySyncSource` + `busySyncSourceId`, **y** ademas es `eventType: "outOfOffice"` con `summary: "Ocupado"`.
  - Outlook: `categories: ["BusySync"]` + extended property `busySyncSourceId`, **y** `subject: "Ocupado"`.
- Los normalizadores **descartan** los espejos con DOBLE guard (no dependen de un solo campo, porque el trigger de polling de Google puede NO entregar `extendedProperties`):
  - `normalize-google`: descarta si `extendedProperties.private.busySyncSource` existe **O** si (`eventType === "outOfOffice"` **y** `summary === "Ocupado"`).
  - `normalize-outlook`: descarta si `categories` incluye `"BusySync"` **O** si `subject === "Ocupado"`.
- Sin esto, un espejo creado en O1 dispararia el ingest de Outlook, que crearia otro espejo en G1, etc. (bucle infinito). El guard secundario por titulo/eventType es la red de seguridad cuando la marca primaria no viaja en el payload del trigger.

Stateless: no hay DB. El vinculo origen->espejo se guarda EN el espejo (`busySyncSourceId = sourceId` + `busySyncSource = sourceKey`) y se localiza con la busqueda (`privateExtendedProperty` doble en Google, `$filter singleValueExtendedProperties` en Graph).

---

## 7. Como AGREGAR UN 3er CALENDARIO (p. ej. G2)

El diseno es agnostico: **un calendario nuevo = un ingest nuevo + una rama de destino nueva en `fanout-busy`**.

### 7.1 Duplicar un ingest

1. Crea una credencial nueva, p. ej. **"Google G2"**.
2. Duplica `ingest-google.json` (o el archivo, reimportandolo como otro workflow). En el clon:
   - Cambia `SOURCE_KEY` en el Code `normalize-google` a `'google:g2'`.
   - Apunta los triggers `calendarId` y los nodos a la credencial/calendar de G2.
   - Deja el `Execute fanout-busy` apuntando al MISMO `fanout-busy`.

### 7.2 Agregar una rama de destino en `fanout-busy`

En `fanout-busy.json` anade un bloque analogo a la rama G1/O1:

1. **IF dest G2 (skip if source is G2)**: condicion `sourceKey != 'google:g2'`. Conectalo desde **When Executed by Another Workflow** (agrega el destino al array de `main[0]` de ese nodo, junto a los IF existentes).
2. **G2 Find Mirror** (HTTP GET con `privateExtendedProperty=busySyncSourceId={{ $json.sourceId }}` **y** `privateExtendedProperty=busySyncSource={{ $json.sourceKey }}` sobre el calendario G2) <- salida `true` (`main[0]`) del IF G2.
3. **G2 Prepare** (Code igual al de G1: referencia `$('IF dest G2 (skip if source is G2)').item.json` y aplica la conversion Windows->IANA + strip offset).
4. **G2 Switch action** (3 reglas: delete / patch / create, identicas, con `options.fallbackOutput = "extra"` y una rama No-match).
5. **G2 DELETE / PATCH / CREATE mirror** (HTTP, cuerpos OOO con `autoDeclineMode` + `extendedProperties.private`).
6. **G2 NoOp end** y **G2 No-match** (NoOp para el output de fallback).

Regla de oro: el IF de cada rama **excluye su propio sourceKey** para no espejar un evento en su propio calendario de origen. Con N calendarios tienes N ramas, cada una gateada por `sourceKey != '<su key>'`. La busqueda de espejo filtra por `busySyncSourceId` **y** `busySyncSource` para desambiguar el origen al escalar.

> Quitar un calendario = eliminar su ingest y su rama. Nada mas (no hay estado externo que limpiar salvo los espejos ya creados, que puedes borrar manualmente).

---

## 8. Nota honesta sobre el AUTO-RECHAZO (importante)

- **Google**: el auto-rechazo es **nativo y real**. El espejo se crea como `eventType: "outOfOffice"` con `outOfOfficeProperties.autoDeclineMode`. Este artefacto usa `declineOnlyNewConflictingInvitations` (rechaza solo invitaciones nuevas en conflicto; no purga reuniones ya aceptadas). Cambialo a `declineAllConflictingInvitations` si quieres limpieza total. Restricciones de Google: OOO **solo en calendario `primary`**, solo eventos con hora (no all-day), `transparency: "opaque"`, y el `eventType` es inmutable tras crear.
  - Se quito `visibility: "public"` del body OOO: la guia calendar-status NO lo documenta para `outOfOffice` y contradecia la intencion de privacidad (titulo generico "Ocupado").
  - El `PATCH` del espejo ahora reenvia tambien `transparency: "opaque"` y `outOfOfficeProperties` (no `eventType`, que es inmutable) para no degradar el OOO en una actualizacion.
  - El auto-rechazo opera sobre el RSVP del **propio usuario dueno del OOO**: tiene efecto cuando ese usuario es **invitado** a una reunion en conflicto. **[SIN VERIFICAR/PARCIAL]** la distincion invitado-vs-organizador no esta documentada literalmente por Google; es inferencia del modelo RSVP.

- **Outlook / M365 personal**: **NO existe auto-rechazo nativo** en buzones de usuario. El buzon personal esta fijado en `AutomateProcessing = AutoUpdate` y no se puede cambiar (ni por admin). Por eso el espejo en O1 **solo marca "Ocupado"** (`showAs: "busy"`); **no rechaza** invitaciones en conflicto.
  - Si necesitas auto-rechazo real en Outlook, hay que anadir una capa activa: **Power Automate** (trigger *When a new event is created (V3)* -> logica de solape -> *Respond to an event invite (V2)* = Decline) o **Graph API** `POST /me/events/{id}/decline`. Ambas con latencia de minutos (polling) y la invitacion debe aterrizar primero en el calendario. Salas/recursos M365 si auto-declinan nativamente via `Set-CalendarProcessing -AutomateProcessing AutoAccept`, pero eso es para recursos, no para una persona.

  **Conclusion: el "espejo OOO con auto-rechazo" solo es de verdad auto-rechazo cuando QUIEN RECIBE la invitacion es Google. En Outlook personal este artefacto da paridad de "Ocupado" pero NO de auto-rechazo.**

---

## 9. Limitaciones conocidas de la v1 (residual)

- Ignora eventos **all-day** (sin `dateTime`).
- **Sync Outlook stateless (ventana fija):** `ingest-outlook` corre cada 1 min y hace un `calendarView/delta` sobre `ayer -> +60 dias` SIN persistir el `@odata.deltaLink`. Consecuencias que debes aceptar o resolver:
  - **Reproceso:** cada minuto se releen todos los eventos del rango. La busqueda de espejo (`Find Mirror`) evita duplicados en la mayoria de casos, pero genera muchas llamadas a Graph/Google y puede topar con **rate limits**. Considera subir el intervalo del Schedule (p.ej. 5 min) o persistir el deltaLink.
  - **Borrados ambiguos:** en `calendarView/delta` los borrados llegan como `@removed`, PERO `@removed` tambien incluye eventos que **salieron del rango** de fechas. Sin deltaToken persistido NO se distingue un borrado real de un "fuera de rango" -> `normalize-outlook` los trata a todos como `delete`, lo que **puede borrar espejos validos en Google**. Para sync de borrados fiable: persiste el `@odata.deltaLink` en un store (n8n static data / Data Table) y usalo como punto de partida; ahi `@removed` ya solo trae cambios reales.
  - Se quito la dependencia de `isCancelled` (no es la senal de borrado en delta).
- **Paginacion:** `Graph calendarView delta` ahora pagina via `options.pagination` siguiendo `@odata.nextLink` (hasta 20 paginas). Google `Find Mirror` NO pagina (asume <=5 matches, `maxResults=5`).
- **De-dup / concurrencia:** `Find Mirror` toma `items[0]`/`value[0]` como unico espejo. Dos ejecuciones solapadas (Schedule 1 min + retries) podrian crear 2 espejos antes de que el find los vea -> duplicado permanente. Mitigacion: subir el intervalo y/o limitar concurrencia del workflow; idealmente, tras el find, borrar los matches extra (no implementado en v1).
- **Delete sin espejo:** las reglas del Switch cubren delete/patch/create; cualquier caso no contemplado (p.ej. `delete` con `mirrorExists=false`) cae al **output de fallback (`extra`)** conectado a un NoOp **"No-match"** (no-op intencional, deja constancia en la ejecucion en vez de descartar en silencio).
- No copia titulo ni detalles: el espejo siempre se titula **"Ocupado"** (privacidad).
- `summary` en eventos OOO de Google **[SIN VERIFICAR]**: Calendar podria sobrescribir el titulo visible con su etiqueta estandar de OOO (el doble-guard del anti-bucle por `eventType+summary` asume que `summary` se conserva; si Calendar lo reescribe, el guard primario por `extendedProperties` sigue cubriendo).
