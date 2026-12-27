# Built-in tools

Sabio discovers tools from runtime images and MCP servers. The marketplace lists their source, supported versions and missing dependencies.

![Built-in tools](../images/tool-market.png)

A **toolkit** groups related functions. A **function** is one operation the agent can call. Its parameters may include paths, URLs, tokens, switches and timeouts.

| Category | Operations |
| --- | --- |
| Messaging | Send messages, create or select groups and update group details |
| Files | Read, write and process files in shared directories |
| Web | Retrieve pages and automate browsers |
| Data | Query databases, vector stores and business applications |
| MCP | Use external capabilities through MCP servers |

## Before enabling tools

Check the target image for dependencies reported missing by the runtime. A visible tool can still fail during execution. Enable only required operations. Restrict paths and credentials for file writes, commands and database access. Store sensitive parameters as secrets in runtime variables or member settings. Restart affected agents after changing tools, templates or parameters.
