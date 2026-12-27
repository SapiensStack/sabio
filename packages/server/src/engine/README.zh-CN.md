[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/engine/README.md) · **简体中文**

# Engine 目录依赖注入范式

`engine` 目录承载消息分析、主题计算、模型调用和后台执行流程。Engine 的入口通常由定时任务、消息事件或后台 Runner 调用，内部调用链较深。为避免在每个计算函数上逐级传递 Service 依赖，本目录允许直接使用全局服务容器。

## 基本原则

1. 使用 `getServiceContainer()` 获取应用唯一的服务容器。
2. 在 Engine 任务、Runner 或需要依赖的函数执行时读取容器。
3. 使用 `container.resolve('serviceName')` 定位依赖，但禁止在模块顶层解析，避免容器初始化时序和循环依赖。
4. Service 依赖通过容器获取；任务输入、运行 ID、中间计算结果等业务上下文继续通过参数传递。
5. 纯计算函数保持纯净，不为了方便而读取全局容器。
6. Engine 负责计算与流程执行，可复用业务能力仍调用 Service 或 Repository。

`getServiceContainer()` 只能在应用组合根完成 `setServiceContainer()` 后调用。Engine 不负责创建或设置容器。
需要多个 Service 时，先获取一次容器，再分别调用 `resolve()`；不要通过 `container.cradle` 批量获取依赖。

## 标准写法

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

## 获取依赖的位置

优先在一次 Engine 操作的入口就近获取依赖：

```ts
/** 执行全局 Engine 批次。 */
export async function runGlobalEngine(): Promise<GlobalRunResult> {
  const container = getServiceContainer()
  const agentWorkStatus = container.resolve('agentWorkStatus')
  const systemNotification = container.resolve('systemNotification')

  // 当前批次内的步骤直接使用上述依赖，不需要把 dependencies 传给每个步骤。
}
```

如果模块级辅助函数也需要 Service，可以在该辅助函数执行时再次调用 getter；全局容器返回同一个实例，不会重新创建 Service：

```ts
/** 通知 Engine 执行失败。 */
async function notifyEngineFailure(agentId: string, error: Error): Promise<void> {
  const systemNotification = getServiceContainer().resolve('systemNotification')
  await systemNotification.notifyAgent(agentId, error.message)
}
```

不要为了减少一次 getter 调用而在模块顶层缓存 Service。Awilix singleton 已负责实例复用，模块顶层缓存只会引入初始化顺序问题。

## 哪些数据仍应通过参数传递

全局容器只解决稳定依赖的访问，不替代正常函数参数：

- `agentId`、`messageId`、`runId` 等当前任务标识。
- 当前批次消息、向量和聚类结果。
- 调用方指定的配置覆盖或本次运行选项。
- 可使纯函数独立测试的输入数据。

不要把临时运行状态写入容器中的 singleton Service，除非该状态本身明确设计为进程级共享状态。

## 数据访问与 Service 边界

- 已有明确业务 Service 的能力优先通过容器调用 Service。
- 单表数据访问按 `db/README.md` 的 Repository 范式实现。
- Engine 特有且无法复用的大批量计算查询可以保留在 Engine，但新增前应确认不属于通用 Repository。
- Engine 不通过内部 HTTP 请求调用本服务 Route。

## 禁止写法

```ts
// 禁止：模块加载时访问尚未初始化的容器。
const messageService = getServiceContainer().resolve('messageService')

// 禁止：在 Engine 内初始化另一套容器。
const container = initializeAppContainer()

// 禁止：沿所有计算步骤传递基础设施依赖。
await classifyMessages(messages, { messageService, database, wsService })

// 禁止：纯计算函数隐式读取容器。
function cosineSimilarity(left: number[], right: number[]): number {
  const config = getServiceContainer().resolve('wfeConfigService')
  // ...
}
```

## 检查清单

- Service 依赖在任务或函数执行时通过 `getServiceContainer().resolve('serviceName')` 获取。
- 没有模块顶层解析、重复初始化或动态注册依赖。
- 稳定依赖未在内部调用链逐级传递。
- 任务上下文和计算数据仍使用明确函数参数。
- 纯计算函数不访问容器，保持可测试性和确定性。
- 数据访问和可复用业务逻辑分别遵守 Repository、Service 的职责边界。
