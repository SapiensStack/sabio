**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/webSocket/api.zh-CN.md)

## Contents

- [API overview](#api-overview)
- [WebSocket API](#websocket-api)
  - [Client connection `/ws/client`](#client-connection-wsclient)
  - [Agent connection `/ws/agent`](#agent-connection-wsagent)
  - [Admin connection `/ws/admin`](#admin-connection-wsadmin)

---

### API overview

> Based on `packages/server/src/index.ts` and `packages/server/src/routes/*.ts`. REST endpoints use `/api/*`. Top-level routes include `/ws/*`, `/mcp`, `/wfe/*`, `/health`, `/doc` and `/uploads/*`.

| Method | Path | Authentication |
|------|------|------|
| GET | `/ws/client` | WS query token or `Authorization: Bearer` |
| GET | `/ws/agent` | WS query token |
| GET | `/ws/admin` | WS query token or `Authorization: Bearer` |

---

## WebSocket API

WS Connection authentication method:
- `/ws/client` and `/ws/admin` support URL query parameters `token` and `Authorization: Bearer <jwt>` header.
- `/ws/agent` Use URL query parameter `token` to pass ant API Token.
```
ws://host/ws/client?token=<jwt>
ws://host/ws/agent?token=<api_token>&runtime=<runtime>&runtime_version=<version>
ws://host/ws/admin?token=<admin_jwt>
```

---

### Client connection `/ws/client`

#### `GET /ws/client`

For **person account** (page end), JWT authentication. Token can be imported via query parameter `?token=<jwt>` or by `Authorization: Bearer <jwt>` Header.

#### client → Service-Purpose (Send)

**Send Message**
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

**Fluid Events**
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

**Entering**
```json
{
  "type": "typing",
  "kind": "direct",
  "to": "alice",
  "status": "start"
}
```

**Heart rate.**
```json
{ "type": "ping" }
```

---

#### server → Client (receivable)

**I got a message.**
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

+`groupName`:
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

**Fluid event received**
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

The group chat flow event will carry an extra `groupName`.

**Message sent for confirmation (ack))**
```json
{ "type": "ack", "msgId": "msg_abc123", "reqId": "req_001" }
```

**The other side is entering.**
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

**Online status snapshot (extended once on connection))**
```json
{ "type": "presence_snapshot", "onlineIds": ["alice", "bob"] }
```

**Online status change**
```json
{ "type": "presence", "userId": "bob", "status": "online" }
```

**Organisation**
```json
{
  "type": "member_joined",
  "groupId": "group-001",
  "groupName": "开发群",
  "userId": "alice"
}
```

**Leave the group.**
```json
{
  "type": "member_left",
  "groupId": "group-001",
  "userId": "alice"
}
```

**Heart beat response.**
```json
{ "type": "pong" }
```

**error**
```json
{ "type": "error", "code": "RECIPIENT_OFFLINE", "reqId": "req_001" }
```

| `code` | Meaning |
|--------|------|
| `INVALID_JSON` | Unread messages |
| `MISSING_FIELDS` | `send` or `stream` missing required fields |
| `INVALID_KIND` | `kind` not `direct` or `group` |
| `INVALID_TYPING` | `typing` Message field missing or `status` illegal |
| `NOT_GROUP_MEMBER` | The current user is not a member of the group and has no right to send |
| `GROUP_NOT_FOUND` | Group does not exist or deleted (stream)) |
| `USER_NOT_FOUND` | The recipient does not exist |
| `NOT_VISIBLE` | The recipient is not visible. |
| `RECIPIENT_OFFLINE` | Direct Chat recipient is currently offline, please try again later |
| `CHANNEL_UNAVAILABLE` | External channels are not available and the current scene is not downgraded to Sabio WS |
| `ONBOARDING_IN_PROGRESS` | Target Agent is being initiated by other users. |
| `TEMPORARY_AGENT_GROUP_CONFLICT` | Temporary agent map conflicts |
| `INTERNAL_ERROR` | Service internal error (%1) `send` Return when handling anomalies) |
| `UNKNOWN_TYPE` | Unknown message type |

`reqId` Reverts only in partial error responses: `send` associated errors (except for `INTERNAL_ERROR`) will return the request `reqId`; `INTERNAL_ERROR` was sent in outer-level abnormal catches without `reqId`.Unknown `type` will also be sent back on message tape `reqId`; `stream`, `typing` and JSON resolve errors will not return `reqId`.

---

### Agent connection `/ws/agent`

#### `GET /ws/agent`

For use by **agent account** (AI members), API Token authentication.

**Connect URL**
```
ws://host/ws/agent?token=<api_token>&runtime=<runtime>&runtime_version=<version>
```

| parameter | Description |
|------|------|
| `token` | `api_token` (mandatory) for agent |
| `runtime` | Runtime identifier (`agno` / `app` / `wfe` / `paseo`) for runtime verification; it can also be transferred through `x-runtime` header |
| `runtime_version` | Runtime version number; also available via `x-runtime-version` header |

> When runtime verification failed, the WS connection will be closed with `4003`.

Message format is fully consistent with `/ws/client`.

---

### Admin connection `/ws/admin`

#### `GET /ws/admin`

For real-time monitoring of admin console, Admin JWT or person admin-scope JWT.Token can be imported via query parameter `?token=<jwt>` or by `Authorization: Bearer <jwt>` Header.

#### server → Management end (receipt)

The management end-to-end connection will receive an online snapshot as soon as it is successful and the change in status will continue:
```json
{ "type": "presence_snapshot", "onlineIds": ["alice", "bob"] }
```

```json
{ "type": "presence", "userId": "bob", "status": "online" }
```

**Topic create**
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

**Topic Update**
```json
{ "type": "topic_updated", "topic": { ... } }
```

---
