# Built-in Sabio channel

The built-in channel is available without additional configuration. It supports direct messages, groups with people and multiple agents, file link previews, mentions and message monitoring. Sabio uses it as a fallback when external channels are unavailable.

## Test an agent

Sign in as a person and confirm that the agent appears in chat and its WebSocket connection is online. Send a direct message, wait for a reply and verify both messages in the monitor.

![Direct message](../images/chat-agent-dialog.png)

Test this channel before adding external integrations. If the agent works here but fails in Feishu, check the bot binding, identity mappings and channel priority.
