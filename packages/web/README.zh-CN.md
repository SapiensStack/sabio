[English](https://github.com/SapiensStack/sabio/blob/main/packages/web/README.md) · **简体中文**

# Sabio Web 前端

Sabio 的 Vue 3 前端，支持私聊、群聊，以及通过 Saturday SSO 实现的第三方自动登录。

---

## 第三方自动登录（Saturday SSO / ext_ 账号）

### 功能概述

外部平台（如 Saturday）可以通过在 URL 中传入 `ext_id` 参数，让用户免密直接进入 Sabio。前端路由守卫会自动识别该参数、调用登录接口、写入 token，然后跳转到目标页面。

用这种方式登录的用户，账号 ID 格式为 `ext_<externalId>`，与普通账号隔离。

### 使用方式

在跳转到 Sabio 的 URL 后面加上 `?ext_id=<外部用户ID>` 参数即可：

```
http://your-sabio-host/chat?ext_id=alice
```

| 参数 | 说明 |
|------|------|
| `ext_id` | 外部平台的用户标识，任意字符串（会被 trim），不能为空 |

**例子：**

```
# 跳转到聊天页（欢迎页）
http://localhost:5173/chat?ext_id=alice

# 跳转到私聊（需知道对方的用户 ID）
http://localhost:5173/chat/direct/<userId>?ext_id=alice

# 跳转到群聊（需知道群组 ID）
http://localhost:5173/chat/group/<groupId>?ext_id=alice
```

### 工作原理

1. 前端路由守卫（`router/index.ts`）检测到 URL 含 `ext_id` 参数
2. 自动调用后端 `POST /api/auth/third-party-login`，传入 `externalId`
3. 后端自动判断账号是否存在：
   - **首次登录**：自动创建 `person` 类型账号，ID 为 `ext_<externalId>`，无密码
   - **已存在**：直接登录，返回 JWT token
4. 前端将 token 写入 `localStorage`（key: `tc_token`），完成登录
5. 从 URL 移除 `ext_id` 参数，重定向到目标页面

### 账号规则

- 账号 ID 格式：`ext_<externalId>`，例如 `ext_alice`
- 账号类型：`person`（与管理员账号、agent 账号隔离）
- **无密码**：该账号只能通过第三方登录接入，无法用密码登录
- 同一 `externalId` 多次登录返回同一账号（幂等）

### 后端接口参考

```http
POST /api/auth/third-party-login
Content-Type: application/json

{
  "externalId": "alice",      // 必填，外部平台用户标识
  "name": "Alice"             // 可选，显示名；不传则默认使用 externalId
}
```

响应：

```json
{
  "token": "<JWT>",
  "user": {
    "id": "ext_alice",
    "name": "Alice",
    "kind": "person",
    "avatar": null
  },
  "created": true   // true = 本次首次创建，false = 已有账号
}
```

### 注意事项

- **生产部署前必须补充鉴权**：当前接口无验签，任何人知道 URL 都能以任意 `ext_id` 登录。建议补充平台联联 Secret 或 IP 白名单（详见 `packages/server/src/routes/auth.ts` 顶部 TODO）
- `ext_id` 参数仅在非管理员路由（不含 `/admin`）下生效
- 前端自动登录失败时会静默忽略（控制台输出 warning），不影响页面跳转

---

## 普通账号登录

账号/密码登录接口：`POST /api/auth/login`，需在管理后台预先创建 `person` 类型账号。

---

## 开发启动

```bash
# 从 monorepo 根目录
pnpm dev
```

或单独启动前端：

```bash
cd packages/web
pnpm dev
```

前端默认代理 `/api` → `http://localhost:3000`（见 `vite.config.ts`）。
