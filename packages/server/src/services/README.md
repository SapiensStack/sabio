**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/services/README.zh-CN.md)

# Dependency injection in services

The `services` directory contains reusable business logic. Register one closure-based factory per service in Awilix. Callers use the returned API without assembling its internal dependencies.

## Core principles

1. Expose one factory called `createXxxService` per module.
2. Declare only the required dependencies in a separate `XxxServiceDependencies` interface.
3. Use closures for public methods and helpers to avoid passing `dependencies` through every call.
4. Return the smallest public API and export its type with `ReturnType`.
5. Declare the service in `AppCradle` in `src/di/types.ts` and register it in `src/di/container.ts`.
6. Inject services through factory arguments. Never call `getServiceContainer()`, `getAppContainer()` or `container.resolve()` in a service or add wrappers like `injectAppFunction`.
7. Unusual, pure type, constant and non-state pure functions can be imported directly. They are not runtime business dependent on container management.

## Recommended implementation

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

Priority is given to using `Pick<Service, ...>` caps based on interfaces, avoiding the unintentional dependence of modules on another Service's entire API.Only when a full API is actually used will complete Service type be declared directly.

## Container registration

Declares first the type of packaging in `src/di/types.ts`:

```ts
import type { NotificationService } from '../services/notification.js'

/** 应用容器中所有已注册依赖的类型定义。 */
export interface AppCradle {
  notificationService: NotificationService
}
```

And finish the runtime registration in `src/di/container.ts`:

```ts
import { createNotificationService } from '../services/notification.js'

appContainer.register({
  notificationService: asFunction(createNotificationService).singleton(),
})
```

The current container is `InjectionMode.PROXY`.Awilix Sends cradle by attribute to the factory and parses corresponding registration items when relying on access; The order of registration does not represent the order of initialization. And so..:

- `XxxServiceDependencies` must have the same attribute name as the `AppCradle` registration.
- Do not rely on registration order to achieve initialization side effects.
- Service default registration is `singleton()`; when a different life cycle is required, the attribution and call range of status should be clear.
- All operations must have a single lock-in plant and `AppCradle` Medium `asFunction(...).singleton()` Registration.
- Only pure type, constant and non-state pure function modules can be registered by `asValue(moduleNamespace)`; exception class and pure functions can be imported directly from the caller instead of injected as runtime business Service.
- `agentWorkStatus` Retain a single case of the modular level, registered by container `asValue(agentWorkStatus)`; no more creation of a second instance.

## Internal support methods

Supporting methods that rely on Service capabilities should be located inside the plant and relied upon through closed access:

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

Purely calculated, no runtime dependent auxiliary functions can be kept at the module level. Do not create a second level `createXxx` plant for single methods for testing or reuse; the entire module should be unified at a Service factory.

## Patterns to avoid

```ts
// Avoid: Operational Method Runtime Access Global Containers.
const service = getAppContainer().resolve('messageService')

// Avoid: Service cannot reverse global service.
const service = getServiceContainer().cradle.messageService

// Avoid: Hide the source of dependence using a general packaging device.
export const sendMessage = injectAppFunction(
  dependencies => input => dependencies.messageService.sendMessage(input),
)

// Avoid: Call chain-to-layer internal to transmit the same dependent object.
await handleMessage(input, dependencies)

// Avoid: One module to create separate plants for each open method.
export const createSendMessage = dependencies => async input => {}
export const createDeleteMessage = dependencies => async id => {}
```

## Add Service Checklist

- Define a single `createXxxService(dependencies)` plant.
- The relying interface contains only the container items actually used, which are identical to `AppCradle`.
- Internal methods rely on closed use, without global container access, dynamic analysis and class-by-class reference.
- Return value only exposes the public method required by the caller.
- Export `XxxService = ReturnType<typeof createXxxService>`.
- Add type in `AppCradle` and use `asFunction(...).singleton()` for registration.
- Caller injects Service from container, does not directly import Service runtime.
