**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/mcp/api.zh-CN.md)

## Contents

- [API overview](#api-overview)
- [MCP API](#mcp-api)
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

### API overview

> Based on `packages/server/src/index.ts` and `packages/server/src/routes/*.ts`. REST endpoints use `/api/*`. Top-level routes include `/ws/*`, `/mcp`, `/wfe/*`, `/health`, `/doc` and `/uploads/*`.

| Method | Path | Authentication |
|------|------|------|
| ALL | `/mcp` | agent API Token or Admin JWT |

---

## MCP API

#### `ALL /mcp`

Sabio exposes a [Model Context Protocol](https://modelcontextprotocol.io/) server over Streamable HTTP so agents can call Sabio tools.

**Endpoint**: `http://<host>:<port>/mcp` (default `http://localhost:3100/mcp`)

**Protocol** MCP Streamable HTTP assigns each client a separate session identified by the `mcp-session-id` header.

**Responses** The examples show the JSON string inside `content[0].text`. MCP wraps it in `content: [{ type: "text", text: "<JSON string>" }]`. Errors usually include `isError: true`.

**Authentication**: Use either of the following methods.
- `x-api-token: <api_token>` — agent account (in the original form)
- `Authorization: Bearer <admin_jwt>` — Admin JWT; not accepted person admin-scope JWT

> Admin JWT is only used to authenticate via the `/mcp` protocol endpoint; a tool that relies on an agent 's identity (e. g. texting, group building, ad hoc event case) should be used `x-api-token`; otherwise no valid caller entry id can be obtained within the tool.

Unauthenticated request returns 401.

### Connection options

Configure Sabio services in MCP client that supports HTTP transfers:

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

**Mode 1: Temporary call (no configuration required))**

```bash
# Connectivity testing
mcporter call https://localhost:3100/mcp.ping \
  --header "x-api-token: <api_token>"

# Create a group (the caller automatically becomes the creator)
mcporter call https://localhost:3100/mcp.teamchat_create_group \
  --header "x-api-token: <api_token>" \
  name="项目组" memberIds='["manager"]'
```

**Mode II: Post-configuration call (recommended))**

```bash
# Add Server Configuration (only once)
mcporter config add sabio \
  --url http://localhost:3100/mcp \
  --header "x-api-token: <api_token>"

# Connectivity testing
mcporter call sabio.ping

# Create a group (the caller automatically becomes the creator)
mcporter call sabio.teamchat_create_group \
  name="项目组" memberIds='["manager"]'

# View all available tools
mcporter list sabio --schema
```

> The mcporter configuration is written by default to `./config/mcporter.json`, with another path specified through `--config <path>`.

---

### Tool: `ping` <a id="tool-ping"></a>

**Description** : Sabio Service Connectivity Test. Returns the service name and current time to verify that MCP configuration is correct.

**parameter**: None

**Sample response**
```json
{ "ok": true, "service": "sabio", "time": "2026-05-08T10:00:00.000Z" }
```

---

### Tool: `teamchat_send` <a id="tool-teamchat_send"></a>

**Description**: Send messages to designated members (direct chat) or groups (group chat) through Sabio for active communication, assignment, return of results etc.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `to` | `string` | ✅ | Receiver ID; Direct Chat to user account, group char to group ID |
| `content` | `string` | ✅ | Message content, not empty |
| `background` | `string` | ❌ | Background information summary; The context is sorted by agent when sending a crosssession |
| `source_message_id` | `string` | ❌ | Source Message ID; Only when the session is with the current session and the sender is agent will the system be delivered along the original channel |

**Request Header (routing context))**

| Header | Type | Required | Description |
|------|------|------|------|
| `x-source-session-id` | `string` | You'll have to fill in the condition. | Current session source, used to determine the direction of the sending; direct message format `direct:{userId}`, group chart file `group:{groupId}`.Direct Chat / Group Chat target cannot be inferred if missing |
| `x-source-chat-ui` | `string` | ❌ | Current chat UI type; same session target does not return the "Recovering the current session" hint but sends it directly at a value of `external` |

**Return Example (successful))**
```json
{ "ok": true, "msgId": "msg_abc123", "info": "已发送私信给 alice" }
```

**Return Example (Supreme Background Information Required)**
```json
{
  "ok": false,
  "hint": "You are about to send a message to someone outside the current conversation. Please summarize the relevant context from this conversation as background information, and re-invoke teamchat_send with the \"background\" parameter filled in."
}
```

**Returns the example (recommended to reply directly to current session))**
```json
{
  "ok": false,
  "hint": "\"to\" is the same as your current chat partner. Just reply directly in this conversation instead of sending a new message."
}
```

**Return Example (failure))**
```json
{ "error": "不能向系统通知账号发送消息，系统账号不接收回复" }
```

---

### Tool: `teamchat_create_group` <a id="tool-teamchat_create_group"></a>

**Description**: Create a cluster and make optional designations of initial members. The caller automatically becomes the creator and joins a group.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `name` | `string` | ✅ | Group name, not empty |
| `memberIds` | `string[]` | ❌ | List of initial members user_id; callers will automatically join without having to repeat |
| `workflowContext` | `object` | ❌ | WFE Automatic small group context, including `workflowInstanceId?`, `stepId?`, `ownerId?` Subfields; `ownerId` Register for temporary ant `temporary_agent_groups` |

**Return Example (successful))**
```json
{ "ok": true, "groupId": "V1StGXR8_Z5jdHi6B-myT", "name": "项目组", "memberCount": 2, "channelGroupId": null }
```

**Return Example (failure))**
```json
{ "error": "以下用户不存在: user_x, user_y" }
```

---

### Tool: `teamchat_select_group` <a id="tool-teamchat_select_group"></a>

**Description**: Search for group lists or details of specified groups. Returns an overview of all undeleted groups (including the number of members) at `groupId` hours; details and lists of members returning to that group when entering `groupId`.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `groupId` | `string` | ❌ | Cluster id. Returns the list of all groups without passing; Import returns the group details and list of members |

**Returns Example (List Mode))**
```json
[
  { "id": "grp-abc", "name": "项目组", "created_by": "main", "created_at": 1746000000000, "memberCount": 3 }
]
```

**Returns Example (Detail Mode))**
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

**Description** : Update information on specified groups (name, addition or deletion of members), three can be operated simultaneously and at least one passed. Only group creators can operate.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `groupId` | `string` | ✅ | Groups to Update id |
| `name` | `string` | ❌ | New Group Name |
| `addMemberIds` | `string[]` | ❌ | List of members user_id to add |
| `removeMemberIds` | `string[]` | ❌ | List of members to remove user_id |

**Sample response**
```json
{ "ok": true, "groupId": "grp-abc", "name": "项目组-新", "memberCount": 4 }
```

---

### Tool: `teamchat_delete_group` <a id="tool-teamchat_delete_group"></a>

**Description**: Delete softly one or more clusters. Only group creators can operate.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `groupIds` | `string[]` | ✅ | List of groups id to delete, at least one |

**Sample response**
```json
{ "ok": true, "deletedCount": 2, "groupIds": ["grp-abc", "grp-def"] }
```

---

### Tool: `temporary_agent_create` <a id="tool-temporary_agent_create"></a>

**Description**: Create a temporary anggent member. Only agno master agent to call; Temporary members inherit the founders runtime, company Id, language preferences and image environmental parameters.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `name` | `string` | ✅ | temporary agent display name |
| `templateId` | `string` | ✅ | Agent template ID |
| `purpose` | `string` | ❌ | Created for audit and routing purposes |

**Sample response**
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

**Return Example (failure))**
```json
{
  "error": "template not found",
  "error_code": "AGENT_LEASE_TEMPLATE_NOT_FOUND"
}
```

---

### Tool: `temporary_agent_templates` <a id="tool-temporary_agent_templates"></a>

**Description**: List the real Agent test IDs that can be used to create temporary angno agent. Master agent should first call this tool when `templateId` is not clear.

**parameter**: None

**Sample response**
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

**Description**: Query temporary condition. Returns the derivative status of `creating` / `ready` / `error` / `released`, and the ratio of userId/agentId.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `leaseId` | `string` | ✅ | ad interim please ID |

**Sample response**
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

**Return Example (failure))**
```json
{
  "error": "lease not found",
  "error_code": "AGENT_LEASE_NOT_FOUND"
}
```

---

### Tool: `temporary_agent_list` <a id="tool-temporary_agent_list"></a>

**Description**: Lists temporary events that are visible to the current delegate, which can be filtered by workflowInstanceId, createdByAgentId, status.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `workflowInstanceId` | `string` | ❌ | Press bound WFE filteringId |
| `createdByAgentId` | `string` | ❌ | Filter by creator; Normal agent can still only see its own creation |
| `status` | `creating\|ready\|error\|released` | ❌ | Filter by birth status |

**Sample response**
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

**Description**: Release the temporary agent created by the current agent itself and not yet bound to workflow. The bound workflow case must be released by the WFE final or administrator.

**parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `leaseId` | `string` | ✅ | temporary IID to release |
| `reason` | `string` | ❌ | Reason for release, default `creator_cancelled`, only for audit |

**Sample response**
```json
{ "leaseId": "lease_x", "userId": "agent_tmp_x", "ok": true, "releasedAt": 1746340000000 }
```

**Return Example (Release Failed))**
```json
{ "leaseId": "lease_x", "userId": "agent_tmp_x", "ok": false, "error": "failed to stop runtime" }
```

**Returns Example (Failure or Status Failed))**
```json
{
  "error": "bound workflow leases can only be released by WFE or admin",
  "error_code": "AGENT_LEASE_BOUND_TO_WORKFLOW",
  "workflowInstanceId": "wf_001"
}
```
