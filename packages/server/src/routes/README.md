**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/routes/README.zh-CN.md)

# Dependency injection in routes

Fastify plugins in `routes` receive dependencies through their options. The composition root in `src/index.ts` passes `appContainer.cradle` at registration. Handlers and helpers capture the required services in closures.

## Core principles

1. Use the second argument, `options.dependencies`. Avoid global accessors such as `getServiceContainer()`.
2. Declare the minimum required set with `Pick<AppCradle, ...>`.
3. Destructure once when registering the plugin. Avoid per-request dependency resolution.
4. Define service-dependent helpers inside the route closure. Pure helpers can live at module scope.
5. Import exceptions, request and response types, constants and pure functions directly.
6. Handle HTTP, authentication, authorization, validation and response mapping here. Move reusable business logic into services.

## Recommended implementation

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

Reliance deconstructing at initialisation of Route plugins instead of retrieving them in each handler. This preserves the obvious dependency relationship and avoids repeating assembly logic every request.

## Register in the composition root

`src/index.ts` Responsible for initializing the packaging and registering the routes to be relied upon through a unified Route options:

```ts
const appContainer = initializeAppContainer()
setServiceContainer(appContainer)
const routeOptions = { dependencies: appContainer.cradle }

await app.register(notificationRoutes, routeOptions)
```

Route states `Pick<AppCradle, ...>`, that the combination root can be safely entered into a complete cradle. Route without container is still directly registered:

```ts
await app.register(healthRoutes)
```

## Location of the secondary method

Whether the support method is placed in Route closed depends on whether it uses injection dependence:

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

  // Reuse direct releasing in multiple handslers.
}
```

Do not transfer `dependencies`, Service or the entire `options` along the call chain to maintain a modular function. Closed to keep dependencies clear, while simplifying internal function signatures.

## Types and exceptions

Containers for injection of runtime business objects, not for replacement of the TypeScript module system:

```ts
import { AgentLeaseServiceError } from '../services/agentLease.js'
import type { LeaseStatus } from '../services/agentLease.js'
```

- `AgentLeaseServiceError` Need to participate in the `instanceof` judgement and should be directly imported into the same category of definition.
- `LeaseStatus`, etc., does not exist after compilation and use `import type`.
- Constants and pure functions do not have life-cycle and assembly needs, they can be imported directly.
- The Service business method is runtime dependent and must be obtained from `options.dependencies`.

## Patterns to avoid

```ts
// Avoid: Access to Global Containers within Route or Handler.
const { messageService } = getAppContainer().cradle

// Avoid: Global Service Container allows only Channel, engine, lib.
const { messageService } = getServiceContainer().cradle

// Avoid: dynamic in each request.
fastify.post('/messages', async request => {
  const sendMessage = container.resolve('messageService').sendMessage
})

// Avoid: Runtime business method for direct import of Service.
import { sendMessage } from '../services/message.js'

// Avoid: Transfer dependent objects to internal support functions.
await handleRequest(request, options.dependencies)
```

## Add Route Checklist

- Use `options: { dependencies: Pick<AppCradle, ...> }` to declare minimum dependency.
- Service Method required for one-time decomposition at the Route entry point.
- handler and relying on assistive methods through closed use.
- There were no dynamic injections for `getServiceContainer()`, `getAppContainer()`, `container.resolve()` or the requested period.
- Type, exception class, constant and pure function import using normal module.
- Reusable business logic for Service, Route.
- In `src/index.ts` the uniform `routeOptions` registration of this Route.
