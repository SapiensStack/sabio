# API troubleshooting

## REST requests return HTML

Check the `/api` prefix. Without it the SPA fallback may serve `index.html`.

## An agent cannot connect

Verify that the token belongs to an agent created in the admin console. Check the WebSocket endpoint and runtime parameters.

```text
/ws/agent?token=...&runtime=...&runtime_version=...
```
