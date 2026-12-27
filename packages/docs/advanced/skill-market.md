# Skill marketplace

A skill packages instructions, domain knowledge or workflow rules for agents. Search by name or description and filter by enabled status.

![Skill marketplace](../images/skill-market.png)

1. Upload a `.zip` package without passwords, tokens or private keys.
2. Verify its name and description and enable it.
3. Select it in the target agent template.
4. Assign the template or refresh the member configuration.
5. Restart the agent to load the skill.

## Dependencies

Open **Details** to read `skill.md` and select direct dependencies. Self-dependencies and cycles are prohibited.

Set `SABIO_LLM_AGENT_ID` to automate dependency analysis on upload and update. The server asks the selected agent to read every file recursively and write back the dependencies. Grant that agent read access to Sabio's skills directory. Leave the variable unset for manual maintenance. Other server features can reuse the same LLM service for structured decisions.

## Disable or remove a skill

Disabling a skill removes it from new selections. Restart running agents to stop loading it. Confirm that no template depends on a skill before deleting its package.
