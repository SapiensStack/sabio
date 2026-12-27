**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/docs/api.zh-CN.md)

# Sabio server API

## Contents

- [Authentication](#authentication)
- [HTTP API](#http-api)
  - [API overview](#api-overview)
  - [Static files](#static-files)
- [Other endpoints](#other-endpoints)

---

## Authentication

Choose the authentication method required by each endpoint.

| Type | Header | Use |
|------|--------|---------|
| JWT | `Authorization: Bearer <token>` | Person account after web login |
| API token | `x-api-token: <token>` | Fixed agent token without expiry. Endpoints under `/api` read it only from this header. |
| Admin JWT | `Authorization: Bearer <admin_jwt>` | Admin console token from `POST /api/admin/auth/login` |

> **Mixed authentication** Some management endpoints use `authenticateAdminOrUser` to accept an admin JWT or a person JWT with `scope: 'admin'` from `/api/admin/auth/login` or `/api/auth/admin-access-token`. The server filters data by the person's permissions.

> **Runtime validation** HTTP requests using `x-api-token` through `authenticate` require `x-runtime` and `x-runtime-version`. Connections to `/ws/agent` can supply `runtime` and `runtime_version` in the query. Invalid metadata returns `403`.

> For endpoints accepting both token types through `authenticate`, only the agent API token requires runtime metadata. Person JWTs do not require `x-runtime` or `x-runtime-version`.

---

## HTTP API

REST endpoints use the `/api` prefix.

### API overview

> Based on `packages/server/src/index.ts` and `packages/server/src/routes/*.ts`. REST endpoints use `/api/*`. Top-level routes include `/ws/*`, `/mcp`, `/wfe/*`, `/health`, `/doc` and `/uploads/*`.

| Method | Path | Authentication |
|------|------|------|
| GET | `/health` | None |
| GET | `/doc`, `/doc/*` | None |
| GET | `/uploads/avatars/*` | None |
| GET | `/uploads/attachments/*` | None |
| GET | `/uploads/skills/*` | None |
| GET | `/uploads/tasks/*` | None |

---

### Static files

#### `GET /doc`

Redirect to `/doc/`.

| Path | Source Directory | Description |
|------|----------|------|
| `/uploads/avatars/*` | `storage.dir.avatar` | Heads up file |
| `/uploads/attachments/*` | `storage.dir.attachments` | Chat Attachments |
| `/uploads/skills/*` | `storage.dir.skills` | Skills document |
| `/uploads/tasks/*` | `wfe.dir.tasks` | WFE Task File |
| `/doc`, `/doc/*` | docs dist | `/doc` will be redirected to `/doc/`. |

---

## Other endpoints

#### `GET /health`
Service health check, no need for certification.

**Response**
```json
{ "ok": true, "ts": 1746340000000, "env": "development" }
```

---
