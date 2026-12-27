[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/services/README.md) · **简体中文**

# Service 层依赖注入范式

`services` 目录承载可复用的业务能力。需要依赖其他 Service 或运行时组件的模块，统一使用“单一闭包工厂 + Awilix 注册”的方式创建；调用方只使用工厂返回的 Service API，不负责组装其内部依赖。

## 基本原则

1. 一个模块只提供一个公开工厂，命名为 `createXxxService`。
2. 工厂参数使用独立的 `XxxServiceDependencies` 接口声明，并只列出实际依赖。
3. 工厂内部的公开方法和辅助方法通过闭包使用依赖，不逐级传递 `dependencies`。
4. 工厂返回该 Service 对外公开的最小 API，并用 `ReturnType` 导出 Service 类型。
5. Service 在 `src/di/types.ts` 的 `AppCradle` 中声明类型，并在 `src/di/container.ts` 的注册表中统一注册。
6. Service 模块不得调用 `getServiceContainer()`、`getAppContainer()`、`container.resolve()`，也不得新增类似 `injectAppFunction` 的动态注入包装；Service 依赖必须由工厂参数注入。
7. 异常类、纯类型、常量和无状态纯函数可以直接导入，它们不是需要容器管理的运行时业务依赖。

## 标准写法

```ts
import type { MessageService } from './message.js'
import type { WsService } from './wsService.js'

/** 通知服务依赖。属性名必须与 AppCradle 中的注册名一致。 */
export interface NotificationServiceDependencies {
  messageService: Pick<MessageService, 'sendMessage'>
  wsService: Pick<WsService, 'broadcastToUser'>
}

/** 创建通知服务，所有内部方法通过闭包共享依赖。 */
export function createNotificationService(dependencies: NotificationServiceDependencies) {
  const { sendMessage } = dependencies.messageService
  const { broadcastToUser } = dependencies.wsService

  /** 发送通知并推送实时事件。 */
  async function notifyUser(userId: string, content: string): Promise<void> {
    const message = await sendMessage({ userId, content })
    broadcastToUser(userId, { type: 'message.created', message })
  }

  return {
    notifyUser,
  }
}

/** 通知服务公开 API。 */
export type NotificationService = ReturnType<typeof createNotificationService>
```

依赖接口优先使用 `Pick<Service, ...>` 限定能力，避免模块无意中依赖另一个 Service 的全部 API。只有确实使用完整 API 时，才直接声明完整 Service 类型。

## 容器注册

先在 `src/di/types.ts` 中声明容器类型：

```ts
import type { NotificationService } from '../services/notification.js'

/** 应用容器中所有已注册依赖的类型定义。 */
export interface AppCradle {
  notificationService: NotificationService
}
```

再在 `src/di/container.ts` 中完成运行时注册：

```ts
import { createNotificationService } from '../services/notification.js'

appContainer.register({
  notificationService: asFunction(createNotificationService).singleton(),
})
```

当前容器使用 `InjectionMode.PROXY`。Awilix 会按属性名把 cradle 传给工厂，并在依赖被访问时解析对应注册项；注册顺序不代表初始化顺序。因此：

- `XxxServiceDependencies` 的属性名必须与 `AppCradle` 注册名一致。
- 不要依赖注册顺序实现初始化副作用。
- Service 默认注册为 `singleton()`；确需不同生命周期时，应先明确状态归属和调用范围。
- 所有业务 Service都必须使用单一闭包工厂，并在 `AppCradle` 中以 `asFunction(...).singleton()` 注册。
- 只有纯类型、常量和无状态纯函数模块可以通过 `asValue(moduleNamespace)` 注册；异常类与纯函数可由调用方直接导入，不作为运行时业务 Service 注入。
- `agentWorkStatus` 保留模块级状态单例，由容器通过 `asValue(agentWorkStatus)` 注册；不要再创建第二个实例。

## 内部辅助方法

依赖 Service 能力的辅助方法应放在工厂内部，通过闭包访问依赖：

```ts
export function createAgentService(dependencies: AgentServiceDependencies) {
  const { releaseAgentLeaseById } = dependencies.agentLease

  /** 释放一组租约，供多个公开方法复用。 */
  async function releaseLeases(leaseIds: string[]): Promise<void> {
    await Promise.all(leaseIds.map(leaseId => releaseAgentLeaseById(leaseId)))
  }

  async function stopAgents(leaseIds: string[]): Promise<void> {
    await releaseLeases(leaseIds)
  }

  return { stopAgents }
}
```

纯计算、无运行时依赖的辅助函数可以保留在模块级。不要为了测试或复用，再为单个方法创建 `createXxx` 二级工厂；整个模块应由一个 Service 工厂统一封装。

## 禁止写法

```ts
// 禁止：业务方法运行时访问全局容器。
const service = getAppContainer().resolve('messageService')

// 禁止：Service 不能反向使用全局 Service Container。
const service = getServiceContainer().cradle.messageService

// 禁止：使用通用包装器隐藏依赖来源。
export const sendMessage = injectAppFunction(
  dependencies => input => dependencies.messageService.sendMessage(input),
)

// 禁止：在内部调用链逐层传递同一个依赖对象。
await handleMessage(input, dependencies)

// 禁止：一个模块为每个公开方法分别创建工厂。
export const createSendMessage = dependencies => async input => {}
export const createDeleteMessage = dependencies => async id => {}
```

## 新增 Service 检查清单

- 定义单一 `createXxxService(dependencies)` 工厂。
- 依赖接口只包含实际使用的容器项，名称与 `AppCradle` 一致。
- 内部方法通过闭包使用依赖，没有全局容器访问、动态解析和逐级传参。
- 返回值只暴露调用方需要的公开方法。
- 导出 `XxxService = ReturnType<typeof createXxxService>`。
- 在 `AppCradle` 增加类型，并使用 `asFunction(...).singleton()` 注册。
- 调用方从容器注入 Service，不直接导入 Service 的运行时实现。
