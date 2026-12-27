**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api/http/auth/api.zh-CN.md)

## Contents

- [API overview](#api-overview)
- [Authentication](#authentication)
- [Open API](#open-api)
- [Agent registration](#agent-registration)

---

### API overview

> Based on `packages/server/src/index.ts` and `packages/server/src/routes/*.ts`. REST endpoints use `/api/*`. Top-level routes include `/ws/*`, `/mcp`, `/wfe/*`, `/health`, `/doc` and `/uploads/*`.

| Method | Path | Authentication |
|------|------|------|
| GET | `/api/auth/me` | person JWT or agent API token |
| POST | `/api/auth/login` | None |
| POST | `/api/auth/third-party-login` | None |
| POST | `/api/auth/admin-access-token` | person JWT |
| GET | `/api/auth/feishu-config` | None |
| GET | `/api/auth/oidc/providers` | None |
| GET | `/api/auth/oidc/login` | None |
| GET | `/api/auth/oidc/callback` | None |
| POST | `/api/auth/oidc/complete` | OIDC One-time HttpOnly Cookie |
| POST | `/api/auth/oidc/logout` | OIDC Session Cookie (optional) |
| POST | `/api/auth/oidc/logout-complete` | OIDC Exit State Cookie (optional) |
| GET | `/api/auth/feishu-callback` | None |
| POST | `/api/admin/auth/login` | None |
| POST | `/api/admin/auth/chat-token` | Admin JWT or person admin-scope JWT; Only person |
| POST | `/api/open-api/channel-bindings/by-names` | None |
| POST | `/api/agents/register` | None |

---

### Authentication

#### `GET /api/auth/me`

Fetch the current login user's own information.

**Authentication**: Person JWT or agent API token

**Request body**: None

**Response** `200 OK`
```json
{
  "id": "alice",
  "name": "Alice",
  "kind": "person",
  "avatar": null,
  "default_company_id": "company_abc123"
}
```

| field | Type | Description |
|------|------|------|
| `id` | string | User ID |
| `name` | string | Show Name |
| `kind` | string | Account type: `person` / `agent` / `system` |
| `avatar` | string\|null | Header URL |
| `default_company_id` | string\|null | Default ID for person account; agent account returns `null` |

> At present, if authentication is passed but no corresponding user records are found in the database, `200 OK` returns and `null` answers are available.

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |

---

#### `POST /api/auth/login`

Person Account password login.

**Authentication**: None

**Request body**
```json
{ "id": "alice", "password": "123456" }
```

| field | Type | Required | Description |
|------|------|------|------|
| `id` | string | ✅ | person Account ID |
| `password` | string | ✅ | Login Password |

**Response** `200 OK`
```json
{
  "token": "<jwt>",
  "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null }
}
```

| field | Description |
|------|------|
| `token` | JWT, follow-up request passed `Authorization: Bearer <token>` |
| `user` | Login User Basic Information |

**error**
| Status Code | Description |
|--------|------|
| `400` | `id` or `password` is missing |
| `401` | Account does not exist, password error or account deleted |

---

#### `POST /api/auth/third-party-login`

Third-party platform secure access. Enter external platform user identifiers and automatically create or match an existing person account. Creates a default company automatically on first login.

**Authentication**: None

> **Warning** This endpoint has no authentication. Add a secret or an IP allowlist before deploying to production.

**Request body**
```json
{ "externalId": "ext_user_001", "name": "Bob" }
```

| field | Type | Required | Description |
|------|------|------|------|
| `externalId` | string | ✅ | Only user identifier for external platform, internal account ID is `ext_{externalId}` |
| `name` | string | ❌ | Show name, use `externalId` without passing |

**Response** `200 OK`
```json
{
  "token": "<jwt>",
  "user": { "id": "ext_ext_user_001", "name": "Bob", "kind": "person", "avatar": null },
  "created": true
}
```

| field | Description |
|------|------|
| `token` | JWT |
| `user` | User Basic Information |
| `created` | `true` = first registration; `false` = existing account, directly login |

> `user.id` Fixed `ext_${externalId}` generated; e. g. return `ext_ext_user_001` at `externalId = "ext_user_001"`.

**error**
| Status Code | Description |
|--------|------|
| `400` | `externalId` Missing or empty |

---

#### `POST /api/auth/admin-access-token`

The login person account calls for a short-term token (including `scope: 'admin'`) for admin console.

**Authentication**: Person JWT

> Only the person account is callable, agent account calls back `403`.A seamless jump of dmin console can be made by `window.open('/admin?admin_token=xxx')` when token is reached at the front end.

**Request body**: None

**Response** `200 OK`
```json
{
  "token": "<admin_scoped_jwt>",
  "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null }
}
```

| field | Description |
|------|------|
| `token` | JWT with `scope: 'admin'`, available for access to admin console interface |
| `user` | Current person user base information |

**error**
| Status Code | Description |
|--------|------|
| `401` | Missing or invalid token |
| `403` | Non-person account |
| `404` | User does not exist |

---

#### `GET /api/auth/feishu-config`

Return Feishu Scanning Login Configuration Switch.

**Authentication**: None

**Response** `200 OK`
```json
{ "enabled": true, "appId": "cli_xxx" }
```

Returns `{ "enabled": false }` when `SABIO_FEISHU_APP_ID` or `SABIO_FEISHU_APP_SECRET` is not configured.

---

#### Standard OIDC login and exit

Sabio Use service provider Autoration Code Flow access standard. The end-user is responsible for Discovery, `state`, `nonce`, S256 PKCE, Code Swap and ID Token verification, Provider Token does not lower the frontend.

| Method | Path | Description |
|------|------|------|
| GET | `/api/auth/oidc/providers` | Returns the enabledProvider `id`, `name` and `buttonText`; returns empty arrays when not enabled |
| GET | `/api/auth/oidc/login` | Accepts `provider`, `target=chat\|admin` and `redirect`. Creates an authentication transaction and redirects to the provider. |
| GET | `/api/auth/oidc/callback` | Unified callback, validate transactions and token post-jump `/oidc/complete` |
| POST | `/api/auth/oidc/complete` | A one-time certificate of atomic consumption, returning Sabio JWT, user, login target and in-station jump address |
| POST | `/api/auth/oidc/logout` | Clear local OIDC session, return End Session URL when supported byProvider |
| POST | `/api/auth/oidc/logout-complete` | Verify exit `state`, return chat or manage login page |

Chatend issues normal person JWT; manage end issuer's person JWT with `scope: admin`.

---

#### `GET /api/auth/feishu-callback`

Feishu Oouth callback entrance.

**Authentication**: None

**Query parameter**

| parameter | Type | Required | Description |
|------|------|------|------|
| `code` | string | ✅ | Feishu authorization code;compatible `code/loginTmpCode/tmp_code` in JSON string |
| `state` | string | ❌ | Jump on `sabio_login_admin` to admin console, otherwise skip chat pages |

**Response** : `text/html`, write `localStorage` and then jump `/chat` or `/admin`.

---

#### `POST /api/admin/auth/login`

admin console login while supporting the admin account and person account.

**Authentication**: None

**Request body**
```json
{ "id": "admin", "password": "xxx" }
```

| field | Type | Required | Description |
|------|------|------|------|
| `id` | string | ✅ | admin Account ID or person ID |
| `password` | string | ✅ | Login Password |

**Response** `200 OK` (admin account)
```json
{ "token": "<jwt>", "kind": "admin", "admin": { "id": "admin", "name": "管理员" } }
```

**Response** `200 OK` (person account)
```json
{
  "token": "<jwt>",
  "kind": "person",
  "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null, "default_company_id": "company_abc" }
}
```

| field | Description |
|------|------|
| `token` | admin console JWT;person login with `scope: 'admin'` |
| `kind` | Type of account login: `admin` or `person` |

**error**
| Status Code | Description |
|--------|------|
| `400` | `id` or `password` is missing |
| `401` | Account does not exist or password error |

---

#### `POST /api/admin/auth/chat-token`

admin contact person for chat.

**Authentication**: Admin JWT or admin-scoped person JWT. Only person accounts can use this operation.

**Response** `200 OK`
```json
{ "token": "<person_jwt>", "user": { "id": "alice", "name": "Alice", "kind": "person", "avatar": null } }
```

**error** : `403` admin account does not exist for chat token, `404` users.

---

### Open API

#### `POST /api/open-api/channel-bindings/by-names`

`LIKE` contains queries by name in `channel_bindings.config` fields, only the binding records of `owner_type = person`.

**Authentication**: None

**Request body**
```json
{ "names": ["张三", "李四"] }
```

`names` must be a non-empty string array of up to 100 single times; duplicate names automatically remove weights.

**Response** `200 OK`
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

Response is a complete log array matched by JSON Map, value; Return empty arrays when matching is not possible.`%`, `_` is processed by normal name characters, not as SQL wildcards.

**error**
| Status Code | Description |
|--------|------|
| `400` | `names` is not a non-empty string array, contains empty values or more than 100 |

---

### Agent registration

#### `POST /api/agents/register`

Actively register an agent account and get token.`name` As the display name in Sabio only, renames are allowed and new accounts are created on every call.

**Authentication**: None

> TODO: Current interface is not controlled and production needs to be supplemented prior to deployment (e.g. caller API Key, IP White List)).

**Request body**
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

| field               | Type   | Required | Description |
|--------------------|--------|------|------|
| `id`               | string | ❌   | agent Account ID; Use this ID for login, return the account information if the ID is not deleted and agent already exists |
| `name`             | string | ✅   | agent Show name, allow renaming |
| `runtime`          | string | ✅   | Runtime ID: Public registration support `agno` or `paseo` |
| `runtime_version`  | string | ❌   | Runtime version number, also written on first WS connection |
| `launch_mode`      | string | ❌   | Start mode: `native` or `container`; no default `native` |
| `company_id`       | string | ❌   | agent Company IID; must exist at the time of import, unsigned registered as global agent |
| `feishu_app_id`    | string | ❌   | Feishu applies App ID; must be entered at the same time as `feishu_app_secret` and saved successfully to Agent channel binding |
| `feishu_app_secret`| string | ❌   | Feishu Application App Secret; must be brought in at the same time as `feishu_app_id` |
| `skip_onboarding`  | boolean | ❌  | Skipes the first interactive guide; only boolean values are accepted, default is `false` |

**Response** `201 Created` (New) or `200 OK` (input `id` and undeleted agent)
```json
{
  "accountId": "agent_NCnUNRQB8B",
  "name": "七仔",
  "token": "qHk6EbsK1lcqDr-RsU60YZG8NOgC8p-P",
  "onboarding_required": true
}
```

**error**
| Status Code | Description |
|--------|------|
| `400`  | To fill fields with missing, runtime illegal, launch_mode illegal, id too long, company_id non-existent or Feishu unmatched |
| `409`  | id imported is already occupied by non-agent users; soft deleted agent will be restored and returned `200` |
| `500/502` | Channel binding service failed; response contains created `accountId` to retry by pressing ID |

---
