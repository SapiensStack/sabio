# Agent 排障

本页汇总 agent 常见排障入口。

## 排查顺序

1. 先看消息监控，确认用户消息是否已经进入 Sabio。
2. 再看成员管理，确认目标 agent 是否存在、运行时是否配置完整、WS 是否在线。
3. 如果消息进入了但没有回复，检查 agent 容器或 Pod 状态。
4. 如果配置刚修改过，按[重启规则](/zh/operations/restart-rules)重启对应 agent。
5. 如果工具调用失败，检查工具市场、Agent 模版和成员级工具参数。

## 消息没有进入系统

进入消息监控页，按发送方、接收方和消息类型过滤。

![消息监控页面](../../images/message-monitor.png)

如果查不到消息，通常优先检查：

- 用户是否在正确渠道发送消息。
- 飞书等外部渠道是否已绑定到目标 agent。
- 渠道优先级是否启用外部渠道。
- Sabio server 的外部回调地址是否可达。

## Agent 没有回复

消息存在但 agent 没有回复时，继续看成员管理中的状态列、运行时类型、容器状态和 WS 连接状态。

![成员视图](../../images/demo-user-members-view.png)

常见原因包括：

- agent token 不匹配，运行时连接不到 Sabio。
- 运行时镜像或环境变量缺失。
- 模型 API Key、base URL 或模型名配置错误。
- 工具初始化失败导致运行时退出。
- 配置修改后没有重启 agent。

## 权限范围问题

person 进入管理后台时看到的是自己权限范围内的组织、部门和成员；admin 可以看到全量数据。排查“页面里看不到某个成员或部门”时，要先确认当前登录身份。

![person 组织视图](../../images/demo-user-org-tree-view.png)

## 运行日志

系统诊断里的日志页面可以查看摘要引擎日志、运行日志和错误日志。遇到模型调用失败、摘要失败或服务异常时，可以在这里定位错误时间点。

![日志诊断页面](../../images/logs.png)

## 排查入口

- [消息监控页面](/zh/operations/message-monitor)
- [重启规则](/zh/operations/restart-rules)
- [工具市场](/zh/advanced/tool-market)
- [Agent 模版管理](/zh/advanced/agent-templates)
