# Agno runtime

Sabio manages members, configuration and messaging. The agent runtime calls models, executes tools and returns results. Use a compatible prebuilt Agno image for conversation and tool calls. A separate Compose stack for each component is unnecessary.

## Model and database

Set `AGNO_MODEL` to `provider:model_id` and supply `AGNO_API_KEY`. The `custom` provider also requires `AGNO_LLM_BASE_URL`. See [Agno](https://docs.agno.com).

Agno uses PostgreSQL with the agent ID as its database name. Reuse the platform's PostgreSQL deployment and verify `AGNO_DB_HOST`, `AGNO_DB_PORT`, `AGNO_DB_USER` and `AGNO_DB_PASSWORD`. Sabio itself uses MySQL.

## Verify connectivity

A running container confirms that the process started. Check the WebSocket status to confirm messaging connectivity. Restart the container or pod after changing environment variables. See [Deployment modes](/concepts/deployment-modes) and [Troubleshooting](/operations/troubleshooting).
