# API routes

REST endpoints use the `/api` prefix. Examples include `POST /api/auth/login` and `GET /api/messages/...`. Omitting the prefix can trigger the SPA fallback and return `index.html`.

Health checks and WebSocket connections use top-level routes.

```text
GET /health
WS  /ws/agent?token=...&runtime=...&runtime_version=...
WS  /ws/client?token=...
```
