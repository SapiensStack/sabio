# Connect a Feishu bot to an agent

Open **Organization management → Member management**. Find the agent and choose **More → Messaging channels**.

![Messaging channels](../images/member-channel-entry.png)

## Scan a QR code

Choose **Add Feishu bot** and scan the QR code in Feishu. Select an existing application or create one. The Feishu SDK applies the agent template's permissions, events and persistent WebSocket subscription. Sabio adds the scopes and events needed for group synchronization.

After confirmation, Sabio saves the App ID and App Secret and starts the connection. A new selection replaces the existing binding and closes the old connection. Restart the scan if authorization expires, is denied or is canceled.

Temporary agents use the system setting `temporary_agent.feishu` and cannot create individual bots.

## Bind an existing application manually

Use this option for migration or when scanning is unavailable. Publish the bot, enable sending, receiving and group events, and verify that Sabio can reach Feishu. Select **Manual binding** and enter the `App ID` and `App Secret`.

![Feishu binding](../images/feishu-agent-binding-modal.png)

Sabio accepts only agent accounts and prevents sharing a bot across agents. It hides the saved secret, opens a persistent connection and restores connections from stored bindings on restart. Save the binding again after rotating the secret.

## Delivery and verification

Enable Feishu in **Configuration → Channel priority** for proactive messages. A person needs a Feishu identity, a group needs a Feishu chat ID and the agent needs an online bot. Sabio remains the fallback.

Send a direct message in Feishu. Find it under source `feishu` in the monitor and verify that the agent replies in Feishu. For group tests, add the bot to the group, mention it and inspect the group mapping and monitor.

## Troubleshooting

If an App ID is already bound, locate its current agent. For missing messages, check application publication, permissions, the `im.message.receive_v1` subscription and server connection logs. For missing replies, check priority, destination mappings and bot status.

Choose **Unbind** in the same dialog to remove a binding. Sabio closes the connection and the agent loses Feishu messaging access.
