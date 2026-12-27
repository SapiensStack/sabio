# 生产部署

1. 按[快速开始](/zh/guide/quick-start)准备 MySQL。通过部署环境配置服务端参数，生产环境文件为 `packages/server/.env.prod`。不要把实际配置打包到公开镜像或提交到仓库。
2. 在 teamchat 根目录安装依赖并执行 `pnpm build`。使用 PM2 时核对 `ecosystem.config.cjs` 中的路径和环境后运行 `pm2 start ecosystem.config.cjs`。
3. 在反向代理上启用 HTTPS，保留 `/api/`、`/doc/` 路径，并支持 `/ws/` 的 WebSocket 升级。检查 `/health`、登录及聊天连接。
4. 选择 Docker 或 Kubernetes，配置可拉取的 Agno 镜像。确认容器可访问 Sabio 与对应[运行时依赖](/zh/concepts/runtimes)，不要把容器的 localhost 当作宿主机。
5. 开放访问前轮换初始凭证，检查数据库、附件和工作区备份，并核对[消息保留策略](/zh/ops/config)。
