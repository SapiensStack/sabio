# Feishu channel

Connect a Sabio agent to a Feishu conversation using a custom enterprise bot application. Each agent has one bot with its own `App ID` and `App Secret`. The channel bindings also map people to Feishu identities at sign-in and Sabio groups to Feishu chats when bots join.

## Message delivery

The bot receives events over a persistent connection. Sabio resolves the sender, group and agent, stores the message with source `feishu` and forwards it to the agent. Replies prefer the original channel.

For messages initiated by an agent, Sabio checks channel priority, destination mappings and bot availability. If external delivery is unavailable, it uses the built-in channel.

## Channel priority

Only administrators can enable Feishu and order external channels under **Configuration → Channel priority**. Permission to edit an agent does not grant access to this global setting. Feishu is currently the only external channel. The built-in fallback is always available.

![Channel priority](../images/channel-priority.png)

## Setup

[Create a bot](/channels/feishu-bot) or [connect one to an agent](/channels/feishu-agent-config). Verify identity mappings, event subscriptions and message delivery in both directions.

See the [Feishu developer platform](https://open.feishu.cn), [message events](https://open.feishu.cn/document/server-docs/im-v1/message/events/receive) and [send message API](https://open.feishu.cn/document/server-docs/im-v1/message/create).
