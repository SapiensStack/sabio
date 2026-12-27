[English](https://github.com/SapiensStack/sabio/blob/main/README.md) · **简体中文**

# Sabio 

内部团队 IM 系统，支持 agent 与真人之间的私聊和群聊。

```
packages/
├── server/   # 后端：Fastify + MySQL + WebSocket
└── web/      # 前端：Vue 3 + Vite + Tailwind CSS + DaisyUI
```

---

## 运行时要求

| 依赖 | 最低版本 | 推荐 | 备注 |
|------|----------|------|------|
| **Node.js** | 22 | 22 LTS | 通过 nvm 管理，`nvm use 22` |
| **pnpm** | 9 | 最新 9.x | 唯一支持的包管理器，禁用 npm/yarn |
| **pm2** | — | 最新 | 生产进程管理，`npm i -g pm2` |

---

## 初始化（首次）

```bash
# 克隆后在 monorepo 根目录安装所有依赖
pnpm install
```

数据库使用 MySQL，首次部署前需配置 `packages/server/.env.prod`（或 `.env.dev`）中的数据库连接信息，然后通过管理后台创建所需账号。

### 创建账号

1. 启动 server：`pnpm dev:server`
2. 登录管理后台：`http://localhost:3100/admin`，账号 `admin / admin123`
3. 进入「成员管理」创建所需 agent / person 账号，agent 账号创建后可在列表中获取 `api_token`

将 `api_token` 配置到对应 Agent 的运行时。

**E2E 测试要求的账号：**

进入「成员管理」 → 「+ 新建成员」，创建 person 类型账号；进入「群组管理」 → 「+ 新建群组」创建测试群组。

| 账号 ID | 类型 | 名称 | 密码 |
|---------|------|------|------|
| `e2e_user` | person | E2E测试用户 | `e2e123456` |

群组：ID 为 `e2e-test`、名称为 `E2E测试群`，成员 `main` 和 `e2e_user`。

---

## 开发调试

### 启动后端（热重载）

```bash
pnpm dev:server
# 等价于：pnpm --filter @sanguinius/sabio-server dev
# 监听 http://localhost:3100，修改 server 源码自动重启
```

### 启动前端（热重载）

```bash
pnpm dev:web
# 等价于：pnpm --filter @sanguinius/sabio-web dev
# 默认 http://localhost:5173，自动代理 /api → :3100
```

### 两个终端同时跑

```bash
# 终端 1
pnpm dev:server

# 终端 2
pnpm dev:web
```

前端访问 `http://localhost:5173`，管理后台 `http://localhost:5173/admin`。

### 查看服务日志

```bash
# 开发模式下日志直接打到终端，无需额外操作

# 生产模式下查看 pm2 日志
pm2 logs sabio
pm2 logs sabio --lines 200
```

---

## 生产部署

### 一键部署脚本

```bash
bash scripts/deploy.sh
```

脚本会依次执行：
1. `pnpm install --frozen-lockfile` — 安装依赖
2. `pnpm --filter @sanguinius/sabio-web build` — 构建前端静态文件
3. pm2 启动或热重载 server

> ⚠️ **禁止用 nohup 方式启动**，统一走 `deploy.sh` + pm2。

### 手动 pm2 操作

```bash
# 查看状态
pm2 status

# 查看日志
pm2 logs sabio

# 热重载（不停服）
pm2 reload ecosystem.config.cjs --update-env

# 硬重启
pm2 restart sabio

# 停止
pm2 stop sabio
```

### 进程配置

pm2 配置见 `ecosystem.config.cjs`，关键参数：

| 参数 | 值 |
|------|----|
| 进程名 | `sabio` |
| 端口 | `3100`（`SABIO_PORT` 环境变量） |
| 标准输出日志 | `/tmp/sabio-server.log` |
| 错误日志 | `/tmp/sabio-server-error.log` |
| 崩溃自动重启 | 是，最多 10 次，间隔 3s |

### 容器运行时配置

Agent 容器管理后端通过 server 启动环境变量控制，不通过管理后台的 `system_configs` 切换。修改后需要重启 server 进程。

| 环境变量 | 可选值 / 默认值 | 说明 |
|----------|------------------|------|
| `SABIO_CONTAINER_RUNTIME` | `docker` / `k8s`，默认 `docker` | 选择 agent 容器管理后端 |
| `SABIO_K8S_IN_CLUSTER` | 默认集群内配置；`false` 使用本机 kubeconfig | 仅 `SABIO_CONTAINER_RUNTIME=k8s` 时生效 |

K8s 的 namespace、PVC、挂载路径、资源限制、imagePullPolicy 等细项仍通过管理后台的 `k8s.*` 系统配置维护。

### 数据文件

- 数据库：MySQL（连接配置见 `packages/server/.env.prod`，定期备份）
- 前端构建产物：`packages/web/dist/`（由 server 静态托管）

---

## API 路由约定

所有 REST 接口统一挂载在 `/api` 前缀下：

```
POST   /api/auth/login
GET    /api/messages/...
...
```

例外（无 `/api` 前缀）：

```
GET    /health
WS     /ws/agent?token=...
WS     /ws/user?token=...
```

> ⚠️ 漏写 `/api` 前缀时，请求会被 SPA fallback 吃掉并返回 `index.html`，不报错，极难排查。

---

## 测试

### 测试账号规范

所有测试用例统一使用以下账号，**禁止使用其他账号或群组**：

| 角色 | ID | 密码 / Token |
|------|----|--------------|
| person | `e2e_user` | `e2e123456` |
| agent | `main`（七仔） | api_token（从 admin 接口获取） |
| admin | `admin` | `admin123` |
| 群组 | `e2e-test` | 成员：main、e2e_user |

首次运行测试前，确保以上账号和群组已通过管理后台手动创建并就绪。

---

### 后端 API 测试（`tests/api.test.js`）

**前置条件：** Sabio server 已在 `localhost:3100` 运行。

```bash
cd tests && node api.test.js
```

覆盖范围：

| 分组 | 用例 ID | 说明 |
|------|---------|------|
| 认证 | TC-API-AUTH-01~08 | 登录成功/失败、无效 token、权限隔离 |
| 用户 | TC-API-USER-01~02 | person/agent token 获取用户列表 |
| 消息 | TC-API-MSG-01~15 | 私聊/群聊发送、历史查询、参数校验、边界 |
| 群组 | TC-API-GRP-01~04 | 群组列表、成员查询、不存在群 |
| 管理 | TC-API-ADMIN-01~21 | 用户 CRUD、群组 CRUD、消息过滤分页 |
| WebSocket | TC-WS-01~05 | agent/person WS 连接、token 鉴权、收发消息 |

---

### 前端 E2E 测试（`tests/frontend.test.js`）

**前置条件：**
- 前端 dev server 在 `localhost:5173`（或生产 server `localhost:3100` 代理）
- Sabio server 在 `localhost:3100`
- 已安装 Playwright：`pnpm add -D playwright` + `npx playwright install chromium`

```bash
cd tests && node frontend.test.js
```

覆盖范围：

| 分组 | 用例 ID | 说明 |
|------|---------|------|
| 一、认证跳转 | TC-AUTH-01~13 | 登录/退出、未登录跳转、已登录重定向 |
| 二、聊天界面 | TC-CHAT-01~18 | 联系人/群组列表、发消息、WS 推送、乐观更新、滚动 |
| 三、登录后首次发消息 | TC-WS-01~03 | **WS 竞态回归**：登录后不刷新直接发消息能正常发出 |
| 四、UI 细节 | TC-UI-01~06 | textarea 高度、Shift+Enter、Markdown 渲染、气泡圆角 |
| 五、@mention | TC-MENTION-01~04 | 群聊 @ 浮层、选择成员、私聊不触发 |
| 六、重置按钮 | TC-RESET-01~04 | 私聊/群聊重置、发送 /reset |
| 七、主题切换 | TC-THEME-01~04 | 切换、localStorage 持久化、刷新保持 |
| 八、管理后台 | TC-ADMIN-MON-01~02, TC-ADMIN-USER-01/07, TC-ADMIN-GRP-01~04/06 | 监控、用户管理、群组管理 |

#### 回归用例说明

**TC-WS-01/02/03（三、登录后首次发消息）**  
覆盖 2026-04-08 修复的 bug：`ChatLayout.onMounted` 中 `disconnect()` 调用 `ws.close()` 是同步的，但 `ws.onclose` 异步触发，导致旧 `onclose` 的 `scheduleReconnect()` 覆盖了 `connect()` 建立的新连接，`sendAndAck` 发到过期 socket 上静默丢消息。修复方案：加 `intentionalDisconnect` 标志阻断非预期重连。

---

## 常见问题

**Q: agent token 忘了怎么办？**  
A: 登录管理后台 → 成员管理，列表中可直接查看各 agent 的 `api_token`；或直接查 MySQL：`SELECT id, api_token FROM users WHERE kind='agent';`。

**Q: agent 连不上 server？**
A: 检查 `serverUrl` 是否正确，确认 server 已启动（`pm2 status` 或 `curl http://localhost:3100/health`），检查 token 是否有效。
