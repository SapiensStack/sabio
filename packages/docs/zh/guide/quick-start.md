# 本地快速开始

已有可用的 Sabio 站点？可直接进入[创建第一个 Agent](/zh/start/first-agent)。

## 准备环境

在 teamchat 根目录使用 Node.js 22、pnpm 9 和 MySQL 8。运行 `pnpm install` 安装工作区依赖。

## 初始化空库

在 `packages/server/sql` 中按顺序使用以下脚本。只用于新环境，不要在已有数据库上重复初始化。

1. 参考 `00.database.sql` 创建名为 `sabio-db` 的数据库，改用独立的数据库账号和随机密码，限制来源地址。
2. 选中该库，执行 `01_schema.sql` 建表，再执行 `02_seed.sql` 初始化系统账号。
3. 对照 `packages/server/.env.example` 配置本地 `.env.dev`。设置 `SABIO_DB_NAME=sabio-db`、数据库连接参数、独立的 `SABIO_JWT_SECRET` 和 `SABIO_CONTAINER_RUNTIME`（`docker` 或 `k8s`）。

## 启动和检查

在两个终端分别运行 `pnpm dev:server` 和 `pnpm dev:web`。访问 `http://localhost:3100/health` 检查服务，再打开 `http://localhost:5173/admin`。首次登录后更换初始密码。

## 接入运行时

准备可拉取的 Agent 镜像，在管理后台设置镜像地址和运行参数。使用 Agno 时检查 PostgreSQL。参见[运行时选择](/zh/concepts/runtimes)。

需要修改文档时运行 `pnpm dev:docs`，访问终端输出地址下的 `/doc/`。提交前执行 `pnpm build:docs` 检查链接和构建。
