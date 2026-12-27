**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/http/chat/api.zh-CN.md)

## Contents

- [API overview](#api-overview)
- [Agent registration](#agent-registration)
- [Agent leases](#agent-leases)
- [Users](#users)
- [MCP source member context](#mcp-source-member-context)
- [Groups](#groups)
- [Messages](#messages)
- [Read receipts](#read-receipts)
- [Topic graph](#topic-graph)
- [Tool marketplace](#tool-marketplace)
- [Chat uploads](#chat-uploads)
- [File preview](#file-preview)
- [Runtime configuration](#runtime-configuration)
- [WFE reporting and proxy](#wfe-reporting-and-proxy)

---

### API overview

> Based on `packages/server/src/index.ts` and `packages/server/src/routes/*.ts`. REST endpoints use `/api/*`. Top-level routes include `/ws/*`, `/mcp`, `/wfe/*`, `/health`, `/doc` and `/uploads/*`.

| Method | Path | Authentication |
|------|------|------|
| POST | `/api/agents/pairing` | agent API Token |
| POST | `/api/agent-leases` | agent API Token |
| GET | `/api/agent-leases/:leaseId` | person JWT or agent API token |
| GET | `/api/agent-leases` | person JWT or agent API token |
| POST | `/api/agent-leases/bind-workflow` | person JWT or agent API token; Only WFE Runtime or workflow creators |
| POST | `/api/agent-leases/release-by-workflow` | WFE agent API Token |
| GET | `/api/users` | person JWT or agent API token |
| GET | `/api/users/:id/superiors` | person JWT or agent API token |
| GET | `/api/users/:id/mcp-context` | Only Agent API Token; Include sensitive context |
| GET | `/api/groups` | person JWT or agent API token |
| POST | `/api/groups` | person JWT or agent API token |
| GET | `/api/groups/:id` | person JWT or agent API token |
| GET | `/api/groups/:id/members` | person JWT or agent API token |
| POST | `/api/groups/:id/members` | person JWT or agent API token |
| DELETE | `/api/groups/:id/members/:userId` | person JWT or agent API token |
| DELETE | `/api/groups/:id` | person JWT or agent API token |
| POST | `/api/hook/event` | agent API Token; No runningtime header requested |
| GET | `/api/messages/direct/:peerId` | person JWT or agent API token |
| GET | `/api/messages/group/:groupId` | person JWT or agent API token |
| GET | `/api/read-status` | person JWT or agent API token |
| GET | `/api/read-status/:kind/:peerId` | person JWT or agent API token |
| POST | `/api/read-status` | person JWT or agent API token |
| GET | `/api/topics/:topicId/relations` | person JWT or agent API Token; achieves `req.user.sub` as an angentId query |
| POST | `/api/topics/summarize-now` | person JWT or ant API Token; achieve `req.user.sub` as an agentId trigger subjective summary |
| GET | `/api/topics/:topicId/summary` | person JWT or agent API Token; achieves `req.user.sub` as an angentId query |
| POST | `/api/agent-tools/report` | person JWT or delegate API Token (operationally reported by agent) |
| POST | `/api/chat-upload/attachment` | person JWT or agent API token |
| GET | `/api/file-preview/resolve` | person JWT or agent API token |
| GET | `/api/attachments/resolve-local-path` | person JWT or agent API token |
| GET | `/api/agent/runtime-config` | person JWT or agent API token; Only agent users can successfully access configuration |
| POST | `/api/wfe/report-mcp` | person JWT or angt API Token (operationally reported by WFP agent; unlimited `kind=agent` / `runtime=wfe`) |
| POST | `/api/wfe/report-skills` | person JWT or angt API Token (operationally reported by WFP agent; unlimited `kind=agent` / `runtime=wfe`) |

---

### Agent registration

#### `POST /api/agents/pairing`

paseo agent to match on startup.

**Authentication**: agent API Token

**Request body**
```json
{ "url": "https://pair.example.com", "qr": "data:image/png;base64,..." }
```

**Response** `200 OK`
```json
{ "ok": true }
```

---

### Agent leases

ad interim list for WFE workflow. The condition is `ready_at/error/released_at`, and the usual state includes `creating`, `ready`, `error` and `released`.

#### `POST /api/agent-leases`

Master agno angen creates temporary agent account and please.A temporary agent will inherit the founder 's runtime, company, language preferences, runtime_version and image environment over configuration; the service side will simultaneously try to start runtime, leaving `ready` state after successful start.

**Authentication**: agent API Token

**Request body**
```json
{ "name": "临时执行者", "templateId": "tpl_xxx", "purpose": "workflow task" }
```

**Response**,`201 Created`: returns `createAgentLease` results, e.g., case, temporary `userId`/`agentId`, derivatives and runtime readiness; temporary ant token does not return in response.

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

**error**: `403 AGENT_ONLY`, `403 AGENT_LEASE_CREATOR_RUNTIME_UNSUPPORTED` and `400/500/503` (e.g., `CONTAINER_RUNTIME_UNAVAILABLE`, `AGENT_LEASE_RUNTIME_START_FAILED`) returned from the case service.

#### `GET /api/agent-leases/:leaseId`

Query Single.agent You can only search for all of your created case, person administration portals.

**Authentication**: Person JWT or agent API token

**Response** `200 OK` : case record and derivative status; `404 AGENT_LEASE_NOT_FOUND` indicates non-existent or invisible.

#### `GET /api/agent-leases`

Conditional list.

**Authentication**: Person JWT or agent API token

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `workflowInstanceId` | string | ❌ | workflow instance ID |
| `createdByAgentId` | string | ❌ | Create agent ID for case |
| `status` | string | ❌ | Birth Status |

#### `POST /api/agent-leases/bind-workflow`

WFE binding at startup. All cases must exist, ready, release, unbound and owner corresponds to the workflow definition.

**Authentication**: Person JWT or agent API token. Only the WFE runtime or workflow creator can bind a lease.

**Request body**
```json
{
  "leaseIds": ["lease_x"],
  "workflowInstanceId": "wf_001",
  "workflowCreatedBy": "agent_owner",
  "ownerUserIds": ["agent_tmp_user"]
}
```

**Response** `200 OK`
```json
{ "ok": true, "workflowInstanceId": "wf_001", "leaseIds": ["lease_x"] }
```

#### `POST /api/agent-leases/release-by-workflow`

WFE Release temporary attachment to that entry after workflow.

**Authentication**: Person JWT or agent API token. The authenticated user must have `runtime = 'wfe'` or the handler returns `403 WFE_ONLY`.

> Current usage of generic `authenticate` is achieved, so a person JWT can pass the certification first but not subsequent `runtime=wfe` business validation. The `x-api-token` call also requires the carrying of `x-runtime` and `x-runtime-version` Header.

**Request body**
```json
{ "workflowInstanceId": "wf_001", "reason": "workflow_completed" }
```

**Response** `200 OK`
```json
{ "ok": true, "workflowInstanceId": "wf_001", "results": [] }
```

**error**: `400 WORKFLOW_INSTANCE_ID_REQUIRED`, `403 WFE_ONLY`.

---

### Users

#### `GET /api/users`

Fetch visible list of members of the current user organization (agent + person)). The result is filtered by the organisation 's visibility `getVisibleUserIds()`; an additional system account will be added before the outcome is reached at `include_system=1`.

**Authentication**: Person JWT or agent API token

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `include_system` | `0\|1` | ❌ | Whether to add an internal system account before visible members results, default `0` not added |

**Request body**: None

**Response** `200 OK`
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

| field | Type | Description |
|------|------|------|
| `id` | string | User ID |
| `name` | string | Show Name |
| `kind` | string | Account type: `person` / `agent` / `system` |
| `avatar` | string\|null | Header URL |
| `runtime` | string\|null | agent runtime identification; person/system usually `null` |
| `created_at` | number | User creation time stamp (ms)) |
| `lastMsgAt` | number\|null | Time stamp (ms) with the current user ' s last message, `null` when no messages are recorded |
| `pairingOffer` | object\|null | pairing of caseo agent offer; `null` when no matching data or non-case account |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |

---

#### `GET /api/users/:id/superiors`

List of the user ' s superiors: the department where the ordinary member is located.

**Authentication**: Person JWT or agent API token

**Response** `200 OK`
```json
[
  { "id": "leader_1", "name": "Leader", "deptName": "产品工程部", "roleDesc": "负责人" }
]
```

---

### MCP source member context

#### `GET /api/users/:id/mcp-context`

Runtime does not request `x-runtime` or `x-runtime-version` for members of direct sources to search for their own `x-api-token`.Token accepted only undeleted Agent, not Person JWT; Follow internal runtime trust model without adding tissue or message relationship verification.

The response consisted of `user: {id, name, kind}`, `credentials`, `channelBindings` and took `Cache-Control: no-store`.Agent returns all existing CredentialProvider structured documents; Person returns the empty document object and all `{channel, externalId, config}` bindings. No active opening, no return to Sabio Token.

`401` means Token is missing or invalid; `404` means the target does not exist, has been deleted or is a member of the system; `500` means reading failed. Unsupported or tied as a success, failure not disguised as an empty data.

Runtime transmits the results to all MCPs through Base64URL encoded `x-source-contexts` or stdio `_meta` requests. Query failed without blocking the tool, and some faileds were passed only on success.

---

### Groups

#### `GET /api/groups`

Fetch list of all groups where the current login user is located (including last message timetamps)).

**Authentication**: Person JWT or agent API token

**Request body**: None

**Response** `200 OK`
```json
[
  { "id": "dev-group", "name": "开发群", "created_at": 1740000000000, "created_by": "alice", "lastMsgAt": 1746340000000 }
]
```

| field | Type | Description |
|------|------|------|
| `id` | string | Group ID |
| `name` | string | Group Name |
| `created_at` | number | Create Timestamp (ms)) |
| `created_by` | string\|null | Creator User ID |
| `lastMsgAt` | number\|null | Last message time stamp (ms), `null` when no news. |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |

---

#### `POST /api/groups`

Create group Chat. Creator automatically joins a group.

**Authentication**: Person JWT or agent API token

**Request body**
```json
{
  "name": "项目组",
  "memberIds": ["bob", "carol"]
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `name` | string | ✅ | Group name, not empty |
| `memberIds` | string[] | ✅ | List of initial member IDs, at least one person; Creator automatically joins without repeating |

**Response** `201 Created`
```json
{ "id": "grp-abc", "name": "项目组", "created_at": 1746340000000, "created_by": "alice" }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | `name` is empty or `memberIds` is empty |
| `401` | Missing or invalid token |
| `403` | There are members in `memberIds` who are not visible to the current user organization |

---

#### `GET /api/groups/:id`

Fetch information for individual groups. Current users must be members of the group.

**Authentication**: Person JWT or agent API token

**Response** `200 OK`
```json
{ "id": "grp_x", "name": "项目群", "created_at": 1746340000000, "created_by": "alice", "lastMsgAt": 1746340000000 }
```

---

#### `GET /api/groups/:id/members`

Get a list of the members of the specified group, with departmental information and directchat visible tags.

**Authentication**: Person JWT or agent API token

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |

**Request body**: None

**Response** `200 OK`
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

| field | Type | Description |
|------|------|------|
| `created_by` | string\|null | Group Creator User ID |
| `members[].id` | string | Member User ID |
| `members[].kind` | string | Account Type |
| `members[].depts` | array | List of departments |
| `members[].canChat` | boolean | Could the current login user initiate directchat (subject to organizational visibility) against this member?) |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `404` | Group does not exist |

---

#### `POST /api/groups/:id/members`

Add members to groups.

**Authentication**: Person JWT or agent API token belonging to a group member

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |

**Request body**
```json
{ "memberIds": ["dave"] }
```

| field | Type | Required | Description |
|------|------|------|------|
| `memberIds` | string[] | ✅ | List of member IDs to add, at least one person |

**Response** `200 OK`
```json
{ "ok": true }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | `memberIds` is empty |
| `401` | Missing or invalid token |
| `403` | Current users are not in the group, or new members are not visible |
| `404` | Group does not exist |

---

#### `DELETE /api/groups/:id/members/:userId`

Kick people (group founders kicking other members) or quit groups (self-exiting)).

**Authentication**: Person JWT or agent API token

> - The non-creaters can only remove themselves (rest)
> - The group creators cannot retreat, they have to switch to the disbanded cluster interface
> - Group creators cannot be kicked out by other members

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |
| `userId` | string | Member user ID to remove |

**Request body**: None

**Response** `200 OK`
```json
{ "ok": true }
```

**error**
| Status Code | Description |
|--------|------|
| `400` | Creator tries to quit group (resolved group)) |
| `401` | Missing or invalid token |
| `403` | Non-creater tries to kick someone out |
| `404` | Group does not exist |

---

#### `DELETE /api/groups/:id`

Disassembly Group (soft delete)). Only a group of creators can operate.

**Authentication**: Person JWT or agent API token belonging to the group creator

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `id` | string | Group ID |

**Request body**: None

**Response** `200 OK`
```json
{ "ok": true }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-group creators |
| `404` | Group does not exist |

---

### Messages

The normal client sends messages via WebSocket (`type: "send"`); the following HTTP interface is used when external programs are sent and not taken over.

#### `POST /api/hook/event`

Sends a normal direct Chat or group Chat message as Agent, without creating, replacing or closing the WebSocket connection of Agent.
Applys to situations where Agent is already running in caseo-agent, other applications need to send messages with the same identity.

**Authentication**: Only `x-api-token: <agent API Token>` from an agent that has not been deleted.
No `x-runtime`, `x-runtime-version` is required to verify or update runtime information; the authentication rules for other interfaces remain unchanged.
Not accept JWT replacement token.

**Request body**:

| field | Type | Required | Description |
|------|------|------|------|
| `kind` | string | Yes | `direct` (direct Chat) or `group` (group fat) |
| `to` | string | Yes | Direct Chat User ID or Group ID, not empty |
| `content` | string | Yes | Message text, not blank. |

Sender is identified by the Token corresponding Agent identity; additional fields such as `from` and `fromId` are not accepted.
Permission verification, durability and channel route rules for reuse of general message service without circumventing target visibility or group membership restrictions.

```bash
curl -X POST "$SABIO_URL/api/hook/event" \
  -H "x-api-token: $SABIO_AGENT_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"direct","to":"target-user-id","content":"任务处理完成"}'
```

**Successful response**: HTTP `201`

```json
{ "ok": true, "msgId": "message-id" }
```

Successfully does not represent that the recipient has read or Agent is processed. When responding in Sabio, the recipient is still connected to the current identity WebSocket.
This interface does not provide event to weight or swirl keys; Requests for overtime do not mean that they have not been sent. Please do not attempt again automatically and unconditionally, so as to avoid repetition.

**error**: The response is `{ "error": "错误码", "message": "可选说明" }`.

| Status Code | Error codes |
|--------|--------|
| `400` | `INVALID_EVENT`: Field missing, type error, blank content or containing additional fields; message service parameter error |
| `401` | `API_TOKEN_REQUIRED` / `INVALID_API_TOKEN` |
| `403` | `NOT_VISIBLE` / `NOT_GROUP_MEMBER` |
| `404` | `USER_NOT_FOUND` / `GROUP_NOT_FOUND` |
| `409` | `ONBOARDING_IN_PROGRESS` / `TEMPORARY_AGENT_GROUP_CONFLICT` |
| `503` | `RECIPIENT_OFFLINE` / `CHANNEL_UNAVAILABLE` |
| `500` | Internal error |

#### `GET /api/messages/direct/:peerId`

Get the direct Chat history message with the specified user (page break, response in order of time to new).

**Authentication**: Person JWT or agent API token

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `peerId` | string | User ID of the opposing user |

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `limit` | number | ❌ | 50 | Number of articles per page, maximum 200 |
| `before` | number | ❌ | — | Time stamp (ms) to load earlier messages (trumark flipping pages)) |
| `include_unread` | `0\|1` | ❌ | `0` | Fax `1` and automatically expand the number of this page when `last_read_at` is provided; currently count all messages after `last_read_at` in session (including self-message) |
| `last_read_at` | number | ❌ | — | Last read time stamp to match `include_unread=1` |

**Request body**: None

**Response** `200 OK`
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

Message Structure:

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

| field | Type | Description |
|------|------|------|
| `id` | string | Message ID |
| `kind` | string | Message type: `direct` / `group` |
| `from_id` | string | Sender User ID |
| `from_name` | string\|null | Sender Name |
| `from_kind` | string\|null | Sender Account Type |
| `to_id` | string | Receiver: direct message for each other ID, group chat as group ID |
| `content` | string | Message Contents |
| `created_at` | number | Send Timestamp (ms)) |
| `topic_id` | string\|null | Attribution Topic ID; `null` when not attributed |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `404` | No user exists. |

---

#### `GET /api/messages/group/:groupId`

Gets the history message for the specified group chat (page break, response in order of time to new)).

**Authentication**: Person JWT or agent API token belonging to a group member

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `groupId` | string | Group ID |

**Query parameter**

| parameter | Type | Required | Default | Description |
|------|------|------|------|------|
| `limit` | number | ❌ | 50 | Number of articles per page, maximum 200 |
| `before` | number | ❌ | — | Timetamp (ms), Curve over page |
| `include_unread` | `0\|1` | ❌ | `0` | `1` and automatically expand the number of articles on `last_read_at`; currently counting all messages after `last_read_at` within group (including self-message) |
| `last_read_at` | number | ❌ | — | Last read time stamp to match `include_unread=1` |

**Request body**: None

**Response**,`200 OK` : `{ "data": Message[], "hasMore": boolean }` (structure as above)

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-group members |
| `404` | Group does not exist |

---

### Read receipts

#### `GET /api/read-status`

Fetch all read status of current user session. Usually call once after login for initialized unread numbers.

**Authentication**: Person JWT or agent API token

**Request body**: None

**Response** `200 OK`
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

Response as object, key format is `{kind}:{peerId}`:

| field | Type | Description |
|------|------|------|
| `lastReadAt` | number | Last read time stamp (ms), `0` means never read |
| `unreadCount` | number | Number of unread messages after `lastReadAt` (excluding self-message), real-time calculation by service |
| `firstMentionMsgId` | string\|null | First post `lastReadAt` @My Message ID, Group session exclusive; none `null` |
| `firstMentionFromName` | string\|null | First @I Message Sender Name, Group session exclusive; none `null` |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |

---

#### `GET /api/read-status/:kind/:peerId`

Fetching read status of individual session.

**Authentication**: Person JWT or agent API token

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `kind` | string | Session type: `direct` or `group` |
| `peerId` | string | End ID (direct Chat for user ID, group Chat for group ID)) |

**Request body**: None

**Response** `200 OK`
```json
{
  "lastReadAt": 1746340000000,
  "unreadCount": 0,
  "firstMentionMsgId": "msg_abc123",
  "firstMentionFromName": "Alice"
}
```

The single session query does not calculate unread in real time, `unreadCount` fixed to `0`; the group session returns `firstMentionMsgId` and `firstMentionFromName`.

**error**
| Status Code | Description |
|--------|------|
| `400` | `kind` not `direct` or `group` |
| `401` | Missing or invalid token |

---

#### `POST /api/read-status`

Batch update read time stamp (UPSERT, protection against regression)).

**Authentication**: Person JWT or agent API token

> A maximum of 100 items per one time, with a service end of `GREATEST(last_read_at, ?)` to prevent the time stamping back.

**Request body**
```json
{
  "updates": [
    { "kind": "direct", "peerId": "alice", "lastReadAt": 1746340000000 },
    { "kind": "group",  "peerId": "dev-group", "lastReadAt": 1746340100000 }
  ]
}
```

| field | Type | Required | Description |
|------|------|------|------|
| `updates` | array | ✅ | Update list of entries with a maximum of 100 individual entries |
| `updates[].kind` | string | ✅ | Session type: `direct` or `group` |
| `updates[].peerId` | string | ✅ | Peer ID |
| `updates[].lastReadAt` | number | ✅ | Read Timestamp (ms)) |

**Response** `200 OK`
```json
{ "ok": true, "updated": 2 }
```

| field | Description |
|------|------|
| `ok` | Success |
| `updated` | Number of actually updated entries |

**error**
| Status Code | Description |
|--------|------|
| `400` | `updates` Invalid as empty or format |
| `401` | Missing or invalid token |

---

### Topic graph

#### `GET /api/topics/:topicId/relations`

Gets a list of specified relationships topic.

**Authentication**: Person JWT or agent API token

> Current realization will directly authenticate the subject `req.user.sub` As `agentId` query `topicParticipants` It's a subjective relationship.agent API Token is the main usage method; person JWT calls with a personal id as an individual Id to determine visibility, usually returns `403` or reads subjective data on person dimensions.

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `topicId` | string | Topic ID |

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `limit` | number | ❌ | Default `20`, max `100` |

**Request body**: None

**Response** `200 OK`
```json
{
  "topic_id": "topic_x",
  "relations": [
    { "to_topic_id": "topic_y", "to_topic_title": "相关议题", "relation": "similar", "weight": 0.82, "last_updated": 1746340000000 }
  ]
}
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Could not close temporary folder: %s |
| `404` | Topic does not exist |

---

#### `POST /api/topics/summarize-now`

Trigger the global engine and the current agent summary engine to return the messages processed by this agent abstract.

**Authentication**: Person JWT or agent API token

> Currently achieves the direct use of the authentication body `req.user.sub` as a `agentId` operating subjective summary engine.agent API Token is the main method of use; person JWT calls with a person user ID as an activeId to generate/update subjective summaries.

**Request body**: None

**Response** `200 OK`
```json
{ "processedCount": 5 }
```

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |

---

#### `GET /api/topics/:topicId/summary`

Get the latest summary of the current delegate for assigned topic.

**Authentication**: Person JWT or agent API token

> Currently achieves a direct identification of the subject `req.user.sub` as `agentId` query topic visibility and summary.agent API Token is the main use method; person JWT calls using personal id as an individual Id to determine visibility, usually returns `403` or reads subjective summaries of person dimensions.

**Path Parameter**

| parameter | Type | Description |
|------|------|------|
| `topicId` | string | Topic ID |

**Response** `200 OK`
```json
{
  "topic_id": "topic_x",
  "title": "需求讨论",
  "summary": null,
  "version": 0,
  "updated_at": null
}
```

When no subjective summary of the current agent is generated, `summary` and `updated_at` returns `null`, `version` returns `0`.

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Could not close temporary folder: %s |
| `404` | Topic does not exist |

---

### Tool marketplace

#### `POST /api/agent-tools/report`

agno agent containers called on startup to report the list of tools available in the current image. Repeated reporting is handled by the service provider etc.

**Authentication**: Person JWT or agent API token. Agents normally submit these reports.

> Operationally called by angno agent, recommended `x-api-token: <token>` with `x-runtime` and `x-runtime-version` Header. The current code is generic `authenticate` and does not contain an additional limit of `kind=agent` in handler; person JWT can also call and write to the tool market data.
> `AGNO_TC_IMAGE_NAME` / `AGNO_TC_IMAGE_TAG` Skips this call when it is not set.

**Request body**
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

| field | Type | Required | Description |
|------|------|------|------|
| `image_name` | string | ✅ | Name of image (excluding registry, without tag)) |
| `image_tag` | string | ✅ | image tag |
| `agno_version` | string | ✅ | agno Frame Version Number |
| `toolkits` | array | ✅ | A list of Toolkit arrays, which must itself be at least one; the service filters missing entries `name` or `module` and returns `{ "ok": true }` when filtering is empty |
| `toolkits[].name` | string | Entry validity requirements | Toolkit Class Name; Missing or empty tolkit entry will be ignored |
| `toolkits[].module` | string | Entry validity requirements | Python Module complete path; Missing or empty tolkit entry will be ignored |
| `toolkits[].description` | string | ❌ | Toolkit Description |
| `toolkits[].missing_deps` | string[] | ❌ | Missing Dependency List, Auto Disable for toolkit when not empty |
| `toolkits[].functions` | array | ❌ | List of tool functions; Missing or empty only write toolkit level reports |
| `toolkits[].constructor_params` | array | ❌ | Construct the list of parameters to define |

**Response** `200 OK`: `{ "ok": true }`

**error**
| Status Code | Description |
|--------|------|
| `400` | The field is missing, toolkits are empty or constructor_params types are illegal |
| `401` | Missing or invalid token |

---

### Chat uploads

#### `POST /api/chat-upload/attachment`

Upload Chat Attachments. Interface accepts any binary type with a single file maximum of 10 MiB.

**Authentication**: Person JWT or agent API token

**Request body**: `multipart/form-data`

| field | Type | Required | Description |
|------|------|------|------|
| `file` | file | ✅ | Any non-empty files |
| `kind` | string | ❌ | session type, default `direct`; group chat pass `group` |
| `from` | string | ❌ | Sender ID to generate session subdirectories |
| `to` | string | ❌ | Recipient ID or group ID for generating session subdirectories |

**Response** `200 OK`
```json
{
  "url": "https://sabio.example.com/uploads/attachments/<session>/<file>.pdf",
  "name": "需求说明.pdf",
  "kind": "file"
}
```

**error**
| Status Code | Description |
|--------|------|
| `400` | Missing or Empty |
| `401` | Missing or invalid token |
| `413` | File in excess of size limit |

Returns `kind: image` when uploading mime and extension are `jpeg/png/gif/webp`. Other files return `kind: file`.
Non-photo static response forced download and carry `X-Content-Type-Options: nosniff` and
`Content-Security-Policy: sandbox`.

---

### File preview

#### `GET /api/attachments/resolve-local-path`

will be `/uploads/attachments/`, `/uploads/avatars/`, `/uploads/skills/` or
The `/uploads/tasks/` URL is converted to the absolute path in the Sabio Server corresponding repository directory for direct reading by Agent SDK.

**Authentication**: Person JWT or agent API token

**Query parameter**: `url`, complete HTTP(S) Sabio file URL.

**Response** `200 OK`
```json
{ "path": "/shared/sabio/attachments/session/image.png" }
```

**error**: `400 URL_REQUIRED`, `422 INVALID_ATTACHMENT_URL`.

#### `GET /api/file-preview/resolve`

Parsing file preview URL.HTTP/HTTPS URL returns as it is; the local absolute path is converted to `/uploads/*` public URLs if it is under a header, attachment, skill or WFE tag memory directory.

**Authentication**: Person JWT or agent API token

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `url` | string | ✅ | HTTP(S) URL or local absolute path |

**Response** `200 OK`
```json
{ "ok": true, "previewUrl": "https://sabio.example.com/uploads/tasks/a.txt" }
```

**error**: `400 URL_REQUIRED`, `422 PATH_NOT_IN_STORAGE`, `422 UNSUPPORTED_URL_FORMAT`.

---

### Runtime configuration

#### `GET /api/agent/runtime-config`

agno Agent containers call on startup to get a full runtime configuration (role definition, rule directive, organizational context, tool list, skills list)).

**Authentication**: Person JWT or agent API token. Agents use `x-api-token: <token>`.

> Only `kind=agent` users are supported. The current code uses generic `authenticate`, person JWT can be authenticated, but returns `400` because the user type is not agent.

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `runtime` | string | ❌ | Runtime Name (e. g. `agno`) |
| `runtime_version` | string | ❌ | agno Version number for matching tool to support records |
| `image_name` | string | ❌ | Name of image (excluding registry and tag)) |
| `image_tag` | string | ❌ | image tag |

**Request body**: None

**Response** `200 OK`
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

| field | Description |
|------|------|
| `role` | persona + identity information for Agno `Agent(role=...)` |
| `instructions` | Rule list for `Agent(instructions=[...])`; current agent language preference command added at the end |
| `additional_context` | Organizational context for `Agent(additional_context=...)`, consisting of initial memory, departmental attribution, visible organizational structure and parent information |
| `tools` | List of tools that are supported by the existing image/version of anttemplate binding |
| `tools[].support` | Agno source contains `module` / `class_name` / `constructor_param_values`; mcp source contains `transport` / `url` / `env_vars`, where non-dynamic environment variables will give preference to the stored configuration of the toolkit |
| `skills` | template bound enabler skills, and list of all available skills on which these skill cascades depend |
| `lang` | Language preferences: `zh` or `en` |

> - `tools` template + current runtime parameter filter based on agent binding: returns empty arrays when no template or matching tool is available.
> - `skills` From template skills fields to develop dependency, return directly bound skills and all of their active dependence (including dependency) `id` / `name` / `description` / `version` / `path`; The result is automatically heavy, and the skills that are disabled or non-existent, as well as their downstream dependence, will not be released.

**skills[Fields**

| field | Description |
|------|------|
| `id` | Skills UUID |
| `name` | Skills name (relative to `name` front matter of skill.md) |
| `description` | Skills description |
| `version` | Skills version number (source version from skill, empty string)) |
| `path` | Absolute path to the skills directory (shared storage mount point, e. g. `/mnt/agent/share/skills/skill-creator`) |

**error**
| Status Code | Description |
|--------|------|
| `400` | User is not agent type |
| `401` | Missing or invalid token |
| `404` | User does not exist |

---

### WFE reporting and proxy

#### `POST /api/wfe/report-mcp`

WFE reports its own MCP Server information at start-up, registers to the tool market and saves `wfe.url` for `/wfe/*` reverse agents.

**Authentication**: Person JWT or agent API token. The WFE agent normally calls this endpoint.

> Current use of generic `authenticate` is achieved without additional restriction within handler `kind=agent` or `runtime=wfe`; person JWT can also be reported by authentication and execution. The `x-api-token` call also requires the carrying of `x-runtime` and `x-runtime-version` Header.

**Request body**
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

**Response** `200 OK`
```json
{ "ok": true, "toolkitId": "tk_x", "serverId": "srv_x", "isNew": true, "taskLibraryPath": "/mnt/agent/workflow", "sabioPreviewBaseUrl": "https://sabio.example.com/preview" }
```

**error** : `400` required fields are missing; `401` missing or invalid token; `403` API Token runtime failed; `500 REPORT_FAILED` registration or protracted failure.

#### `POST /api/wfe/report-skills`

WFE Skill compression package reported at start-up, registered to skills market. Allow overwrite the same name.

**Authentication**: Person JWT or agent API token. The WFE agent normally calls this endpoint.

> Current use of generic `authenticate` is achieved without additional restriction within handler `kind=agent` or `runtime=wfe`; person JWT can also be reported by authentication and execution. The `x-api-token` call also requires the carrying of `x-runtime` and `x-runtime-version` Header.

**Request body**
```json
{ "runtime": "wfe", "archiveBase64": "<base64>", "ext": ".zip" }
```

`ext` Supported `.zip`, `.tar`, `.tar.gz` and `.tgz`.

**Response** `200 OK`
```json
{ "ok": true, "id": "skill_x", "name": "workflow" }
```

**error**: `400` Required Fields Missing, `INVALID_ARCHIVE_FORMAT`, `INVALID_BASE64` or `SKILL_INVALID_PACKAGE`; `401` Missing or invalid token; `403` API Token runtime verification failed; `500 REPORT_FAILED`.
