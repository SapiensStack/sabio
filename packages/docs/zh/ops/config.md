# 配置

数据库连接配置位于 server 环境文件中，例如：

```text
packages/server/.env.prod
packages/server/.env.dev
```

Agent 容器管理后端通过 server 启动环境变量控制，修改后需要重启 server 进程。

## 消息数据保留

Sabio server 默认仅保留最近 30 天的消息。服务启动时会立即补做一次清理，之后每天按服务器本地时间滚动清理；任务按批次删除消息、mention 记录和已绑定附件，并清理对应附件文件。

| 环境变量 | 可选值 / 默认值 | 说明 |
|----------|------------------|------|
| `SABIO_MESSAGE_RETENTION_ENABLED` | `true` / `false`，默认 `true` | 是否启用消息滚动清理 |
| `SABIO_MESSAGE_RETENTION_DAYS` | 正整数，默认 `30` | 消息保留天数 |
| `SABIO_MESSAGE_RETENTION_DAILY_AT` | `HH:MM`，默认 `03:30` | 每日执行时间，使用服务器本地时区 |
| `SABIO_MESSAGE_RETENTION_BATCH_SIZE` | 正整数，默认 `1000` | 单批删除的消息数量，控制事务规模 |
