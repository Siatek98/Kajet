# Kajet — Dokumentacja REST API i integracji AI

Dokumentacja techniczna API serwera **Kajet** przeznaczonego dla agentów AI, skryptów automatyzacji (Python, Bash, Node.js, n8n) oraz klientów sieciowych.

- **Adres lokalny:** `http://127.0.0.1:3847`
- **Adres WireGuard (`wg0`):** `http://10.0.0.1:3847`
- **WebSocket (zdarzenia na żywo):** `ws://127.0.0.1:3847/ws` / `ws://10.0.0.1:3847/ws`

---

## Przykłady `curl`

### Czytanie notatki
```bash
curl -sS "http://127.0.0.1:3847/api/file?path=Home.md"
```

### Tworzenie nowej notatki
```bash
curl -sS -X POST http://127.0.0.1:3847/api/file \
  -H "Content-Type: application/json" \
  -d '{"path":"Idee/Test.md","content":"# Test\n\nTreść notatki."}'
```

### Chirurgiczna edycja — dopisanie pod nagłówkiem (`PATCH /api/file`)
```bash
curl -sS -X PATCH http://127.0.0.1:3847/api/file \
  -H "Content-Type: application/json" \
  -d '{
    "path": "Notatki dzienne/Lista Zadań.md",
    "mode": "insert_under_heading",
    "heading": "Aktywne",
    "content": "- [ ] Przygotować prezentację"
  }'
```

### Chirurgiczna edycja — zamiana fragmentu (`replace`)
```bash
curl -sS -X PATCH http://127.0.0.1:3847/api/file \
  -H "Content-Type: application/json" \
  -d '{
    "path": "Idee/Test.md",
    "mode": "replace",
    "target": "Treść notatki.",
    "replacement": "Zaktualizowana treść."
  }'
```

### Przeniesienie / zmiana nazwy z aktualizacją `[[wikilinków]]`
```bash
curl -sS -X POST http://127.0.0.1:3847/api/rename \
  -H "Content-Type: application/json" \
  -d '{"oldPath":"Idee/Test.md","newPath":"Idee/Nowy-Test.md"}'
```

### Miękkie usunięcie do `.trash/`
```bash
curl -sS -X DELETE "http://127.0.0.1:3847/api/file?path=Idee/Nowy-Test.md"
```

### Zapytanie o zadania (` ```tasks `) i odhaczenie linii
```bash
curl -sS -X POST http://127.0.0.1:3847/api/tasks/query \
  -H "Content-Type: application/json" \
  -d '{"query":"not done\npath includes Lista Zadań.md"}'

curl -sS -X POST http://127.0.0.1:3847/api/tasks/toggle \
  -H "Content-Type: application/json" \
  -d '{"path":"Notatki dzienne/Lista Zadań.md","line":13,"addDoneDate":true}'
```

### Zdarzenia WebSocket (`/ws`)
Podłączony klient otrzymuje obiekty JSON:
- `{"type":"file:changed","path":"...","mtime":1764...}`
- `{"type":"file:deleted","path":"..."}`
- `{"type":"file:renamed","oldPath":"...","newPath":"..."}`
- `{"type":"vault:tree","reason":"create|delete|rename|add|unlink","path":"..."}`
- `{"type":"clients:count","count":2}`
- `{"type":"config:changed"}`
