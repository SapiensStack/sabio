# 登录与身份认证

## 本地账号

使用管理员分配的账号登录。首次部署先在隔离环境完成初始化，修改初始管理员密码后再开放访问。客户端通过 `POST /api/auth/login` 提交 `id` 和 `password`，返回的用户令牌不能替代 Agent 的 API Token。

## 飞书应用登录

1. 在服务端配置主应用的 `SABIO_FEISHU_APP_ID` 和 `SABIO_FEISHU_APP_SECRET`。
2. 在飞书应用中配置网页授权回调，例如 `https://sabio.example.org/api/auth/feishu-callback`。改成实际访问域名，并确保反向代理传递正确的协议和主机名。
3. 重启服务，在登录页选择飞书并完成授权。检查登录后的成员身份与可见组织。

飞书外部消息触发的自动注册以主应用所属租户为边界，不需要额外配置租户列表。登录应用与 [Agent 消息机器人](/zh/channels/feishu-agent-config) 的配置用途不同。

## 标准 OIDC

使用飞书原生登录无需重复添加 OIDC 提供方。对接标准 OIDC 时：

1. 在身份提供方注册应用，回调地址填写站点地址加 `/api/auth/oidc/callback`。
2. 通过服务端密钥配置注入 `SABIO_OIDC_PROVIDERS_JSON`。它是 JSON 数组，每个提供方配置独立的 `id`、`name`、`issuer`、`clientId` 和对应认证方式要求的 `clientSecret`。
3. 重启服务，确认登录页展示对应按钮并测试回调。空数组 `[]` 表示未配置提供方。

密钥只保存在服务端。不要分享授权码、完整回调地址、登录二维码或包含令牌的日志。
