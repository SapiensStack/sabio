# 重启规则

Sabio 中部分配置变更需要重启后生效。

## 需要重启的配置

| 修改内容 | 是否需要重启 | 说明 |
| --- | --- | --- |
| 成员运行时类型、镜像参数、环境变量 | 需要 | agent 启动时读取，运行中不会自动重新加载。 |
| Agent 模版的人设、工具、技能 | 需要 | 已运行 agent 需要重启后重新拉取配置。 |
| 成员级人设、初始记忆、工具参数 | 需要 | 影响 agent prompt 和工具初始化。 |
| 部门职责、部门工作守则 | 需要 | 影响该 agent 在组织上下文中的行为规则。 |
| K8s namespace、PVC、资源限制、调度参数 | 需要 | 影响后续 Pod 创建；已有 Pod 需要重建。 |
| 消息渠道优先级 | 通常不需要 | Sabio server 保存后即可用于后续消息投递。 |
| 存储目录、工作流目录、工作区目录 | 视部署而定 | 已运行容器或 Pod 的挂载不会自动变化。 |

## 运行时配置

每次更改 agent 配置后，需要重启对应服务。

Agno 运行时的镜像地址、静态环境变量和动态注入变量都属于启动期配置。

![Agno Agent 镜像配置](../../images/agno-runtime-config.png)

## Docker 模式

容器模式下，如果修改了镜像、启动参数、挂载目录或运行时环境变量，需要重启对应容器或 Pod。

工作区配置只对 Docker 模式生效。保存后，新启动的 agent 会按 `{basePath}/{agentId} -> /workspace` 挂载目录；已有容器需要重启后才会应用新挂载。

![工作区配置](../../images/workspace-config.png)

## Kubernetes 模式

K8s 模式下，namespace、ServiceAccount、镜像拉取 Secret、PVC、资源限制、安全上下文和批量操作参数都在 K8s 运行时页维护。

![K8s 运行时配置](../../images/k8s-runtime-config.png)

修改这些配置后，已经存在的 agent Pod 不会被原地修改；需要删除或重启对应 Pod，由 Sabio 按新配置重新创建。

## 版本校验策略

运行时校验策略用于决定某类 runtime 是否跳过版本严格校验。默认建议保持严格校验；只有在灰度升级、临时兼容旧客户端时，才把对应 runtime 加入跳过列表。

![运行时校验策略](../../images/runtime-policy-config.png)
