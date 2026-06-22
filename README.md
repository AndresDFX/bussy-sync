# Busy-Sync — sincronización de "Ocupado" entre Outlook y Gmail (n8n)

Objetivo: cada vez que se crea un evento en un calendario, aparece como **"Ocupado"** en
los demás calendarios y, donde sea posible, **rechaza automáticamente** las reuniones en
conflicto. Diseño **agnóstico**: agregar/quitar un calendario = agregar/quitar una rama.

---

## 1. Verdades que definen el diseño

| Tema | Google (Gmail / Workspace) | Outlook (Microsoft 365) |
|---|---|---|
| Conexión sin "compartir" | OAuth de la propia cuenta (Calendar API) | OAuth de la propia cuenta (Microsoft Graph) |
| **Auto-rechazo real** | ✅ Evento `eventType: outOfOffice` con `autoDeclineMode` | ❌ No nativo en buzón personal (solo salas/recursos). Mitigante: Power Automate |
| Mostrar "Ocupado" | `transparency: opaque` (o el propio OOO) | `showAs: busy` u `oof` |
| Marca anti-bucle | `extendedProperties.private` | `singleValueExtendedProperties` (o `categories`) |
| Buscar el espejo | `events.list?privateExtendedProperty=...` | `$filter` sobre extended property |

> **Conclusión honesta sobre el auto-rechazo:** queda sólido cuando el calendario que
> recibe la invitación es **Google**. Si quien recibe la invitación es **Outlook**, el bloque
> solo se ve "Ocupado"; para declinar de verdad necesitas el flujo de Power Automate
> (ver §6). No hay forma nativa de evitarlo.

---

## 2. Los 2 mecanismos críticos (no saltárselos)

### Anti-bucle
Cuando el sync crea "Ocupado" en el calendario B, el *trigger* de B se va a disparar con
ese evento. Si no lo filtras, entra en bucle infinito. **Cada bloque espejo lleva una marca**
y el normalizador descarta cualquier evento que la tenga.

### Sin base de datos de mapeo (stateless)
Guardamos el `id` del evento original **dentro** del espejo (en sus extended properties).
Para actualizar o borrar el espejo, lo **buscamos por esa marca**. No hace falta mantener
una tabla `origen → espejos`. Menos piezas, menos cosas que se rompen.

---

## 3. Arquitectura en n8n

```
                 ┌─────────────────────────┐
  Google Trigger │ Ingest: google:julian   │──┐
  (poll 1 min)   └─────────────────────────┘  │
                                               ▼
                 ┌─────────────────────────┐   ┌──────────────────────────────┐
  Outlook poll   │ Ingest: outlook:julian  │──▶│ Sub-workflow: FANOUT-BUSY     │
  (Schedule)     └─────────────────────────┘   │  para cada calendario destino │
                                               │  (≠ origen): upsert/borra      │
                 ┌─────────────────────────┐   │  bloque "Ocupado"             │
  Google Trigger │ Ingest: google:personal │──▶│                               │
                 └─────────────────────────┘   └──────────────────────────────┘
```

- **Ingest (uno por calendario):** Trigger → Code `normalize-*` (normaliza + anti-bucle) →
  `Execute Workflow (FANOUT-BUSY)`.
- **FANOUT-BUSY (compartido):** recibe un evento normalizado `{op, sourceKey, sourceId,
  start, end, timeZone}` y, para cada calendario destino distinto del origen, hace
  *upsert* o *delete* del bloque "Ocupado".

**Agregar un calendario** = nuevo Ingest + agregarlo a la lista de destinos.
**Quitar uno** = desactivar su Ingest + sacarlo de la lista. Eso es lo "agnóstico".

---

## 4. Construcción paso a paso

### 4.1 Credenciales
1. **Google Calendar OAuth2** (una credencial por cuenta Google). Scope:
   `https://www.googleapis.com/auth/calendar`.
2. **Microsoft Outlook OAuth2 / Graph** (una por cuenta). Scopes:
   `Calendars.ReadWrite` `offline_access`.

> El HTTP Request node de n8n puede **reusar** estas credenciales
> ("Predefined Credential Type" → Google Calendar OAuth2 API / Microsoft Outlook OAuth2 API),
> así llamamos a la API cruda donde el nodo estándar no alcanza (OOO, extended properties).

### 4.2 Ingest de un calendario Google
- **Node:** Google Calendar Trigger → evento *Created* y *Updated* (poll cada 1 min).
- **Node:** Code → pega `snippets/normalize-google.js` (ajusta `SOURCE_KEY` y `TZ`).
- **Node:** Execute Workflow → `FANOUT-BUSY`.

### 4.3 Ingest de un calendario Outlook
Outlook no tiene un buen trigger de calendario en n8n; usa polling con *delta*:
- **Node:** Schedule Trigger (cada 1–2 min).
- **Node:** HTTP Request → `GET /me/calendarView/delta` (guarda el `deltaLink` en
  *workflow static data* entre ejecuciones) **o**, más simple para v1, Microsoft Outlook node
  "Event: Get Many" filtrando `lastModifiedDateTime` > última corrida.
- **Node:** Code → pega `snippets/normalize-outlook.js`.
- **Node:** Execute Workflow → `FANOUT-BUSY`.

### 4.4 Sub-workflow FANOUT-BUSY
Por cada calendario destino (una rama por destino, con IF `sourceKey !== destino`):

1. **Buscar espejo existente** (para no duplicar y para update/delete):
   - Google destino: `GET /calendars/{cal}/events?privateExtendedProperty=busySyncSourceId={{sourceId}}`
   - Outlook destino: `GET /me/events?$filter=...` (ver `snippets/queries.md`)
2. **Si `op == delete`** → si existe espejo, `DELETE`.
3. **Si `op == upsert`**:
   - existe espejo → `PATCH`/`PUT` con nuevas fechas.
   - no existe → `POST` con el body de creación (ver §5).

> Para 2–3 calendarios, las ramas fijas por destino son lo más simple y robusto en n8n.
> Si algún día escalas a muchos, mueves los destinos a una lista (Google Sheet / Code) y
> recorres con un Loop, pero credenciales dinámicas en n8n son incómodas: no lo necesitas hoy.

---

## 5. Bodies de creación (el corazón)

### 5.1 Google — bloque "Ocupado" que AUTO-RECHAZA
`POST https://www.googleapis.com/calendar/v3/calendars/primary/events`

```json
{
  "summary": "Ocupado",
  "start": { "dateTime": "{{ $json.start }}", "timeZone": "{{ $json.timeZone }}" },
  "end":   { "dateTime": "{{ $json.end }}",   "timeZone": "{{ $json.timeZone }}" },
  "eventType": "outOfOffice",
  "outOfOfficeProperties": {
    "autoDeclineMode": "declineOnlyNewConflictingInvitations",
    "declineMessage": "Estoy ocupado en otro calendario."
  },
  "transparency": "opaque",
  "visibility": "private",
  "reminders": { "useDefault": false },
  "extendedProperties": {
    "private": {
      "busySyncSource": "{{ $json.sourceKey }}",
      "busySyncSourceId": "{{ $json.sourceId }}"
    }
  }
}
```

Caveats de Google OOO (importantes):
- Los eventos `outOfOffice` solo se crean en el **calendario primario** de la cuenta
  (`calendarId = primary`), no en secundarios.
- `declineOnlyNewConflictingInvitations` = declina solo invitaciones **nuevas** en conflicto
  (no toca las que ya aceptaste). Usa `declineAllConflictingInvitations` si quieres que
  también cancele las ya aceptadas (más agresivo).
- Alternativa más "ligera" visualmente: `eventType: "focusTime"` (también soporta
  `autoDeclineMode`, dentro de `focusTimeProperties`).

### 5.2 Outlook — bloque "Ocupado"
`POST https://graph.microsoft.com/v1.0/me/events`

```json
{
  "subject": "Ocupado",
  "showAs": "busy",
  "isReminderOn": false,
  "sensitivity": "private",
  "start": { "dateTime": "{{ $json.start }}", "timeZone": "{{ $json.timeZone }}" },
  "end":   { "dateTime": "{{ $json.end }}",   "timeZone": "{{ $json.timeZone }}" },
  "categories": ["BusySync"],
  "singleValueExtendedProperties": [
    { "id": "String {00020329-0000-0000-C000-000000000046} Name busySyncSourceId",
      "value": "{{ $json.sourceId }}" }
  ]
}
```
> `showAs: "busy"` muestra ocupado; `"oof"` lo pinta como Fuera de Oficina (morado).
> Ninguno auto-declina en buzón personal — para eso, §6.

---

## 6. Mitigante de auto-rechazo en Outlook (Power Automate)

Si necesitas que Outlook **decline** invitaciones en conflicto (no solo mostrarlas):

1. Flujo Power Automate: *When a new event is created (V3)* en tu buzón, filtrando los que
   son **invitaciones** (tienes `responseRequested = true` y no eres el organizador).
2. Acción *Get calendar view of events* en la misma ventana de tiempo del nuevo evento.
3. Condición: ¿hay algún evento con categoría `BusySync` (o `showAs` busy) que se solape?
4. Si sí → acción *Respond to an event invite* = **Decline** (opcional: con mensaje).

Es la única vía realista de auto-decline en un buzón personal de Outlook.

---

## 7. Gotchas / checklist

- [ ] **Anti-bucle probado**: crea un evento manual, confirma que el espejo NO genera otro espejo.
- [ ] **Eventos todo el día**: v1 los ignora (no traen `dateTime`). Decide si quieres soportarlos.
- [ ] **Borrados**: Google Trigger no siempre dispara en *delete*; usa una rama de barrido
      (`events.list` con `showDeleted=true` + syncToken) o maneja el `status: cancelled`.
- [ ] **Zona horaria** por defecto `America/Bogota` (ajústala).
- [ ] **Privacidad**: el espejo se llama "Ocupado", nunca copia el título/detalles reales.
- [ ] **Tokens OAuth**: n8n los renueva solo, pero verifica que `offline_access` esté en los scopes.
- [ ] **Rate limits**: con 2–3 calendarios y poll de 1 min no hay problema.

---

## Archivos del kit
- `snippets/normalize-google.js` — Code node: normaliza eventos Google + anti-bucle.
- `snippets/normalize-outlook.js` — Code node: normaliza eventos Outlook + anti-bucle.
- `snippets/queries.md` — consultas para buscar/actualizar/borrar el espejo.
