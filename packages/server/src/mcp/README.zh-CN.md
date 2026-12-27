[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/mcp/README.md) · **简体中文**

# MCP 依赖注入开发范式

`mcp` 目录是 MCP 协议适配层，负责工具定义、输入校验、请求上下文读取以及 MCP 响应转换。业务能力必须由 Service 提供，并在注册 MCP 工具时从应用容器显式注入；MCP handler 不访问全局容器，也不重复实现 Service 或 Repository 逻辑。

## 依赖的两种生命周期

MCP 中需要区分应用级依赖和请求级上下文，两者不能使用同一种注入方式。

### 应用级依赖

应用级依赖包括 Service、基础设施组件及其他由 `AppCradle` 管理的稳定能力，例如：

- `group`
- `messageService`
- `agentLease`
- `agentAdminMcp`

这些依赖在 `registerMcpTools` 注册工具时注入，并由工具 handler 通过闭包使用：

```ts
export function registerMcpTools(
  server: McpServer,
  dependencies: Pick<AppCradle, 'group' | 'messageService'>,
): void {
  const { getGroup } = dependencies.group
  const { sendMessage } = dependencies.messageService

  // 工具 handler 通过注册函数闭包使用稳定的应用级依赖。
  server.tool('teamchat_send', '发送消息', sendMessageSchema, async input => {
    const group = await getGroup(input.to)
    const result = await sendMessage({
      ...input,
      kind: group ? 'group' : 'direct',
    })
    return mcpJson(result)
  })
}
```

### 请求级上下文

请求级上下文包括当前认证身份、来源会话和来源界面，例如：

- `callerAgentId`
- `sourceSessionId`
- `sourceChatUi`

这些值由 `mcpRequestStorage` 使用 `AsyncLocalStorage` 按请求保存。因为同一个 MCP session 和工具 handler 会被多个请求复用，所以必须在 handler 执行时动态读取：

```ts
server.tool('member_query', '查询成员', memberQuerySchema, async input => {
  // 每次调用都读取当前请求上下文，不能在注册工具时缓存。
  const callerAgentId = getCallerAgentId()
  if (!callerAgentId) return agentIdentityRequired()

  return mcpJson(await queryMembers({ ...input, callerAgentId }))
})
```

不要把请求级值放入 `AppCradle`，也不要在 `registerMcpTools` 执行时读取并捕获请求上下文，否则后续复用 session 时可能使用错误身份。

## 标准注册方式

工具注册函数使用以下统一签名：

```ts
/** 注册 MCP 工具，依赖集合只包含当前工具实际使用的容器项。 */
export function registerMcpTools(
  server: McpServer,
  dependencies: Pick<
    AppCradle,
    'group' | 'messageService' | 'agentLease'
  >,
): void {
  const { getGroup } = dependencies.group
  const { sendMessage } = dependencies.messageService
  const { createAgentLease } = dependencies.agentLease

  // 在此注册工具，handler 通过闭包使用上面的业务方法。
}
```

要求：

1. 使用 `Pick<AppCradle, ...>` 声明最小应用级依赖集合。
2. 在注册函数入口一次性解构实际使用的 Service 方法。
3. handler 通过闭包使用 Service，不接收或逐级传递整个 `dependencies`。
4. 工具注册函数只完成 MCP 协议装配，不创建新的 Service 实例。
5. 新增依赖前先确认对应业务能力已在 `di/types.ts` 声明，并按 `services/README.md` 注册到容器。

## 组合根调用

`src/index.ts` 是 MCP 的组合根。创建 `McpServer` 后，将容器 cradle 传给注册函数：

```ts
const mcpServer = new McpServer({ name: 'sabio', version: '1.0.0' })
registerMcpTools(mcpServer, appContainer.cradle)
```

`registerMcpTools` 的参数类型只允许访问声明在 `Pick<AppCradle, ...>` 中的依赖。组合根可以传入完整 cradle，但 MCP 模块不应因此依赖整个容器。

当前每个 MCP session 会创建独立的 `McpServer` 并执行一次工具注册。容器中的 singleton Service 由 Awilix 管理，工具注册函数只捕获其公开方法，不负责 Service 生命周期。

## 请求上下文注入

组合根必须用 `mcpRequestStorage.run(...)` 包裹每一次 `transport.handleRequest(...)`：

```ts
await mcpRequestStorage.run(
  { callerAgentId, sourceSessionId, sourceChatUi },
  () => transport.handleRequest(request.raw, reply.raw, request.body),
)
```

无论是首次创建 session，还是复用已有 session，都必须重新建立当前请求上下文。工具中通过以下访问器读取：

```ts
const callerAgentId = getCallerAgentId()
const sourceSessionId = getSourceSessionId()
const sourceChatUi = getSourceChatUi()
```

上下文访问器只用于请求元数据，不应演变成通用 Service Locator。禁止把 Service、数据库连接或可变业务对象放入 `McpRequestContext`。

## 工具职责边界

MCP 工具层负责：

- 使用 Zod 定义工具输入 Schema 和说明。
- 读取当前 MCP 请求身份及来源上下文。
- 执行 MCP 特有的认证、权限入口判断和协议参数转换。
- 调用注入的 Service 方法。
- 将业务结果或业务异常转换为 MCP `content` 和 `isError` 响应。

MCP 工具层不负责：

- 直接操作数据库或编写 Drizzle 查询。
- 通过 HTTP 回调本服务的 Route。
- 实现可被 Route、任务或其他入口复用的业务规则。
- 动态解析容器或自行构造 Service。

`getServiceContainer()` 的全局访问方式仅允许在 `channel`、`engine`、`lib` 目录使用；MCP 仍必须通过 `registerMcpTools` 参数显式注入应用级依赖。

可复用业务逻辑应下沉到 Service；数据库访问应继续由 Service 调用 Repository 完成。

## 类型、异常与纯函数

容器只注入运行时业务能力。以下内容使用普通模块导入：

```ts
import type { SendMessageErrorCode } from '../services/message.js'
import { AgentLeaseServiceError } from '../services/agentLease.js'
```

- TypeScript 类型使用 `import type`。
- 需要进行 `instanceof` 判断的异常类直接导入同一个类定义。
- 常量、Zod Schema 和无状态纯函数可以保留在模块级并直接使用。
- Service 的运行时业务方法必须从 `dependencies` 获取，不能直接导入实现。
- 尚未注册到 `AppCradle` 的历史业务模块不能作为继续直接导入的依据；新增或改造时应先完成 Service 容器注册，再注入 MCP。

## 辅助函数的位置

纯协议转换函数可以放在模块级：

```ts
/** 构造 MCP JSON 成功响应。 */
function mcpJson(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
}
```

依赖 Service 方法的辅助函数应放在工具注册函数闭包内：

```ts
export function registerAgentTools(
  server: McpServer,
  dependencies: Pick<AppCradle, 'agentLease'>,
): void {
  const { releaseOwnUnboundAgentLease } = dependencies.agentLease

  /** 释放当前请求方创建的临时 Agent。 */
  async function releaseTemporaryAgent(leaseId: string) {
    return releaseOwnUnboundAgentLease(getCallerAgentId(), leaseId)
  }

  // 多个工具可以直接复用 releaseTemporaryAgent。
}
```

不要为了保留模块级辅助函数而逐层传递 `dependencies`。如果辅助函数只需要调用一个业务动作，也可以接收明确的业务回调，但不能接收整个容器。

## 工具较多时的拆分方式

当 `tools.ts` 持续增长时，按 MCP 工具领域拆分注册函数，每个注册函数独立声明最小依赖：

```text
mcp/
├── tools.ts
├── tools/
│   ├── agentTools.ts
│   ├── groupTools.ts
│   └── messageTools.ts
└── context.ts
```

```ts
/** 注册全部 MCP 工具。 */
export function registerMcpTools(
  server: McpServer,
  dependencies: McpToolDependencies,
): void {
  registerAgentTools(server, dependencies)
  registerGroupTools(server, dependencies)
  registerMessageTools(server, dependencies)
}
```

子注册函数仍应使用各自的 `Pick<AppCradle, ...>`，不要通过拆文件引入全局容器访问，也不要在子模块重新初始化依赖。

## 禁止写法

```ts
// 禁止：工具或 handler 运行时访问全局容器。
const messageService = getAppContainer().resolve('messageService')

// 禁止：MCP 不属于允许使用全局 Service Container 的目录。
const messageService = getServiceContainer().cradle.messageService

// 禁止：直接导入 Service 的运行时业务方法。
import { sendMessage } from '../services/message.js'

// 禁止：在注册阶段捕获请求身份，session 复用后身份可能错误。
export function registerMcpTools(server: McpServer, dependencies: McpDependencies) {
  const callerAgentId = getCallerAgentId()
  server.tool('example', '示例', {}, () => runForAgent(callerAgentId))
}

// 禁止：把整个依赖对象传入 handler 或内部调用链。
server.tool('example', '示例', {}, input => handleTool(input, dependencies))

// 禁止：把 Service 放入请求上下文充当 Service Locator。
mcpRequestStorage.run({ callerAgentId, messageService }, handleRequest)
```

## 新增 MCP 工具检查清单

- 可复用业务逻辑已存在于 Service，而不是写在 MCP handler 中。
- Service 已注册到 `AppCradle`，工具注册函数通过 `Pick<AppCradle, ...>` 声明依赖。
- 注册函数入口一次性解构 Service 方法，内部通过闭包使用。
- 请求身份和来源信息在 handler 执行时通过 `context.ts` 访问器读取。
- 没有 `getServiceContainer()`、`getAppContainer()`、`container.resolve()`、直接数据库访问或内部 HTTP 调用。
- 类型、异常类、常量和纯函数使用正常模块导入。
- Zod Schema、工具描述、业务错误映射和 `isError` 语义完整。
- 首次请求和复用 session 时都由组合根建立 AsyncLocalStorage 上下文。
