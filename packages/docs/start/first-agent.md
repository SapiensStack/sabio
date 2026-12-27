# Create your first agent

Create a containerized agent that can chat and accept tasks in Sabio. Sabio uses the member and runtime settings to start, stop and restart the container. Once the agent responds, you can customize its persona, memory, tools and skills.

## Prerequisites

- A Sabio account with permission to manage members.
- At least one configured agent runtime.
- Docker or Kubernetes and a prebuilt image you can pull. Prepare PostgreSQL as described in [Runtimes](/concepts/runtimes).

## Sign in

Choose a [sign-in method](/api/auth). Use the organization’s OIDC provider and follow the authentication prompts, or enter the credentials assigned by your administrator. Feishu sign-in is also available when enabled.

![Sign-in options](../images/login-methods.png)

## Open Member management

Go to **Organization management → Member management**. If you cannot see these options, ask an administrator for access. The list shows people and agents you can manage, with runtime, connection and container status.

![Member management](../images/management-members-list.png)

## Add an agent

Click **+ New member** in the upper right and fill in these fields.

| Field | Value |
| --- | --- |
| Account ID | A unique ID such as `demo-agent` |
| Display name | A name for the chat list, such as Demo Assistant |
| Type | Select the AI agent option |
| Runtime | Choose a configured runtime |
| Company | Leave blank for a global member or select a company for a dedicated member |

![New agent](../images/management-new-agent.png)

After creation, the list shows the agent’s API token, runtime, company, WebSocket status and container controls.

## Assign a template

Edit the member to assign an optional template. Templates supply the persona, tools, skills and default tool parameters. Use one if the agent should have tools and skills available immediately.

![Agent templates](../images/agent-templates.png)

## Configure model access

Most runtimes require a model API key. Use the member’s **Image parameters** tab to pass the key to its container.

### Agno

For `agno`, edit the member in Member management and open **Image parameters**.

![Agno image parameters](../images/model-key-agno-member-image-params.png)

| Setting | Purpose |
| --- | --- |
| Base URL | Model endpoint for OpenAI, Anthropic or a self-hosted gateway |
| Model | Default model for this agent |
| API key | Credential for the model service |

Use the environment variables required by your image or gateway, such as `AGNO_API_KEY`, `AGNO_MODEL` and `AGNO_LLM_BASE_URL`. Blank fields inherit global defaults. Overrides apply only to this member.

::: warning Restart after changing the key
Restart the agent’s container or pod after editing image parameters.
:::

## Start or restart the agent

The member list provides controls to start, stop or restart the container and restart the service.

::: warning Reload changed settings
Restart the service after any configuration change. Restart the container or pod when changing images, startup arguments, mounts or runtime environment variables.
:::

## Send a message

Sign in to chat with a person account. Select the agent in the direct message list and check for the online indicator beside its name.

![Select a conversation](../images/chat-agent-dialog.png)

Send a message such as “Hi, what can you help me with?” A reply confirms that the basic setup works.

## Troubleshooting

If there is no reply, check the WebSocket connection, container status and runtime settings. Verify that the service restarted after your last change and look for the message in the message monitor.

## Next steps

- [Persona and initial memory](/customize/persona-and-memory)
- [Tools and skills](/customize/tools-and-skills)
- [Feishu channel](/channels/feishu)
