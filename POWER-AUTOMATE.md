# Puente Power Automate para Outlook (sin aprobación de admin)

Conecta tu cuenta de Outlook al mesh de busy-sync **sin** que el admin apruebe n8n,
usando el conector first-party **Office 365 Outlook** de Power Automate (PA).

## Cómo encaja

```
  Outlook (tu buzón)
     │  ▲
 (1) │  │ (2)
     ▼  │
  Power Automate  ──HTTP──►  n8n Webhook  ─► mesh ─► 4 Google
  (2 flujos)      ◄─HTTP──   n8n "PA: Outlook upsert/delete"
```

- **Flujo 1 (Outlook → n8n):** cuando creas/editas un evento en Outlook, PA lo empuja al
  Webhook de n8n → se replica como "Ocupado" en tus 4 Google.
- **Flujo 2 (n8n → Outlook):** cuando un evento nace en cualquier Google, n8n llama a PA y
  PA crea/actualiza/borra el bloque "Ocupado" en tu Outlook.

Convención clave (anti-bucle + idempotencia): los espejos en Outlook se titulan
**`Ocupado [bs:<sourceId>]`**. Flujo 1 ignora los que empiezan por "Ocupado" (no hay bucle);
Flujo 2 busca por ese marcador para no duplicar.

---

## El JSON de n8n a importar
`busy-sync-mesh-powerautomate.json` (reemplaza al anterior). En n8n solo necesitas las
**4 credenciales de Google** (ya no hay credencial de Outlook). Tras importar:

1. Asigna cada credencial Google a sus 7 nodos (`Google g# - …` + `G# Find/CREATE/PATCH/DELETE`).
2. Activa el workflow → copia la URL del nodo **`Webhook: Outlook in`**
   (será `https://<tu-instancia>.app.n8n.cloud/webhook/outlook-in`). La usas en el Flujo 1.
3. En el nodo **`PA: Outlook upsert/delete`** pega la URL del Flujo 2 (reemplaza
   `REPLACE_PA_OUTLOOK_FLOW_URL`). La obtienes al guardar el Flujo 2.

---

## Flujo 1 — "Outlook → n8n" (origen)

**Disparador:** *Office 365 Outlook → When an event is added, updated or deleted (V3)*
- Calendar Id: tu calendario.

**Paso — Condición (anti-bucle):** termina el flujo si el evento es un espejo.
- Condición: `startsWith(triggerOutputs()?['body/subject'], 'Ocupado')` es **true** → *Terminate (Succeeded)*.
  (Así no reenvías a n8n los "Ocupado" que el propio sync creó.)

**Paso — HTTP (POST al Webhook de n8n):**
- Method: `POST`
- URI: la URL del nodo `Webhook: Outlook in` de n8n.
- Headers: `Content-Type: application/json`
- Body:
```json
{
  "op": "upsert",
  "sourceId": "@{triggerOutputs()?['body/id']}",
  "start": "@{triggerOutputs()?['body/start/dateTime']}",
  "end": "@{triggerOutputs()?['body/end/dateTime']}",
  "timeZone": "@{triggerOutputs()?['body/start/timeZone']}"
}
```
> Borrados desde Outlook (opcional): el disparador V3 también señala eliminaciones. Si quieres
> propagarlas, añade una rama que mande `"op":"delete"` con el mismo `sourceId`. v1 cubre crear/editar.

---

## Flujo 2 — "n8n → Outlook" (destino)

**Disparador:** *When a HTTP request is received*
- Esquema JSON de entrada:
```json
{ "type": "object", "properties": {
  "op": {"type":"string"}, "sourceId": {"type":"string"},
  "start": {"type":"string"}, "end": {"type":"string"}, "timeZone": {"type":"string"} } }
```
- Al guardar, copia la **URL generada** → va en el nodo n8n `PA: Outlook upsert/delete`.

**Paso — Get events (V4)** (Office 365 Outlook): trae eventos de tu calendario
(opcional: filtra por ventana de fechas alrededor de `start`/`end` para menos resultados).

**Paso — Filter array:** deja solo los espejos de ESTE origen.
- From: `body` de Get events (value).
- Condición: `item()?['subject']` **contains** `[bs:@{triggerBody()?['sourceId']}]`.

**Paso — Condición:** `length(body('Filter_array')) > 0`  → (¿ya existe el espejo?)

- **op = upsert** y existe → *Update event (V4)*: Id = el del filtrado; Start/End con
  `triggerBody()?['start']` / `['end']`; Time Zone = tu zona (p.ej. *(UTC-05:00) Bogotá*).
- **op = upsert** y NO existe → *Create event (V4)*:
  - Subject: `Ocupado [bs:@{triggerBody()?['sourceId']}]`
  - Start/End: `triggerBody()?['start']` / `['end']`; Time Zone: tu zona.
  - Show as: **Busy**. (Opcional Categories: `BusySync`.)
- **op = delete** y existe → *Delete event (V2)* con el Id del filtrado.
- **op = delete** y NO existe → nada.

---

## Recordatorios honestos
- **Auto-rechazo real:** sigue solo en Google (espejo OOO + autoDecline). En Outlook el bloque
  marca "Ocupado"; no rechaza invitaciones por sí mismo (eso requeriría una capa extra de decline
  en PA).
- **Borrados:** crear/editar es directo; propagar borrados es la parte frágil (rama opcional).
- **Zona horaria:** ajusta el Time Zone en las acciones Create/Update de PA a tu zona real.
- **DLP del tenant:** en raras ocasiones el tenant restringe Power Automate por políticas DLP; si
  ese fuera el caso, no habría conector disponible y tocaría el consentimiento de admin.
