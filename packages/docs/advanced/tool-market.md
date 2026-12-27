# Tool marketplace

The marketplace determines which functions are available for selection. Assign them through a template or member settings before an agent can call them.

![Tool marketplace](../images/tool-market.png)

Filter by keyword, image, tag, source or Agno version. Toolkit cards show function counts, availability and missing dependencies. Function cards show names, descriptions, sources and status. The support list identifies compatible image versions and MCP servers.

| Source | Meaning |
| --- | --- |
| `agno` | Built-in tools reported by Agno |
| `mcp` | Functions exposed by an MCP server |
| `custom` | Platform extensions |

## Manage availability

Disabling a toolkit prevents selection of all its functions. Disabling one function leaves its siblings available. Install missing Python packages or commands in the runtime image before enabling affected tools.

## Register an MCP toolkit

Choose **Add MCP toolkit**. Confirm the server name, version, transport, URL or launch command, required environment variables and any sensitive parameters. Registered capabilities become available for template selection. Set common defaults in the template and override individual parameters on the member.

See [Built-in tools](/advanced/builtin-tools).
