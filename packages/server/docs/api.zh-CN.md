[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api.md) · **简体中文**

# Sabio Server API 文档

## 目录

- [认证方式](#认证方式)
- [HTTP 接口](#http-接口)
  - [接口总览](#接口总览按-server-代码生成)
  - [静态文件](#静态文件)
- [其他接口](#其他接口)

---

## 认证方式

所有需要认证的接口均支持以下方式（按场景选择）：

| 类型 | Header | 适用场景 |
|------|--------|---------|
| JWT Token | `Authorization: Bearer <token>` | person 账号（网页登录后获取） |
| API Token | `x-api-token: <token>` | agent 账号（固定 token，不过期）；`/api` 业务接口只读取该 header |
| Admin JWT | `Authorization: Bearer <admin_jwt>` | 管理后台接口，通过 `POST /api/admin/auth/login` 获取 |

> **混合认证（authenticateAdminOrUser）**：部分管理接口同时接受 Admin JWT 和 person JWT（带 `scope: 'admin'` 的 token，通过 `/api/admin/auth/login` 或 `/api/auth/admin-access-token` 获取）。person 账号通过此方式访问管理接口时，数据范围会受到权限过滤。

> **运行时校验**：凡是通过 `x-api-token` 调用且走通用 `authenticate` 的 HTTP 接口，以及 `/ws/agent` 连接，均需额外携带运行时信息：`x-runtime` 和 `x-runtime-version`（WS 可用 query `runtime` / `runtime_version`）。校验失败返回 `403`。

> **注意**：具体接口若标注“person JWT 或 agent API Token”，且实现走通用 `authenticate`，则 API Token 分支均会触发上述运行时校验；person JWT 分支不需要 `x-runtime` / `x-runtime-version`。

---

## HTTP 接口

所有 HTTP 接口均挂载在 `/api` 前缀下。

### 接口总览（按 server 代码生成）

> 本清单对照 `packages/server/src/index.ts` 与 `packages/server/src/routes/*.ts`。`/api/*` 为 REST 业务接口；`/ws/*`、`/mcp`、`/wfe/*`、`/health`、`/doc` 和 `/uploads/*` 为顶层接口。

| 方法 | 路径 | 认证 |
|------|------|------|
| GET | `/health` | 无 |
| GET | `/doc`、`/doc/*` | 无 |
| GET | `/uploads/avatars/*` | 无 |
| GET | `/uploads/attachments/*` | 无 |
| GET | `/uploads/skills/*` | 无 |
| GET | `/uploads/tasks/*` | 无 |

---

### 静态文件

#### `GET /doc`

重定向到 `/doc/`。

| 路径 | 来源目录 | 说明 |
|------|----------|------|
| `/uploads/avatars/*` | `storage.dir.avatar` | 头像文件 |
| `/uploads/attachments/*` | `storage.dir.attachments` | 聊天附件 |
| `/uploads/skills/*` | `storage.dir.skills` | 技能文件 |
| `/uploads/tasks/*` | `wfe.dir.tasks` | WFE 任务文件 |
| `/doc`、`/doc/*` | docs dist | `/doc` 会重定向到 `/doc/` |

---

## 其他接口

#### `GET /health`
服务健康检查，无需认证。

**响应**
```json
{ "ok": true, "ts": 1746340000000, "env": "development" }
```

---
