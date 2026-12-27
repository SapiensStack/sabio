# 运行时：Agno

Sabio 管理成员、配置和消息。运行时负责调用模型、执行工具并返回结果。使用与服务端兼容的预构建镜像，无需分别启动两套 Compose。

| 需求 | 推荐选择 | 额外准备 |
| --- | --- | --- |
| 通用对话、工具调用 | Agno 容器 | 模型服务、PostgreSQL |

## Agno

[Agno](https://docs.agno.com) 运行时使用 `AGNO_MODEL`（格式为 `provider:model_id`）和 `AGNO_API_KEY`。使用 `custom` 提供方时还需设置 `AGNO_LLM_BASE_URL`。

运行时使用 PostgreSQL，数据库名取 Agent ID。复用平台部署的 PostgreSQL，核对 `AGNO_DB_HOST`、`AGNO_DB_PORT`、`AGNO_DB_USER` 和 `AGNO_DB_PASSWORD`。这与 Sabio 服务端使用的 MySQL 数据库不同。

## 确认运行状态

容器运行中只说明进程已启动；WS 已连接才说明成员已接入消息通道。修改环境变量后，重新启动对应的容器或 Pod。详见[部署模式](/zh/concepts/deployment-modes)和[排障](/zh/operations/troubleshooting)。
