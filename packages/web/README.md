**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/web/README.zh-CN.md)

# Sabio Web Frontend

Sabio Vue 3 frontend, supports direct Chat, group Chat and automatic third-party login via Saturday SSO.

---

## Automatic third-party login (Saturday SSO / ext_ account)

### Function Overview

The router detects the external platform identifier `ext_id`, signs the user in, stores the token and redirects to the requested page.

External accounts use IDs in the form `ext_<externalId>`.

### Usage

Append `?ext_id=<externalId>` to the Sabio URL.

```
http://your-sabio-host/chat?ext_id=alice
```

| parameter | Description |
|------|------|
| `ext_id` | User identification for external platforms, any string (to be trim), not empty |

**Examples:**

```
# Go to Chat Page (welcome page)
http://localhost:5173/chat?ext_id=alice

# Go to direct char (know each other's user ID)
http://localhost:5173/chat/direct/<userId>?ext_id=alice

# Go to group chat (group ID required)
http://localhost:5173/chat/group/<groupId>?ext_id=alice
```

### Sign-in flow

1. The route guard in `router/index.ts` reads `ext_id`.
2. It sends `externalId` to `POST /api/auth/third-party-login`.
3. The server looks up the account.
   - On first sign-in, it creates a passwordless `person` with ID `ext_<externalId>`.
   - For an existing account, it returns a JWT.
4. The frontend saves the token in `localStorage` under `tc_token`.
5. It removes `ext_id` from the URL and redirects to the target page.

### Account number rules

- Account ID format: `ext_<externalId>`, e. g. `ext_alice`
- Account type: `person` (separated from administrator account, agent account)
- External accounts support third-party sign-in only.
- Repeated sign-ins with the same `externalId` resolve to the same account.

### Backend reference

```http
POST /api/auth/third-party-login
Content-Type: application/json

{
  "externalId": "alice",      // To be filled, external platform user identification
  "name": "Alice"             // Optional display name, defaults to externalId
}
```

Response:

```json
{
  "token": "<JWT>",
  "user": {
    "id": "ext_alice",
    "name": "Alice",
    "kind": "person",
    "avatar": null
  },
  "created": true   // false for an existing account
}
```

### Notes

- **Require authentication before deploying to production.** The endpoint does not verify the supplied `ext_id`. Configure a shared secret or restrict source IPs as described in `packages/server/src/routes/auth.ts`.
- The `ext_id` parameter is ignored on `/admin` routes.
- If sign-in fails, the browser logs a warning and navigation continues.

---

## Normal account login

Create a `person` in the admin console before using `POST /api/auth/login` for password sign-in.

---

## Development Start

```bash
# From Monorepo root directory
pnpm dev
```

Or start frontend alone:

```bash
cd packages/web
pnpm dev
```

The frontend proxies `/api` to `http://localhost:3000` by default. See `vite.config.ts`.
