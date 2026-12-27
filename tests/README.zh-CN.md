[English](https://github.com/SapiensStack/sabio/blob/main/tests/README.md) · **简体中文**

# Sabio 测试套件

## 测试账号规范

| 账号 | 类型 | 用途 |
|------|------|------|
| `e2e_user` / `e2e123456` | person | 前端 E2E 主账号 |
| `main`（七仔） | agent | WS 推送测试 |
| `admin` / `admin123` | admin | 后台接口测试 |
| `e2e-test` 群 | group | 群聊测试专用群 |

**禁止在测试中使用其他账号或群组。**

## 文件说明

| 文件 | 说明 |
|------|------|
| `api.test.js` | 后端 REST + WebSocket 接口测试（无浏览器，速度快） |
| `frontend.test.js` | 前端 E2E 自动化测试（Playwright，完整用户流程） |
| `workflow-admin.e2e.test.js` | WFE 执行列表/详情与 Sabio 嵌入入口迁移回归（拦截 API，不连接数据库） |

工作流迁移回归：启动 WFE Web（默认 `5174`）和 Sabio Web（默认 `5178`），运行 `node tests/workflow-admin.e2e.test.js`。
可通过 `WFE_FRONTEND_URL`、`FRONTEND_URL` 指定本地前端地址，通过 `WORKFLOW_SCREENSHOT` 保存截图；接口全部 mock，不修改真实实例。

## 前置条件

> ⚠️ **必须在开发模式下运行测试**
> 测试会向数据库写入数据，严禁对生产数据库（`sabio.db`）操作。
> `api.test.js` 开始时会自动检测 server 环境，检测到 production 模式会立即退出。

```bash
# 1. 开发模式启动 server（使用 MySQL 开发库）
cd packages/server && pnpm dev

# 2. 启动前端 dev（E2E 测试需要）
cd packages/web && pnpm dev

# 3. 初始化测试数据（首次或清空数据库后执行）
cd packages/server
NODE_ENV=development npx tsx src/db/seed.ts       # 创建 agent + admin
NODE_ENV=development npx tsx src/db/seed-e2e.ts   # 创建 e2e_user + e2e-test 群
```

## 运行测试

```bash
cd tests
npm install

npm run test:api       # 接口测试（约 10s）
npm run test:frontend  # E2E 测试（约 60s）
npm test               # 全量
```

## 测试覆盖

### api.test.js
- `TC-HEALTH-*`：健康检查
- `TC-API-AUTH-*`：认证（e2e_user/admin 登录、token 验证）
- `TC-API-USER-*`：用户列表
- `TC-API-MSG-*`：消息发送/历史/权限
- `TC-API-GRP-*`：群组接口
- `TC-API-ADMIN-*`：管理后台 CRUD、消息监控
- `TC-WS-*`：WebSocket 连接、发消息/ACK、实时推送、typing

### frontend.test.js
- `TC-AUTH-*`：登录跳转、权限保护、退出
- `TC-CHAT-*`：联系人/群组列表、消息收发、气泡方向、滚动
- `TC-UI-*`：textarea、Shift+Enter、markdown 渲染、扁平化圆角
- `TC-MENTION-*`：群聊 @mention（仅 e2e-test 群）
- `TC-RESET-*`：私聊/群聊重置按钮
- `TC-THEME-*`：主题切换、持久化
- `TC-ADMIN-*`：消息监控、成员管理、群组管理
