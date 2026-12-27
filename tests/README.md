**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/tests/README.zh-CN.md)

# Sabio Test Package

## Test accounts

| account | Type | Purpose |
|------|------|------|
| `e2e_user` / `e2e123456` | person | Frontend E2E Main Account |
| `main` (Seven) | agent | WS Send Test |
| `admin` / `admin123` | admin | Admin API tests |
| `e2e-test` | group | Group messaging tests |

**Prohibit the use of other accounts or groups in testing.**

## Test files

| file | Description |
|------|------|
| `api.test.js` | Backend REST+ WebSocket interface test (no browser, speed)) |
| `frontend.test.js` | Front-end E2E Automation Test (Playwright, full user process)) |
| `workflow-admin.e2e.test.js` | Regression coverage for embedded WFE lists and details with mocked APIs |

Start WFE Web (port `5174`) and Sabio Web (port `5178`), then run `node tests/workflow-admin.e2e.test.js`.
Override addresses with `WFE_FRONTEND_URL` and `FRONTEND_URL`. Set `WORKFLOW_SCREENSHOT` to save a screenshot. Mock requests leave live instances untouched.

## Preconditions

> ⚠️ **Test must be run in development mode**
> The test will write data to the database and it is forbidden to operate the production database (`sabio.db`).
> `api.test.js` checks the server environment and exits immediately in production mode.

```bash
# 1. Develop mode to start server (using MySQL developer)
cd packages/server && pnpm dev

# 2. Start frontend dev (E2E testing needs)
cd packages/web && pnpm dev

# 3. Initialization of test data (executed after initial or clean-up database)
cd packages/server
NODE_ENV=development npx tsx src/db/seed.ts       # Create agent + admin
NODE_ENV=development npx tsx src/db/seed-e2e.ts   # Create e2e_user + e2e-test group
```

## Run Test

```bash
cd tests
npm install

npm run test:api       # Interface testing (approximately 10s))
npm run test:frontend  # E2E Testing (approximately 60s))
npm test               # Full
```

## Test Overwrite

### api.test.js
- `TC-HEALTH-*`: Health check-ups
- `TC-API-AUTH-*`: Authentication (e2e_user/admin login, token authentication)
- `TC-API-USER-*`: List of users
- `TC-API-MSG-*`: Message sent/ History/ Permissions
- `TC-API-GRP-*`: Cluster interface
- `TC-API-ADMIN-*` : admin console CRUD, information surveillance
- `TC-WS-*`: WebSocket Connection, Sending/ACK, Real-time Delivery, Typing

### frontend.test.js
- `TC-AUTH-*`: Login Jump, Permission Protection, Exit
- `TC-CHAT-*`: List of contacts/groups, message and dispatch, bubble direction, rolling
- `TC-UI-*`: textarea, Shift+Enter, markdown rendering, flattening round corners
- `TC-MENTION-*`: group chat@ment (e2e-test group only)
- `TC-RESET-*`: direct message / group bit reset button
- `TC-THEME-*`: Theme Switching, Enduring
- `TC-ADMIN-*`: Information monitoring, membership management, cluster management
