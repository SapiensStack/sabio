**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/plugin/README.zh-CN.md)

# External Plugin

Modules in `plugin` integrate external systems during startup. Plugins can register the following contributions.

- Default agent environment variables.
- Services available through the Awilix container.
- Deferred HTTP routes at the root or under `/api`.
- MCP tools and marketplace metadata from the same contribution.
- Agent providers exposed through the core API and UI.

## Provider Structure

Each plugin is placed under `providers/<plugin-id>/` and achieves `ExternalPlugin`:

```ts
import { asFunction } from 'awilix'
import type { ExternalPlugin } from '../../core/types.js'

export interface ExampleService {
  getValue(): Promise<string>
}

declare module '../../core/types.js' {
  interface ExternalPluginServices {
    exampleService: ExampleService
  }
}

function createExampleService(): ExampleService {
  return {
    async getValue() {
      return 'example'
    },
  }
}

export const examplePlugin: ExternalPlugin = {
  id: 'example',
  register({ presetEnvVars, registerService, registerHttpRoute, registerBuiltinMcpTool }) {
    registerService('exampleService', asFunction(createExampleService).singleton())
    presetEnvVars.registerAgentPreset('EXAMPLE.TOKEN')
    registerHttpRoute({
      id: 'example.status',
      scope: 'api',
      register(fastify, dependencies) {
        fastify.get('/example/status', async () => ({
          value: await dependencies.exampleService.getValue(),
        }))
      },
    })
    registerBuiltinMcpTool({
      name: 'example_read',
      description: '读取 example service 当前值。',
      register(server, dependencies) {
        server.tool('example_read', '读取 example service 当前值。', {}, async () => ({
          content: [{ type: 'text', text: await dependencies.exampleService.getValue() }],
        }))
      },
    })
  },
}
```

After adding a visible plugin in `providers/index.ts`, the application starts by collecting statements and then mounts Route and MCP Tool on the combo root. Plugin ID, dependent infusion service name, Route ID, MCP Tool and default variable names are not allowed to repeat; Plugin MCP Tool does not cover the core. Tool, Registry freezes after the declaration phase.

## Agent credential management

The plugins are registered through `registerCredentialProvider()` for five contracts: stability `id`, `name`, `description`, `query(agent, dependencies)` and `provision(agent, dependencies)`.

- `query` returns `{ configured: boolean, content?: string }` inside the plugin; `content` is a saved original, only for the initial memory of runtime. Core Management Query only projecting configuration and switches without returning the original to the management end.
- `provision` returns `void`, creates or reuses third-party accounts, and keeps supporting documents from plugins. Repeat Call Should Reuse Account.
- Core check for uniqueness of Provider ID and freeze declaration after start-up registration; Injection of agent context and application dependencies for execution.
- Core Unified Validation Management End JWT, Target Agent Validation and Visible Management Scope; plugin does not define the management end URL or require front-end replacement `{userId}`.
- Plugin can throw `CredentialError` back a safe business error; unknown query abnormally returns the individual item failed, does not block other Providers or exposes original errors.
- All registeredProvider shows 'More' in the list of members for Agent → Certificate-managed standalone bomb layer, not dependent on current tools. Opening of accounts is effective immediately and does not depend on member editor to save.
- Each certificate provides a "rememination" switch, saves it by Agent and Provider to `user_configs` It's... `credentials.<providerId>.inject_memory`, Synchronising folder. Adds the name, description and proof to the original memory of Agent when it is on and configured; maintains manual memory without writing back `initial_memory`.Do not release after closing, do not change the input of environment variables, or erase historical session or memory of a falling disk.
- Reboot coordination mechanism to follow initial memory changes after opening or modifying the switch requests update of current Agent. General runtime received via `additional_context`; only Agent is issued on its own basis and not broadcast to other members. The description and the original text enter the context of the model, confirming that it is trusted with the local work area.

Unified management interface:

- `GET /api/admin/users/:id/credentials`: returns the name, description, `configured` and `error` of each Provider. This item `configured` is `null` when the query failed.
- `POST /api/admin/users/:id/credentials/:providerId/provision`: Executing opening of accounts, only returning to `{ "ok": true }`.
- `PATCH /api/admin/users/:id/credentials/:providerId`: Save `{ "injectMemory": boolean }`, re-reference and account opening identity and management verification, with only a return of `{ "ok": true }`.
