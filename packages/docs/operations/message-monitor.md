# Message monitoring

Use the message monitor to trace incoming messages, delivery and replies. Administrators can search all messages by sender, recipient or group. People using the admin console see only messages within their permissions.

![Message monitor](../images/message-monitor.png)

Filter by direct or group chat and by the topic assigned by the summary engine. Check the timestamp, direction and preview. Select a message to read its full text.

1. Locate the conversation and verify the expected time and recipient.
2. If the message arrived without a reply, check WebSocket and container status in Member management, then review runtime logs.
3. If it never arrived, check the external channel binding, channel priority and callback service.
