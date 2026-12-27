# Create a Feishu bot

Create an enterprise application on the [Feishu developer platform](https://open.feishu.cn), enable its bot capability and record the `App ID` and `App Secret` for the Sabio binding. Allow invitations from other bots so workflow agents can add this bot to collaboration groups.

## Permissions

Enable message receipt and sending, bot information lookup, group events and user identity lookup where required for sign-in or account linking. Some scopes need administrator approval and a new release. Search for the scopes in Feishu or import this permission set.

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

## Event subscriptions

Use a persistent connection. Sabio initiates the WebSocket connection and requires no public HTTP event callback per agent. Keep the subscription in persistent connection mode.

| Event | Version | Identifier |
| --- | --- | --- |
| User opens bot chat | v2.0 | `im.chat.access_event.bot_p2p_chat_entered_v1` |
| Group disbanded | v2.0 | `im.chat.disbanded_v1` |
| Bot added | v2.0 | `im.chat.member.bot.added_v1` |
| Bot removed | v2.0 | `im.chat.member.bot.deleted_v1` |
| User joined | v2.0 | `im.chat.member.user.added_v1` |
| User left or removed | v2.0 | `im.chat.member.user.deleted_v1` |
| Invitation withdrawn | v2.0 | `im.chat.member.user.withdrawn_v1` |
| Group updated | v2.0 | `im.chat.updated_v1` |
| Message received | v2.0 | `im.message.receive_v1` |
| First direct chat created | v1.0 | `p2p_chat_create` |

## Release and verify

Publish or update the application. Open a direct conversation or add the bot to a group. Check credentials, approved permissions, event subscriptions, connection status, group membership and user identity mappings.

See [Bot capabilities](https://open.feishu.cn/document/client-docs/bot-v3/bot-overview?lang=zh-CN), [Event subscriptions](https://open.feishu.cn/document/server-docs/event-subscription-guide/overview) and [Connection setup](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case).
