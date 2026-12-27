[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/plugin/README.md) · **简体中文**

# External Plugin

`plugin` 用于在应用启动阶段接入外部系统或平台。本期支持：

- 注册 Agent 预设环境变量。
- 向 Awilix 应用容器注册可供其他模块注入的服务。
- 注册延迟挂载的 HTTP Route，并选择根路径或 `/api` scope。
- 注册内建 MCP Tool，并复用同一贡献对象同步工具市场元数据。
- 注册 Agent 凭据 Provider，由核心接口统一鉴权及展示。

## Provider 结构

每个插件放在 `providers/<plugin-id>/` 下，并实现 `ExternalPlugin`：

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

在 `providers/index.ts` 中显式加入插件实例后，应用启动时会先收集声明，再由组合根挂载 Route 和 MCP Tool。插件 ID、依赖注入服务名、Route ID、MCP Tool 名和预设变量名均不允许重复；插件 MCP Tool 也不能覆盖核心 Tool，声明阶段结束后 Registry 会冻结。

## Agent 凭据管理

插件通过 `registerCredentialProvider()` 注册五项契约：稳定 `id`、`name`、`description`、`query(agent, dependencies)` 和 `provision(agent, dependencies)`。

- `query` 在插件内部返回 `{ configured: boolean, content?: string }`；`content` 为已保存的凭据原文，仅供运行时初始记忆使用。核心管理查询只投影配置状态和开关，不向管理端返回原文。
- `provision` 返回 `void`，创建或复用第三方账号，并由插件保存凭据。重复调用应复用账号。
- 核心检查 Provider ID 唯一性，并在启动注册结束后冻结声明；执行时注入已鉴权的 Agent 上下文及应用依赖。
- 核心统一校验管理端 JWT、目标 Agent 有效性和管理可见范围；插件不定义管理端 URL，也不要求前端替换 `{userId}`。
- 插件可以抛出 `CredentialError` 返回可安全展示的业务错误；未知查询异常返回单项失败，不阻断其他 Provider，也不暴露原始错误。
- 所有已注册 Provider 均展示在成员列表 Agent 的“更多 → 凭据管理”独立弹层，不依赖当前工具模板。开户即时生效，不依赖成员编辑保存。
- 每项凭据提供“注入记忆”开关，按 Agent 与 Provider 保存到 `user_configs` 的 `credentials.<providerId>.inject_memory`，缺省开启。开启且已配置时，将名称、说明及凭据原文追加到该 Agent 的初始记忆；保留人工记忆，不回写 `initial_memory`。关闭后不再下发，不改变环境变量注入，也不清除历史会话或已落盘的记忆。
- 开户或修改开关后，沿用初始记忆变更的重启协调机制请求更新当前 Agent。通用运行时通过 `additional_context` 接收；仅下发 Agent 自身凭据，不广播给其他成员。说明和原文会进入模型上下文，需确认模型与本地工作区可受信。

统一管理接口：

- `GET /api/admin/users/:id/credentials`：返回各 Provider 的名称、说明、`configured` 和 `error`。查询失败时该项 `configured` 为 `null`。
- `POST /api/admin/users/:id/credentials/:providerId/provision`：执行开户，成功只返回 `{ "ok": true }`。
- `PATCH /api/admin/users/:id/credentials/:providerId`：保存 `{ "injectMemory": boolean }`，复用查询和开户的身份及管理范围校验，成功只返回 `{ "ok": true }`。
