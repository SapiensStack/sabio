# 创建飞书机器人

本页说明如何在飞书开放平台创建一个可以接入 Sabio agent 的机器人应用。

## 创建应用

进入飞书开放平台，创建企业自建应用，并启用机器人能力。创建完成后，在应用凭证页记录：

- `App ID`
- `App Secret`

这两个值后续会填写到 Sabio 的 agent 消息渠道配置中。

## 机器人设置

在应用的机器人能力配置中，建议开启「允许被其他机器人邀请进群」。Sabio 的多 agent 协作可能会由某个 agent 或工作流机器人创建群聊、拉入其他 agent 对应的飞书机器人；如果没有开启这个开关，机器人可能无法被自动邀请进群，导致群聊协作链路失败。

## 开通权限

根据当前 Sabio 飞书适配逻辑，机器人通常需要具备以下能力：

| 能力 | 用途 |
| --- | --- |
| 接收消息事件 | 用户在飞书私聊或群聊中发送消息给机器人 |
| 发送消息 | agent 回复飞书用户或飞书群 |
| 获取机器人信息 | 保存绑定时校验机器人应用并读取机器人名称 |
| 群聊事件 | 机器人加入群、群名变更、群成员变更时同步映射 |
| 通讯录用户标识查询 | 需要做飞书登录或飞书账号关联时使用 |

具体权限名称以飞书开放平台当前页面为准。开通权限后，部分权限可能需要管理员审核或发布应用后才生效。

建议开通以下权限。可以在飞书开放平台中按 scope 搜索并添加，也可以复制下面 JSON 一键导入权限：

```json
{
  "scopes": {
    "tenant": [
      "im:chat",
      "im:chat.members:bot_access",
      "im:chat.members:read",
      "im:chat.members:write_only",
      "im:chat:create",
      "im:chat:delete",
      "im:chat:operate_as_owner",
      "im:chat:read",
      "im:chat:readonly",
      "im:chat:update",
      "im:message",
      "im:message.group_at_msg.include_bot:readonly",
      "im:message.group_at_msg:readonly",
      "im:message.group_bot_msg:readonly",
      "im:message.p2p_msg:readonly",
      "im:message:readonly",
      "im:message:send_as_bot",
      "im:message:send_multi_depts",
      "im:message:send_multi_users"
    ],
    "user": []
  }
}
```

## 配置事件

Sabio 必须使用飞书长连接方式接收机器人事件。飞书事件由 Sabio server 主动建立长连接接入，不需要为每个 agent 暴露公网 HTTP 事件回调地址。

在飞书开放平台中，为机器人订阅以下事件：

| 事件 | 版本 | 事件 key |
| --- | --- | --- |
| 用户进入与机器人的会话 | v2.0 | `im.chat.access_event.bot_p2p_chat_entered_v1` |
| 解散群 | v2.0 | `im.chat.disbanded_v1` |
| 机器人进群 | v2.0 | `im.chat.member.bot.added_v1` |
| 机器人被移出群 | v2.0 | `im.chat.member.bot.deleted_v1` |
| 用户进群 | v2.0 | `im.chat.member.user.added_v1` |
| 用户主动退群或被移出群聊 | v2.0 | `im.chat.member.user.deleted_v1` |
| 撤销拉用户进群 | v2.0 | `im.chat.member.user.withdrawn_v1` |
| 群配置修改 | v2.0 | `im.chat.updated_v1` |
| 接收消息 | v2.0 | `im.message.receive_v1` |
| 用户和机器人的会话首次被创建 | v1.0 | `p2p_chat_create` |

不要切换为飞书 HTTP 事件回调方式。当前 Sabio agent 绑定和飞书适配流程按长连接方式设计。

## 发布应用

权限和事件配置完成后，需要发布或更新应用版本，让配置在企业内生效。发布后，把机器人添加到目标飞书会话中：

- 私聊场景：用户直接和机器人会话。
- 群聊场景：把机器人加入目标飞书群。

## 检查项

- 应用凭据是否正确
- 机器人能力是否启用
- 权限是否已审批并发布
- 事件订阅是否已启用
- 长连接能力是否可用
- 机器人是否已加入目标会话
- 目标用户是否已完成飞书身份映射

## 官方文档

- 飞书开放平台：[https://open.feishu.cn](https://open.feishu.cn)
- 机器人能力说明：[https://open.feishu.cn/document/client-docs/bot-v3/bot-overview?lang=zh-CN](https://open.feishu.cn/document/client-docs/bot-v3/bot-overview?lang=zh-CN)
- 事件订阅概述：[https://open.feishu.cn/document/server-docs/event-subscription-guide/overview](https://open.feishu.cn/document/server-docs/event-subscription-guide/overview)
- 长连接接入事件：[https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case)
