**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/mcp/README.zh-CN.md)

# Dependency injection in mcp

The `mcp` directory defines tools, validates input, reads request context and maps results to MCP responses. Inject business services explicitly during registration. Handlers must avoid the global container and leave business logic to services and repositories.

## Application and request lifetimes

MCP There is a need to distinguish between application-level dependency and request-level context, which cannot be injected in the same way.

### Application dependencies

Application-level dependency includes Service, infrastructure components and other `AppCradle` Stable capacity for management, e.g:

- `group`
- `messageService`
- `agentLease`
- `agentAdminMcp`

These depend on being injected into the `registerMcpTools` registration tool and used by the tool handler in a closure:

```ts
export function registerMcpTools(
  server: McpServer,
  dependencies: Pick<AppCradle, 'group' | 'messageService'>,
): void {
  const { getGroup } = dependencies.group
  const { sendMessage } = dependencies.messageService

  // Tool handler uses stable application-level dependencies by closing the registration function.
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

### Context of the Request Level

The request level context includes the current authentication identity, source session and source interface, e.g:

- `callerAgentId`
- `sourceSessionId`
- `sourceChatUi`

These values are saved by `mcpRequestStorage` using `AsyncLocalStorage` as requested. Because the same MCP session and tool handler will be reused by multiple requests, they must be dynamically read during handler execution:

```ts
server.tool('member_query', '查询成员', memberQuerySchema, async input => {
  // Read the context of the current request every call and cannot cache when registering.
  const callerAgentId = getCallerAgentId()
  if (!callerAgentId) return agentIdentityRequired()

  return mcpJson(await queryMembers({ ...input, callerAgentId }))
})
```

Do not place the requested level in `AppCradle`, or read and capture the context of the request during the `registerMcpTools` execution, otherwise the wrong identity may be used for subsequent reuses.

## Standard registration

The Tool Registration Function uses the following unified signature::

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

  // Here's the registration tool. Handler uses business methods from above in a closure.
}
```

Request:

1. Use `Pick<AppCradle, ...>` to declare that the minimum application level depends on a pool.
2. One-time decomposition of the Service method actually used at the registration function entry.
3. Handler uses Service in a closure, does not receive or transmit the entire `dependencies`.
4. Tool Registration function completes only MCP protocol assembly and does not create a new Service entry.
5. The capability of the counterparty was confirmed prior to additional reliance by `di/types.ts` declarations and registered in containers under `services/README.md`.

## Composition root

`src/index.ts` is the combination root of MCP.After creating `McpServer`, transfer the containercradle to the registration function:

```ts
const mcpServer = new McpServer({ name: 'sabio', version: '1.0.0' })
registerMcpTools(mcpServer, appContainer.cradle)
```

The type of parameter `registerMcpTools` allows access only to a declaration of dependence in `Pick<AppCradle, ...>`.Group root can be entered in full craddle, but MCP modules should not rely on the entire container.

Every MCP session currently creates an independent `McpServer` and implements a tool registration. Singleton Service in the container is managed by Awilix, and tool registration functions capture only its open methods and are not responsible for Service life cycle.

## Request context injection

The combination root must be in `mcpRequestStorage.run(...)` packages each time `transport.handleRequest(...)`:

```ts
await mcpRequestStorage.run(
  { callerAgentId, sourceSessionId, sourceChatUi },
  () => transport.handleRequest(request.raw, reply.raw, request.body),
)
```

Whether to create a session for the first time or to reuse an existing session, recreate the current request context. Read in tool via the following accessor:

```ts
const callerAgentId = getCallerAgentId()
const sourceSessionId = getSourceSessionId()
const sourceChatUi = getSourceChatUi()
```

Context accessor is used only for requests of metadata and should not evolve into a generic Service Locator. Prohibits the placement of Service, database connection or variable business objects into `McpRequestContext`.

## Tool responsibilities boundary

MCP Tool level responsible:

- Enter Schema and instructions using the Zod definition tool.
- Read the current MCP request identity and context.
- Execute MCP-specific authentication, permission entry judgement and protocol parameter conversion.
- Call for injection of Service Method.
- Conversion of business results or operational anomalies into MCP `content` and `isError` responses.

MCP The tool level is not responsible:

- Directly operate databases or write Drizzle queries.
- Through HTTP callback This Service.
- Achieving business rules that can be reused by Route, missions or other access points.
- Dynamic resolution container or self-construction.

The global access mode of `getServiceContainer()` is only allowed in the `channel`, `engine` and `lib` directories; MCP still has to inject application-level dependence through the `registerMcpTools` parameter.

Reusable business logic should sink to Service; Database access should continue to be done by Service Call Repository.

## Type, anomaly and pure function

Containers are only injected into runtime operational capability. Import with normal module:

```ts
import type { SendMessageErrorCode } from '../services/message.js'
import { AgentLeaseServiceError } from '../services/agentLease.js'
```

- The TypeScript type uses `import type`.
- The unusual category that requires a `instanceof` judgement directly imports the same definition.
- Constants, Zod Schema and non-state pure functions can be kept at the modular level and used directly.
- Service 's runtime business method must be obtained from `dependencies` and cannot be imported directly.
- Historical business modules that have not yet been registered to `AppCradle` cannot be used as a basis for continued direct import; new or modified containers should be registered first and then injected into MCP.

## The location of the auxiliary function

Pure protocol conversion functions can be placed at the modular level:

```ts
/** 构造 MCP JSON 成功响应。 */
function mcpJson(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
  }
}
```

A supporting function that relies on Service should be placed in the tool registration function closed:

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

  // Multiple tools can be used directly to recreate TemporaryAgent.
}
```

Do not transfer `dependencies` layer by layer for the purpose of retaining a modular level support function. If the auxiliary function only calls one business action, it can also receive a clear business callback but not the entire container.

## Split methods when tools are available

When the `tools.ts` continues to grow, splits the registration function by MCP tool field and each registered function relies on:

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

The sub-registration function should still use its own `Pick<AppCradle, ...>`, not to introduce global container access by dismantling files, or to re-initiate reliance on the sub-module.

## Patterns to avoid

```ts
// Avoid: Tools or Handler Runtime Access to Global Containers.
const messageService = getAppContainer().resolve('messageService')

// Avoid: MCP does not belong to a directory that allows the use of Service Container.
const messageService = getServiceContainer().cradle.messageService

// Avoid: Runtime business method for direct import of Service.
import { sendMessage } from '../services/message.js'

// Avoid: Capture request identity at registration stage, session identity may be wrong after reuse.
export function registerMcpTools(server: McpServer, dependencies: McpDependencies) {
  const callerAgentId = getCallerAgentId()
  server.tool('example', '示例', {}, () => runForAgent(callerAgentId))
}

// Avoid: transfer the entire dependent object into handler or internal call chain.
server.tool('example', '示例', {}, input => handleTool(input, dependencies))

// Avoid: Place Service in the context of the request as Service Locator.
mcpRequestStorage.run({ callerAgentId, messageService }, handleRequest)
```

## Add a new MCP tool check list

- Reusable business logic already exists in Service, not in MCP handler.
- Service is registered to `AppCradle`, and the tool registration function is declared dependent by `Pick<AppCradle, ...>`.
- Register entry one-time decoding of Service, which is used internally in a closure.
- The requested identity and source information is read during the handler execution via a `context.ts` accessor.
- No `getServiceContainer()`, `getAppContainer()`, `container.resolve()`, direct database access or internal HTTP calls.
- Type, exception class, constant and pure function imported using normal module.
- Zod Schema, Tool Description, Business Error Map and `isError` Semantic Complete.
- The first request and re-use session was created by composition root AsyncLocalStorage context.
