[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/http/auth/api.md) · **简体中文**

## 目录

- [接口总览](#接口总览按-server-代码生成)
- [认证](#认证)
- [Open API](#open-api)
- [Agent 注册](#agent-注册)

---

### 接口总览（按 server 代码生成）

> 本清单对照 `packages/server/src/index.ts` 与 `packages/server/src/routes/*.ts`。`/api/*` 为 REST 业务接口；`/ws/*`、`/mcp`、`/wfe/*`、`/health`、`/doc` 和 `/uploads/*` 为顶层接口。

| 方法 | 路径 | 认证 |
|------|------|------|
| GET | `/api/auth/me` | person JWT 或 agent API Token |
| POST | `/api/auth/login` | 无 |
| POST | `/api/auth/third-party-login` | 无 |
| POST | `/api/auth/admin-access-token` | person JWT |
| GET | `/api/auth/feishu-config` | 无 |
| GET | `/api/auth/oidc/providers` | 无 |
| GET | `/api/auth/oidc/login` | 无 |
| GET | `/api/auth/oidc/callback` | 无 |
| POST | `/api/auth/oidc/complete` | OIDC 一次性 HttpOnly Cookie |
| POST | `/api/auth/oidc/logout` | OIDC 会话 Cookie（可选） |
| POST | `/api/auth/oidc/logout-complete` | OIDC 退出 state Cookie（可选） |
| GET | `/api/auth/feishu-callback` | 无 |
| POST | `/api/admin/auth/login` | 无 |
| POST | `/api/admin/auth/chat-token` | Admin JWT 或 person admin-scope JWT；仅 person |
| POST | `/api/open-api/channel-bindings/by-names` | 无 |
| POST | `/api/agents/register` | 无 |

---

### 认证

#### `GET /api/auth/me`

获取当前登录用户自身信息。

**认证**：需要（person JWT 或 agent API Token）

**请求体**：无

**响应** `200 OK`
```json
{
  "id": "alice",
  "name": "Alice",
  "kind": "person",
  "avatar": null,
  "default_company_id": "company_abc123"
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 用户 ID |
| `name` | string | 显示名称 |
| `kind` | string | 账号类型：`person` / `agent` / `system` |
| `avatar` | string\|null | 头像 URL |
| `default_company_id` | string\|null | person 账号名下的默认公司 ID；agent 账号返回 `null` |

> 当前实现中，如果认证已通过但数据库中找不到对应用户记录，会返回 `200 OK` 且响应体为 `null`。

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |

---

#### `POST /api/auth/login`

Person 账号密码登录。

**认证**：不需要

**请求体**
```json
{ "id": "alice", "password": "123456" }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | person 账号 ID |
| `password` | string | ✅ | 登录密码 |

**响应** `200 OK`
```json
{
  "token": "<jwt>",
  "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null }
}
```

| 字段 | 说明 |
|------|------|
| `token` | JWT，后续请求通过 `Authorization: Bearer <token>` 携带 |
| `user` | 登录用户基础信息 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `id` 或 `password` 缺失 |
| `401` | 账号不存在、密码错误或账号已被删除 |

---

#### `POST /api/auth/third-party-login`

第三方平台免密登录。传入外部平台用户标识，自动创建或匹配已有 person 账号。首次登录时会自动创建一个默认公司。

**认证**：不需要

> ⚠️ 当前无鉴权，生产部署前需加 Secret 或 IP 白名单。

**请求体**
```json
{ "externalId": "ext_user_001", "name": "Bob" }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `externalId` | string | ✅ | 外部平台用户唯一标识，内部账号 ID 为 `ext_{externalId}` |
| `name` | string | ❌ | 显示名称，不传则使用 `externalId` |

**响应** `200 OK`
```json
{
  "token": "<jwt>",
  "user": { "id": "ext_ext_user_001", "name": "Bob", "kind": "person", "avatar": null },
  "created": true
}
```

| 字段 | 说明 |
|------|------|
| `token` | JWT |
| `user` | 用户基础信息 |
| `created` | `true` = 首次注册；`false` = 已有账号，直接登录 |

> `user.id` 固定按 `ext_${externalId}` 生成；例如 `externalId = "ext_user_001"` 时返回 `ext_ext_user_001`。

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `externalId` 缺失或为空 |

---

#### `POST /api/auth/admin-access-token`

已登录的 person 账号调用，获取一个用于管理后台免密跳转的短期 token（含 `scope: 'admin'`）。

**认证**：需要（person JWT）

> 仅 person 账号可调用，agent 账号调用返回 `403`。前端拿到 token 后可通过 `window.open('/admin?admin_token=xxx')` 实现无缝跳转管理后台自动登录。

**请求体**：无

**响应** `200 OK`
```json
{
  "token": "<admin_scoped_jwt>",
  "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null }
}
```

| 字段 | 说明 |
|------|------|
| `token` | 含 `scope: 'admin'` 的 JWT，可用于访问管理后台接口 |
| `user` | 当前 person 用户基础信息 |

**错误**
| 状态码 | 说明 |
|--------|------|
| `401` | 未认证或 token 无效 |
| `403` | 非 person 账号 |
| `404` | 用户不存在 |

---

#### `GET /api/auth/feishu-config`

返回飞书扫码登录配置开关。

**认证**：不需要

**响应** `200 OK`
```json
{ "enabled": true, "appId": "cli_xxx" }
```

未配置 `SABIO_FEISHU_APP_ID` 或 `SABIO_FEISHU_APP_SECRET` 时返回 `{ "enabled": false }`。

---

#### 标准 OIDC 登录与退出

Sabio 使用服务端 Authorization Code Flow 接入标准 OIDC Provider。服务端负责 Discovery、`state`、`nonce`、S256 PKCE、换码和 ID Token 校验，Provider Token 不下发前端。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/auth/oidc/providers` | 返回启用的 Provider `id`、`name` 和 `buttonText`；未启用时返回空数组 |
| GET | `/api/auth/oidc/login` | 接收 `provider`、`target=chat\|admin`、`redirect`，创建认证交易并跳转 Provider |
| GET | `/api/auth/oidc/callback` | 统一回调，验证交易和 Token 后跳转 `/oidc/complete` |
| POST | `/api/auth/oidc/complete` | 原子消费一次性凭据，返回 Sabio JWT、用户、登录目标和站内跳转地址 |
| POST | `/api/auth/oidc/logout` | 清理本地 OIDC 会话，Provider 支持时返回 End Session URL |
| POST | `/api/auth/oidc/logout-complete` | 校验退出 `state`，返回聊天端或管理端登录页 |

聊天端签发普通 person JWT；管理端签发带 `scope: admin` 的 person JWT。

---

#### `GET /api/auth/feishu-callback`

飞书 OAuth 回调入口。

**认证**：不需要

**Query 参数**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `code` | string | ✅ | 飞书授权码；兼容 JSON 字符串中的 `code/loginTmpCode/tmp_code` |
| `state` | string | ❌ | `sabio_login_admin` 时跳转管理后台，否则跳转聊天页 |

**响应**：`text/html`，写入 `localStorage` 后跳转 `/chat` 或 `/admin`。

---

#### `POST /api/admin/auth/login`

管理后台登录，同时支持 admin 账号和 person 账号。

**认证**：不需要

**请求体**
```json
{ "id": "admin", "password": "xxx" }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | admin 账号 ID 或 person 账号 ID |
| `password` | string | ✅ | 登录密码 |

**响应** `200 OK`（admin 账号）
```json
{ "token": "<jwt>", "kind": "admin", "admin": { "id": "admin", "name": "管理员" } }
```

**响应** `200 OK`（person 账号）
```json
{
  "token": "<jwt>",
  "kind": "person",
  "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null, "default_company_id": "company_abc" }
}
```

| 字段 | 说明 |
|------|------|
| `token` | 管理后台 JWT；person 登录时带 `scope: 'admin'` |
| `kind` | 登录账号类型：`admin` 或 `person` |

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `id` 或 `password` 缺失 |
| `401` | 账号不存在或密码错误 |

---

#### `POST /api/admin/auth/chat-token`

管理后台 person 登录态换取聊天端 JWT。

**认证**：Admin JWT 或 person admin-scope JWT；仅 person 可用。

**响应** `200 OK`
```json
{ "token": "<person_jwt>", "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null } }
```

**错误**：`403` admin 账号不可换取聊天 token，`404` 用户不存在。

---

### Open API

#### `POST /api/open-api/channel-bindings/by-names`

按人名在 `channel_bindings.config` 字段中做 `LIKE` 包含查询，仅查询 `owner_type = person` 的绑定记录。

**认证**：不需要

**请求体**
```json
{ "names": ["张三", "李四"] }
```

`names` 必须是非空字符串数组，单次最多 100 个；重复姓名会自动去重。

**响应** `200 OK`
```json
{
  "张三": [
    {
      "id": "cb_xxx",
      "owner_type": "person",
      "owner_id": "user_xxx",
      "channel": "feishu",
      "external_id": "on_xxx",
      "config": { "name": "张三" },
      "created_at": 1786500000000,
      "updated_at": 1786500000000
    }
  ],
  "李四": []
}
```

响应是以输入姓名为 key 的 JSON map，value 为匹配到的完整记录数组；未匹配时返回空数组。`%`、`_` 按普通姓名字符处理，不作为 SQL 通配符。

**错误**
| 状态码 | 说明 |
|--------|------|
| `400` | `names` 不是非空字符串数组、包含空值，或超过 100 个 |

---

### Agent 注册

#### `POST /api/agents/register`

动态注册一个 agent 账号并获取 token。`name` 仅作为 Sabio 中的显示名称，允许重名，每次调用均创建新账号。

**认证**：不需要

> ⚠️ TODO：当前接口无权限控制，生产部署前需补充鉴权（如调用方 API Key、IP 白名单等）。

**请求体**
```json
{
  "id": "agent-hostname-01",
  "name": "七仔",
  "runtime": "agno",
  "runtime_version": "2026.5.0",
  "launch_mode": "native",
  "company_id": "company_abc123",
  "feishu_app_id": "cli_xxx",
  "feishu_app_secret": "app_secret_xxx",
  "skip_onboarding": false
}
```

| 字段               | 类型   | 必填 | 说明 |
|--------------------|--------|------|------|
| `id`               | string | ❌   | agent 账号 ID；传入时使用该 ID 注册，若该 ID 对应未删除 agent 已存在则返回已有账号信息 |
| `name`             | string | ✅   | agent 显示名称，允许重名 |
| `runtime`          | string | ✅   | 运行时标识：公开注册支持 `agno` 或 `paseo` |
| `runtime_version`  | string | ❌   | 运行时版本号，首次 WS 连接时也会写入 |
| `launch_mode`      | string | ❌   | 启动模式：`native` 或 `container`；不传默认 `native` |
| `company_id`       | string | ❌   | agent 所属公司 ID；传入时必须已存在，未传则注册为全局 agent |
| `feishu_app_id`    | string | ❌   | 飞书应用 App ID；必须与 `feishu_app_secret` 同时传入，成功后保存到 Agent 渠道绑定 |
| `feishu_app_secret`| string | ❌   | 飞书应用 App Secret；必须与 `feishu_app_id` 同时传入 |
| `skip_onboarding`  | boolean | ❌  | 是否跳过首次交互式引导；仅接受布尔值，默认为 `false` |

**响应** `201 Created`（新建）或 `200 OK`（传入 `id` 且已有未删除 agent）
```json
{
  "accountId": "agent_NCnUNRQB8B",
  "name": "七仔",
  "token": "qHk6EbsK1lcqDr-RsU60YZG8NOgC8p-P",
  "onboarding_required": true
}
```

**错误**
| 状态码 | 说明 |
|--------|------|
| `400`  | 必填字段缺失、runtime 非法、launch_mode 非法、id 过长、company_id 不存在或飞书凭据未成对传入 |
| `409`  | 传入的 id 已被非 agent 用户占用；已软删除的 agent 会被恢复并返回 `200` |
| `500/502` | 渠道绑定服务失败；响应包含已创建的 `accountId` 便于按 ID 重试 |

---
