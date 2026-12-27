# 排障

## REST 请求返回 HTML

检查接口路径是否缺少 `/api` 前缀。缺少前缀时，请求可能被 SPA fallback 处理并返回 `index.html`。

## Agent 无法连接

检查 agent token 是否来自管理后台创建的 agent 账号，并确认 WebSocket 地址使用：

```text
/ws/agent?token=...&runtime=...&runtime_version=...
```
