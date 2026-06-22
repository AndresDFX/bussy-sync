# Consultas para buscar / actualizar / borrar el espejo (stateless)

La idea: el espejo guarda el id del evento original. Lo buscamos por esa marca.

## Google (calendario destino)

### Buscar espejo por el id de origen
```
GET https://www.googleapis.com/calendar/v3/calendars/primary/events
    ?privateExtendedProperty=busySyncSourceId={{ $json.sourceId }}
    &showDeleted=false
    &maxResults=1
```
- `items` vacío  -> no existe -> crear (POST, ver README §5.1)
- `items[0].id`  -> existe   -> PATCH (actualizar fechas) o DELETE

### Actualizar
```
PATCH https://www.googleapis.com/calendar/v3/calendars/primary/events/{{ mirrorId }}
{ "start": { "dateTime": "{{ $json.start }}", "timeZone": "{{ $json.timeZone }}" },
  "end":   { "dateTime": "{{ $json.end }}",   "timeZone": "{{ $json.timeZone }}" } }
```

### Borrar
```
DELETE https://www.googleapis.com/calendar/v3/calendars/primary/events/{{ mirrorId }}
```

---

## Outlook (calendario destino)

### Buscar espejo por el id de origen (extended property)
```
GET https://graph.microsoft.com/v1.0/me/events
    ?$filter=singleValueExtendedProperties/any(ep:
        ep/id eq 'String {00020329-0000-0000-C000-000000000046} Name busySyncSourceId'
        and ep/value eq '{{ $json.sourceId }}')
    &$select=id,subject
    &$top=1
```
Header recomendado: `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly` (Graph lo pide para
filtros sobre extended properties no indexadas).

Alternativa más simple (sin extended property): filtra por `categories/any(c: c eq 'BusySync')`
dentro de la ventana de tiempo con `calendarView?startDateTime=...&endDateTime=...`.

### Actualizar
```
PATCH https://graph.microsoft.com/v1.0/me/events/{{ mirrorId }}
{ "start": { "dateTime": "{{ $json.start }}", "timeZone": "{{ $json.timeZone }}" },
  "end":   { "dateTime": "{{ $json.end }}",   "timeZone": "{{ $json.timeZone }}" } }
```

### Borrar
```
DELETE https://graph.microsoft.com/v1.0/me/events/{{ mirrorId }}
```
