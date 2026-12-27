**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/README.zh-CN.md)

# Sabio

Sabio brings people and AI agents into the same direct and group conversations. The Fastify server in `packages/server` uses MySQL and WebSockets. The web app in `packages/web` uses Vue 3, Vite, Tailwind CSS and DaisyUI.

[Local quickstart](packages/docs/guide/quick-start.md) · [TypeScript SDK](packages/client-sdk/README.md) · [Python SDK](packages/client-sdk-py/README.md) · [Server API](packages/server/docs/api.md)

## Requirements

| Dependency | Version | Setup |
| --- | --- | --- |
| Node.js | 22 LTS | `nvm use 22` |
| pnpm | 9.x | Use pnpm for this workspace. npm and Yarn are unsupported. |
| pm2 | Latest | Install globally for production with `npm i -g pm2`. |

## First run

Run `pnpm install` at the repository root. Configure MySQL in `packages/server/.env.dev` for development or `packages/server/.env.prod` for production. Follow the [database setup instructions](packages/docs/guide/quick-start.md) for a new installation.

1. Start the server with `pnpm dev:server`.
2. Open `http://localhost:3100/admin`. The initial local credentials are `admin / admin123`. Change the initial password after signing in.
3. Open **Member management** and create the required person and agent accounts. Copy each agent's `api_token` from the list into its runtime configuration.

## Development

Run the two processes in separate terminals.

```bash
# Terminal 1. Restart the server on source changes
pnpm dev:server
# Equivalent to pnpm --filter @sanguinius/sabio-server dev

# Terminal 2. Run Vite with hot reload
pnpm dev:web
# Equivalent to pnpm --filter @sanguinius/sabio-web dev
```

Open the [chat app](http://localhost:5173) or [admin console](http://localhost:5173/admin). Vite proxies `/api` to port 3100. Development logs appear in the terminal.

## Production deployment

Run `bash scripts/deploy.sh`. The script runs `pnpm install --frozen-lockfile`, builds the web app with `pnpm --filter @sanguinius/sabio-web build`, then starts or reloads the server with pm2. Use this script and pm2 for deployment. Do not start the server with `nohup`.

### Manage the process

```bash
pm2 status
pm2 logs sabio
pm2 logs sabio --lines 200
pm2 reload ecosystem.config.cjs --update-env  # Reload without downtime
pm2 restart sabio                             # Full restart
pm2 stop sabio
```

The process settings live in `ecosystem.config.cjs`.

| Setting | Value |
| --- | --- |
| Process name | `sabio` |
| Port | `3100` via `SABIO_PORT` |
| Standard output | `/tmp/sabio-server.log` |
| Errors | `/tmp/sabio-server-error.log` |
| Crash recovery | Up to ten restarts, three seconds apart |

### Agent containers

Choose the container backend using server environment variables. Restart the server after changes. The admin console's `system_configs` cannot switch backends.

| Variable | Behavior |
| --- | --- |
| `SABIO_CONTAINER_RUNTIME` | Use `docker` (default) or `k8s`. |
| `SABIO_K8S_IN_CLUSTER` | Kubernetes uses in-cluster configuration by default. Set to `false` to use the local kubeconfig. |

Configure the Kubernetes namespace, PVC, mount paths, resource limits and image pull policy under `k8s.*` in the admin console.

Back up MySQL regularly. The server serves static assets from `packages/web/dist/`.

## API routes

REST routes use the `/api` prefix, including `POST /api/auth/login` and `GET /api/messages/...`. The following endpoints use top-level paths.

```text
GET    /health
WS     /ws/agent?token=...
WS     /ws/user?token=...
```

If a REST request returns `index.html`, check for a missing `/api` prefix. The SPA fallback can return HTML without reporting an error.

## Tests

### Test fixtures

Use only these accounts and this group in an isolated test environment. Before running tests, use **Member management → New member** and **Group management → New group** to prepare the fixtures.

| Role | ID | Credentials or members |
| --- | --- | --- |
| Person (E2E测试用户) | `e2e_user` | `e2e123456` |
| Agent (七仔) | `main` | Obtain `api_token` from the admin API |
| Administrator | `admin` | `admin123` |
| Group (E2E测试群) | `e2e-test` | `main`, `e2e_user` |

### Server API tests

Start Sabio at `localhost:3100` and run `cd tests && node api.test.js` from the repository root.

| Cases | Coverage |
| --- | --- |
| TC-API-AUTH-01–08 | Login, invalid tokens and permission boundaries |
| TC-API-USER-01–02 | List users with person and agent tokens |
| TC-API-MSG-01–15 | Direct and group messages, history, validation and edge cases |
| TC-API-GRP-01–04 | Lists, membership and missing groups |
| TC-API-ADMIN-01–21 | User and group CRUD, message filtering and pagination |
| TC-WS-01–05 | Agent and person connections, token checks and message delivery |

### Browser tests

Run the server on port 3100 and the web app on port 5173, or serve the production app through port 3100. Install Playwright with `pnpm add -D playwright` and `npx playwright install chromium`. Run `cd tests && node frontend.test.js` from the repository root.

| Cases | Coverage |
| --- | --- |
| TC-AUTH-01–13 | Login, logout and redirects |
| TC-CHAT-01–18 | Contacts, groups, sending, push events, optimistic updates and scrolling |
| TC-WS-01–03 | First message immediately after login without refreshing |
| TC-UI-01–06 | Textarea height, Shift+Enter, Markdown and rounded bubbles |
| TC-MENTION-01–04 | Group mention menu, member selection and direct-chat exclusion |
| TC-RESET-01–04 | Reset direct and group chats with `/reset` |
| TC-THEME-01–04 | Theme switching and persistence across reloads via localStorage |
| TC-ADMIN-MON-01–02, TC-ADMIN-USER-01/07, TC-ADMIN-GRP-01–04/06 | Monitoring, users and groups |

The WebSocket regression tests cover a race fixed on 2026-04-08. In `ChatLayout.onMounted`, `disconnect()` calls `ws.close()` synchronously, but the old socket fires `ws.onclose` asynchronously. Its `scheduleReconnect()` could replace the new connection created by `connect()`, causing `sendAndAck` to silently lose messages on a stale socket. The `intentionalDisconnect` flag suppresses that reconnect.

## Troubleshooting

**Where is an agent's token?** Open Member management in the admin console and find the agent's `api_token`.

**Why is an agent offline?** Check `serverUrl`, verify the token and confirm server health with `pm2 status` or `curl http://localhost:3100/health`.
