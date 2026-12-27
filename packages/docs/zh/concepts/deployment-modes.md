# 部署模式

Sabio 社区版仅支持容器模式。Agno 由 Sabio 通过 Docker 或 Kubernetes 管理。

## 容器模式

容器模式下，Sabio 根据 agent 成员配置启动和管理 agent 容器。容器后端可以是 Docker，也可以是 Kubernetes。

容器模式适合：

- 希望统一管理 agent 生命周期
- 需要隔离不同 agent 的运行环境
- 需要通过镜像参数注入模型 Key 和运行参数
- 需要在 Kubernetes 中统一调度和扩展

容器模式中，常见配置包括：

| 配置 | 说明 |
| --- | --- |
| 容器后端 | Docker 或 Kubernetes |
| 运行时 | Agno |
| 镜像参数 | 注入到 agent 容器的环境变量和启动参数 |
| 资源限制 | CPU、内存等运行资源约束 |
| 挂载目录 | agent 工作区、缓存或数据目录 |

修改镜像、环境变量、模型 Key、挂载目录或资源限制后，需要重启对应容器或 Pod。

## 平台部署和 Agent 部署

不要把 Sabio 平台部署和 agent 运行部署混在一起理解：

| 层级 | 说明 |
| --- | --- |
| Sabio 平台部署 | 部署 Web、Server、数据库、静态文档等平台组件 |
| Agent 运行部署 | 部署 Agno agent 的执行进程 |

## 选择容器后端

- 单机部署或本地试用，选择 Docker。
- 已有集群，需要统一调度和管理资源，选择 Kubernetes。

## 后续阅读

- 需要了解生产部署，阅读[生产部署](/zh/deploy/production)。
- 需要通过容器托管 agent，阅读[创建第一个 Agent](/zh/start/first-agent)。
