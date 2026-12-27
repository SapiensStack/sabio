# Agent templates

A template defines reusable defaults for a role. The agent member bound to that template participates in conversations and executes tasks.

## Decide where settings belong

| Scope | Settings |
| --- | --- |
| Template | Name, description, use case, persona, tools, default parameters and skills |
| Member | Runtime, company, language, model settings, initial memory and individual overrides |
| Deployment | Image settings, environment and startup arguments |
| Department | Responsibilities and shared working rules |

For example, projects may share a planning agent template, teams may reuse a code review template and departments may use the same requirements analyst configuration. Assign the template after creating each agent. Override the persona or tool parameters on the member when an agent needs company-specific settings. Keep temporary project instructions in department rules so they do not affect everyone using the template.

See [Manage templates](/advanced/agent-templates), [Onboard an agent](/customize/onboarding-agent) and [Tools and skills](/customize/tools-and-skills).
