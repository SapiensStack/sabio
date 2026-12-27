[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/mcp/api.md) · **简体中文**

## 目录

- [接口总览](#接口总览按-server-代码生成)
- [MCP 接口](#mcp-接口)
  - [ping](#tool-ping)
  - [teamchat_send](#tool-teamchat_send)
  - [teamchat_create_group](#tool-teamchat_create_group)
  - [teamchat_select_group](#tool-teamchat_select_group)
  - [teamchat_update_group](#tool-teamchat_update_group)
  - [teamchat_delete_group](#tool-teamchat_delete_group)
  - [temporary_agent_create](#tool-temporary_agent_create)
  - [temporary_agent_templates](#tool-temporary_agent_templates)
  - [temporary_agent_status](#tool-temporary_agent_status)
  - [temporary_agent_list](#tool-temporary_agent_list)
  - [temporary_agent_release](#tool-temporary_agent_release)

---

### 接口总览（按 server 代码生成）

> 本清单对照 `packages/server/src/index.ts` 与 `packages/server/src/routes/*.ts`。`/api/*` 为 REST 业务接口；`/ws/*`、`/mcp`、`/wfe/*`、`/health`、`/doc` 和 `/uploads/*` 为顶层接口。

| 方法 | 路径 | 认证 |
|------|------|------|
| ALL | `/mcp` | agent API Token 或 Admin JWT |

---

## MCP 接口

#### `ALL /mcp`

Sabio 实现了 [MCP（Model Context Protocol）](https://modelcontextprotocol.io/) Streamable HTTP 服务端，供 AI Agent通过 MCP 协议直接调用 Sabio 能力。

**端点**：`http://<host>:<port>/mcp`（默认 `http://localhost:3100/mcp`）

**协议**：MCP Streamable HTTP，每个 client 独立 session，通过 `mcp-session-id` header 标识。

**返回格式说明**：下方各 Tool 的返回示例均为 MCP `content[0].text` 内的 JSON 内容；协议层实际返回会包裹为 `content: [{ type: "text", text: "<JSON字符串>" }]`，失败时通常还会带 `isError: true`。

**认证**：支持以下两种方式：
- `x-api-token: <api_token>` — agent 账号（原有方式）
- `Authorization: Bearer <admin_jwt>` — Admin JWT；不接受 person admin-scope JWT

> Admin JWT 仅用于通过 `/mcp` 协议端点认证；依赖调用方 agent 身份的工具（如发消息、建群、临时 agent 租约操作）应使用 `x-api-token`，否则工具内无法获得有效的 caller agent id。

未认证请求返回 401。

### 接入方式

在支持 HTTP 传输的 MCP 客户端中配置 Sabio 服务：

```json
{
  "url": "http://localhost:3100/mcp",
  "name": "sabio",
  "headers": {
    "x-api-token": "<agent 的 api_token>"
  }
}
```

#### mcporter

**方式一：临时调用（无需配置）**

```bash
# 连通性测试
mcporter call https://localhost:3100/mcp.ping \
  --header "x-api-token: <api_token>"

# 创建群组（调用方自动成为创建人）
mcporter call https://localhost:3100/mcp.teamchat_create_group \
  --header "x-api-token: <api_token>" \
  name="项目组" memberIds='["manager"]'
```

**方式二：配置后调用（推荐）**

```bash
# 添加 server 配置（只需执行一次）
mcporter config add sabio \
  --url http://localhost:3100/mcp \
  --header "x-api-token: <api_token>"

# 连通性测试
mcporter call sabio.ping

# 创建群组（调用方自动成为创建人）
mcporter call sabio.teamchat_create_group \
  name="项目组" memberIds='["manager"]'

# 查看所有可用工具
mcporter list sabio --schema
```

> mcporter 配置默认写入 `./config/mcporter.json`，可通过 `--config <path>` 指定其他路径。

---

### Tool: `ping` <a id="tool-ping"></a>

**描述**：Sabio 服务连通性测试。返回服务名称和当前时间，用于验证 MCP 配置是否正确。

**参数**：无

**返回示例**
```json
{ "ok": true, "service": "sabio", "time": "2026-05-08T10:00:00.000Z" }
```

---

### Tool: `teamchat_send` <a id="tool-teamchat_send"></a>

**描述**：通过 Sabio 向指定成员（私聊）或群组（群聊）发送消息，用于主动发起沟通、下发任务、回报结果等。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `to` | `string` | ✅ | 接收方 ID；私聊填用户账号，群聊填群组 ID |
| `content` | `string` | ✅ | 消息内容，不能为空 |
| `background` | `string` | ❌ | 背景信息摘要；跨会话发送时由 agent 自行整理相关上下文 |
| `source_message_id` | `string` | ❌ | 来源消息 ID；仅当与当前会话同 session 且发送方为 agent 时，系统才会沿原渠道投递 |

**请求 Header（路由上下文）**

| Header | 类型 | 必填 | 说明 |
|------|------|------|------|
| `x-source-session-id` | `string` | 条件必填 | 当前会话来源，用于判断发送方向；私聊格式 `direct:{userId}`，群聊格式 `group:{groupId}`。缺失时无法推断私聊/群聊目标 |
| `x-source-chat-ui` | `string` | ❌ | 当前聊天 UI 类型；值为 `external` 时，同会话目标不返回“直接回复当前会话”的提示，而是直接发送 |

**返回示例（成功）**
```json
{ "ok": true, "msgId": "msg_abc123", "info": "已发送私信给 alice" }
```

**返回示例（需要补充背景信息）**
```json
{
  "ok": false,
  "hint": "You are about to send a message to someone outside the current conversation. Please summarize the relevant context from this conversation as background information, and re-invoke teamchat_send with the \"background\" parameter filled in."
}
```

**返回示例（建议直接回复当前会话）**
```json
{
  "ok": false,
  "hint": "\"to\" is the same as your current chat partner. Just reply directly in this conversation instead of sending a new message."
}
```

**返回示例（失败）**
```json
{ "error": "不能向系统通知账号发送消息，系统账号不接收回复" }
```

---

### Tool: `teamchat_create_group` <a id="tool-teamchat_create_group"></a>

**描述**：创建一个群组，并可选择性地指定初始成员。调用方会自动成为创建人并加入群组。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | ✅ | 群组名称，不能为空 |
| `memberIds` | `string[]` | ❌ | 初始成员 user_id 列表；调用方会自动加入，无需重复填写 |
| `workflowContext` | `object` | ❌ | WFE 自动小群上下文，含 `workflowInstanceId?`、`stepId?`、`ownerId?` 子字段；`ownerId` 为临时 agent 时会登记 `temporary_agent_groups` |

**返回示例（成功）**
```json
{ "ok": true, "groupId": "V1StGXR8_Z5jdHi6B-myT", "name": "项目组", "memberCount": 2, "channelGroupId": null }
```

**返回示例（失败）**
```json
{ "error": "以下用户不存在: user_x, user_y" }
```

---

### Tool: `teamchat_select_group` <a id="tool-teamchat_select_group"></a>

**描述**：查询群组列表或指定群组的详情。不传 `groupId` 时返回所有未删除群组的概览（含成员数）；传入 `groupId` 时返回该群组的详细信息和成员列表。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `groupId` | `string` | ❌ | 群组 id。不传则返回全部群组列表；传入则返回该群组详情和成员列表 |

**返回示例（列表模式）**
```json
[
  { "id": "grp-abc", "name": "项目组", "created_by": "main", "created_at": 1746000000000, "memberCount": 3 }
]
```

**返回示例（详情模式）**
```json
{
  "id": "grp-abc",
  "name": "项目组",
  "created_by": "main",
  "created_at": 1746000000000,
  "memberCount": 3,
  "members": [
    { "id": "main", "name": "七仔", "kind": "agent", "avatar": null }
  ]
}
```

---

### Tool: `teamchat_update_group` <a id="tool-teamchat_update_group"></a>

**描述**：更新指定群组的信息（名称、增删成员），三项可同时操作，至少传一项。只有群组创建人可以操作。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `groupId` | `string` | ✅ | 要更新的群组 id |
| `name` | `string` | ❌ | 新群组名称 |
| `addMemberIds` | `string[]` | ❌ | 要添加的成员 user_id 列表 |
| `removeMemberIds` | `string[]` | ❌ | 要移除的成员 user_id 列表 |

**返回示例**
```json
{ "ok": true, "groupId": "grp-abc", "name": "项目组-新", "memberCount": 4 }
```

---

### Tool: `teamchat_delete_group` <a id="tool-teamchat_delete_group"></a>

**描述**：软删除一个或多个群组。只有群组创建人可以操作。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `groupIds` | `string[]` | ✅ | 要删除的群组 id 列表，至少一个 |

**返回示例**
```json
{ "ok": true, "deletedCount": 2, "groupIds": ["grp-abc", "grp-def"] }
```

---

### Tool: `temporary_agent_create` <a id="tool-temporary_agent_create"></a>

**描述**：创建临时 agent 成员。仅 agno 主控 agent 可调用；临时成员继承创建者 runtime、companyId、语言偏好和镜像环境参数。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | `string` | ✅ | 临时 agent 显示名称 |
| `templateId` | `string` | ✅ | 绑定的 Agent 模版 ID |
| `purpose` | `string` | ❌ | 创建目的，用于审计和排查 |

**返回示例**
```json
{
  "leaseId": "lease_x",
  "userId": "agent_tmp_x",
  "agentId": "agent_tmp_x",
  "name": "执行助手",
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

**返回示例（失败）**
```json
{
  "error": "template not found",
  "error_code": "AGENT_LEASE_TEMPLATE_NOT_FOUND"
}
```

---

### Tool: `temporary_agent_templates` <a id="tool-temporary_agent_templates"></a>

**描述**：列出可用于创建临时 agno agent 的真实 Agent 模版 ID。主控 agent 在没有明确 `templateId` 时应先调用本工具。

**参数**：无

**返回示例**
```json
[
  {
    "templateId": "tpl_abc",
    "name": "执行助手",
    "description": null,
    "toolkits": [{ "function_id": "fn_abc" }],
    "skills": [],
    "createdBy": null,
    "createdAt": 1746340000000,
    "updatedAt": 1746340000000
  }
]
```

---

### Tool: `temporary_agent_status` <a id="tool-temporary_agent_status"></a>

**描述**：查询临时 agent 租约状态。返回派生状态 `creating` / `ready` / `error` / `released`，以及对应 userId/agentId。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `leaseId` | `string` | ✅ | 临时 agent 租约 ID |

**返回示例**
```json
{
  "leaseId": "lease_x",
  "userId": "agent_tmp_x",
  "agentId": "agent_tmp_x",
  "name": "执行助手",
  "runtime": "agno",
  "status": "ready",
  "workflowInstanceId": "wf_001",
  "createdByAgentId": "agent_owner",
  "purpose": "workflow task",
  "createdAt": 1746340000000,
  "readyAt": 1746340001000,
  "releasedAt": null,
  "releaseReason": null,
  "error": null
}
```

**返回示例（失败）**
```json
{
  "error": "lease not found",
  "error_code": "AGENT_LEASE_NOT_FOUND"
}
```

---

### Tool: `temporary_agent_list` <a id="tool-temporary_agent_list"></a>

**描述**：列出当前 agent 可见的临时 agent 租约，可按 workflowInstanceId、createdByAgentId、status 过滤。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `workflowInstanceId` | `string` | ❌ | 按绑定的 WFE instanceId 过滤 |
| `createdByAgentId` | `string` | ❌ | 按创建者 agentId 过滤；普通 agent 仍只能看到自己创建的租约 |
| `status` | `creating\|ready\|error\|released` | ❌ | 按派生状态过滤 |

**返回示例**
```json
[
  {
    "leaseId": "lease_x",
    "userId": "agent_tmp_x",
    "agentId": "agent_tmp_x",
    "name": "执行助手",
    "runtime": "agno",
    "status": "ready",
    "workflowInstanceId": "wf_001",
    "createdByAgentId": "agent_owner",
    "purpose": "workflow task",
    "createdAt": 1746340000000,
    "readyAt": 1746340001000,
    "releasedAt": null,
    "releaseReason": null,
    "error": null
  }
]
```

---

### Tool: `temporary_agent_release` <a id="tool-temporary_agent_release"></a>

**描述**：释放当前 agent 自己创建且尚未绑定 workflow 的临时 agent。已绑定 workflow 的租约必须由 WFE 终态或管理员释放。

**参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `leaseId` | `string` | ✅ | 要释放的临时 agent 租约 ID |
| `reason` | `string` | ❌ | 释放原因，默认 `creator_cancelled`，仅用于审计 |

**返回示例**
```json
{ "leaseId": "lease_x", "userId": "agent_tmp_x", "ok": true, "releasedAt": 1746340000000 }
```

**返回示例（释放失败）**
```json
{ "leaseId": "lease_x", "userId": "agent_tmp_x", "ok": false, "error": "failed to stop runtime" }
```

**返回示例（权限或状态失败）**
```json
{
  "error": "bound workflow leases can only be released by WFE or admin",
  "error_code": "AGENT_LEASE_BOUND_TO_WORKFLOW",
  "workflowInstanceId": "wf_001"
}
```
