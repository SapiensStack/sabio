**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/engine/README.zh-CN.md)

# Dependency injection in engine

The `engine` directory handles message analysis, topic computation, model calls and background processing. Scheduled jobs, event handlers and runners may access the shared service container on demand.

## Core principles

1. Use `getServiceContainer()` to obtain the application container.
2. Read it when the task, runner or function executes.
3. Call `container.resolve('serviceName')` inside the operation. Resolving at module scope risks initialization order problems and circular dependencies.
4. Pass task input, run IDs and intermediate results as arguments.
5. Keep pure computations independent of the global container.
6. Use services or repositories for reusable business operations.

`getServiceContainer()` Only by application group root `setServiceContainer()` Later Call. Engine Not responsible for creating or setting containers.
When multiple Service is required, first take the container and then call `resolve()` separately; do not rely on `container.cradle` batches.

## Recommended implementation

```ts
import { getServiceContainer } from '../di/serviceContainer.js'

/** 执行一次 Agent 引擎任务。 */
export async function runAgentEngine(agentId: string): Promise<EngineRunResult> {
  const container = getServiceContainer()
  const messageService = container.resolve('messageService')
  const wsService = container.resolve('wsService')
  const { sendMessage } = messageService
  const { broadcastToUser } = wsService

  const result = await calculateAgentResult(agentId)
  await sendMessage(result.message)
  broadcastToUser(agentId, result.event)
  return result
}

/** 纯计算逻辑只依赖显式数据输入。 */
function calculateScore(records: EngineRecord[]): number {
  return records.reduce((total, record) => total + record.score, 0)
}
```

## Where to resolve dependencies

Prioritize access close to the entry point for an Engineering operation:

```ts
/** 执行全局 Engine 批次。 */
export async function runGlobalEngine(): Promise<GlobalRunResult> {
  const container = getServiceContainer()
  const agentWorkStatus = container.resolve('agentWorkStatus')
  const systemNotification = container.resolve('systemNotification')

  // The steps in the current batch directly use this dependency and do not need to pass them on to each step.
}
```

If a modular level support function also needs Service, you can call again when the help function is executed; Global container returns the same entry and does not recreate Service:

```ts
/** 通知 Engine 执行失败。 */
async function notifyEngineFailure(agentId: string, error: Error): Promise<void> {
  const systemNotification = getServiceContainer().resolve('systemNotification')
  await systemNotification.notifyAgent(agentId, error.message)
}
```

Do not cache at top of the module to reduce a call by getting a call. Awilix Singleton is responsible for reuse, and the top layer cache will only introduce initialisation order problems.

## Which data should still be transmitted through parameters

Global containers only address stable dependence access and do not replace normal function parameters:

- Current job identifiers `agentId`, `messageId`, `runId` etc.
- Current batch messages, vectors and cluster results.
- Caller-specified configuration overwrite or current running options.
- Input data that allows pure function independent testing.

Do not write a temporary operational state into the container singleton Service unless it is clearly designed as process level sharing.

## Data access to Service border

- The capacity of Service has been prioritized to call through containers.
- Single table data access is done according to the `db/README.md` Repository model.
- Engine A unique and unreusable mass calculation query can be kept in Engineering, but should not be recognized as universal.
- Engine No internal HTTP request for this service, Route.

## Patterns to avoid

```ts
// Avoid: Access to containers that have not been initialized when modules are loaded.
const messageService = getServiceContainer().resolve('messageService')

// Avoid: Initialize another container inside Engineering.
const container = initializeAppContainer()

// Avoid: Transmission of infrastructure dependency along all computational steps.
await classifyMessages(messages, { messageService, database, wsService })

// Avoid: Invisible reading of containers for pure computing functions.
function cosineSimilarity(left: number[], right: number[]): number {
  const config = getServiceContainer().resolve('wfeConfigService')
  // ...
}
```

## Checklist

- Service relies on the `getServiceContainer().resolve('serviceName')` acquisition while performing a task or function.
- No module top-level resolution, duplicate initialization or dynamic registration dependency.
- Stability dependent on a chain-by-chain transfer that is not called internally.
- Mission context and calculation data still use clear function parameters.
- Pure computing functions do not access containers, maintain testability and certainty.
- Data access and reusable business logic comply with Repository, Service ' s functional boundaries, respectively.
