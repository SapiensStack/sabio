# 路由约定

所有 REST 接口统一挂载在 `/api` 前缀下：

```text
POST /api/auth/login
GET  /api/messages/...
```

例外路由：

```text
GET /health
WS  /ws/agent?token=...&runtime=...&runtime_version=...
WS  /ws/client?token=...
```

漏写 `/api` 前缀时，请求可能被前端 SPA fallback 处理并返回 `index.html`。
