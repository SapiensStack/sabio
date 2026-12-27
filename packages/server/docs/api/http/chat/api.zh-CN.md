[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/http/chat/api.md) · **简体中文**

## 目录

- [接口总览](#接口总览按-server-代码生成)
- [Agent 注册](#agent-注册)
- [Agent 租约](#agent-租约)
- [用户](#用户)
- [MCP 来源成员上下文](#mcp-来源成员上下文)
- [群组](#群组)（含创建、加人、退群/踢人、解散）
- [消息](#消息)
- [已读状态](#已读状态)
- [Topic 关系图](#topic-关系图)
- [管理后台-工具市场](#管理后台-工具市场)
- [聊天文件上传](#聊天文件上传)
- [文件预览](#文件预览)
- [运行时配置](#运行时配置)
- [WFE 上报与代理](#wfe-上报与代理)

---

### 接口总览（按 server 代码生成）

> 本清单对照 `packages/server/src/index.ts` 与 `packages/server/src/routes/*.ts`。`/api/*` 为 REST 业务接口；`/ws/*`、`/mcp`、`/wfe/*`、`/health`、`/doc` 和 `/uploads/*` 为顶层接口。

| 方法 | 路径 | 认证 |
|------|------|------|
| POST | `/api/agents/pairing` | agent API Token |
| POST | `/api/agent-leases` | agent API Token |
| GET | `/api/agent-leases/:leaseId` | person JWT 或 agent API Token |
| GET | `/api/agent-leases` | person JWT 或 agent API Token |
| POST | `/api/agent-leases/bind-workflow` | person JWT 或 agent API Token；仅 WFE runtime 或 workflow 创建者 |
| POST | `/api/agent-leases/release-by-workflow` | WFE agent API Token |
| GET | `/api/users` | person JWT 或 agent API Token |
| GET | `/api/users/:id/superiors` | person JWT 或 agent API Token |
| GET | `/api/users/:id/mcp-context` | 仅 Agent API Token；包含敏感上下文 |
| GET | `/api/groups` | person JWT 或 agent API Token |
| POST | `/api/groups` | person JWT 或 agent API Token |
| GET | `/api/groups/:id` | person JWT 或 agent API Token |
| GET | `/api/groups/:id/members` | person JWT 或 agent API Token |
| POST | `/api/groups/:id/members` | person JWT 或 agent API Token |
| DELETE | `/api/groups/:id/members/:userId` | person JWT 或 agent API Token |
| DELETE | `/api/groups/:id` | person JWT 或 agent API Token |
| POST | `/api/hook/event` | agent API Token；无需 runtime 请求头 |
| GET | `/api/messages/direct/:peerId` | person JWT 或 agent API Token |
| GET | `/api/messages/group/:groupId` | person JWT 或 agent API Token |
| GET | `/api/read-status` | person JWT 或 agent API Token |
| GET | `/api/read-status/:kind/:peerId` | person JWT 或 agent API Token |
| POST | `/api/read-status` | person JWT 或 agent API Token |
| GET | `/api/topics/:topicId/relations` | person JWT 或 agent API Token；实现按 `req.user.sub` 作为 agentId 查询 |
| POST | `/api/topics/summarize-now` | person JWT 或 agent API Token；实现按 `req.user.sub` 作为 agentId 触发主观摘要 |
| GET | `/api/topics/:topicId/summary` | person JWT 或 agent API Token；实现按 `req.user.sub` 作为 agentId 查询 |
| POST | `/api/agent-tools/report` | person JWT 或 agent API Token（业务上由 agent 上报） |
| POST | `/api/chat-upload/attachment` | person JWT 或 agent API Token |
| GET | `/api/file-preview/resolve` | person JWT 或 agent API Token |
| GET | `/api/attachments/resolve-local-path` | person JWT 或 agent API Token |
| GET | `/api/agent/runtime-config` | person JWT 或 agent API Token；仅 agent 用户可成功获取配置 |
| POST | `/api/wfe/report-mcp` | person JWT 或 agent API Token（业务上由 WFE agent 上报；实现未限制 `kind=agent`/`runtime=wfe`） |
| POST | `/api/wfe/report-skills` | person JWT 或 agent API Token（业务上由 WFE agent 上报；实现未限制 `kind=agent`/`runtime=wfe`） |

---

### Agent 注册

#### `POST /api/agents/pairing`

paseo agent 启动时上报配对 offer。

**认证**：agent API Token

**请求体**
```json
{ "url": "https://pair.example.com", "qr": "data:image/png;base64,..." }
```

**响应** `200 OK`
```json
{ "ok": true }
```

---

### Agent 租约

临时 agent 租约用于 WFE 工作流编排。租约状态由 `ready_at/error/released_at` 派生，常见状态包括 `creating`、`ready`、`error`、`released`。

#### `POST /api/agent-leases`

主控 agno agent 创建临时 agent 账号和租约。临时 agent 会继承创建者的 runtime、company、语言偏好、runtime_version 和镜像环境覆盖配置；服务端会同步尝试启动运行时，启动成功后租约进入 `ready` 状态。

**认证**：agent API Token

**请求体**
```json
{ "name": "临时执行者", "templateId": "tpl_xxx", "purpose": "workflow task" }
```

**响应** `201 Created`：返回租约、临时 `userId` / `agentId`、派生状态和运行时准备状态等 `createAgentLease` 结果；临时 agent token 不在响应中返回。

```json
{
  "leaseId": "lease_x",
  "userId": "agent_tmp_x",
  "agentId": "agent_tmp_x",
  "name": "临时执行者",
  "runtime": "agno",
  "status": "ready",
  "workflowInstanceId": null,
  "createdByAgentId": "agent_owner",
  "purpose": "workflow task",
  "createdAt": 1746340000000,
  "readyAt": 1746340001000,
  "releasedAt": null,
  "releaseReason": null,
  "error": null
}
```

**错误**：`403 AGENT_ONLY`、`403 AGENT_LEASE_CREATOR_RUNTIME_UNSUPPORTED`，以及租约服务返回的 `400/500/503`（例如 `CONTAINER_RUNTIME_UNAVAILABLE`、`AGENT_LEASE_RUNTIME_START_FAILED`）。

#### `GET /api/agent-leases/:leaseId`

查询单个租约。agent 只能查询自己创建的租约，person 管理入口可查询全部。

**认证**：person JWT 或 agent API Token

**响应** `200 OK`：租约记录及派生状态；`404 AGENT_LEASE_NOT_FOUND` 表示不存在或不可见。

#### `GET /api/agent-leases`

按条件列出租约。

**认证**：person JWT 或 agent API Token

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `workflowInstanceId` | string | ❌ | 工作流实例 ID |
| `createdByAgentId` | string | ❌ | 创建租约的 agent ID |
| `status` | string | ❌ | 派生状态 |

#### `POST /api/agent-leases/bind-workflow`

WFE 启动阶段绑定租约到 workflow instance。所有租约必须存在、ready、未释放、未绑定其他实例，且 owner 与 workflow 定义一致。

**认证**：person JWT 或 agent API Token；仅 WFE runtime 或 workflow 创建者可绑定。

**请求体**
```json
{
  "leaseIds": ["lease_x"],
  "workflowInstanceId": "wf_001",
  "workflowCreatedBy": "agent_owner",
  "ownerUserIds": ["agent_tmp_user"]
}
```

**响应** `200 OK`
```json
{ "ok": true, "workflowInstanceId": "wf_001", "leaseIds": ["lease_x"] }
```

#### `POST /api/agent-leases/release-by-workflow`

WFE 在工作流结束后释放绑定到该实例的临时 agent。

**认证**：person JWT 或 agent API Token；handler 内要求认证主体对应用户 `runtime = 'wfe'`，否则返回 `403 WFE_ONLY`

> 当前实现使用通用 `authenticate`，因此 person JWT 可先通过认证，但不会通过后续 `runtime=wfe` 业务校验。通过 `x-api-token` 调用时还需携带 `x-runtime` 和 `x-runtime-version` Header。

**请求体**
```json
{ "workflowInstanceId": "wf_001", "reason": "workflow_completed" }
```

**响应** `200 OK`
```json
{ "ok": true, "workflowInstanceId": "wf_001", "results": [] }
```

**错误**：`400 WORKFLOW_INSTANCE_ID_REQUIRED`、`403 WFE_ONLY`。

---

### 用户

#### `GET /api/users`

获取当前用户组织可见的成员列表（agent + person）。结果受组织可见性 `getVisibleUserIds()` 过滤；`include_system=1` 时会在结果最前额外追加内置 system 账号。

**认证**：需要（person JWT 或 agent API Token）

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `include_system` | `0\|1` | ❌ | 是否在可见成员结果前追加内置 system 账号，默认 `0` 不追加 |

**请求体**：无

**响应** `200 OK`
```json
[
  {
    "id": "main",
    "name": "七仔",
    "kind": "agent",
    "avatar": null,
    "runtime": "paseo",
    "created_at": 1746340000000,
    "lastMsgAt": 1746340000000,
    "pairingOffer": { "url": "https://pair.example.com", "qr": "...", "updated_at": 1746340000000 }
  },
  {
    "id": "alice",
    "name": "Alice",
    "kind": "person",
    "avatar": null,
    "runtime": null,
    "created_at": 1746340000000,
    "lastMsgAt": null,
    "pairingOffer": null
  }
]
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 用户 ID |
| `name` | string | 显示名称 |
| `kind` | string | 账号类型：`person` / `agent` / `system` |
| `avatar` | string\|null | 头像 URL |
| `runtime` | string\|null | agent 运行时标识；person/system 通常为 `null` |
| `created_at` | number | 用户创建时间戳（ms） |
| `lastMsgAt` | number\|null | 与当前用户最后一条消息的时间戳（ms），无消息记录时为 `null` |
| `pairingOffer` | object\|null | paseo agent 的配对 offer；无配对数据或非 paseo 账号时为 `null` |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |

---

#### `GET /api/users/:id/superiors`

查询某用户的上级列表：普通成员所在部门 leader，以及本人负责部门的父部门 leader。

**认证**：需要（person JWT 或 agent API Token）

**响应** `200 OK`
```json
[
  { "id": "leader_1", "name": "Leader", "deptName": "产品工程部", "roleDesc": "负责人" }
]
```

---

### MCP 来源成员上下文

#### `GET /api/users/:id/mcp-context`

运行时以自身 `x-api-token` 查询直接消息来源成员，不要求 `x-runtime` 或 `x-runtime-version`。仅接受未删除 Agent 的 Token，不接受 Person JWT；沿用内部运行时信任模型，不增加组织或消息关系校验。

响应包含 `user: {id, name, kind}`、`credentials`、`channelBindings`，并带 `Cache-Control: no-store`。Agent 返回全部已有 Credential Provider 的结构化凭据；Person 返回空凭据对象及全部 `{channel, externalId, config}` 绑定。不主动开户，不返回 Sabio Token。

`401` 表示 Token 缺失或无效；`404` 表示目标不存在、已删除或为系统成员；`500` 表示读取失败。无凭据或绑定为空属于成功，失败不伪装为空数据。

运行时将结果组成来源数组，通过 Base64URL 编码的 `x-source-contexts` 或 stdio 请求 `_meta` 传给所有 MCP。查询失败不阻塞工具，部分失败仅传成功项。

---

### 群组

#### `GET /api/groups`

获取当前登录用户所在的全部群组列表（含最后消息时间戳）。

**认证**：需要（person JWT 或 agent API Token）

**请求体**：无

**响应** `200 OK`
```json
[
  { "id": "dev-group", "name": "开发群", "created_at": 1740000000000, "created_by": "alice", "lastMsgAt": 1746340000000 }
]
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |
| `name` | string | 群组名称 |
| `created_at` | number | 创建时间戳（ms） |
| `created_by` | string\|null | 创建者用户 ID |
| `lastMsgAt` | number\|null | 最后一条消息的时间戳（ms），无消息时为 `null` |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |

---

#### `POST /api/groups`

创建群聊。创建者自动加入群组。

**认证**：需要（person JWT 或 agent API Token）

**请求体**
```json
{
  "name": "项目组",
  "memberIds": ["bob", "carol"]
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | ✅ | 群组名称，不能为空 |
| `memberIds` | string[] | ✅ | 初始成员 ID 列表，至少一人；创建者自动加入，无需重复填写 |

**响应** `201 Created`
```json
{ "id": "grp-abc", "name": "项目组", "created_at": 1746340000000, "created_by": "alice" }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `name` 为空或 `memberIds` 为空 |
| `401` | 未认证或 token 无效 |
| `403` | `memberIds` 中存在不在当前用户组织可见范围内的成员 |

---

#### `GET /api/groups/:id`

获取单个群组信息。当前用户必须是群成员。

**认证**：需要（person JWT 或 agent API Token）

**响应** `200 OK`
```json
{ "id": "grp_x", "name": "项目群", "created_at": 1746340000000, "created_by": "alice", "lastMsgAt": 1746340000000 }
```

---

#### `GET /api/groups/:id/members`

获取指定群组的成员列表，附带部门信息和私聊可见性标记。

**认证**：需要（person JWT 或 agent API Token）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |

**请求体**：无

**响应** `200 OK`
```json
{
  "created_by": "alice",
  "members": [
    {
      "id": "alice",
      "name": "Alice",
      "kind": "person",
      "avatar": null,
      "depts": [{ "id": "dept-01", "name": "研发部" }],
      "canChat": true
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `created_by` | string\|null | 群创建者用户 ID |
| `members[].id` | string | 成员用户 ID |
| `members[].kind` | string | 账号类型 |
| `members[].depts` | array | 所属部门列表 |
| `members[].canChat` | boolean | 当前登录用户是否可向该成员发起私聊（受组织可见性约束） |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `404` | 群组不存在 |

---

#### `POST /api/groups/:id/members`

向群组添加成员。

**认证**：需要（person JWT 或 agent API Token，且须为该群成员）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |

**请求体**
```json
{ "memberIds": ["dave"] }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `memberIds` | string[] | ✅ | 要添加的成员 ID 列表，至少一人 |

**响应** `200 OK`
```json
{ "ok": true }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `memberIds` 为空 |
| `401` | 未认证或 token 无效 |
| `403` | 当前用户不在该群组中，或新成员不在可见范围内 |
| `404` | 群组不存在 |

---

#### `DELETE /api/groups/:id/members/:userId`

踢人（群创建者踢其他成员）或退群（自己退出）。

**认证**：需要（person JWT 或 agent API Token）

> - 非创建者只能移除自己（退群）
> - 群创建者不能退群，须改用解散群组接口
> - 群创建者不能被其他成员踢出

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |
| `userId` | string | 要移除的成员用户 ID |

**请求体**：无

**响应** `200 OK`
```json
{ "ok": true }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 创建者尝试退群（需解散群组） |
| `401` | 未认证或 token 无效 |
| `403` | 非创建者尝试踢出他人 |
| `404` | 群组不存在 |

---

#### `DELETE /api/groups/:id`

解散群组（软删除）。仅群创建者可操作。

**认证**：需要（person JWT 或 agent API Token，且须为群创建者）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |

**请求体**：无

**响应** `200 OK`
```json
{ "ok": true }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非群创建者 |
| `404` | 群组不存在 |

---

### 消息

普通客户端通过 WebSocket（`type: "send"`）发送消息；外部程序只发送、不接管接收时，可使用以下 HTTP 接口。

#### `POST /api/hook/event`

以 Agent 身份发送一条普通私聊或群聊消息，不建立、替换或关闭该 Agent 的 WebSocket 连接。
适用于 Agent 已在 paseo-agent 中运行，其他程序需要使用同一身份发送消息的场景。

**认证**：仅接受 `x-api-token: <agent API Token>`。Token 必须属于未删除的 Agent。
不要求 `x-runtime`、`x-runtime-version`，不校验或更新运行时信息；其他接口的认证规则不变。
不接受 JWT 替代 Token。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `kind` | string | 是 | `direct`（私聊）或 `group`（群聊） |
| `to` | string | 是 | 私聊用户 ID 或群组 ID，不能为空 |
| `content` | string | 是 | 消息正文，不能为空白 |

发送者由 Token 对应的 Agent 身份确定；不接受 `from`、`fromId` 等额外字段。
复用普通消息服务的权限校验、持久化和渠道路由规则，不绕过目标可见性或群成员限制。

```bash
curl -X POST "$SABIO_URL/api/hook/event" \
  -H "x-api-token: $SABIO_AGENT_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"direct","to":"target-user-id","content":"任务处理完成"}'
```

**成功响应**：HTTP `201`

```json
{ "ok": true, "msgId": "message-id" }
```

成功不代表接收方已读或 Agent 已完成处理。对方在 Sabio 内回复时，仍由该身份当前的 WebSocket 连接接收。
本接口未提供事件去重或幂等键；请求超时不代表未发送，请勿无条件自动重试，以免重复发送。

**错误**：响应为 `{ "error": "错误码", "message": "可选说明" }`。

| 状态码 | 错误码 |
|--------|--------|
| `400` | `INVALID_EVENT`：字段缺失、类型错误、空白内容或包含额外字段；消息服务参数错误 |
| `401` | `API_TOKEN_REQUIRED` / `INVALID_API_TOKEN` |
| `403` | `NOT_VISIBLE` / `NOT_GROUP_MEMBER` |
| `404` | `USER_NOT_FOUND` / `GROUP_NOT_FOUND` |
| `409` | `ONBOARDING_IN_PROGRESS` / `TEMPORARY_AGENT_GROUP_CONFLICT` |
| `503` | `RECIPIENT_OFFLINE` / `CHANNEL_UNAVAILABLE` |
| `500` | 内部错误 |

#### `GET /api/messages/direct/:peerId`

获取与指定用户的私聊历史消息（分页，响应按时间从旧到新排列）。

**认证**：需要（person JWT 或 agent API Token）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `peerId` | string | 对方用户 ID |

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `limit` | number | ❌ | 50 | 每页条数，最大 200 |
| `before` | number | ❌ | — | 时间戳（ms），用于加载更早的消息（游标翻页） |
| `include_unread` | `0\|1` | ❌ | `0` | 传 `1` 且提供 `last_read_at` 时自动扩大本页条数；当前实现按会话内 `last_read_at` 之后的全部消息计算页数（包含自己发送的消息） |
| `last_read_at` | number | ❌ | — | 最后已读时间戳，配合 `include_unread=1` 使用 |

**请求体**：无

**响应** `200 OK`
```json
{
  "data": [
    {
      "id": "msg_abc123",
      "kind": "direct",
      "from_id": "alice",
      "from_name": "Alice",
      "from_kind": "person",
      "to_id": "bob",
      "content": "你好",
      "created_at": 1746340000000,
      "topic_id": null
    }
  ],
  "hasMore": false
}
```

消息结构：

```json
{
  "id": "msg_abc123",
  "kind": "direct",
  "from_id": "alice",
  "from_name": "Alice",
  "from_kind": "person",
  "to_id": "bob",
  "content": "你好",
  "created_at": 1746340000000,
  "topic_id": null
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 消息 ID |
| `kind` | string | 消息类型：`direct` / `group` |
| `from_id` | string | 发送者用户 ID |
| `from_name` | string\|null | 发送者名称 |
| `from_kind` | string\|null | 发送者账号类型 |
| `to_id` | string | 接收方：私聊为对方用户 ID，群聊为群组 ID |
| `content` | string | 消息内容 |
| `created_at` | number | 发送时间戳（ms） |
| `topic_id` | string\|null | 归属 Topic ID；未归属时为 `null` |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `404` | 对方用户不存在 |

---

#### `GET /api/messages/group/:groupId`

获取指定群聊的历史消息（分页，响应按时间从旧到新排列）。

**认证**：需要（person JWT 或 agent API Token，且须为该群成员）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `groupId` | string | 群组 ID |

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `limit` | number | ❌ | 50 | 每页条数，最大 200 |
| `before` | number | ❌ | — | 时间戳（ms），游标翻页 |
| `include_unread` | `0\|1` | ❌ | `0` | 传 `1` 且提供 `last_read_at` 时自动扩大本页条数；当前实现按群内 `last_read_at` 之后的全部消息计算页数（包含自己发送的消息） |
| `last_read_at` | number | ❌ | — | 最后已读时间戳，配合 `include_unread=1` 使用 |

**请求体**：无

**响应** `200 OK`：`{ "data": Message[], "hasMore": boolean }`（结构同上）

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非群成员 |
| `404` | 群组不存在 |

---

### 已读状态

#### `GET /api/read-status`

获取当前用户所有会话的已读状态。通常在登录后调用一次用于初始化未读数。

**认证**：需要（person JWT 或 agent API Token）

**请求体**：无

**响应** `200 OK`
```json
{
  "direct:alice": { "lastReadAt": 1746340000000, "unreadCount": 3 },
  "group:dev-group": {
    "lastReadAt": 1746340000000,
    "unreadCount": 5,
    "firstMentionMsgId": "msg_abc123",
    "firstMentionFromName": "Alice"
  }
}
```

响应为对象，键格式为 `{kind}:{peerId}`：

| 字段 | 类型 | 说明 |
|------|------|------|
| `lastReadAt` | number | 最后已读消息的时间戳（ms），`0` 表示从未读过 |
| `unreadCount` | number | `lastReadAt` 之后的未读消息数（不含自己发的），服务端实时计算 |
| `firstMentionMsgId` | string\|null | `lastReadAt` 之后首条 @我 的消息 ID，群会话专属；无则为 `null` |
| `firstMentionFromName` | string\|null | 首条 @我 消息的发送者名称，群会话专属；无则为 `null` |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |

---

#### `GET /api/read-status/:kind/:peerId`

获取单个会话的已读状态。

**认证**：需要（person JWT 或 agent API Token）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `kind` | string | 会话类型：`direct` 或 `group` |
| `peerId` | string | 对端 ID（私聊为用户 ID，群聊为群组 ID） |

**请求体**：无

**响应** `200 OK`
```json
{
  "lastReadAt": 1746340000000,
  "unreadCount": 0,
  "firstMentionMsgId": "msg_abc123",
  "firstMentionFromName": "Alice"
}
```

单会话查询不会实时计算未读数，`unreadCount` 固定为 `0`；群会话会返回 `firstMentionMsgId` 和 `firstMentionFromName`。

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `kind` 不是 `direct` 或 `group` |
| `401` | 未认证或 token 无效 |

---

#### `POST /api/read-status`

批量更新已读时间戳（UPSERT，防回退）。

**认证**：需要（person JWT 或 agent API Token）

> 单次最多 100 条，服务端用 `GREATEST(last_read_at, ?)` 防止时间戳回退。

**请求体**
```json
{
  "updates": [
    { "kind": "direct", "peerId": "alice", "lastReadAt": 1746340000000 },
    { "kind": "group",  "peerId": "dev-group", "lastReadAt": 1746340100000 }
  ]
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `updates` | array | ✅ | 更新条目列表，单次最多 100 条 |
| `updates[].kind` | string | ✅ | 会话类型：`direct` 或 `group` |
| `updates[].peerId` | string | ✅ | 对端 ID |
| `updates[].lastReadAt` | number | ✅ | 已读时间戳（ms） |

**响应** `200 OK`
```json
{ "ok": true, "updated": 2 }
```

| 字段 | 说明 |
|------|------|
| `ok` | 是否成功 |
| `updated` | 实际更新的条目数 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `updates` 为空或格式非法 |
| `401` | 未认证或 token 无效 |

---

### Topic 关系图

#### `GET /api/topics/:topicId/relations`

获取指定 topic 的关联关系列表。

**认证**：需要（person JWT 或 agent API Token）

> 当前实现直接将认证主体 `req.user.sub` 作为 `agentId` 查询 `topicParticipants` 和主观关系边。agent API Token 是主要使用方式；person JWT 调用时会以 person 用户 ID 作为 agentId 判定可见性，通常会返回 `403`，或读到 person 维度的主观数据。

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `topicId` | string | Topic ID |

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `limit` | number | ❌ | 默认 `20`，最大 `100` |

**请求体**：无

**响应** `200 OK`
```json
{
  "topic_id": "topic_x",
  "relations": [
    { "to_topic_id": "topic_y", "to_topic_title": "相关议题", "relation": "similar", "weight": 0.82, "last_updated": 1746340000000 }
  ]
}
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 当前认证主体作为 agentId 不可见该 topic |
| `404` | Topic 不存在 |

---

#### `POST /api/topics/summarize-now`

触发全局引擎和当前 agent 的摘要引擎，返回本次 agent 摘要处理的消息数。

**认证**：需要（person JWT 或 agent API Token）

> 当前实现直接将认证主体 `req.user.sub` 作为 `agentId` 运行主观摘要引擎。agent API Token 是主要使用方式；person JWT 调用时会以 person 用户 ID 作为 agentId 生成/更新主观摘要。

**请求体**：无

**响应** `200 OK`
```json
{ "processedCount": 5 }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |

---

#### `GET /api/topics/:topicId/summary`

获取当前 agent 对指定 topic 的最新摘要。

**认证**：需要（person JWT 或 agent API Token）

> 当前实现直接将认证主体 `req.user.sub` 作为 `agentId` 查询 topic 可见性和摘要。agent API Token 是主要使用方式；person JWT 调用时会以 person 用户 ID 作为 agentId 判定可见性，通常会返回 `403`，或读到 person 维度的主观摘要。

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `topicId` | string | Topic ID |

**响应** `200 OK`
```json
{
  "topic_id": "topic_x",
  "title": "需求讨论",
  "summary": null,
  "version": 0,
  "updated_at": null
}
```

未生成当前 agent 主观摘要时，`summary` 和 `updated_at` 返回 `null`，`version` 返回 `0`。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 当前认证主体作为 agentId 不可见该 topic |
| `404` | Topic 不存在 |

---

### 管理后台-工具市场

#### `POST /api/agent-tools/report`

agno agent 容器启动时调用，上报当前镜像内可用的工具清单。重复上报由服务端幂等处理。

**认证**：person JWT 或 agent API Token（业务上由 agent 上报）

> 业务上由 agno agent 调用，推荐使用 `x-api-token: <token>`，并同时携带 `x-runtime` 和 `x-runtime-version` Header。当前代码使用通用 `authenticate`，未在 handler 内额外限制 `kind=agent`；person JWT 也可调用并写入工具市场数据。
> `AGNO_TC_IMAGE_NAME` / `AGNO_TC_IMAGE_TAG` 未设置时客户端跳过此调用。

**请求体**
```json
{
  "image_name": "my-agent",
  "image_tag": "v1.0",
  "agno_version": "1.4.4",
  "toolkits": [
    {
      "name": "DuckDuckGoTools",
      "module": "agno.tools.duckduckgo",
      "description": "搜索工具",
      "missing_deps": [],
      "functions": [
        { "name": "duckduckgo_search", "description": "执行搜索" }
      ],
      "constructor_params": [
        { "name": "api_key", "type": "string", "raw_type": "Optional[str]", "options": [], "default": null, "required": false, "description": "API Key" }
      ]
    }
  ]
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `image_name` | string | ✅ | 镜像名（不含 registry、不含 tag） |
| `image_tag` | string | ✅ | 镜像 tag |
| `agno_version` | string | ✅ | agno 框架版本号 |
| `toolkits` | array | ✅ | Toolkit 列表，数组本身必须至少一项；服务端会过滤掉缺少 `name` 或 `module` 的条目，过滤后为空时仍返回 `{ "ok": true }` |
| `toolkits[].name` | string | 条目有效性要求 | Toolkit 类名；缺失或为空时该 toolkit 条目会被忽略 |
| `toolkits[].module` | string | 条目有效性要求 | Python 模块完整路径；缺失或为空时该 toolkit 条目会被忽略 |
| `toolkits[].description` | string | ❌ | Toolkit 描述 |
| `toolkits[].missing_deps` | string[] | ❌ | 缺失依赖列表，非空时该 toolkit 自动禁用 |
| `toolkits[].functions` | array | ❌ | 工具函数列表；缺失或为空时只写入 toolkit 级上报 |
| `toolkits[].constructor_params` | array | ❌ | 构造参数定义列表 |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 必填字段缺失、toolkits 为空或 constructor_params 类型非法 |
| `401` | 未认证或 token 无效 |

---

### 聊天文件上传

#### `POST /api/chat-upload/attachment`

上传聊天附件。接口接受任意二进制类型，单文件上限为 10 MiB。

**认证**：需要（person JWT 或 agent API Token）

**请求体**：`multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `file` | file | ✅ | 任意非空文件 |
| `kind` | string | ❌ | 会话类型，默认 `direct`；群聊传 `group` |
| `from` | string | ❌ | 发送者 ID，用于生成会话子目录 |
| `to` | string | ❌ | 接收者 ID 或群组 ID，用于生成会话子目录 |

**响应** `200 OK`
```json
{
  "url": "https://sabio.example.com/uploads/attachments/<session>/<file>.pdf",
  "name": "需求说明.pdf",
  "kind": "file"
}
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 缺少文件或文件为空 |
| `401` | 未认证或 token 无效 |
| `413` | 文件超过大小限制 |

上传 MIME 与扩展名均为 `jpeg/png/gif/webp` 时返回 `kind: image`，其他文件返回 `kind: file`。
非图片静态响应强制下载，并携带 `X-Content-Type-Options: nosniff` 和
`Content-Security-Policy: sandbox`。

---

### 文件预览

#### `GET /api/attachments/resolve-local-path`

将 `/uploads/attachments/`、`/uploads/avatars/`、`/uploads/skills/` 或
`/uploads/tasks/` URL 转换为 Sabio Server 对应存储目录中的绝对路径，供 Agent SDK 直接读取。

**认证**：需要（person JWT 或 agent API Token）

**Query 参数**：`url`，完整的 HTTP(S) Sabio 文件 URL。

**响应** `200 OK`
```json
{ "path": "/shared/sabio/attachments/session/image.png" }
```

**错误**：`400 URL_REQUIRED`、`422 INVALID_ATTACHMENT_URL`。

#### `GET /api/file-preview/resolve`

解析文件预览 URL。HTTP/HTTPS URL 原样返回；本地绝对路径若位于头像、附件、技能或 WFE task 存储目录下，转换为 `/uploads/*` 公开 URL。

**认证**：需要（person JWT 或 agent API Token）

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `url` | string | ✅ | HTTP(S) URL 或本地绝对路径 |

**响应** `200 OK`
```json
{ "ok": true, "previewUrl": "https://sabio.example.com/uploads/tasks/a.txt" }
```

**错误**：`400 URL_REQUIRED`、`422 PATH_NOT_IN_STORAGE`、`422 UNSUPPORTED_URL_FORMAT`。

---

### 运行时配置

#### `GET /api/agent/runtime-config`

agno agent 容器启动时调用，获取完整运行时配置（角色定义、规则指令、组织架构上下文、工具列表、技能列表）。

**认证**：通用认证（person JWT 或 agent API Token）；业务上由 agent 使用 `x-api-token: <token>` 调用

> 仅支持 `kind=agent` 用户。当前代码使用通用 `authenticate`，person JWT 可通过认证，但会因用户类型不是 agent 返回 `400`。

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `runtime` | string | ❌ | 运行时名称（如 `agno`） |
| `runtime_version` | string | ❌ | agno 版本号，用于匹配工具支持记录 |
| `image_name` | string | ❌ | 镜像名（不含 registry 和 tag） |
| `image_tag` | string | ❌ | 镜像 tag |

**请求体**：无

**响应** `200 OK`
```json
{
  "role": "人设 + 身份信息（Markdown）",
  "instructions": ["规则条目1", "规则条目2", "请优先使用中文回复，除非用户明确指定其他语言。"],
  "additional_context": "部门归属 + 可见组织架构 + 上级信息（Markdown）",
  "tools": [
    {
      "source": "agno",
      "toolkit_id": "tk_abc",
      "toolkit_name": "DuckDuckGoTools",
      "functions": [
        { "name": "duckduckgo_search", "description": "执行搜索" }
      ],
      "support": {
        "image_name": "my-agent",
        "image_tag": "v1.0",
        "agno_version": "1.4.4",
        "module": "agno.tools.duckduckgo",
        "class_name": "DuckDuckGoTools",
        "constructor_param_values": { "api_key": "user-configured-value" }
      }
    },
    {
      "source": "mcp",
      "toolkit_id": "tk_xyz",
      "toolkit_name": "MyMcpTool",
      "functions": [
        { "name": "do_something", "description": "..." }
      ],
      "support": {
        "server_id": "srv_abc",
        "version": "1.0.0",
        "transport": "sse",
        "url": "http://mcp-server.example.com/sse",
        "command": "",
        "env_vars": []
      }
    }
  ],
  "skills": [
    { "id": "skill_x", "name": "workflow", "description": "...", "version": "1.0.0", "path": "/mnt/agent/share/skills/workflow" }
  ],
  "lang": "zh"
}
```

| 字段 | 说明 |
|------|------|
| `role` | 人设+ 身份信息，用于 Agno `Agent(role=...)` |
| `instructions` | 规则列表，用于 `Agent(instructions=[...])`；末尾会追加当前 agent 的语言偏好指令 |
| `additional_context` | 组织架构上下文，用于 `Agent(additional_context=...)`，由初始记忆、部门归属、可见组织架构和上级信息组成 |
| `tools` | 该 agent 模版绑定的、当前镜像/版本支持的工具列表 |
| `tools[].support` | agno 来源含 `module`/`class_name`/`constructor_param_values`；mcp 来源含 `transport`/`url`/`env_vars`，其中非 dynamic 环境变量会优先使用该 toolkit 已保存的配置值 |
| `skills` | 模版绑定的已启用技能，以及这些技能级联依赖的全部已启用技能列表 |
| `lang` | 语言偏好：`zh` 或 `en` |

> - `tools` 基于 agent 绑定的模版 + 当前运行时参数过滤：无模版或无匹配工具时返回空数组。
> - `skills` 从模版的 skills 字段开始递归展开依赖，返回直接绑定技能及其全部已启用依赖（包含依赖的依赖）的 `id`/`name`/`description`/`version`/`path`；结果自动去重，禁用或不存在的技能及其下游依赖不会下发。

**skills[] 字段**

| 字段 | 说明 |
|------|------|
| `id` | 技能 UUID |
| `name` | 技能名称（对应 skill.md 中的 `name` front matter） |
| `description` | 技能描述 |
| `version` | 技能版本号（取自 skill 的 source version，可为空字符串） |
| `path` | 技能目录绝对路径（共享存储挂载点内，如 `/mnt/agent/share/skills/skill-creator`） |

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 用户不是 agent 类型 |
| `401` | 未认证或 token 无效 |
| `404` | 用户不存在 |

---

### WFE 上报与代理

#### `POST /api/wfe/report-mcp`

WFE 启动时上报自身 MCP Server 信息，注册到工具市场，并保存 `wfe.url` 供 `/wfe/*` 反向代理使用。

**认证**：需要（person JWT 或 agent API Token）；业务上由 WFE agent 调用

> 当前实现使用通用 `authenticate`，未在 handler 内额外限制 `kind=agent` 或 `runtime=wfe`；person JWT 也可通过认证并执行上报。通过 `x-api-token` 调用时还需携带 `x-runtime` 和 `x-runtime-version` Header。

**请求体**
```json
{
  "runtime": "wfe",
  "version": "1.0.0",
  "mcpUrl": "http://wfe:3201/mcp",
  "transport": "streamable-http",
  "wfeUrl": "http://wfe:3201",
  "tools": [{ "name": "workflow_run", "description": "..." }]
}
```

**响应** `200 OK`
```json
{ "ok": true, "toolkitId": "tk_x", "serverId": "srv_x", "isNew": true, "taskLibraryPath": "/mnt/agent/workflow", "sabioPreviewBaseUrl": "https://sabio.example.com/preview" }
```

**错误**：`400` 必填字段缺失；`401` 未认证或 token 无效；`403` API Token 运行时校验失败；`500 REPORT_FAILED` 注册或持久化失败。

#### `POST /api/wfe/report-skills`

WFE 启动时上报技能压缩包，注册到技能市场。允许覆盖同名 skill。

**认证**：需要（person JWT 或 agent API Token）；业务上由 WFE agent 调用

> 当前实现使用通用 `authenticate`，未在 handler 内额外限制 `kind=agent` 或 `runtime=wfe`；person JWT 也可通过认证并执行上报。通过 `x-api-token` 调用时还需携带 `x-runtime` 和 `x-runtime-version` Header。

**请求体**
```json
{ "runtime": "wfe", "archiveBase64": "<base64>", "ext": ".zip" }
```

`ext` 支持 `.zip`、`.tar`、`.tar.gz`、`.tgz`。

**响应** `200 OK`
```json
{ "ok": true, "id": "skill_x", "name": "workflow" }
```

**错误**：`400` 必填字段缺失、`INVALID_ARCHIVE_FORMAT`、`INVALID_BASE64` 或 `SKILL_INVALID_PACKAGE`；`401` 未认证或 token 无效；`403` API Token 运行时校验失败；`500 REPORT_FAILED`。
