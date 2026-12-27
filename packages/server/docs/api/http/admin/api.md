**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/http/admin/api.zh-CN.md)

## Contents

- [API overview](#api-overview)
- [Agent registration](#agent-registration)
- [Agent leases](#agent-leases)
- [Broadcasts](#broadcasts)
- [Topic graph](#topic-graph)
- [Organization administration](#organization-administration)
- [Manage users](#manage-users)
- [Manage companies](#manage-companies)
- [Manage agent templates](#manage-agent-templates)
- [Tool marketplace](#tool-marketplace)
- [MCP servers](#mcp-servers)
- [Skill marketplace](#skill-marketplace)
- [Container management](#container-management)
- [Runtime configuration](#get-apiadminconfigsruntime-mode)
- [WFE reporting and proxy](#wfe-reporting-and-proxy)
- [Test tools](#test-tools)

---

### API overview

> Based on `packages/server/src/index.ts` and `packages/server/src/routes/*.ts`. REST endpoints use `/api/*`. Top-level routes include `/ws/*`, `/mcp`, `/wfe/*`, `/health`, `/doc` and `/uploads/*`.

| Method | Path | Authentication |
|------|------|------|
| GET | `/api/agents/:agentId/pairing` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/agent-leases/release` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/broadcast` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/broadcasts` | Admin JWT |
| GET | `/api/admin/broadcasts/:id/replies` | Admin JWT |
| GET | `/api/admin/topics/config` | Admin JWT |
| GET | `/api/admin/topics/graph` | Admin JWT |
| POST | `/api/admin/topics/refresh` | Admin JWT |
| GET | `/api/admin/topics/:topicId/messages` | Admin JWT |
| DELETE | `/api/admin/topics/all` | Admin JWT |
| GET | `/api/admin/org/tree` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/org/departments` | Admin JWT or person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/org/departments/:id` | Admin JWT or person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id/leader` | Admin JWT or person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id/leader/role` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/org/departments/:id/members` | Admin JWT or person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id/members/:userId/role` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/org/departments/:id/members/:userId` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/paged` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/users` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:id/api-token` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:id/credentials` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/users/:id/credentials/:providerId/provision` | Admin JWT or person admin-scope JWT |
| PATCH | `/api/admin/users/:id` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:id/toolkit-configs` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/users/:id/avatar` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:id/channel-bindings` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/users/:id/channel-bindings/feishu/registration-sessions` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/users/:id/channel-bindings/feishu` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/users/:id/channel-bindings/feishu` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/users/:id` | Admin JWT |
| GET | `/api/admin/messages` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/groups` | Admin JWT |
| GET | `/api/admin/groups/:id/members` | Admin JWT |
| POST | `/api/admin/groups` | Admin JWT |
| POST | `/api/admin/groups/:id/members` | Admin JWT |
| DELETE | `/api/admin/groups/:id/members/:userId` | Admin JWT |
| DELETE | `/api/admin/groups/:id` | Admin JWT |
| GET | `/api/admin/logs/engine` | Admin JWT |
| GET | `/api/admin/logs` | Admin JWT |
| GET | `/api/admin/companies` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/companies/all-by-owner` | Admin JWT |
| POST | `/api/admin/companies` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-templates` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/agent-templates` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-templates/:id` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-templates/:id/toolkit-configs` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/agent-templates/:id` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/agent-templates/:id` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-tools` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-tools/:toolkitId/mcp-scan-status` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-tools/filters` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-tools/:toolkitId/support` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/agent-toolkit-functions/:functionId/support` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/agent-toolkits/:id/enabled` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/agent-toolkit-functions/:id/enabled` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/skills` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/skills/upload` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/skills/:id/enabled` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/skills/:id` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/mcp-servers` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/mcp-servers/:id` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/mcp-servers` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/mcp-servers/by-toolkit/:toolkitId` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/mcp-servers/:id` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/mcp-servers/:id/scan` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/mcp-servers/:id/enabled` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/mcp-servers/:id` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/configs/runtime-mode` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/configs` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/configs/:key` | Admin JWT or person admin-scope JWT |
| PUT | `/api/admin/configs/:key` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/status` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/users/:userId/container/start` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/users/:userId/container/stop` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/logs` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/logs/export` | Admin JWT or person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/logs/stream` | Admin JWT or person admin-scope JWT |
| DELETE | `/api/admin/users/:userId/container/resources` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/containers/batch-start` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/containers/batch-stop` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/containers/batch-restart` | Admin JWT or person admin-scope JWT |
| POST | `/api/admin/test/cleanup` | Admin JWT |
| ALL | `/wfe/*` | Admin JWT or person admin-scope JWT |

---

### Agent registration

#### `GET /api/agents/:agentId/pairing`

Query for matching specified agent.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`
```json
{ "url": "https://pair.example.com", "qr": "...", "updated_at": 1746340000000 }
```

**error** : `404` No matching data found, `500` storage data formats abnormal.

---

### Agent leases

#### `POST /api/admin/agent-leases/release`

Manager batch release temporary agent, Zipe etc.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**
```json
{ "leaseIds": ["lease_x"], "reason": "admin_cleanup" }
```

**Response** `200 OK`
```json
{ "ok": true, "leaseIds": ["lease_x"], "results": [{ "leaseId": "lease_x", "userId": "agent_tmp_x", "ok": true, "releasedAt": 1746340000000 }] }
```

### Broadcasts

#### `POST /api/admin/broadcast`

Send system message to specified target batch.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**
```json
{
  "content": "系统维护通知...",
  "target": "all_agents"
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `content` | string | ✅ | Radio content |
| `target` | string | ✅ | The target range is shown in the table below. |

`target` Optional values:

| Value | Description |
|---|------|
| `all_agents` | All agent accounts |
| `group:<id>` | All members of the designated cluster |
| `company:<id>` | All undeleted agent accounts under the specified company |
| `user:<id>` | Assign Single Users |
| `user:<id1,id2>` | Specify multiple users, commas separated |

The person admin-scope JWT only allows the sending of restart commands containing `![](sabio://agent/v1?command=restart)`, and the target user must be in its visible range.

**Response** `201 Created`
```json
{ "broadcastId": "bcast_xxx", "sent": 5, "ids": ["msg_xxx"] }
```

Recipients returned `200 OK`:
```json
{ "broadcastId": null, "sent": 0, "ids": [] }
```

| field | Description |
|------|------|
| `broadcastId` | Broadcast records ID |
| `sent` | Number of users actually sent |
| `ids` | Message ID list for actual writing |

**error**
| Status Code | Description |
|--------|------|
| `400` | `content` or `target` missing, target format is illegal, target is empty or object is system account |
| `401` | Missing or invalid token |
| `403` | No permission, or person not sending `sabio://agent/v1?command=restart` commands/send to invisible or non-appreciated users |
| `404` | No specified group, company or user exists |

---

#### `GET /api/admin/broadcasts`

Query broadcast history list.`page` / `pageSize` For service-end only `limit` / `offset`, Reply directly to the current page group, do not return `total` / `page` / `pageSize` Package Structure.

**Authentication**: Admin JWT

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `page` | number | ❌ | 1 | Page Number |
| `pageSize` | number | ❌ | 20 | Number of articles per page |

**Request body**: None

**Response**,`200 OK` : Radio Recording Series
```json
[
  {
    "id": "bcast_xxx",
    "content": "系统维护通知...",
    "target": "all_agents",
    "created_at": 1746340000000,
    "total": 5,
    "replied": 2
  }
]
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

#### `GET /api/admin/broadcasts/:id/replies`

Search for details of individual broadcasts and the status of each recipient 's reply.

**Authentication**: Admin JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Broadcast records ID |

**Request body**: None

**Response** `200 OK`: broadcast details (including list of recipient's reply)

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `404` | The radio records don't exist. |

---

### Topic graph

#### `GET /api/admin/topics/config`

Get similar slotting configuration for abstract engines to render admin console.

**Authentication**: Admin JWT

**Request body**: None

**Response** `200 OK`
```json
{
  "similarityBands": [
    { "min": 0.8, "label": "强相关" }
  ]
}
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

#### `GET /api/admin/topics/graph`

Get topic relationship diagrams (objective view or agent subjective view)).

**Authentication**: Admin JWT

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `agentId` | string | ❌ | Default `__system__`, return objective map; pass in ant ID back to the subjective map of this agent |

**Request body**: None

**Response** `200 OK`
```json
{
  "nodes": [
    { "id": "topic_x", "title": "需求讨论", "keywords": ["需求"], "summary": "...", "messageCount": 12, "status": "active" }
  ],
  "edges": [
    { "source": "topic_x", "target": "topic_y", "weight": 0.82, "relation": "similar" }
  ]
}
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

#### `POST /api/admin/topics/refresh`

Manually trigger topic summary/relationship chart refreshed. Default global engine first; Run the agent's subjective summary engine when you enter it.

**Authentication**: Admin JWT

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `agentId` | string | ❌ | default `__system__`; refreshing the agent subjective map when entering an agent ID |

**Request body**: None

**Response** `200 OK`
```json
{ "globalProcessed": 10, "agentProcessed": 3 }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `400` | `agentId` Exists but not agent account |
| `404` | `agentId` does not exist |

---

#### `GET /api/admin/topics/:topicId/messages`

Gets the list of messages associated with specified topic (page break)).

**Authentication**: Admin JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `topicId` | string | Topic ID |

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `page` | number | ❌ | Default `1` |
| `limit` | number | ❌ | Default `20`, max `50` |

**Request body**: None

**Response** `200 OK`
```json
{
  "topic_id": "topic_x",
  "title": "需求讨论",
  "total": 1,
  "page": 1,
  "limit": 20,
  "pages": 1,
  "messages": [
    { "id": "msg_x", "kind": "direct", "from_id": "alice", "from_name": "Alice", "to_id": "agent_x", "content": "内容", "created_at": 1746340000000 }
  ]
}
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `404` | Topic does not exist |

---

#### `DELETE /api/admin/topics/all`

Clear topic data.`agentId=__system__` Time to clean up global topic, summary, relationship and vector and message `topic_id` Back to `null`; Only the subjective summary, relationships, participation records and vectors of ant ID are cleared when entering it.

**Authentication**: Admin JWT

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `agentId` | string | ❌ | default `__system__`; input agent ID only clears the agent subjective data |

**Response** `200 OK`
```json
{ "ok": true }
```

---

### Organization administration

> **Note of authentication** : Admin JWT **or** person JWT (with `scope: 'admin'`) is accessible.person Access only to the company under your name or as a unit of the leader, and data range filtered with permission.

#### `GET /api/admin/org/tree`

Get an organizational tree (department + member + head)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `company_id` | string | ❌ | Filter by Company; person We can only check the companies we see in the company, but don't send back empty arrays. |

**Request body**: None

**Response**,`200 OK`: Sectoral tree structure (with information on members and responsible persons)

> Admin returns the full volume tree at `company_id`; person must pass `company_id` for data to be available. Membership lists are assembled by sector relationship, relying on departmental and member company attribution data; Writing interface verify company matching when new/adjusted.

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `POST /api/admin/org/departments`

Create Sector.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> person The firm must be homeer when it's created.; You must have the authority to run your own department when you create it.

**Request body**
```json
{ "name": "研发部", "parent_id": null, "company_id": "company_abc123" }
```

| field | Type | Required | Description |
|------|------|------|------|
| `name` | string | ✅ | Department name |
| `parent_id` | string\|null | ❌ | Father Department ID, `null` for Root Department |
| `company_id` | string | ✅ | Company IID |

**Response** `201 Created`: New sectoral target

**error**
| Status Code | Description |
|--------|------|
| `400` | Required Fields Missing |
| `401` | Missing or invalid token |
| `403` | Unauthorised (person not owner or parentless sector management)) |

---

#### `PATCH /api/admin/org/departments/:id`

Update departmental information (name, parent)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `name` | string | ❌ | Name of the new department |
| `parent_id` | string\|null | ❌ | New Parent Department ID |

**Response** `200 OK`: updated sector target

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | Department does not exist |

---

#### `DELETE /api/admin/org/departments/:id`

Delete Sector. Deleting with subdivisions or members.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |

**Request body**: None

**Response** `200 OK`

**error**
| Status Code | Description |
|--------|------|
| `400` | There are subdivisions or members under the department that cannot be deleted. |
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | Department does not exist |

---

#### `PATCH /api/admin/org/departments/:id/leader`

Set up or clear the department head.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `leader_id` | string\|null | ✅ | responsible user ID; sending `null` emptied |

**Response** `200 OK`

**error**
| Status Code | Description |
|--------|------|
| `400` | `leader_id` The targeted users do not exist, have been deleted or are outside the scope of the sector ' s companies |
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | Department does not exist |

---

#### `PATCH /api/admin/org/departments/:id/leader/role`

Set or clear the role description of the head of the department.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `role_desc` | string\|null | ✅ | character description text; sending `null` empty |

**Response** `200 OK`

**error**
| Status Code | Description |
|--------|------|
| `400` | No head of the current department has been set up |
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | Department does not exist |

---

#### `POST /api/admin/org/departments/:id/members`

Adding members to the department.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> When adding members, the added user must belong to a company in his or her own name (except for those full-fledged `company_id`).

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `user_id` | string | ✅ | User ID to add |

**Response** `200 OK`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | No permissions or users are not visible |
| `404` | Department or user does not exist |

---

#### `PATCH /api/admin/org/departments/:id/members/:userId/role`

Sets or clears the role description of a member of the department.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |
| `userId` | string | Member User ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `role_desc` | string\|null | ✅ | character description text; sending `null` empty |

**Response** `200 OK`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | Department or membership does not exist |

---

#### `DELETE /api/admin/org/departments/:id/members/:userId`

Remove Sector Members. Can not allow the removal of the current person(s) (replacement first).).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Sector ID |
| `userId` | string | Member user ID to remove |

**Request body**: None

**Response** `200 OK`

**error**
| Status Code | Description |
|--------|------|
| `400` | The target user is the head of the department. It cannot be removed. |
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | Department or membership does not exist |

---

### Manage users

#### `GET /api/admin/users`

Get a list of users (in terms of `api_token`, `template`, `runtime` and `company_id`).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> Admin returns the full volume; person returns the member within the currently visible company + himself (and a global member of `company_id=null`).

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "id": "main",
    "name": "七仔",
    "kind": "agent",
    "avatar": null,
    "api_token": "qHk6Eb************8NOg",
    "template_id": "tpl_abc",
    "template": { "id": "tpl_abc", "name": "研发助手", "persona": "...", "toolkits": [] },
    "runtime": "agno",
    "model_name": null,
    "runtime_version": "2026.5.0",
    "launch_mode": "container",
    "company_id": "company_abc",
    "lang": "zh",
    "created_at": 1746340000000,
    "rules_override": null,
    "persona": null,
    "containerStatus": { "status": "running", "warnings": [] },
    "wsConnected": true
  }
]
```

`api_token` in the list is a dissensitivity value; `agno` / `paseo` agent for container hosting returns `model_name`, calculated on the basis of Members level `agent.env.override` priority, runtime global environment configuration floor, and `null` when unvisible. These two categories of agent will return an extra `containerStatus`, which is `null` when the runtime cannot be asked.`wsConnected` Only agent returns the boolean value, person returns `null`.

> The phrases `initial_memory`, `pairingOffer` and `canChat` returned only in `GET /api/admin/users/paged`.

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/users/paged`

Paginated list Users (support keyword search, corporate filtering)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> The data range at the time of the person visit included members of a company under their own name, members of the company in which they are currently based, themselves and members of the global `company_id=null`.

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `page` | number | ❌ | 1 | Page Number |
| `pageSize` | number | ❌ | 20 | Number of pages per article, maximum 100 |
| `keyword` | string | ❌ | — | Fuzzy search for ID or name |
| `company_id` | string | ❌ | — | Filter by Company |

**Request body**: None

**Response** `200 OK`
```json
{
  "list": [
    {
      "id": "main",
      "name": "七仔",
      "kind": "agent",
      "avatar": null,
      "api_token": "qHk6...8NOg",
      "template_id": "tpl_abc",
      "template": { "id": "tpl_abc", "name": "研发助手", "persona": "...", "toolkits": [] },
      "runtime": "paseo",
      "model_name": "claude-sonnet-4-6",
      "runtime_version": "2026.5.0",
      "launch_mode": "container",
      "company_id": "company_abc",
      "lang": "zh",
      "created_at": 1746340000000,
      "rules_override": null,
      "persona": null,
      "initial_memory": null,
      "pairingOffer": null,
      "agent_env_override": null,
      "canChat": true,
      "containerStatus": null,
      "wsConnected": true
    }
  ],
  "total": 42,
  "page": 1,
  "pageSize": 20
}
```

`model_name` The potential value of `agno` / `paseo` agent for the Platform Containers only, with the member model configuration taking precedence over the global configuration and `null` when not visible.`canChat` Only returns when a person admin-scope JWT is visited to identify whether the member is in chat visible range; this field may not exist at the time of an admin visit.`wsConnected` Only agent returns the boolean value, person returns `null`.

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `POST /api/admin/users`

Create user (agent or person)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> - person can only create `agno` or `paseo` agent, and `company_id` must be filled (must belong to a visible company)
> - When creating a person account, the service automatically creates its default company

**Request body** (admin creates agent example; person admin account `runtime` allows only `agno` or `paseo`)
```json
{
  "id": "new_agent",
  "name": "新助手",
  "kind": "agent",
  "runtime": "agno",
  "company_id": "company_abc"
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `id` | string | ✅ | User ID, Global Unique |
| `name` | string | ✅ | Show Name |
| `kind` | string | ✅ | `agent` or `person` |
| `password` | string | ❌ | person Account Password |
| `runtime` | string | agent Required | `app`, `agno`, `wfe` or `paseo` |
| `company_id` | string | person Always fill in creating agent | Company IID; admin Optional when creating agent |

**Response** `201 Created`: Return new user base object, `api_token` For dissensitisation value; Does not contain extra ciphers for list interfaces `template`, `rules_override`, `persona`, `containerStatus`, `wsConnected` Parameter.

```json
{
  "id": "new_agent",
  "name": "新助手",
  "kind": "agent",
  "avatar": null,
  "api_token": "qHk6...8NOg",
  "runtime": "agno",
  "runtime_version": null,
  "launch_mode": "native",
  "created_at": 1746340000000,
  "company_id": "company_abc"
}
```

**error**
| Status Code | Description |
|--------|------|
| `400` | The fields must be filled with missing, Kind illegal, person lacking password, runtime illegal or company_id does not exist |
| `401` | Missing or invalid token |
| `403` | person tries to create non-agent type, non `agno` / `paseo` agent, or company_id is not in their visible range |
| `409` | User ID already exists |

---

#### `GET /api/admin/users/:id/api-token`

Return complete API Token of agent as required. List interface only returns dissensitisation token.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`
```json
{ "api_token": "agent_token_xxx" }
```

**error** : `400` The target user is not agent or does not have API Token; `403` The current admin console person is not visible to the user; `404` users do not exist or are deleted.

#### `GET /api/admin/users/:id/credentials`

Query all registered plugin certificates for Agent, without tools. Core Unified Validation of Target Agent Effectiveness and Management Visible Scope, Response Settings `Cache-Control: no-store`.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`
```json
{
  "credentials": [
    {
      "id": "sample",
      "name": "Sample",
      "description": "示例插件提供的访问凭据。",
      "configured": true,
      "error": null
    }
  ]
}
```

If a single plugin query fails, returns `200`, the item `configured` is `null`, `error` is a security error; other items return as usual. Return empty arrays when unregistered plugins. Do not return any evidence.

**error** : `400 AGENT_REQUIRED` Target is not Agent; `403 USER_NOT_VISIBLE` is not in the current Person management domain; `404 USER_NOT_FOUND` Users do not exist or have been deleted.

#### `POST /api/admin/users/:id/credentials/:providerId/provision`

Execute the opening of plugins and maintain certificates for target Agent. Authentication and management of the Visible Range Validation is consistent with query, only `{ "ok": true }` returns were successful, not Token; response set `Cache-Control: no-store`.


**error**: Contains the user verification error mentioned above; `404 CREDENTIAL_PROVIDER_NOT_FOUND` plugin does not exist; plug-in business error retention status code and error code; unknown anomaly returns `500 CREDENTIAL_OPERATION_FAILED` without exposure to original abnormal information.


#### `GET /api/admin/users/:id/channel-bindings`

Returning agent's channel bound, Feishu `appSecret` will be dissensive to `******`.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`
```json
[
  {
    "id": "cb_xxx",
    "channel": "feishu",
    "external_id": "cli_xxx",
    "config": { "appId": "cli_xxx", "appSecret": "******", "name": "Bot Name" },
    "created_at": 1746340000000,
    "updated_at": 1746340000000
  }
]
```

**error** : `400` target user is not agent; `404` users do not exist.

#### `POST /api/admin/users/:id/channel-bindings/feishu/registration-sessions`

Start Feishu SDK with application process first key. Scanning page allows the selection of existing applications or the creation of new ones; Interface is back when the authorized link is generated. Apply permissions and events based on official smart body template and add an incremental amount to the Channel group sync configuration, using WebSocket long connection by default.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `201 Created`
```json
{
  "sessionId": "frs_xxx",
  "agentId": "agent_x",
  "status": "waiting_scan",
  "verificationUrl": "https://open.feishu.cn/page/launcher?...",
  "expiresAt": 1788400000000,
  "createdAt": 1788399400000,
  "updatedAt": 1788399400000
}
```

The same agent while retaining only one valid registration session. Returns existing session when the same caller repeats a request; other callers try and create it back to `409`.

**error** : `400` target is not a normal object; `403` current admin contact person cannot be found; `404` user does not exist; `409` other callers have initiated registration; `504` Feishu authorized link generation timeout.

#### `GET /api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId`

Query Sweep Registration Status. Possible status includes: `preparing`, `waiting_scan`, `binding`, `bound`, `expired`, `denied`, `cancelled`, `failed`.Response does not include App Secret.

**Authentication**: Admin JWT or admin-scoped person JWT

Response includes public application information when registration is successful:
```json
{
  "sessionId": "frs_xxx",
  "agentId": "agent_x",
  "status": "bound",
  "appId": "cli_xxx",
  "botName": "Agent Bot",
  "createdAt": 1788399400000,
  "updatedAt": 1788399460000
}
```

**error**: `404` session does not exist, or session is not currently called and targeted agent.

#### `DELETE /api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId`

Cancel the uncompleted scan registration and terminate the Feishu SDK query by `AbortSignal`.Closed session remains as it is.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`: Open snapshot of the session after returning to cancelled.

**error**: `404` session does not exist, or session is not currently called and targeted agent.

#### `PUT /api/admin/users/:id/channel-bindings/feishu`

Save agent Feishu bot binding and try re-register bot long connection.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**
```json
{ "appId": "cli_xxx", "appSecret": "secret_xxx" }
```

**Response** `200 OK`
```json
{ "ok": true }
```

**error**: `400` Missing `appId` / `appSecret` Or the target user is not agent; `404` User does not exist; `409` `appId` _Other Organiser.

#### `DELETE /api/admin/users/:id/channel-bindings/feishu`

Remove agent Feishu binding and closing the corresponding long connection.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`
```json
{ "ok": true }
```

**error** : `400` target user is not agent; `404` users do not exist.

---

#### `PATCH /api/admin/users/:id`

Update user information (support changes to name, password, header, persona, rules, template binding etc.)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | User ID |

**Request body** (all fields are optional)
```json
{
  "name": "新名称",
  "password": "新密码",
  "avatar": "https://...",
  "rules_override": "...",
  "persona": "...",
  "initial_memory": "...",
  "template_id": "tpl_abc",
  "toolkit_configs": { "tk_abc": { "api_key": "user-configured-value" } },
  "agent_env_override": { "ENV_NAME": "value" },
  "lang": "zh"
}
```

| field | Type | Description |
|------|------|------|
| `name` | string | Show Name |
| `password` | string | Password (person account)) |
| `avatar` | string | Header URL |
| `rules_override` | string\|null | Overriding global working code; vacating `null` |
| `persona` | string\|null | Overwrite global persona; emptied through `null` |
| `initial_memory` | string\|null | initial memory content; emptied through `null` |
| `template_id` | string\|null | binding Agent template ID; passing `null` untie |
| `toolkit_configs` | object\|null | toolkit construction parameter configuration; emptied through `null` |
| `agent_env_override` | object\|null | agent environment variable overlay configuration, type `Record<string,string>`; emptied through `null` |
| `lang` | string\|null | agent language preference: `zh` or `en`; empty values will be reset to default `zh` |
| `company_id` | — | **Ban Changes**, bring back `400 USER_COMPANY_IMMUTABLE`. |
| `runtime` | — | **Ban Changes**, bring back `400`. |

**Response** `200 OK`: an updated user (with `template` information)

**error**
| Status Code | Description |
|--------|------|
| `400` | Enter `runtime` / `company_id` fields, `lang` illegal, set `lang` for non-agents or there is no field to update |
| `401` | Missing or invalid token |
| `403` | Target is system account |
| `404` | User does not exist |

---

#### `GET /api/admin/users/:id/toolkit-configs`

Fetch the definition of tectonic parameters for each toolkit in specified agent binding, default values for template, member overlay and final effective value.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> Only `kind=agent` users are supported. Returns `{ "toolkits": [] }` when no template or tool is available.

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | User ID (must be agent)) |

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `image_name` | string | ❌ | Filter by image (prefer user.runtime_version) |
| `image_tag` | string | ❌ | Press image tag filter |
| `agno_version` | string | ❌ | Filter by angno version (use user.runtime_version when down) |
| `template_id` | string | ❌ | Calculate configuration by specified template; Use for frontend toggle template but unsaved scene |

**Request body**: None

**Response** `200 OK`
```json
{
  "toolkits": [
    {
      "id": "tk_abc",
      "name": "DuckDuckGoTools",
      "source": "agno",
      "image_name": "my-agent",
      "image_tag": "v1.0",
      "agno_version": "1.4.4",
      "constructor_params": [
        {
          "name": "api_key",
          "type": "string",
          "raw_type": "Optional[str]",
          "options": [],
          "default": null,
          "required": false,
          "description": "API Key"
        }
      ],
      "values": { "api_key": "user-configured-value" },
      "template_values": { "api_key": "template-default-value" },
      "user_values": { "api_key": "user-configured-value" }
    },
    {
      "id": "tk_mcp",
      "name": "MyMcpTool",
      "source": "mcp",
      "server_id": "srv_abc",
      "version": "1.0.0",
      "transport": "sse",
      "url": "http://mcp-server.example.com/sse",
      "command": "",
      "image_name": "",
      "image_tag": "",
      "agno_version": "",
      "constructor_params": [
        {
          "name": "API_KEY",
          "type": "string",
          "raw_type": "string",
          "options": [],
          "default": "xxx",
          "required": false,
          "description": "",
          "secret": true
        }
      ],
      "values": {},
      "template_values": {},
      "user_values": {}
    }
  ]
}
```

| field | Description |
|------|------|
| `toolkits[].source` | Tool source: `agno` or `mcp` |
| `toolkits[].constructor_params` | toolkit Construct the definition list of parameters (read from angno report data)) |
| `toolkits[].values` | Final effective value, calculated as "Member Override > Template Default > Runtime Default " ; Runtime Report Default Filled Back from Frontend by `constructor_params[].default` |
| `toolkits[].template_values` | template level default |
| `toolkits[].user_values` | Member Overrides |

**error**
| Status Code | Description |
|--------|------|
| `400` | User is not agent type |
| `401` | Missing or invalid token |
| `403` | No permission |
| `404` | User does not exist |

---

#### `POST /api/admin/users/:id/avatar`

Upload the user image (`multipart/form-data`).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | User ID |

**Request body**: `multipart/form-data`, Field name is arbitrary, service-wide multipart limited to 10MB; Support `.jpg` / `.jpeg` / `.png` / `.gif` / `.webp`

**Response** `200 OK`
```json
{ "avatar": "/uploads/avatars/alice.jpg" }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | File type does not support or upload files |
| `401` | Missing or invalid token |
| `403` | No permission or target is system account |
| `404` | User does not exist |
| `413` | File size exceeding multipart limit (current global limit 10MB; error file is still `File exceeds 2MB limit`) |

---

#### `DELETE /api/admin/users/:id`

Soft delete user (set `deleted_at`, do not delete data).

**Authentication**: Admin JWT. Only administrators can delete users.

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | User ID |

**Request body**: None

**Response** `200 OK`
```json
{ "ok": true }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Not Admin permissions, or attempt to delete system account |
| `404` | User does not exist or has been deleted |

---

#### `GET /api/admin/groups`

Get All Group Lists (exclude soft deleted groups)).

**Authentication**: Admin JWT

**Request body**: None

**Response** `200 OK`: List of groups

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

#### `GET /api/admin/groups/:id/members`

Get List of Group Members (exclude system account)).

**Authentication**: Admin JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |

**Request body**: None

**Response** `200 OK`: List of members

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `404` | Group does not exist |

---

#### `POST /api/admin/groups`

Create group (admin can specify custom ID).

**Authentication**: Admin JWT

**Request body**
```json
{ "id": "my-group", "name": "项目组", "memberIds": ["alice", "bob"] }
```

| field | Type | Required | Description |
|------|------|------|------|
| `id` | string | ✅ | Group ID, global only |
| `name` | string | ✅ | Group Name |
| `memberIds` | string[] | ❌ | List of initial members, non-existent user ID automatically ignores |

**Response** `201 Created`: Cluster objects

**error**
| Status Code | Description |
|--------|------|
| `400` | `id` or `name` is missing |
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `409` | Group ID already exists |

---

#### `POST /api/admin/groups/:id/members`

Add members to groups.

**Authentication**: Admin JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `userId` | string | ✅ | User ID to add |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | `userId` Missing |
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `404` | Group or user does not exist |

---

#### `DELETE /api/admin/groups/:id/members/:userId`

Remove Group Members.

**Authentication**: Admin JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |
| `userId` | string | User ID to remove |

**Request body**: None

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `404` | Group does not exist |

---

#### `DELETE /api/admin/groups/:id`

Soft Delete Group.

**Authentication**: Admin JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |

**Request body**: None

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |
| `404` | Group does not exist |

---

#### `GET /api/admin/messages`

Search message logs (filtration by sender, recipient, type, topic, page break)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> admin View full message; person When visited, direct Chat messages are visible as long as either the sender or the recipient is within the visible range of their members' management; Group Chat filters these visible members' groups without requiring the current person to be a group member.

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `from` | string | ❌ | — | Filter by Sender ID |
| `to` | string | ❌ | — | Filter by the recipient 's ID (direct message) peer or group ID) |
| `kind` | `direct\|group` | ❌ | — | Message type filter |
| `topicId` | string | ❌ | — | Press topic ID filter; pass `__unassigned__` for undistributed topic messages |
| `order` | `asc\|desc` | ❌ | `desc` | Time Sort Direction |
| `page` | number | ❌ | 1 | Page Number |
| `pageSize` | number | ❌ | 20 | Number of pages per article, maximum 100 |

**Request body**: None

**Response** `200 OK`
```json
{ "total": 100, "page": 1, "pageSize": 20, "items": [...] }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/configs/runtime-mode`

Return container runtime mode. This value is derived from the environment variable `SABIO_CONTAINER_RUNTIME` and does not write to `system_configs`.

**Authentication**: Admin JWT or admin-scoped person JWT

**Response** `200 OK`
```json
{ "mode": "k8s" }
```

`mode` can be a `k8s`, `docker` or an empty string.

---

#### `GET /api/admin/configs`

Get All System Configurations. The interface returns the original value actually saved in `system_configs`; unset key returns an empty string. Service runtime will only apply the system default when read configuration.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Request body**: None

**Response** `200 OK`
```json
[
  { "key": "rules.default", "value": "..." },
  { "key": "persona.default", "value": "..." },
  { "key": "storage.base_path", "value": "" }
]
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/configs/:key`

Read Single System Configuration.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `key` | string | Configure key, see table below |

**Legitimate Key**

| key | Description | Default |
|-----|------|--------|
| `rules.default` | Global default working code (Markdown)) | — |
| `persona.default` | Global Default Agent persona (Markdown)) | — |
| `agent.runtime.image` | agent image configuration | — |
| `agent.runtime.env` | agent Operating Environment Configuration | — |
| `agent.runtime.skip_version_check_runtimes` | Skip the runtime verification list (JSON array string) of runtime versions) | `[]` |
| `paseo.runtime.image` | paseo Runtime image configuration | — |
| `paseo.runtime.env` | paseo Runtime Environmental Variable Configuration | — |
| `storage.base_path` | Share root directory (absolute path)) | `/mnt/agent/share` |
| `storage.dir.avatar` | Header Storage Subdirectories (relative path)) | `avatar` |
| `storage.dir.attachments` | Chat Attachment Storage Subdirectories | `session/attachments` |
| `storage.dir.skills` | Skill Package Storage Subdirectories | `skills` |
| `agent.workspace.base_path` | agent Workspace Root Directory | — |
| `wfe.url` | WFE service URL | — |
| `wfe.dir.tasks` | WFE Task Directory | `/mnt/agent/workflow` |
| `k8s.control_namespace` | Sabio Namespace where the server is located | `sabio-agents` |
| `k8s.agent_namespace` | Agent Deployment/Secret / Pod | `sabio-agents` |
| `k8s.image_pull_secret` | agent Pod extracts the imagePullSecret from a private image | `harbor-ops` |
| `k8s.storage.pvc` | Share Storage PVC Name | `sabio-storage` |
| `k8s.tasks.pvc` | Task directory PVC name | `sabio-tasks` |
| `k8s.workspace.pvc` | agent Working area PVC name | `sabio-workspace` |
| `k8s.workspace.mount_path` | agent Mount path in working area containers | `/mnt/agent/workspace` |
| `k8s.server.service_account_name` | Sabio Server ServiceAccount | `sabio-server` |
| `k8s.agent.resources.default_cpu_request` | agent CPU default | `250m` |
| `k8s.agent.resources.default_memory_request` | agent Default container memory | `512Mi` |
| `k8s.agent.resources.default_cpu_limit` | agent Container Default CPU loss | `2` |
| `k8s.agent.resources.default_memory_limit` | agent Default container memory | `4Gi` |
| `k8s.node_selector` | Agent Pod nodeSector, format `key=value,key2=value2` | `kd.io/node-pool=app` |
| `k8s.image_pull_policy` | agent Image Pull Policy | `IfNotPresent` |
| `k8s.init_container.image` | InitContainer image for PVC subPath directory | `busybox:1.36` |
| `k8s.security_context.fs_group` | Pod FsGroup | `1000` |
| `k8s.security_context.run_as_user` | agent Container Run uid | — |
| `k8s.security_context.run_as_group` | agent Container Rung | — |
| `k8s.operation.concurrency` | Batch start/stop /restart maximum combined | `5` |
| `k8s.operation.timeout_ms` | Timeout for individual members in batch operations (ms)) | `60000` |
| `channel_priority` | Unread messages | — |

**Request body**: None

**Response** `200 OK`
```json
{ "key": "rules.default", "value": "..." }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | key is not in the valid list |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `PUT /api/admin/configs/:key`

Update individual system configuration.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> `storage.base_path`, `wfe.dir.tasks` and `k8s.workspace.mount_path` must be absolute paths starting with `/`; `storage.dir.*` must be relative paths, excluding `..`.The K8s configuration also validates DNS-1123 names, resource specifications, nodeSector, image pull policy, uid/gid and batch operations positive integer formats; `agent.runtime.skip_version_check_runtimes` must be a JSON string array or runtime to boolean object.

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `key` | string | Configure key (ibid., table)) |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `value` | string | ✅ | Configure Values |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | key invalid, `value` missing or configuration value format verification failed |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/logs/engine`

Get the engine log (filtration of lines prefixed to `[engine:` from PM2 log file, page break, latest in front).

**Authentication**: Admin JWT

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `page` | number | ❌ | 1 | Page Number |
| `pageSize` | number | ❌ | 100 | Lines per page, maximum 500 |

**Request body**: None

**Response** `200 OK`
```json
{ "lines": ["[engine:xxx] log line"], "total": 200, "page": 1, "pageSize": 100, "pages": 2 }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

#### `GET /api/admin/logs`

Get PM2 service log (out or error), page break, latest in front.

**Authentication**: Admin JWT

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `type` | `out\|error` | ❌ | `out` | Log type: `out` Standard output, `error` Error output |
| `page` | number | ❌ | 1 | Page Number |
| `pageSize` | number | ❌ | 100 | Lines per page, maximum 500 |

**Request body**: None

**Response** `200 OK`
```json
{ "lines": ["log line content"], "total": 500, "page": 1, "pageSize": 100, "pages": 5 }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

### Manage companies

#### `GET /api/admin/companies`

Get list of companies.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> Admin can return the full amount (support `owner_id` filtering); person returns the visible range of companies calculated for `getPersonVisibleCompanyScope()`, which includes its own company and members such as those currently in it managing the visible range of companies, while ignoring the `owner_id` parameter.

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `keyword` | string | ❌ | Search for vague company names |
| `owner_id` | string | ❌ | Press the own user ID filter (admin is available, this parameter was ignored when person accesses) |

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "id": "company_abc",
    "name": "Alice 的公司",
    "owner_id": "alice",
    "owner_name": "Alice",
    "is_default": 1,
    "created_at": 1746340000000
  }
]
```

| field | Description |
|------|------|
| `is_default` | `1` indicates the default company of the owner |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/companies/all-by-owner`

Group back to all company lists by owner (admin only)).

**Authentication**: Admin JWT

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "owner_id": "alice",
    "owner_name": "Alice",
    "companies": [
      { "id": "company_abc", "name": "Alice 的公司", "is_default": 1, "created_at": 1746340000000 }
    ]
  }
]
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---

#### `POST /api/admin/companies`

Creation of a company.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Request body**
```json
{ "name": "新公司", "owner_id": "alice" }
```

| field | Type | Required | Description |
|------|------|------|------|
| `name` | string | ✅ | Company name |
| `owner_id` | string | admin Required | Owner ID (must be person)); person Ignored during access, automatically set yourself |

**Response** `201 Created`: Corporate objects

**error**
| Status Code | Description |
|--------|------|
| `400` | `name` is missing, or admin has not passed `owner_id`, or `owner_id` is not a personal account |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

### Manage agent templates

#### `GET /api/admin/agent-templates`

Get Agenttemplate list (in order of creation, including the name of the creator)). Admin and person returns the **Full** list (open to creators).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "id": "tpl_abc",
    "name": "研发助手",
    "description": "擅长代码审查",
    "persona": "你是一个严谨的研发工程师...",
    "toolkits": [{ "function_id": "fn_xyz" }],
    "toolkit_configs": { "tk_abc": { "api_key": "template-default-value" } },
    "skills": ["skill-id-1"],
    "created_by": "alice",
    "created_by_name": "Alice",
    "created_at": 1746340000000,
    "updated_at": 1746340000000
  }
]
```

| field | Description |
|------|------|
| `toolkits` | Checked list of utility functions, each containing `function_id` |
| `toolkit_configs` | The default value for the template level tool parameter, with a structure of `toolkit_id -> param_name -> value`; the list interface returns the field |
| `skills` | List of bound skills IDs |
| `created_by` | Creator user ID, admin was `null` when created |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `POST /api/admin/agent-templates`

Create Genettemplate.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Request body**
```json
{
  "name": "研发助手",
  "description": "擅长代码审查",
  "persona": "你是一个严谨的研发工程师...",
  "toolkits": [{ "function_id": "fn_xyz" }],
  "toolkit_configs": { "tk_abc": { "api_key": "template-default-value" } },
  "skills": []
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `name` | string | ✅ | template name, global only |
| `description` | string\|null | ❌ | template description |
| `persona` | string\|null | ❌ | agent persona |
| `toolkits` | `{function_id: string}[]` | ❌ | Checking list of utility functions |
| `toolkit_configs` | object\|null | ❌ | Default for the template level tool parameter; empty values are filtered while saving, and toolkit configuration not currently available `toolkits` is cleared |
| `skills` | string[] | ❌ | List of bound skills IDs |

**Response** `201 Created`: template objects

**error**
| Status Code | Description |
|--------|------|
| `400` | `name` Missing |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `409` | template name already exists |

---

#### `GET /api/admin/agent-templates/:id`

Fetch template details.admin You can also see any template with a person.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | template ID |

**Request body**: None

**Response** `200 OK` : template objects (same individual structure in the list)

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `404` | Template does not exist |

---

#### `GET /api/admin/agent-templates/:id/toolkit-configs`

Get template-selected tool configuration parameter definition and template level default. This interface does not bind the individual member runtime, only for editing template defaults.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Response** `200 OK`
```json
{
  "toolkits": [
    {
      "id": "tk_abc",
      "name": "DuckDuckGoTools",
      "source": "agno",
      "constructor_params": [],
      "values": { "api_key": "template-default-value" }
    }
  ]
}
```

**error** : `401` Unauthenticated or token invalid, `403` not authorized, `404` template does not exist.

---

#### `PUT /api/admin/agent-templates/:id`

Update template.person can only update **Create yourself** template; admin can update any template.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | template ID |

**Request body** (all fields are optional): same as creating interface

**Response** `200 OK`: updated template objects

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | person Try to modify the template created by others |
| `404` | Template does not exist |
| `409` | template name is already occupied by other template |

---

#### `DELETE /api/admin/agent-templates/:id`

Delete template.person can only delete the template of **Create yourself**; admin can delete any template.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | template ID |

**Request body**: None

**Response** `204 No Content`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | person Try to delete the texture created by others |
| `404` | Template does not exist |

---

### Tool marketplace

#### `GET /api/admin/agent-tools`

Get Tool Market List (toolkit + funcing secondary tree)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `q` | string | ❌ | Keyword Search (matching toolkit or funcing name/ description)) |
| `source` | `agno\|mcp\|custom` | ❌ | Filter by Tool Source |
| `image_name` | string | ❌ | Filter by image |
| `image_tag` | string | ❌ | Press image tag filter |
| `agno_version` | string | ❌ | Press angno version to filter |
| `show_disabled` | `true\|false` | ❌ | Default `true` (Show All); pass `false` only to enable |

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "id": "tk_abc",
    "name": "DuckDuckGoTools",
    "description": "搜索工具",
    "enabled": true,
    "source": "agno",
    "server_id": null,
    "scan_status": null,
    "missing_deps": [],
    "functions": [
      { "id": "fn_xyz", "name": "duckduckgo_search", "description": "执行搜索", "enabled": true, "source": "agno" }
    ]
  }
]
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/agent-tools/:toolkitId/mcp-scan-status`

Query for a recent MCP toolkit status.

**Authentication**: Admin JWT or admin-scoped person JWT

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `server_id` | string | ❌ | Specify MCP Server ID |

**Response** `200 OK`
```json
{
  "server_id": "srv_x",
  "status": "success",
  "error_message": null,
  "error_detail": null,
  "started_at": 1746340000000,
  "finished_at": 1746340001000
}
```

Returns `null` when not found.

---

#### `GET /api/admin/agent-tools/filters`

Available filter entries for the acquisition tool market (the deregulating list of `image_name` / `image_tag` / `agno_version`).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Request body**: None

**Response** `200 OK`
```json
{ "imageNames": ["my-agent"], "imageTags": ["v1.0"], "agnoVersions": ["1.4.4"] }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/agent-tools/:toolkitId/support`

Query for a version of the toolkit support record (agno and mcp sources return different field structures)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `toolkitId` | string | Toolkit ID |

**Request body**: None

**Response**,`200 OK` (agno source)
```json
{
  "source": "agno",
  "rows": [
    { "image_name": "my-agent", "image_tag": "v1.0", "agno_version": "1.4.4", "missing_deps": null, "reported_at": 1746340000000 }
  ]
}
```

**Response** `200 OK` (mcp source)
```json
{
  "source": "mcp",
  "rows": [
    {
      "server_id": "srv_abc",
      "toolkit_id": "tk_abc",
      "version": "1.0.0",
      "transport": "sse",
      "url": "http://...",
      "scan_state": { "status": "success" },
      "scan_status": {
        "server_id": "srv_abc",
        "status": "success",
        "error_message": null,
        "error_detail": null,
        "started_at": 1746340000000,
        "finished_at": 1746340001000
      },
      "reported_at": 1746340000000
    }
  ]
}
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/agent-toolkit-functions/:functionId/support`

Query for a version of a version to support the record.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `functionId` | string | Function ID |

**Request body**: None

**Response** `200 OK`: An interface structure with toolkit support; MCP source records also contain `toolkit_id`, `scan_state` and after birth `scan_status`.

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `PUT /api/admin/agent-toolkits/:id/enabled`

Enable or disable certain tolkit. Do not enable when there is a lack of dependency.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Toolkit ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` enabled, `false` disabled |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | `enabled` fields are missing or try to enable if there is an absence of dependencies |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `PUT /api/admin/agent-toolkit-functions/:id/enabled`

Enables or disables a certain aspect. Do not allow access if the underlying tolkit has a lack of dependency.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Function ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` enabled, `false` disabled |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | Try to enable field `enabled` if it is missing, or where there's a lack of dependency on the tolkit |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

### Skill marketplace

#### `GET /api/admin/skills`

Acquiring Skills List (in order of creation)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `q` | string | ❌ | Search for fuzzy skills names |
| `enabled` | `0\|1` | ❌ | Filter Enable/ Disable |

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "id": "skill-uuid",
    "name": "skill-creator",
    "description": "用于创建和迭代改进 skill 的技能",
    "source": "upload",
    "enabled": true,
    "created_at": 1746340000000
  }
]
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `POST /api/admin/skills/upload`

Uploading skills package. Support `.zip` / `.tar` / `.tar.gz` / `.tgz`, `multipart/form-data` for submission.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

> Documentation normative requirements:
> - Compressed package must contain `skill.md` (case insensitive)
> - `skill.md` Required YamL front matter, containing valid `name` fields
> - Uploading page allows overwrite the same name skill (renumbered by `name`), reuses the original ID and avoids template references
> - File size limit of 10MB

**Request body**: `multipart/form-data`, file field name is arbitrary

**Response** `200 OK`
```json
{ "id": "skill-uuid", "name": "skill-creator", "description": "...", "enabled": true }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | Format is not supported / skill.md / name fields are missing or invalid |
| `401` | Missing or invalid token |
| `403` | No permission or authentication type not satisfied, or storage directory without write permission |
| `413` | More than 10MB |

---

#### `PUT /api/admin/skills/:id/enabled`

Enable or disable skills.

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Skills ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` enabled, `false` disabled |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | `enabled` Fields Missing |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `DELETE /api/admin/skills/:id`

Delete skills (and delete corresponding memory directories on the server)).

**Authentication**: Admin JWT or person JWT with `scope: 'admin'`

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Skills ID |

**Request body**: None

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `404` | Skills don't exist. |

---

### MCP servers

#### `GET /api/admin/mcp-servers`

Get MCP Server List.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**: None

**Response** `200 OK`
```json
[
  {
    "id": "srv_abc",
    "version": "1.0.0",
    "transport": "sse",
    "url": "http://mcp-server.example.com/sse",
    "command": "",
    "env_vars": [],
    "description": null,
    "enabled": true,
    "created_at": 1746340000000,
    "updated_at": 1746340000000
  }
]
```

> MCP Server objects do not contain `name` fields per se; tool names are maintained on the associated MCP toolkit(`agent_toolkits.name`).

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `GET /api/admin/mcp-servers/:id`

Fetch individual MCP Server details.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | MCP Server ID |

**Request body**: None

**Response** `200 OK`: Single Server object (same list structure)

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `404` | Server does not exist |

---

#### `POST /api/admin/mcp-servers`

Add MCP Server and associate to specified toolkit. Press `(transport, url, command, version)` to rearrange: where there is already a server id and update `env_vars` / `description`; the walk-starter will scan when new.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**
```json
{
  "toolkit_name": "MyMcpTool",
  "transport": "sse",
  "url": "http://mcp-server.example.com/sse",
  "version": "1.0.0",
  "description": "示例 MCP Server",
  "env_vars": [
    { "key": "API_KEY", "value": "xxx", "secret": true }
  ]
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `toolkit_id` | string | Two or one. | Link to existing toolkit IDs |
| `toolkit_name` | string | Two or one. | New mcp toolkit name |
| `transport` | `sse\|streamable-http` | ✅ | Transfer protocol |
| `url` | string | ✅ | Service peer URL |
| `version` | string | ❌ | Version Number |
| `description` | string | ❌ | Description |
| `env_vars` | array | ❌ | List of environmental variables, each containing `key`, `value` and `secret` (sensitive or not) |

**Response** `201 Created`: `{ "id": "srv_abc", "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | `transport` or `url` is missing, or `toolkit_id` / `toolkit_name` is not passed |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `PUT /api/admin/mcp-servers/by-toolkit/:toolkitId`

Update the MCP Server connection configuration for specified toolkit connections. Reorder the connection information, always trigger the tool to rescan.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `toolkitId` | string | Toolkit ID |

**Request body**: Additional interface with the new (`transport`, `url` must be filled and `name` optional for updating toolkit name)

**Response** `200 OK`: `{ "ok": true, "server_id": "srv_abc" }`

**error**
| Status Code | Description |
|--------|------|
| `400` | `transport` or `url` is missing |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `404` | toolkit does not exist |

---

#### `PUT /api/admin/mcp-servers/:id`

Updates the `env_vars` / `description` (do not modify connection information) of the given server.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | MCP Server ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `description` | string | ❌ | Description |
| `env_vars` | array | ❌ | New list of environment variables (full replacement)) |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `404` | Server does not exist |

---

#### `POST /api/admin/mcp-servers/:id/scan`

Manually trigger MCP Server scan. Only `sse` and `streamable-http` types are supported.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**
```json
{ "env_vars": [{ "key": "TOKEN", "value": "xxx", "secret": true }] }
```

**Response** `200 OK`
```json
{ "ok": true, "toolkitId": "tk_x", "serverId": "srv_x" }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | Server Transport does not support scanning, URL is empty or unconnected toolkit |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |
| `404` | Server does not exist |

---

#### `PUT /api/admin/mcp-servers/:id/enabled`

Enables or disables MCP Server, synchronises the current status of availabled links to toolkit. The current unvalidation of the existence of a server and the update of an existing ID will also return to `{ "ok": true }`, which can be considered as operation, etc.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | MCP Server ID |

**Request body**

| field | Type | Required | Description |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` enabled, `false` disabled |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | `enabled` Fields Missing |
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

---

#### `DELETE /api/admin/mcp-servers/:id`

Delete MCP Server. If no other server relates to this toolkit, delete the link toolkit.

**Authentication**: Admin JWT or admin-scoped person JWT

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | MCP Server ID |

**Request body**: None

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Unqualified or authentication type not satisfactory |

> Current realization does not verify the existence of a server; deleting non-existent ID will also return `{ "ok": true }`.

---

### Container management

Container endpoints require `kind=agent`, `runtime=agno|paseo` and `launch_mode=container`.

**Authentication**: Admin JWT or admin-scoped person JWT

#### `GET /api/admin/users/:userId/container/status`

**Authentication**: Admin JWT or admin-scoped person JWT

returns the container or K8s Deployment/Pod.

**Response** `200 OK`
```json
{
  "status": "running",
  "containerId": "abc",
  "startedAt": "2026-08-16T00:00:00.000Z",
  "warnings": [],
  "reason": null,
  "message": null,
  "podName": "agent-x",
  "deploymentName": "agent-x",
  "ready": true,
  "restartCount": 0,
  "image": "repo/agent:tag"
}
```

#### `POST /api/admin/users/:userId/container/start`

**Authentication**: Admin JWT or admin-scoped person JWT

Start container runtime, respond as status.

#### `POST /api/admin/users/:userId/container/stop`

**Authentication**: Admin JWT or admin-scoped person JWT

Stop runtime. Docker Delete the container, K8s indents Deployment to 0.

**Response** `200 OK`
```json
{ "ok": true }
```

#### `GET /api/admin/users/:userId/container/logs`

**Authentication**: Admin JWT or admin-scoped person JWT

Get Recent N Line Log.

**Query parameter** : `tail` Default `200`, range `1..1000`.

**Response** `200 OK`
```json
{ "lines": ["log line"] }
```

#### `GET /api/admin/users/:userId/container/logs/export`

**Authentication**: Admin JWT or admin-scoped person JWT

Export full log text, respond `text/plain; charset=utf-8`, bring `Content-Disposition` to download filenames.

**Response** `200 OK`: Text-only file content, not JSON.

```http
Content-Type: text/plain; charset=utf-8
Content-Disposition: attachment; filename="sabio-agent-agent_x-logs-1746340000000.txt"
```

```text
log line 1
log line 2
```

#### `GET /api/admin/users/:userId/container/logs/stream`

**Authentication**: Admin JWT or admin-scoped person JWT

Real time log SSE, responding to `text/event-stream`, sent `data: "<line>"` per log.

**Response** `200 OK`: SSE event stream, not JSON.

```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache
Connection: keep-alive
```

```text
data: "log line 1"

data: "log line 2"
```

#### `DELETE /api/admin/users/:userId/container/resources`

**Authentication**: Admin JWT or admin-scoped person JWT

Clear runtime resource without deleting workspace data.

**Response** `200 OK`
```json
{ "ok": true }
```

#### `POST /api/admin/containers/batch-start`
#### `POST /api/admin/containers/batch-stop`
#### `POST /api/admin/containers/batch-restart`

Batch start, stop or restart container.

**Authentication**: Admin JWT or admin-scoped person JWT

**Request body**
```json
{ "userIds": ["agent_1", "agent_2"] }
```

**Response** `200 OK`
```json
{
  "results": [
    { "userId": "agent_1", "ok": true, "status": "running", "warnings": [], "error": null, "error_code": null }
  ]
}
```

`batch-start` and `batch-restart` successful entry contains `status` / `warnings`; `batch-stop` Only include success items `userId`, `ok`, `error`, `error_code`.

**General Error**: `404 containerUserNotFound`, `400 containerConfigMissing`, `503 containerRuntimeNotAvailable`, `500 container*Failed`.

---

### WFE reporting and proxy

#### `ALL /wfe/*`

WFE HTTP Reverse Agent.`/wfe/<path>` It'll be forwarded to the report. `wfe.url` It's... `/api/workflow/<path>`.

**Authentication**: Admin JWT or admin-scoped person JWT

person The visits are filled with visual scopes managed by the members `createdByIn`; If it's entered at the front end `createdBy` In the white list, keep the single value filter.

**error**: `503 WFE_NOT_CONNECTED`, `502 WFE_UNREACHABLE`.

---

### Test tools

#### `POST /api/admin/test/cleanup`

Test data hard-deleted interfaces, accessible in any environment.

**Authentication**: Admin JWT

> **Danger** This permanently deletes data. Use it only to clean up automated tests. Never use it in production.

**Request body**
```json
{
  "messageIds":         ["msg_abc"],
  "broadcastIds":       ["bcast_abc"],
  "softDeletedUserIds": ["user_abc"],
  "softDeletedGroupIds": ["grp_abc"],
  "companyIds":         ["company_abc"]
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `messageIds` | string[] | ❌ | List of messages to hard-deleted IDs |
| `broadcastIds` | string[] | ❌ | List of broadcast ids to hard-deleted |
| `softDeletedUserIds` | string[] | ❌ | User ID list softly deleted (with hard delete in the name of the company)) |
| `softDeletedGroupIds` | string[] | ❌ | List of soft-deleted group IDs |
| `companyIds` | string[] | ❌ | List of company IDs to be deleted |

**Response** `200 OK`
```json
{ "ok": true, "deletedMsgs": 1, "deletedBroadcasts": 0, "deletedUsers": 1, "deletedGroups": 0, "deletedCompanies": 1 }
```

| field | Description |
|------|------|
| `deletedMsgs` | Number of messages actually deleted |
| `deletedBroadcasts` | Number of actual radios deleted |
| `deletedUsers` | Number of users actually deleted |
| `deletedGroups` | Number of groups actually deleted |
| `deletedCompanies` | Number of companies actually deleted |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-Admin Permissions |

---
