# 飞书渠道

飞书渠道用于把 Sabio agent 接入飞书会话。配置完成后，用户可以在飞书里给机器人发消息，消息会进入 Sabio；agent 的回复也可以投递回飞书。

## 当前实现方式

Sabio 当前采用“一个 agent 绑定一个飞书机器人”的方式接入飞书。这里的飞书机器人来自飞书开放平台的企业自建应用；`App ID` 和 `App Secret` 只是这个机器人的应用凭据。

| 对象 | 在 Sabio 中 | 在飞书中 |
| --- | --- | --- |
| agent 成员 | 一个 Sabio agent | 一个飞书机器人 |
| person 成员 | 一个 Sabio person | 一个飞书用户身份 |
| 群组 | 一个 Sabio 群组 | 一个飞书群聊 |

飞书身份映射保存在渠道绑定表中。agent 绑定飞书时，Sabio 保存该 agent 对应机器人的 `App ID` 和 `App Secret`；person 通过飞书登录时，可以建立 Sabio person 与飞书用户身份的映射；群聊在机器人加入飞书群后建立映射。

## 消息流转

飞书入站消息流程：

1. 飞书机器人通过长连接收到消息事件。
2. Sabio 根据飞书用户、群聊、机器人映射到 Sabio person、group、agent。
3. 消息写入 Sabio 消息库，并标记来源渠道为 `feishu`。
4. Sabio 将消息推送给对应 agent。
5. agent 回复时，系统优先沿飞书原渠道投递回去。

Sabio 出站消息流程：

1. agent 主动发送消息。
2. 系统读取渠道优先级。
3. 如果飞书渠道已启用、目标用户或群有飞书映射，且 agent 对应飞书 bot 在线，则投递到飞书。
4. 如果外部渠道不可用，走 Sabio 内置渠道兜底。

## 渠道优先级

进入「配置管理」里的「渠道优先级」，可以启用飞书并调整外部渠道顺序。该配置只有管理员有权限修改，普通成员即使可以配置自己权限范围内的 agent，也不能修改全局渠道优先级。

当前只有飞书一个外部渠道，Sabio 内置渠道始终作为兜底，不需要出现在列表中。

![渠道优先级](../../images/channel-priority.png)

## 配置流程

1. 在飞书开放平台创建机器人。
2. 开通所需权限。
3. 配置事件订阅或长连接事件能力。
4. 在 Sabio 中把飞书机器人配置到目标 agent。
5. 在「渠道优先级」中启用飞书。
6. 在飞书中向机器人发送消息并验证。

详细步骤见[创建飞书机器人](/zh/channels/feishu-bot)和[配置到 Agent](/zh/channels/feishu-agent-config)。

## 使用限制

- 一个 Sabio agent 绑定一个飞书机器人；同一个飞书机器人不能重复绑定给多个 agent。
- 私聊飞书用户前，该用户需要完成飞书身份映射。
- 群聊投递前，机器人需要加入对应飞书群，并建立群聊映射。
- system 成员不能通过飞书发送消息。
- 当前飞书消息主要按文本和 Markdown 富文本投递；复杂卡片能力需以后续实现为准。

## 官方文档

- 飞书开放平台：[https://open.feishu.cn](https://open.feishu.cn)
- 接收消息事件：[https://open.feishu.cn/document/server-docs/im-v1/message/events/receive](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive)
- 发送消息接口：[https://open.feishu.cn/document/server-docs/im-v1/message/create](https://open.feishu.cn/document/server-docs/im-v1/message/create)
