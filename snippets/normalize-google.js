// n8n Code node — Mode: "Run Once for All Items"
// Entrada: items del Google Calendar Trigger (cada item.json es un evento de Google).
// Salida: eventos normalizados para FANOUT-BUSY. Descarta espejos creados por el sync (anti-bucle).

const SOURCE_KEY = 'google:julian';        // <-- identifica ESTE calendario. Único por calendario.
const TZ = 'America/Bogota';               // zona horaria por defecto si el evento no la trae

const out = [];

for (const item of $input.all()) {
  const e = item.json;

  // --- ANTI-BUCLE: si lo creó el sync, ignóralo ---
  if (e.extendedProperties && e.extendedProperties.private &&
      e.extendedProperties.private.busySyncSource) {
    continue;
  }

  // --- Borrado / cancelado -> propaga delete ---
  if (e.status === 'cancelled') {
    out.push({ json: { op: 'delete', sourceKey: SOURCE_KEY, sourceId: e.id } });
    continue;
  }

  // --- v1: solo eventos con hora (ignora todo-el-día) ---
  const start = e.start && e.start.dateTime;
  const end   = e.end   && e.end.dateTime;
  if (!start || !end) continue;

  out.push({
    json: {
      op: 'upsert',
      sourceKey: SOURCE_KEY,
      sourceId: e.id,
      start,
      end,
      timeZone: (e.start && e.start.timeZone) || TZ,
    },
  });
}

return out;
