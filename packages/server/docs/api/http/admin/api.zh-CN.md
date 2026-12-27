[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/http/admin/api.md) · **简体中文**

## 目录

- [接口总览](#接口总览按-server-代码生成)
- [Agent 注册](#agent-注册)
- [Agent 租约](#agent-租约)
- [广播](#广播)
- [Topic 关系图](#topic-关系图)
- [组织架构](#组织架构-admin)
- [管理后台-用户](#管理后台-用户)
- [管理后台-公司](#管理后台-公司)
- [管理后台-Agent 模版](#管理后台-agent-模版)
- [管理后台-工具市场](#管理后台-工具市场)
- [管理后台-MCP Server](#管理后台-mcp-server)
- [管理后台-技能市场](#管理后台-技能市场)
- [管理后台-容器管理](#管理后台-容器管理)
- [运行时配置](#运行时配置)
- [WFE 上报与代理](#wfe-上报与代理)
- [测试工具](#测试工具)

---

### 接口总览（按 server 代码生成）

> 本清单对照 `packages/server/src/index.ts` 与 `packages/server/src/routes/*.ts`。`/api/*` 为 REST 业务接口；`/ws/*`、`/mcp`、`/wfe/*`、`/health`、`/doc` 和 `/uploads/*` 为顶层接口。

| 方法 | 路径 | 认证 |
|------|------|------|
| GET | `/api/agents/:agentId/pairing` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/agent-leases/release` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/broadcast` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/broadcasts` | Admin JWT |
| GET | `/api/admin/broadcasts/:id/replies` | Admin JWT |
| GET | `/api/admin/topics/config` | Admin JWT |
| GET | `/api/admin/topics/graph` | Admin JWT |
| POST | `/api/admin/topics/refresh` | Admin JWT |
| GET | `/api/admin/topics/:topicId/messages` | Admin JWT |
| DELETE | `/api/admin/topics/all` | Admin JWT |
| GET | `/api/admin/org/tree` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/org/departments` | Admin JWT 或 person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/org/departments/:id` | Admin JWT 或 person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id/leader` | Admin JWT 或 person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id/leader/role` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/org/departments/:id/members` | Admin JWT 或 person admin-scope JWT |
| PATCH | `/api/admin/org/departments/:id/members/:userId/role` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/org/departments/:id/members/:userId` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/paged` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/users` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:id/api-token` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:id/credentials` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/users/:id/credentials/:providerId/provision` | Admin JWT 或 person admin-scope JWT |
| PATCH | `/api/admin/users/:id` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:id/toolkit-configs` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/users/:id/avatar` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:id/channel-bindings` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/users/:id/channel-bindings/feishu/registration-sessions` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/users/:id/channel-bindings/feishu` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/users/:id/channel-bindings/feishu` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/users/:id` | Admin JWT |
| GET | `/api/admin/messages` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/groups` | Admin JWT |
| GET | `/api/admin/groups/:id/members` | Admin JWT |
| POST | `/api/admin/groups` | Admin JWT |
| POST | `/api/admin/groups/:id/members` | Admin JWT |
| DELETE | `/api/admin/groups/:id/members/:userId` | Admin JWT |
| DELETE | `/api/admin/groups/:id` | Admin JWT |
| GET | `/api/admin/logs/engine` | Admin JWT |
| GET | `/api/admin/logs` | Admin JWT |
| GET | `/api/admin/companies` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/companies/all-by-owner` | Admin JWT |
| POST | `/api/admin/companies` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-templates` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/agent-templates` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-templates/:id` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-templates/:id/toolkit-configs` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/agent-templates/:id` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/agent-templates/:id` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-tools` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-tools/:toolkitId/mcp-scan-status` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-tools/filters` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-tools/:toolkitId/support` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/agent-toolkit-functions/:functionId/support` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/agent-toolkits/:id/enabled` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/agent-toolkit-functions/:id/enabled` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/skills` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/skills/upload` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/skills/:id/enabled` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/skills/:id` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/mcp-servers` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/mcp-servers/:id` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/mcp-servers` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/mcp-servers/by-toolkit/:toolkitId` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/mcp-servers/:id` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/mcp-servers/:id/scan` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/mcp-servers/:id/enabled` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/mcp-servers/:id` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/configs/runtime-mode` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/configs` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/configs/:key` | Admin JWT 或 person admin-scope JWT |
| PUT | `/api/admin/configs/:key` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/status` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/users/:userId/container/start` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/users/:userId/container/stop` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/logs` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/logs/export` | Admin JWT 或 person admin-scope JWT |
| GET | `/api/admin/users/:userId/container/logs/stream` | Admin JWT 或 person admin-scope JWT |
| DELETE | `/api/admin/users/:userId/container/resources` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/containers/batch-start` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/containers/batch-stop` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/containers/batch-restart` | Admin JWT 或 person admin-scope JWT |
| POST | `/api/admin/test/cleanup` | Admin JWT |
| ALL | `/wfe/*` | Admin JWT 或 person admin-scope JWT |

---

### Agent 注册

#### `GET /api/agents/:agentId/pairing`

查询指定 agent 的配对 offer。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`
```json
{ "url": "https://pair.example.com", "qr": "...", "updated_at": 1746340000000 }
```

**错误**：`404` 未找到配对数据，`500` 存储数据格式异常。

---

### Agent 租约

#### `POST /api/admin/agent-leases/release`

管理员批量释放临时 agent，幂等。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**
```json
{ "leaseIds": ["lease_x"], "reason": "admin_cleanup" }
```

**响应** `200 OK`
```json
{ "ok": true, "leaseIds": ["lease_x"], "results": [{ "leaseId": "lease_x", "userId": "agent_tmp_x", "ok": true, "releasedAt": 1746340000000 }] }
```

### 广播

#### `POST /api/admin/broadcast`

向指定目标批量发送系统消息。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**
```json
{
  "content": "系统维护通知...",
  "target": "all_agents"
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `content` | string | ✅ | 广播消息内容 |
| `target` | string | ✅ | 目标范围，见下表 |

`target` 可选值：

| 值 | 说明 |
|---|------|
| `all_agents` | 所有 agent 账号 |
| `group:<id>` | 指定群组的所有成员 |
| `company:<id>` | 指定公司下所有未删除 agent 账号 |
| `user:<id>` | 指定单个用户 |
| `user:<id1,id2>` | 指定多个用户，逗号分隔 |

person admin-scope JWT 仅允许发送包含 `![](sabio://agent/v1?command=restart)` 的重启指令，且目标用户必须是其可见范围内的 agent。

**响应** `201 Created`
```json
{ "broadcastId": "bcast_xxx", "sent": 5, "ids": ["msg_xxx"] }
```

收件人为空时返回 `200 OK`：
```json
{ "broadcastId": null, "sent": 0, "ids": [] }
```

| 字段 | 说明 |
|------|------|
| `broadcastId` | 广播记录 ID |
| `sent` | 实际发送的用户数 |
| `ids` | 实际写入的消息 ID 列表 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `content` 或 `target` 缺失、target 格式非法、目标为空或目标为 system 账号 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限，或 person 发送非 `sabio://agent/v1?command=restart` 指令/发送到不可见或非 agent 用户 |
| `404` | 指定群组、公司或用户不存在 |

---

#### `GET /api/admin/broadcasts`

查询广播历史列表。`page` / `pageSize` 仅用于服务端 `limit` / `offset`，响应直接返回当前页数组，不返回 `total` / `page` / `pageSize` 包裹结构。

**认证**：Admin JWT

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `page` | number | ❌ | 1 | 页码 |
| `pageSize` | number | ❌ | 20 | 每页条数 |

**请求体**：无

**响应** `200 OK`：广播记录数组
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

#### `GET /api/admin/broadcasts/:id/replies`

查询单条广播的详情及每个收件人的回执状态。

**认证**：Admin JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 广播记录 ID |

**请求体**：无

**响应** `200 OK`：广播详情（含收件人回执列表）

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `404` | 广播记录不存在 |

---

### Topic 关系图

#### `GET /api/admin/topics/config`

获取摘要引擎的相似度档位配置，供管理后台图例渲染。

**认证**：Admin JWT

**请求体**：无

**响应** `200 OK`
```json
{
  "similarityBands": [
    { "min": 0.8, "label": "强相关" }
  ]
}
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

#### `GET /api/admin/topics/graph`

获取 topic 关系图（客观视图或 agent 主观视图）。

**认证**：Admin JWT

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `agentId` | string | ❌ | 默认 `__system__`，返回客观图；传入 agent ID 返回该 agent 的主观图 |

**请求体**：无

**响应** `200 OK`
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

#### `POST /api/admin/topics/refresh`

手动触发 topic 摘要/关系图刷新。默认先跑全局引擎；传入 agent 时再跑该 agent 的主观摘要引擎。

**认证**：Admin JWT

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `agentId` | string | ❌ | 默认 `__system__`；传入 agent ID 时刷新该 agent 主观图 |

**请求体**：无

**响应** `200 OK`
```json
{ "globalProcessed": 10, "agentProcessed": 3 }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `400` | `agentId` 存在但不是 agent 账号 |
| `404` | `agentId` 不存在 |

---

#### `GET /api/admin/topics/:topicId/messages`

获取指定 topic 关联的消息列表（分页）。

**认证**：Admin JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `topicId` | string | Topic ID |

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `page` | number | ❌ | 默认 `1` |
| `limit` | number | ❌ | 默认 `20`，最大 `50` |

**请求体**：无

**响应** `200 OK`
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `404` | Topic 不存在 |

---

#### `DELETE /api/admin/topics/all`

清理 topic 数据。`agentId=__system__` 时清理全局 topic、摘要、关系和向量，并将消息 `topic_id` 回写为 `null`；传入 agent ID 时仅清理该 agent 的主观摘要、关系、参与记录和向量。

**认证**：Admin JWT

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `agentId` | string | ❌ | 默认 `__system__`；传入 agent ID 仅清理该 agent 主观数据 |

**响应** `200 OK`
```json
{ "ok": true }
```

---

### 组织架构-admin

> **认证说明**：Admin JWT **或** person JWT（带 `scope: 'admin'`）均可访问。person 访问时仅能操作自己名下公司或自己作为 leader 的部门，数据范围受权限过滤。

#### `GET /api/admin/org/tree`

获取组织架构树（部门 + 成员 + 负责人）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `company_id` | string | ❌ | 按公司过滤；person 访问时只能查自己可见公司范围内的公司，不传返回空数组 |

**请求体**：无

**响应** `200 OK`：部门树结构（含成员和负责人信息）

> admin 不传 `company_id` 时返回全量树；person 必须传 `company_id` 才有数据。成员列表按部门关系拼装，依赖部门与成员公司归属数据保持一致；写接口会校验新增/调整时的公司匹配关系。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `POST /api/admin/org/departments`

创建部门。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> person 创建根部门时必须是该公司的 owner；创建子部门时必须对父部门有管理权限。

**请求体**
```json
{ "name": "研发部", "parent_id": null, "company_id": "company_abc123" }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | ✅ | 部门名称 |
| `parent_id` | string\|null | ❌ | 父部门 ID，`null` 表示根部门 |
| `company_id` | string | ✅ | 所属公司 ID |

**响应** `201 Created`：新建的部门对象

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 必填字段缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限（person 非 owner 或无父部门管理权） |

---

#### `PATCH /api/admin/org/departments/:id`

更新部门信息（名称、父级）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | ❌ | 新部门名称 |
| `parent_id` | string\|null | ❌ | 新父部门 ID |

**响应** `200 OK`：更新后的部门对象

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 部门不存在 |

---

#### `DELETE /api/admin/org/departments/:id`

删除部门。有子部门或成员时拒绝删除。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |

**请求体**：无

**响应** `200 OK`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 部门下还有子部门或成员，无法删除 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 部门不存在 |

---

#### `PATCH /api/admin/org/departments/:id/leader`

设置或清空部门负责人。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `leader_id` | string\|null | ✅ | 负责人用户 ID；传 `null` 清空 |

**响应** `200 OK`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `leader_id` 指向的用户不存在、已删除或不属于该部门公司范围 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 部门不存在 |

---

#### `PATCH /api/admin/org/departments/:id/leader/role`

设置或清空部门负责人的角色描述。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `role_desc` | string\|null | ✅ | 角色描述文字；传 `null` 清空 |

**响应** `200 OK`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 当前部门尚未设置负责人 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 部门不存在 |

---

#### `POST /api/admin/org/departments/:id/members`

向部门添加成员。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> person 添加成员时，被添加用户必须属于自己名下的公司（`company_id` 为 null 的全局成员除外）。

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `user_id` | string | ✅ | 要添加的用户 ID |

**响应** `200 OK`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或用户不在可见范围 |
| `404` | 部门或用户不存在 |

---

#### `PATCH /api/admin/org/departments/:id/members/:userId/role`

设置或清空部门成员的角色描述。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |
| `userId` | string | 成员用户 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `role_desc` | string\|null | ✅ | 角色描述文字；传 `null` 清空 |

**响应** `200 OK`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 部门或成员不存在 |

---

#### `DELETE /api/admin/org/departments/:id/members/:userId`

移除部门成员。不允许移除当前负责人（需先更换负责人）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 部门 ID |
| `userId` | string | 要移除的成员用户 ID |

**请求体**：无

**响应** `200 OK`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 目标用户是部门负责人，无法移除 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 部门或成员不存在 |

---

### 管理后台-用户

#### `GET /api/admin/users`

获取用户列表（含 `api_token`、`template`、`runtime`、`company_id` 等字段）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> admin 返回全量；person 返回当前可见公司范围内的成员 + 自己（及 `company_id=null` 的全局成员）。

**请求体**：无

**响应** `200 OK`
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

列表中的 `api_token` 为脱敏值；容器托管的 `agno` / `paseo` agent 会返回 `model_name`，按成员级 `agent.env.override` 优先、运行时全局环境配置兜底计算，未显式配置时为 `null`。这两类 agent 还会额外返回 `containerStatus`，无法查询运行时时为 `null`。`wsConnected` 仅 agent 返回布尔值，person 返回 `null`。

> `initial_memory`、`pairingOffer`、`canChat` 等字段仅在 `GET /api/admin/users/paged` 中返回。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/users/paged`

分页查询用户（支持关键字搜索、公司过滤）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> person 访问时数据范围包含自己名下公司成员、当前所在公司成员、自己、以及 `company_id=null` 的全局成员。

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `page` | number | ❌ | 1 | 页码 |
| `pageSize` | number | ❌ | 20 | 每页条数，最大 100 |
| `keyword` | string | ❌ | — | 模糊搜索 ID 或名称 |
| `company_id` | string | ❌ | — | 按公司过滤 |

**请求体**：无

**响应** `200 OK`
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

`model_name` 仅平台容器托管的 `agno` / `paseo` agent 可能有值，成员级模型配置优先于全局配置，未显式配置时为 `null`。`canChat` 仅 person admin-scope JWT 访问时返回，用于标识该成员是否在聊天可见范围内；admin 访问时该字段可能不存在。`wsConnected` 仅 agent 返回布尔值，person 返回 `null`。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `POST /api/admin/users`

创建用户（agent 或 person）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> - person 只能创建 `agno` 或 `paseo` agent，且 `company_id` 必填（必须属于自己可见公司）
> - 创建 person 账号时，服务端自动为其创建默认公司

**请求体**（admin 创建 agent 示例；person 管理后台账号创建 agent 时 `runtime` 仅允许 `agno` 或 `paseo`）
```json
{
  "id": "new_agent",
  "name": "新助手",
  "kind": "agent",
  "runtime": "agno",
  "company_id": "company_abc"
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 用户 ID，全局唯一 |
| `name` | string | ✅ | 显示名称 |
| `kind` | string | ✅ | `agent` 或 `person` |
| `password` | string | ❌ | person 账号密码 |
| `runtime` | string | agent 必填 | `app`、`agno`、`wfe` 或 `paseo` |
| `company_id` | string | person 创建 agent 时必填 | 所属公司 ID；admin 创建 agent 时可选 |

**响应** `201 Created`：返回新建用户基础对象，`api_token` 为脱敏值；不包含列表接口额外拼接的 `template`、`rules_override`、`persona`、`containerStatus`、`wsConnected` 等字段。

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

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 必填字段缺失、kind 非法、person 缺少 password、runtime 非法或 company_id 不存在 |
| `401` | 未认证或 token 无效 |
| `403` | person 尝试创建非 agent 类型、创建非 `agno`/`paseo` agent，或 company_id 不属于自己可见范围 |
| `409` | 用户 ID 已存在 |

---

#### `GET /api/admin/users/:id/api-token`

按需返回 agent 的完整 API Token。列表接口只返回脱敏 token。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`
```json
{ "api_token": "agent_token_xxx" }
```

**错误**：`400` 目标用户不是 agent 或没有 API Token；`403` 当前管理后台 person 不可见该用户；`404` 用户不存在或已删除。

#### `GET /api/admin/users/:id/credentials`

查询 Agent 的全部已注册插件凭据状态，不依赖工具模板。核心统一校验目标 Agent 有效性及管理可见范围，响应设置 `Cache-Control: no-store`。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`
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

单个插件查询失败时仍返回 `200`，该项 `configured` 为 `null`、`error` 为安全错误描述；其他项照常返回。未注册插件时返回空数组。不返回任何凭据明文。

**错误**：`400 AGENT_REQUIRED` 目标不是 Agent；`403 USER_NOT_VISIBLE` 不在当前 Person 管理范围；`404 USER_NOT_FOUND` 用户不存在或已删除。

#### `POST /api/admin/users/:id/credentials/:providerId/provision`

为目标 Agent 执行插件开户并保存凭据。认证及管理可见范围校验与查询一致，成功仅返回 `{ "ok": true }`，不返回 Token；响应设置 `Cache-Control: no-store`。


**错误**：包含上述用户校验错误；`404 CREDENTIAL_PROVIDER_NOT_FOUND` 插件不存在；插件业务错误保留状态码及错误码；未知异常返回 `500 CREDENTIAL_OPERATION_FAILED`，不暴露原始异常信息。


#### `GET /api/admin/users/:id/channel-bindings`

返回 agent 的渠道绑定，飞书 `appSecret` 会脱敏为 `******`。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`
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

**错误**：`400` 目标用户不是 agent；`404` 用户不存在。

#### `POST /api/admin/users/:id/channel-bindings/feishu/registration-sessions`

启动飞书 SDK 一键添加应用流程。扫码页面允许选择已有应用或创建新应用；接口等待授权链接生成后返回。应用权限和事件基于官方智能体模板，并增量加入 Channel 群同步配置，事件默认使用 WebSocket 长连接。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `201 Created`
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

同一个 agent 同时只保留一个有效注册会话。同一调用者重复请求时返回现有会话；其他调用者尝试并发创建时返回 `409`。

**错误**：`400` 目标不是普通 agent；`403` 当前管理后台 person 不可见该用户；`404` 用户不存在；`409` 已有其他调用者发起注册；`504` 飞书授权链接生成超时。

#### `GET /api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId`

查询扫码注册状态。可能的状态包括 `preparing`、`waiting_scan`、`binding`、`bound`、`expired`、`denied`、`cancelled`、`failed`。响应不会包含 App Secret。

**认证**：Admin JWT 或 person admin-scope JWT

注册成功时响应包含公开应用信息：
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

**错误**：`404` 会话不存在，或会话不属于当前调用者和目标 agent。

#### `DELETE /api/admin/users/:id/channel-bindings/feishu/registration-sessions/:sessionId`

取消未完成的扫码注册，并通过 `AbortSignal` 终止飞书 SDK 轮询。已结束的会话保持原状态。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`：返回取消后的会话公开快照。

**错误**：`404` 会话不存在，或会话不属于当前调用者和目标 agent。

#### `PUT /api/admin/users/:id/channel-bindings/feishu`

保存 agent 飞书 bot 绑定，并尝试重新注册 bot 长连接。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**
```json
{ "appId": "cli_xxx", "appSecret": "secret_xxx" }
```

**响应** `200 OK`
```json
{ "ok": true }
```

**错误**：`400` 缺少 `appId`/`appSecret` 或目标用户不是 agent；`404` 用户不存在；`409` `appId` 已绑定到其他 agent。

#### `DELETE /api/admin/users/:id/channel-bindings/feishu`

删除 agent 飞书绑定并关闭对应长连接。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`
```json
{ "ok": true }
```

**错误**：`400` 目标用户不是 agent；`404` 用户不存在。

---

#### `PATCH /api/admin/users/:id`

更新用户信息（支持修改名称、密码、头像、人设、规则、模版绑定等）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 用户 ID |

**请求体**（所有字段均为可选）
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

| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | string | 显示名称 |
| `password` | string | 密码（person 账号） |
| `avatar` | string | 头像 URL |
| `rules_override` | string\|null | 覆盖全局工作守则；传 `null` 清空 |
| `persona` | string\|null | 覆盖全局人设；传 `null` 清空 |
| `initial_memory` | string\|null | 初始记忆内容；传 `null` 清空 |
| `template_id` | string\|null | 绑定 Agent 模版 ID；传 `null` 解绑 |
| `toolkit_configs` | object\|null | toolkit 构造参数配置；传 `null` 清空 |
| `agent_env_override` | object\|null | agent 环境变量覆盖配置，类型为 `Record<string,string>`；传 `null` 清空 |
| `lang` | string\|null | agent 语言偏好：`zh` 或 `en`；空值会重置为默认 `zh` |
| `company_id` | — | **禁止修改**，传入返回 `400 USER_COMPANY_IMMUTABLE` |
| `runtime` | — | **禁止修改**，传入返回 `400` |

**响应** `200 OK`：更新后的用户对象（含 `template` 信息）

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 传入禁止修改的 `runtime`/`company_id` 字段、`lang` 非法、给非 agent 设置 `lang`，或没有任何可更新字段 |
| `401` | 未认证或 token 无效 |
| `403` | 目标为 system 账号 |
| `404` | 用户不存在 |

---

#### `GET /api/admin/users/:id/toolkit-configs`

获取指定 agent 绑定模版中各 toolkit 的构造参数定义、模板默认值、成员覆盖值及最终生效值。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> 仅支持 `kind=agent` 用户。未绑定模版或模版无工具时返回 `{ "toolkits": [] }`。

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 用户 ID（必须为 agent） |

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `image_name` | string | ❌ | 按镜像名过滤（优先于 user.runtime_version） |
| `image_tag` | string | ❌ | 按镜像 tag 过滤 |
| `agno_version` | string | ❌ | 按 agno 版本过滤（不传时降级使用 user.runtime_version） |
| `template_id` | string | ❌ | 按指定模版计算配置项；用于前端切换模版但尚未保存的场景 |

**请求体**：无

**响应** `200 OK`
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

| 字段 | 说明 |
|------|------|
| `toolkits[].source` | 工具来源：`agno` 或 `mcp` |
| `toolkits[].constructor_params` | toolkit 构造参数定义列表（从 agno 上报数据中读取） |
| `toolkits[].values` | 最终生效值，按“成员覆盖值 > 模板默认值 > 运行时上报默认值”计算；运行时上报默认值由前端按 `constructor_params[].default` 回填 |
| `toolkits[].template_values` | 模板级默认值 |
| `toolkits[].user_values` | 成员级覆盖值 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 用户不是 agent 类型 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限 |
| `404` | 用户不存在 |

---

#### `POST /api/admin/users/:id/avatar`

上传用户头像（`multipart/form-data`）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 用户 ID |

**请求体**：`multipart/form-data`，字段名任意，服务端全局 multipart 限制为 10MB；支持 `.jpg` / `.jpeg` / `.png` / `.gif` / `.webp`

**响应** `200 OK`
```json
{ "avatar": "/uploads/avatars/alice.jpg" }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 文件类型不支持或未上传文件 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或目标为 system 账号 |
| `404` | 用户不存在 |
| `413` | 文件超过 multipart 大小限制（当前全局限制 10MB；实现错误文案仍为 `File exceeds 2MB limit`） |

---

#### `DELETE /api/admin/users/:id`

软删除用户（设置 `deleted_at`，不硬删数据）。

**认证**：Admin JWT（仅 admin 可操作，person 无法删除用户）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 用户 ID |

**请求体**：无

**响应** `200 OK`
```json
{ "ok": true }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限，或尝试删除 system 账号 |
| `404` | 用户不存在或已被删除 |

---

#### `GET /api/admin/groups`

获取所有群组列表（排除已软删除的群组）。

**认证**：Admin JWT

**请求体**：无

**响应** `200 OK`：群组列表

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

#### `GET /api/admin/groups/:id/members`

获取群组成员列表（排除 system 账号）。

**认证**：Admin JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |

**请求体**：无

**响应** `200 OK`：成员列表

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `404` | 群组不存在 |

---

#### `POST /api/admin/groups`

创建群组（admin 可指定自定义 ID）。

**认证**：Admin JWT

**请求体**
```json
{ "id": "my-group", "name": "项目组", "memberIds": ["alice", "bob"] }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 群组 ID，全局唯一 |
| `name` | string | ✅ | 群组名称 |
| `memberIds` | string[] | ❌ | 初始成员列表，不存在的用户 ID 自动忽略 |

**响应** `201 Created`：群组对象

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `id` 或 `name` 缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `409` | 群组 ID 已存在 |

---

#### `POST /api/admin/groups/:id/members`

向群组添加成员。

**认证**：Admin JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `userId` | string | ✅ | 要添加的用户 ID |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `userId` 缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `404` | 群组或用户不存在 |

---

#### `DELETE /api/admin/groups/:id/members/:userId`

移除群组成员。

**认证**：Admin JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |
| `userId` | string | 要移除的用户 ID |

**请求体**：无

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `404` | 群组不存在 |

---

#### `DELETE /api/admin/groups/:id`

软删除群组。

**认证**：Admin JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 群组 ID |

**请求体**：无

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |
| `404` | 群组不存在 |

---

#### `GET /api/admin/messages`

搜索消息记录（按发送方、接收方、类型、topic 过滤，分页）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> admin 可查看全量消息；person 访问时，私聊消息只要发送方或接收方任一端在其成员管理可见范围内即可见；群聊消息按这些可见成员所在群组过滤，不要求当前 person 自己是群成员。

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `from` | string | ❌ | — | 按发送方 ID 过滤 |
| `to` | string | ❌ | — | 按接收方 ID 过滤（私聊对端或群组 ID） |
| `kind` | `direct\|group` | ❌ | — | 消息类型过滤 |
| `topicId` | string | ❌ | — | 按 topic ID 过滤；传 `__unassigned__` 查询未分配 topic 的消息 |
| `order` | `asc\|desc` | ❌ | `desc` | 时间排序方向 |
| `page` | number | ❌ | 1 | 页码 |
| `pageSize` | number | ❌ | 20 | 每页条数，最大 100 |

**请求体**：无

**响应** `200 OK`
```json
{ "total": 100, "page": 1, "pageSize": 20, "items": [...] }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/configs/runtime-mode`

返回容器运行时模式。该值来自环境变量 `SABIO_CONTAINER_RUNTIME`，不写入 `system_configs`。

**认证**：Admin JWT 或 person admin-scope JWT

**响应** `200 OK`
```json
{ "mode": "k8s" }
```

`mode` 可为 `k8s`、`docker` 或空字符串。

---

#### `GET /api/admin/configs`

获取所有系统配置。接口返回 `system_configs` 中实际保存的原始值；未设置的 key 返回空字符串。服务端运行时读取配置时才会套用系统默认值。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**请求体**：无

**响应** `200 OK`
```json
[
  { "key": "rules.default", "value": "..." },
  { "key": "persona.default", "value": "..." },
  { "key": "storage.base_path", "value": "" }
]
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/configs/:key`

读取单项系统配置。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `key` | string | 配置 key，见下表 |

**合法 key**

| key | 说明 | 默认值 |
|-----|------|--------|
| `rules.default` | 全局默认工作守则（Markdown） | — |
| `persona.default` | 全局默认 agent 人设（Markdown） | — |
| `agent.runtime.image` | agent 镜像配置 | — |
| `agent.runtime.env` | agent 运行环境配置 | — |
| `agent.runtime.skip_version_check_runtimes` | 跳过运行时版本校验的 runtime 列表（JSON 数组字符串） | `[]` |
| `paseo.runtime.image` | paseo runtime 镜像配置 | — |
| `paseo.runtime.env` | paseo runtime 环境变量配置 | — |
| `storage.base_path` | 共享存储根目录（绝对路径） | `/mnt/agent/share` |
| `storage.dir.avatar` | 头像存储子目录（相对路径） | `avatar` |
| `storage.dir.attachments` | 聊天附件存储子目录 | `session/attachments` |
| `storage.dir.skills` | 技能包存储子目录 | `skills` |
| `agent.workspace.base_path` | agent 工作区根目录 | — |
| `wfe.url` | WFE 服务地址 | — |
| `wfe.dir.tasks` | WFE 任务目录 | `/mnt/agent/workflow` |
| `k8s.control_namespace` | Sabio server 所在 namespace | `sabio-agents` |
| `k8s.agent_namespace` | agent Deployment/Secret/Pod 所在 namespace | `sabio-agents` |
| `k8s.image_pull_secret` | agent Pod 拉取私有镜像使用的 imagePullSecret | `harbor-ops` |
| `k8s.storage.pvc` | 共享存储 PVC 名称 | `sabio-storage` |
| `k8s.tasks.pvc` | 工作流任务目录 PVC 名称 | `sabio-tasks` |
| `k8s.workspace.pvc` | agent 工作区 PVC 名称 | `sabio-workspace` |
| `k8s.workspace.mount_path` | agent 工作区容器内挂载路径 | `/mnt/agent/workspace` |
| `k8s.server.service_account_name` | Sabio server ServiceAccount 名称 | `sabio-server` |
| `k8s.agent.resources.default_cpu_request` | agent 容器默认 CPU request | `250m` |
| `k8s.agent.resources.default_memory_request` | agent 容器默认内存 request | `512Mi` |
| `k8s.agent.resources.default_cpu_limit` | agent 容器默认 CPU limit | `2` |
| `k8s.agent.resources.default_memory_limit` | agent 容器默认内存 limit | `4Gi` |
| `k8s.node_selector` | agent Pod nodeSelector，格式 `key=value,key2=value2` | `kd.io/node-pool=app` |
| `k8s.image_pull_policy` | agent 镜像拉取策略 | `IfNotPresent` |
| `k8s.init_container.image` | 初始化 PVC subPath 目录使用的 initContainer 镜像 | `busybox:1.36` |
| `k8s.security_context.fs_group` | Pod 级 fsGroup | `1000` |
| `k8s.security_context.run_as_user` | agent 容器运行 uid | — |
| `k8s.security_context.run_as_group` | agent 容器运行 gid | — |
| `k8s.operation.concurrency` | 批量 start/stop/restart 最大并发数 | `5` |
| `k8s.operation.timeout_ms` | 批量操作中单个成员的超时时间（ms） | `60000` |
| `channel_priority` | 消息渠道优先级配置 | — |

**请求体**：无

**响应** `200 OK`
```json
{ "key": "rules.default", "value": "..." }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | key 不在合法列表中 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `PUT /api/admin/configs/:key`

更新单项系统配置。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> `storage.base_path`、`wfe.dir.tasks` 和 `k8s.workspace.mount_path` 必须是以 `/` 开头的绝对路径；`storage.dir.*` 必须是相对路径，不含 `..`。K8s 相关配置还会校验 DNS-1123 名称、资源规格、nodeSelector、镜像拉取策略、uid/gid 和批量操作正整数等格式；`agent.runtime.skip_version_check_runtimes` 必须是 JSON 字符串数组或 runtime 到 boolean 的 JSON 对象。

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `key` | string | 配置 key（同上表） |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `value` | string | ✅ | 配置值 |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | key 非法、`value` 缺失或配置值格式校验失败 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/logs/engine`

获取引擎日志（从 PM2 日志文件中过滤 `[engine:` 前缀的行，分页，最新内容在前）。

**认证**：Admin JWT

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `page` | number | ❌ | 1 | 页码 |
| `pageSize` | number | ❌ | 100 | 每页行数，最大 500 |

**请求体**：无

**响应** `200 OK`
```json
{ "lines": ["[engine:xxx] log line"], "total": 200, "page": 1, "pageSize": 100, "pages": 2 }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

#### `GET /api/admin/logs`

获取 PM2 服务日志（out 或 error），分页，最新内容在前。

**认证**：Admin JWT

**Query 参数**

| 参数 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `type` | `out\|error` | ❌ | `out` | 日志类型：`out` 标准输出，`error` 错误输出 |
| `page` | number | ❌ | 1 | 页码 |
| `pageSize` | number | ❌ | 100 | 每页行数，最大 500 |

**请求体**：无

**响应** `200 OK`
```json
{ "lines": ["log line content"], "total": 500, "page": 1, "pageSize": 100, "pages": 5 }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

### 管理后台-公司

#### `GET /api/admin/companies`

获取公司列表。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> admin 可返回全量（支持 `owner_id` 过滤）；person 返回 `getPersonVisibleCompanyScope()` 计算出的可见公司范围，包含自己名下公司以及当前所在公司等成员管理可见范围内的公司，且忽略 `owner_id` 参数。

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `keyword` | string | ❌ | 按公司名称模糊搜索 |
| `owner_id` | string | ❌ | 按 owner 用户 ID 过滤（admin 可用，person 访问时此参数被忽略） |

**请求体**：无

**响应** `200 OK`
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

| 字段 | 说明 |
|------|------|
| `is_default` | `1` 表示该 owner 的默认公司 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/companies/all-by-owner`

按 owner 分组返回所有公司列表（仅 admin）。

**认证**：Admin JWT

**请求体**：无

**响应** `200 OK`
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---

#### `POST /api/admin/companies`

创建公司。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**请求体**
```json
{ "name": "新公司", "owner_id": "alice" }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | ✅ | 公司名称 |
| `owner_id` | string | admin 必填 | 所有者 ID（必须是 person）；person 访问时忽略，自动设为自己 |

**响应** `201 Created`：公司对象

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `name` 缺失，或 admin 未传 `owner_id`，或 `owner_id` 不是 person 账号 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

### 管理后台-Agent 模版

#### `GET /api/admin/agent-templates`

获取 Agent 模版列表（按创建时间升序，含创建人名称）。admin 和 person 均返回**全量**列表（不限创建人）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**请求体**：无

**响应** `200 OK`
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

| 字段 | 说明 |
|------|------|
| `toolkits` | 勾选的工具函数列表，每项含 `function_id` |
| `toolkit_configs` | 模板级工具参数默认值，结构为 `toolkit_id -> param_name -> value`；列表接口会返回该字段 |
| `skills` | 绑定的技能 ID 列表 |
| `created_by` | 创建者用户 ID，admin 创建时为 `null` |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `POST /api/admin/agent-templates`

创建 Agent 模版。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**请求体**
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

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | ✅ | 模版名称，全局唯一 |
| `description` | string\|null | ❌ | 模版描述 |
| `persona` | string\|null | ❌ | agent 人设 |
| `toolkits` | `{function_id: string}[]` | ❌ | 勾选的工具函数列表 |
| `toolkit_configs` | object\|null | ❌ | 模板级工具参数默认值；保存时会过滤空值，并清理不属于当前 `toolkits` 的 toolkit 配置 |
| `skills` | string[] | ❌ | 绑定的技能 ID 列表 |

**响应** `201 Created`：模版对象

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `name` 缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `409` | 模版名称已存在 |

---

#### `GET /api/admin/agent-templates/:id`

获取模版详情。admin 和 person 均可查看任意模版。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 模版 ID |

**请求体**：无

**响应** `200 OK`：模版对象（同列表中的单项结构）

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `404` | 模版不存在 |

---

#### `GET /api/admin/agent-templates/:id/toolkit-configs`

获取模版已选工具的可配置参数定义及模板级默认值。该接口不绑定具体成员运行时，仅用于编辑模板默认值。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**响应** `200 OK`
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

**错误**：`401` 未认证或 token 无效，`403` 无权限，`404` 模版不存在。

---

#### `PUT /api/admin/agent-templates/:id`

更新模版。person 只能更新**自己创建**的模版；admin 可更新任意模版。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 模版 ID |

**请求体**（所有字段均为可选）：同创建接口

**响应** `200 OK`：更新后的模版对象

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | person 尝试修改他人创建的模版 |
| `404` | 模版不存在 |
| `409` | 模版名称已被其他模版占用 |

---

#### `DELETE /api/admin/agent-templates/:id`

删除模版。person 只能删除**自己创建**的模版；admin 可删除任意模版。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 模版 ID |

**请求体**：无

**响应** `204 No Content`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | person 尝试删除他人创建的模版 |
| `404` | 模版不存在 |

---

### 管理后台-工具市场

#### `GET /api/admin/agent-tools`

获取工具市场列表（toolkit + function 二级树）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `q` | string | ❌ | 关键字搜索（匹配 toolkit 或 function 名/描述） |
| `source` | `agno\|mcp\|custom` | ❌ | 按工具来源过滤 |
| `image_name` | string | ❌ | 按镜像名过滤 |
| `image_tag` | string | ❌ | 按镜像 tag 过滤 |
| `agno_version` | string | ❌ | 按 agno 版本过滤 |
| `show_disabled` | `true\|false` | ❌ | 默认 `true`（显示全部）；传 `false` 只显示已启用的 |

**请求体**：无

**响应** `200 OK`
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/agent-tools/:toolkitId/mcp-scan-status`

查询某个 MCP toolkit 最近一次扫描状态。

**认证**：Admin JWT 或 person admin-scope JWT

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `server_id` | string | ❌ | 指定 MCP Server ID |

**响应** `200 OK`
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

未找到时返回 `null`。

---

#### `GET /api/admin/agent-tools/filters`

获取工具市场可用筛选项（`image_name` / `image_tag` / `agno_version` 的去重列表）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**请求体**：无

**响应** `200 OK`
```json
{ "imageNames": ["my-agent"], "imageTags": ["v1.0"], "agnoVersions": ["1.4.4"] }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/agent-tools/:toolkitId/support`

查询某 toolkit 的版本支持记录（agno 和 mcp 来源返回不同字段结构）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `toolkitId` | string | Toolkit ID |

**请求体**：无

**响应** `200 OK`（agno 来源）
```json
{
  "source": "agno",
  "rows": [
    { "image_name": "my-agent", "image_tag": "v1.0", "agno_version": "1.4.4", "missing_deps": null, "reported_at": 1746340000000 }
  ]
}
```

**响应** `200 OK`（mcp 来源）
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/agent-toolkit-functions/:functionId/support`

查询某 function 的版本支持记录。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `functionId` | string | Function ID |

**请求体**：无

**响应** `200 OK`：同 toolkit support 接口结构；MCP 来源记录同样包含 `toolkit_id`、`scan_state` 和派生后的 `scan_status`。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `PUT /api/admin/agent-toolkits/:id/enabled`

启用或禁用某 toolkit。有缺失依赖时不允许启用。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | Toolkit ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` 启用，`false` 禁用 |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `enabled` 字段缺失，或存在缺失依赖时尝试启用 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `PUT /api/admin/agent-toolkit-functions/:id/enabled`

启用或禁用某 function。所属 toolkit 有缺失依赖时不允许启用。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | Function ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` 启用，`false` 禁用 |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `enabled` 字段缺失，或所属 toolkit 存在缺失依赖时尝试启用 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

### 管理后台-技能市场

#### `GET /api/admin/skills`

获取技能列表（按创建时间降序）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `q` | string | ❌ | 按技能名称模糊搜索 |
| `enabled` | `0\|1` | ❌ | 过滤启用/禁用状态 |

**请求体**：无

**响应** `200 OK`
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

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `POST /api/admin/skills/upload`

上传技能包。支持 `.zip` / `.tar` / `.tar.gz` / `.tgz` 格式，`multipart/form-data` 提交。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

> 文件规范要求：
> - 压缩包内须包含 `skill.md`（大小写不敏感）
> - `skill.md` 须有 YAML front matter，包含有效的 `name` 字段
> - 页面上传允许覆盖同名 skill（按 `name` 排重），复用原有 ID，避免模版引用失效
> - 文件大小上限 10MB

**请求体**：`multipart/form-data`，文件字段名任意

**响应** `200 OK`
```json
{ "id": "skill-uuid", "name": "skill-creator", "description": "...", "enabled": true }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | 格式不支持 / 未找到 skill.md / name 字段缺失或无效 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足，或存储目录无写入权限 |
| `413` | 文件超过 10MB |

---

#### `PUT /api/admin/skills/:id/enabled`

启用或禁用技能。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 技能 ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` 启用，`false` 禁用 |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `enabled` 字段缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `DELETE /api/admin/skills/:id`

删除技能（同时删除服务器上对应的存储目录）。

**认证**：Admin JWT 或 person JWT（`scope: 'admin'`）

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | 技能 ID |

**请求体**：无

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `404` | 技能不存在 |

---

### 管理后台-MCP Server

#### `GET /api/admin/mcp-servers`

获取 MCP Server 列表。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**：无

**响应** `200 OK`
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

> MCP Server 对象本身不包含 `name` 字段；工具名称在关联的 MCP toolkit（`agent_toolkits.name`）上维护。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `GET /api/admin/mcp-servers/:id`

获取单个 MCP Server 详情。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | MCP Server ID |

**请求体**：无

**响应** `200 OK`：单个 Server 对象（同列表结构）

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `404` | Server 不存在 |

---

#### `POST /api/admin/mcp-servers`

新增 MCP Server 并关联到指定 toolkit。按 `(transport, url, command, version)` 排重：已存在则复用 server id 并更新 `env_vars`/`description`；新建时会异步触发工具扫描。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**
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

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `toolkit_id` | string | 二选一 | 关联已有 toolkit 的 ID |
| `toolkit_name` | string | 二选一 | 新建 mcp toolkit 的名称 |
| `transport` | `sse\|streamable-http` | ✅ | 传输协议 |
| `url` | string | ✅ | 服务端点 URL |
| `version` | string | ❌ | 版本号 |
| `description` | string | ❌ | 描述 |
| `env_vars` | array | ❌ | 环境变量列表，每项含 `key`、`value`、`secret`（是否敏感） |

**响应** `201 Created`：`{ "id": "srv_abc", "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `transport` 或 `url` 缺失，或 `toolkit_id`/`toolkit_name` 均未传 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `PUT /api/admin/mcp-servers/by-toolkit/:toolkitId`

更新指定 toolkit 关联的 MCP Server 连接配置。按连接信息排重，始终触发工具重新扫描。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `toolkitId` | string | Toolkit ID |

**请求体**：同新增接口（`transport`、`url` 必填，`name` 可选用于更新 toolkit 名称）

**响应** `200 OK`：`{ "ok": true, "server_id": "srv_abc" }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `transport` 或 `url` 缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `404` | toolkit 不存在 |

---

#### `PUT /api/admin/mcp-servers/:id`

更新指定 server 的 `env_vars` / `description`（不修改连接信息）。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | MCP Server ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `description` | string | ❌ | 描述 |
| `env_vars` | array | ❌ | 新的环境变量列表（全量替换） |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `404` | Server 不存在 |

---

#### `POST /api/admin/mcp-servers/:id/scan`

手动触发 MCP Server 扫描。仅支持 `sse` 和 `streamable-http` 类型。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**
```json
{ "env_vars": [{ "key": "TOKEN", "value": "xxx", "secret": true }] }
```

**响应** `200 OK`
```json
{ "ok": true, "toolkitId": "tk_x", "serverId": "srv_x" }
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | Server transport 不支持扫描、URL 为空，或未关联 toolkit |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |
| `404` | Server 不存在 |

---

#### `PUT /api/admin/mcp-servers/:id/enabled`

启用或禁用 MCP Server，同步更新关联 toolkit 的 enabled 状态。当前实现未校验 server 是否存在，更新不存在的 ID 也会返回 `{ "ok": true }`，可视为幂等操作。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | MCP Server ID |

**请求体**

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `enabled` | boolean | ✅ | `true` 启用，`false` 禁用 |

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `enabled` 字段缺失 |
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

---

#### `DELETE /api/admin/mcp-servers/:id`

删除 MCP Server。如无其他 server 关联该 toolkit，则同时删除关联 toolkit。

**认证**：Admin JWT 或 person admin-scope JWT

**路径参数**

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | string | MCP Server ID |

**请求体**：无

**响应** `200 OK`：`{ "ok": true }`

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 无权限或认证类型不满足 |

> 当前实现未先校验 server 是否存在；删除不存在的 ID 也会返回 `{ "ok": true }`。

---

### 管理后台-容器管理

容器接口只支持 `kind=agent`、`runtime=agno|paseo`、`launch_mode=container` 的用户。

**认证**：Admin JWT 或 person admin-scope JWT

#### `GET /api/admin/users/:userId/container/status`

**认证**：Admin JWT 或 person admin-scope JWT

返回容器或 K8s Deployment/Pod 状态。

**响应** `200 OK`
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

**认证**：Admin JWT 或 person admin-scope JWT

启动容器运行时，响应同 status。

#### `POST /api/admin/users/:userId/container/stop`

**认证**：Admin JWT 或 person admin-scope JWT

停止运行时。Docker 删除容器，K8s 将 Deployment 缩容到 0。

**响应** `200 OK`
```json
{ "ok": true }
```

#### `GET /api/admin/users/:userId/container/logs`

**认证**：Admin JWT 或 person admin-scope JWT

获取最近 N 行日志。

**Query 参数**：`tail` 默认 `200`，范围 `1..1000`。

**响应** `200 OK`
```json
{ "lines": ["log line"] }
```

#### `GET /api/admin/users/:userId/container/logs/export`

**认证**：Admin JWT 或 person admin-scope JWT

导出全量日志文本，响应 `text/plain; charset=utf-8`，带 `Content-Disposition` 下载文件名。

**响应** `200 OK`：纯文本文件内容，不是 JSON。

```http
Content-Type: text/plain; charset=utf-8
Content-Disposition: attachment; filename="sabio-agent-agent_x-logs-1746340000000.txt"
```

```text
log line 1
log line 2
```

#### `GET /api/admin/users/:userId/container/logs/stream`

**认证**：Admin JWT 或 person admin-scope JWT

实时日志 SSE，响应 `text/event-stream`，每条日志以 `data: "<line>"` 发送。

**响应** `200 OK`：SSE 事件流，不是 JSON。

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

**认证**：Admin JWT 或 person admin-scope JWT

清理运行时资源，不删除工作区数据。

**响应** `200 OK`
```json
{ "ok": true }
```

#### `POST /api/admin/containers/batch-start`
#### `POST /api/admin/containers/batch-stop`
#### `POST /api/admin/containers/batch-restart`

批量启动、停止或重启容器。

**认证**：Admin JWT 或 person admin-scope JWT

**请求体**
```json
{ "userIds": ["agent_1", "agent_2"] }
```

**响应** `200 OK`
```json
{
  "results": [
    { "userId": "agent_1", "ok": true, "status": "running", "warnings": [], "error": null, "error_code": null }
  ]
}
```

`batch-start` 和 `batch-restart` 的成功项包含 `status` / `warnings`；`batch-stop` 的成功项只包含 `userId`、`ok`、`error`、`error_code`。

**通用错误**：`404 containerUserNotFound`、`400 containerConfigMissing`、`503 containerRuntimeNotAvailable`、`500 container*Failed`。

---

### WFE 上报与代理

#### `ALL /wfe/*`

WFE HTTP 反向代理。`/wfe/<path>` 会转发到已上报 `wfe.url` 的 `/api/workflow/<path>`。

**认证**：Admin JWT 或 person admin-scope JWT

person 访问时会按成员管理可见范围注入 `createdByIn`；若前端传入的 `createdBy` 在白名单内，则保留该单值过滤。

**错误**：`503 WFE_NOT_CONNECTED`、`502 WFE_UNREACHABLE`。

---

### 测试工具

#### `POST /api/admin/test/cleanup`

测试数据硬删接口，任何环境均可调用。

**认证**：Admin JWT

> ⚠️ **危险操作**：此接口会永久硬删数据，仅用于自动化测试后清理测试数据，**禁止在生产业务中使用**。

**请求体**
```json
{
  "messageIds":         ["msg_abc"],
  "broadcastIds":       ["bcast_abc"],
  "softDeletedUserIds": ["user_abc"],
  "softDeletedGroupIds": ["grp_abc"],
  "companyIds":         ["company_abc"]
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `messageIds` | string[] | ❌ | 要硬删的消息 ID 列表 |
| `broadcastIds` | string[] | ❌ | 要硬删的广播 ID 列表 |
| `softDeletedUserIds` | string[] | ❌ | 已软删除的用户 ID 列表（连同其名下公司一并硬删） |
| `softDeletedGroupIds` | string[] | ❌ | 已软删除的群组 ID 列表 |
| `companyIds` | string[] | ❌ | 要直接硬删的公司 ID 列表 |

**响应** `200 OK`
```json
{ "ok": true, "deletedMsgs": 1, "deletedBroadcasts": 0, "deletedUsers": 1, "deletedGroups": 0, "deletedCompanies": 1 }
```

| 字段 | 说明 |
|------|------|
| `deletedMsgs` | 实际删除的消息数量 |
| `deletedBroadcasts` | 实际删除的广播数量 |
| `deletedUsers` | 实际删除的用户数量 |
| `deletedGroups` | 实际删除的群组数量 |
| `deletedCompanies` | 实际删除的公司数量 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 Admin 权限 |

---
