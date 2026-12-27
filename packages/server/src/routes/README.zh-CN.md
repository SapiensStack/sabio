[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/routes/README.md) · **简体中文**

# Route 层依赖注入范式

`routes` 目录使用 Fastify plugin options 接收依赖。`src/index.ts` 是应用组合根，负责把 `appContainer.cradle` 传给路由；路由在插件注册时提取所需 Service，handler 和路由内部辅助方法通过闭包使用这些依赖。

## 基本原则

1. Route 通过第二个参数 `options.dependencies` 接收依赖，不读取 `getServiceContainer()` 等全局容器入口。
2. 使用 `Pick<AppCradle, ...>` 明确声明当前 Route 所需的最小依赖集合。
3. 在 Route 插件入口统一解构依赖一次，handler 不按请求动态注入或解析依赖。
4. 依赖 Service 的辅助方法放在 Route 函数闭包内；纯计算辅助函数可以放在模块级。
5. 异常类、请求响应类型、常量和纯函数直接导入，不作为容器依赖。
6. Route 只负责 HTTP 协议、认证授权、参数校验和响应映射；可复用业务逻辑应下沉到 Service。

## 标准写法

```ts
import type { FastifyInstance } from 'fastify'
import type { AppCradle } from '../di/types.js'
import { NotificationServiceError } from '../services/notification.js'

/** 当前路由需要的容器依赖。 */
type NotificationRouteDependencies = Pick<
  AppCradle,
  'notificationService' | 'agentLease'
>

interface NotificationBody {
  userId: string
  content: string
}

/** 注册通知相关 REST 路由。 */
export default async function notificationRoutes(
  fastify: FastifyInstance,
  options: { dependencies: NotificationRouteDependencies },
): Promise<void> {
  const { notifyUser } = options.dependencies.notificationService
  const { releaseAgentLeaseById } = options.dependencies.agentLease

  /** 释放本次请求关联的租约。 */
  async function releaseLease(leaseId: string): Promise<void> {
    await releaseAgentLeaseById(leaseId, 'notification_completed')
  }

  fastify.post<{ Body: NotificationBody }>(
    '/notifications',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      try {
        await notifyUser(request.body.userId, request.body.content)
        await releaseLease(request.user.sub)
        return reply.code(202).send({ ok: true })
      } catch (error) {
        if (error instanceof NotificationServiceError) {
          return reply.code(error.statusCode).send({
            error: error.message,
            error_code: error.errorCode,
          })
        }
        throw error
      }
    },
  )
}
```

依赖在 Route 插件初始化时解构，而不是在每个 handler 中重复获取。这样既保留显式依赖关系，也避免每次请求重复执行装配逻辑。

## 组合根注册

`src/index.ts` 负责初始化容器，并通过统一的 Route options 注册需要依赖的路由：

```ts
const appContainer = initializeAppContainer()
setServiceContainer(appContainer)
const routeOptions = { dependencies: appContainer.cradle }

await app.register(notificationRoutes, routeOptions)
```

Route 声明的是 `Pick<AppCradle, ...>`，组合根可以安全传入完整 cradle。没有容器依赖的 Route 仍可直接注册：

```ts
await app.register(healthRoutes)
```

## 辅助方法的位置

辅助方法是否放入 Route 闭包，取决于它是否使用注入依赖：

```ts
/** 纯计算函数没有运行时依赖，可以保留在模块级。 */
function normalizeIds(ids: string[]): string[] {
  return [...new Set(ids.map(id => id.trim()).filter(Boolean))]
}

export default async function agentLeaseRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentLease'> },
): Promise<void> {
  const { releaseAgentLeaseById } = options.dependencies.agentLease

  /** 该函数依赖 agentLease，因此放在 Route 闭包中。 */
  async function releaseLeases(leaseIds: string[]): Promise<void> {
    await Promise.all(leaseIds.map(id => releaseAgentLeaseById(id)))
  }

  // 在多个 handler 中直接复用 releaseLeases。
}
```

不要为了保持模块级函数而把 `dependencies`、Service 方法或整个 `options` 沿调用链传递。闭包能够让依赖来源保持明确，同时简化内部函数签名。

## 类型与异常

容器用于注入运行时业务对象，不用于替代 TypeScript 模块系统：

```ts
import { AgentLeaseServiceError } from '../services/agentLease.js'
import type { LeaseStatus } from '../services/agentLease.js'
```

- `AgentLeaseServiceError` 需要参与 `instanceof` 判断，应直接导入同一个类定义。
- `LeaseStatus` 等类型在编译后不存在，使用 `import type` 即可。
- 常量和纯函数没有生命周期与装配需求，可以直接导入。
- Service 的业务方法属于运行时依赖，必须从 `options.dependencies` 获取。

## 禁止写法

```ts
// 禁止：Route 或 handler 内访问全局容器。
const { messageService } = getAppContainer().cradle

// 禁止：全局 Service Container 仅允许 channel、engine、lib 使用。
const { messageService } = getServiceContainer().cradle

// 禁止：在每次请求中动态 resolve。
fastify.post('/messages', async request => {
  const sendMessage = container.resolve('messageService').sendMessage
})

// 禁止：直接导入 Service 的运行时业务方法。
import { sendMessage } from '../services/message.js'

// 禁止：把依赖对象逐级传给内部辅助函数。
await handleRequest(request, options.dependencies)
```

## 新增 Route 检查清单

- 使用 `options: { dependencies: Pick<AppCradle, ...> }` 声明最小依赖。
- 在 Route 函数入口一次性解构所需 Service 方法。
- handler 和依赖型辅助方法通过闭包使用依赖。
- 没有 `getServiceContainer()`、`getAppContainer()`、`container.resolve()` 或请求期动态注入。
- 类型、异常类、常量与纯函数使用正常模块导入。
- 可复用业务逻辑放入 Service，Route 保持协议层职责。
- 在 `src/index.ts` 使用统一的 `routeOptions` 注册该 Route。
