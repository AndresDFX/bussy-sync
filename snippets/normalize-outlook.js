// n8n Code node — Mode: "Run Once for All Items"
// Entrada: items con eventos de Microsoft Graph (de /calendarView/delta o "Event: Get Many").
// Salida: eventos normalizados para FANOUT-BUSY. Descarta espejos creados por el sync (anti-bucle).

const SOURCE_KEY = 'outlook:julian';       // <-- identifica ESTE calendario. Único por calendario.
const TZ = 'America/Bogota';

const out = [];

for (const item of $input.all()) {
  const e = item.json;

  // --- ANTI-BUCLE: marcamos los espejos con la categoría 'BusySync' ---
  const cats = e.categories || [];
  if (cats.includes('BusySync')) continue;

  // --- Borrado / cancelado (delta marca @removed; Graph trae isCancelled) ---
  if (e['@removed'] || e.isCancelled === true) {
    out.push({ json: { op: 'delete', sourceKey: SOURCE_KEY, sourceId: e.id } });
    continue;
  }

  // Graph: start/end = { dateTime, timeZone }. v1 ignora todo-el-día.
  if (e.isAllDay) continue;
  const start = e.start && e.start.dateTime;
  const end   = e.end   && e.end.dateTime;
  if (!start || !end) continue;

  out.push({
    json: {
      op: 'upsert',
      sourceKey: SOURCE_KEY,
      sourceId: e.id,
      start,                                   // p.ej. "2026-06-20T15:00:00.0000000"
      end,
      timeZone: (e.start && e.start.timeZone) || TZ,  // p.ej. "SA Pacific Standard Time" o IANA
    },
  });
}

return out;
