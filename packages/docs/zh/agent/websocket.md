# WebSocket 与客户端 SDK

优先使用与服务端匹配的客户端，TypeScript 包为 `@sanguinius/sabio-client-sdk`，Python 包为 `sabio-client-sdk`。源码及接入示例分别位于 `packages/client-sdk` 和 `packages/client-sdk-py`。使用公开仓库前先确认所需版本已发布。

| 连接 | 路径 | 身份 |
| --- | --- | --- |
| Agent | `/ws/agent` | 成员 API Token，附带运行时类型与版本 |
| 用户 | `/ws/client` | 登录后获得的用户令牌 |
| 管理端 | `/ws/admin` | 管理端身份 |

Agent 接入时核对 `runtime` 与 `runtime_version`，并到成员列表检查 WS 状态。公网使用 WSS，避免在访问日志或故障截图中记录带令牌的完整 URL。
