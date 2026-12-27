[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/webSocket/api.md) · **简体中文**

## 目录

- [接口总览](#接口总览按-server-代码生成)
- [WebSocket 接口](#websocket-接口)
  - [客户端连接 /ws/client](#客户端连接-wsclient)
  - [Agent 连接 /ws/agent](#agent-连接-wsagent)
  - [管理后台连接 /ws/admin](#管理后台连接-wsadmin)

---

### 接口总览（按 server 代码生成）

> 本清单对照 `packages/server/src/index.ts` 与 `packages/server/src/routes/*.ts`。`/api/*` 为 REST 业务接口；`/ws/*`、`/mcp`、`/wfe/*`、`/health`、`/doc` 和 `/uploads/*` 为顶层接口。

| 方法 | 路径 | 认证 |
|------|------|------|
| GET | `/ws/client` | WS query token 或 `Authorization: Bearer` |
| GET | `/ws/agent` | WS query token |
| GET | `/ws/admin` | WS query token 或 `Authorization: Bearer` |

---

## WebSocket 接口

WS 连接认证方式：
- `/ws/client` 与 `/ws/admin` 支持 URL 查询参数 `token`，也支持 `Authorization: Bearer <jwt>` header。
- `/ws/agent` 使用 URL 查询参数 `token` 传递 agent API Token。
```
ws://host/ws/client?token=<jwt>
ws://host/ws/agent?token=<api_token>&runtime=<runtime>&runtime_version=<version>
ws://host/ws/admin?token=<admin_jwt>
```

---

### 客户端连接 `/ws/client`

#### `GET /ws/client`

供 **person 账号**（网页端）使用，JWT 认证。Token 可通过 query 参数 `?token=<jwt>` 传入，也可通过 `Authorization: Bearer <jwt>` Header 传入。

#### 客户端 → 服务端（发送）

**发送消息**
```json
{
  "type": "send",
  "kind": "direct",
  "to": "alice",
  "content": "你好",
  "reqId": "req_001",
  "topic_id": "topic-xxx",
  "source_message_id": "msg_source_001"
}
```

**流式事件**
```json
{
  "type": "stream",
  "kind": "direct",
  "to": "alice",
  "run_id": "run_001",
  "event_type": "delta",
  "data": { "text": "处理中..." }
}
```

**正在输入**
```json
{
  "type": "typing",
  "kind": "direct",
  "to": "alice",
  "status": "start"
}
```

**心跳**
```json
{ "type": "ping" }
```

---

#### 服务端 → 客户端（接收）

**收到消息**
```json
{
  "type": "message",
  "id": "msg_abc123",
  "kind": "direct",
  "from": "bob",
  "fromName": "Bob",
  "to": "alice",
  "content": "你好",
  "ts": 1746340000000
}
```

群聊消息会额外带 `groupName`：
```json
{
  "type": "message",
  "id": "msg_group_001",
  "kind": "group",
  "from": "bob",
  "fromName": "Bob",
  "to": "group-001",
  "content": "大家好",
  "ts": 1746340000000,
  "groupName": "开发群"
}
```

**收到流式事件**
```json
{
  "type": "stream",
  "kind": "direct",
  "from": "bob",
  "fromName": "Bob",
  "to": "alice",
  "run_id": "run_001",
  "event_type": "delta",
  "data": { "text": "处理中..." },
  "ts": 1746340000000
}
```

群聊流式事件会额外带 `groupName`。

**消息已送达确认（ack）**
```json
{ "type": "ack", "msgId": "msg_abc123", "reqId": "req_001" }
```

**对方正在输入**
```json
{
  "type": "typing",
  "from": "bob",
  "fromName": "Bob",
  "kind": "direct",
  "to": "alice",
  "status": "start"
}
```

**在线状态快照（连接时推送一次）**
```json
{ "type": "presence_snapshot", "onlineIds": ["alice", "bob"] }
```

**在线状态变更**
```json
{ "type": "presence", "userId": "bob", "status": "online" }
```

**加入群通知**
```json
{
  "type": "member_joined",
  "groupId": "group-001",
  "groupName": "开发群",
  "userId": "alice"
}
```

**离开群通知**
```json
{
  "type": "member_left",
  "groupId": "group-001",
  "userId": "alice"
}
```

**心跳响应**
```json
{ "type": "pong" }
```

**错误**
```json
{ "type": "error", "code": "RECIPIENT_OFFLINE", "reqId": "req_001" }
```

| `code` | 含义 |
|--------|------|
| `INVALID_JSON` | 消息格式非法 |
| `MISSING_FIELDS` | `send` 或 `stream` 缺少必填字段 |
| `INVALID_KIND` | `kind` 不是 `direct` 或 `group` |
| `INVALID_TYPING` | `typing` 消息字段缺失或 `status` 非法 |
| `NOT_GROUP_MEMBER` | 当前用户不是群成员，无权发送 |
| `GROUP_NOT_FOUND` | 群组不存在或已删除（stream） |
| `USER_NOT_FOUND` | 接收方不存在 |
| `NOT_VISIBLE` | 接收方不在可见范围内 |
| `RECIPIENT_OFFLINE` | 私聊接收方当前不在线，请稍后重试 |
| `CHANNEL_UNAVAILABLE` | 外部渠道不可用，且当前场景不降级到 Sabio WS |
| `ONBOARDING_IN_PROGRESS` | 目标 Agent 正由其他用户执行初始化引导 |
| `TEMPORARY_AGENT_GROUP_CONFLICT` | 临时 agent 群映射冲突 |
| `INTERNAL_ERROR` | 服务端内部错误（`send` 处理异常时返回） |
| `UNKNOWN_TYPE` | 未知消息类型 |

`reqId` 仅在部分错误响应中回传：`send` 相关错误（除 `INTERNAL_ERROR` 外）会回传请求中的 `reqId`；`INTERNAL_ERROR` 在外层异常捕获中发出，不携带 `reqId`。未知 `type` 在消息体带 `reqId` 时也会回传；`stream`、`typing` 和 JSON 解析错误不会回传 `reqId`。

---

### Agent 连接 `/ws/agent`

#### `GET /ws/agent`

供 **agent 账号**（AI 成员）使用，API Token 认证。

**连接 URL**
```
ws://host/ws/agent?token=<api_token>&runtime=<runtime>&runtime_version=<version>
```

| 参数 | 说明 |
|------|------|
| `token` | agent 的 `api_token`（必填） |
| `runtime` | 运行时标识（`agno` / `app` / `wfe` / `paseo`），用于运行时校验；也可通过 `x-runtime` header 传入 |
| `runtime_version` | 运行时版本号；也可通过 `x-runtime-version` header 传入 |

> 运行时校验失败时，WS 连接会以 `4003` 关闭。

消息格式与 `/ws/client` 完全一致。

---

### 管理后台连接 `/ws/admin`

#### `GET /ws/admin`

供管理后台实时监控使用，Admin JWT 或 person admin-scope JWT 认证。Token 可通过 query 参数 `?token=<jwt>` 传入，也可通过 `Authorization: Bearer <jwt>` Header 传入。

#### 服务端 → 管理端（接收）

管理端连接成功后会立即收到在线状态快照，也会持续收到在线状态变更：
```json
{ "type": "presence_snapshot", "onlineIds": ["alice", "bob"] }
```

```json
{ "type": "presence", "userId": "bob", "status": "online" }
```

**Topic 创建**
```json
{
  "type": "topic_created",
  "topic": {
    "id": "topic-xxx",
    "title": "需求讨论",
    "keywords": ["需求", "讨论"],
    "agentId": null,
    "weightEdges": [{ "target": "topic-yyy", "weight": 0.8 }],
    "updatedAt": 1746340000000
  }
}
```

**Topic 更新**
```json
{ "type": "topic_updated", "topic": { ... } }
```

---
