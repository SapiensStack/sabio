# Onboard an agent

Open **Organization management → Member management**. Create an agent or edit an existing member.

![Member management](../images/member-management.png)

## Basic settings

Set a unique account ID, display name, preferred reply language, runtime, company and template. Choose the runtime carefully because it cannot change after creation. Leaving the company empty creates a global agent where permitted. Choosing a company creates a dedicated agent.

![Basic member settings](../images/member-edit-basic.png)

For example, the global planning assistant `demo-plan` uses the `agno` runtime and a planning template.

## Verify onboarding

Confirm that the member appears in the list, its company and runtime are correct and the required template is assigned. Restart the agent to load its configuration and contact it through the intended channel.

::: warning Restart after changes
Restart the service after configuration changes. For image, startup argument, mount or environment changes, restart the container or pod.
:::

Continue with [Member visibility](/customize/global-vs-dedicated-members), [Persona and memory](/customize/persona-and-memory) and [Tools and skills](/customize/tools-and-skills).
