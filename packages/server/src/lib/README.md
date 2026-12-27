**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/lib/README.zh-CN.md)

# Dependency injection in lib

The `lib` directory contains startup code, scanners, runtime integrations and shared infrastructure. Startup hooks, background jobs and client callbacks may resolve services on demand.

## Core principles

1. Use `getServiceContainer()` to obtain the application's Awilix container.
2. Call `resolve('serviceName')` inside functions only. Avoid module-level resolution.
3. Only the composition root initializes and sets the container. Never call `initializeAppContainer()` or `setServiceContainer()` in `lib`.
4. Avoid passing services through every layer or adding wrappers such as `injectXxx` and `setDependencies`.
5. Pass inputs, configuration and resources explicitly.
6. Keep pure utilities independent of the container.

For multiple services, obtain the container once and call `resolve()` separately for each service. Avoid bulk access through `container.cradle`.

## Recommended implementation

```ts
import { getServiceContainer } from '../di/serviceContainer.js'

/** 注册内建 MCP 服务。 */
export async function bootstrapBuiltinMcpServer(): Promise<void> {
  const container = getServiceContainer()
  const mcpService = container.resolve('mcpService')
  const feishuMcpProxy = container.resolve('feishuMcpProxy')
  const { registerMcpServer } = mcpService
  const { listAvailableTools } = feishuMcpProxy

  const tools = await listAvailableTools()
  await registerMcpServer({ name: 'builtin', tools })
}
```

## Time to use

`getServiceContainer()` Must be done with application group root `setServiceContainer()` Later Call. Positions suitable for access to containers include::

- `bootstrapXxx()` Start task function internal.
- Inside the open entrance for scanners or synchronized missions.
- External client event callback when executing.
- True need internal stevic aniso functions.

Prohibit reading at the iport stage:

```ts
// Avoid: Application of combination root has not yet completed initialization of the packaging.
const skillService = getServiceContainer().resolve('skillService')

export async function bootstrapBuiltinSkills(): Promise<void> {
  await skillService.syncBuiltinSkills()
}
```

Write correctly:

```ts
/** 同步内建技能。 */
export async function bootstrapBuiltinSkills(): Promise<void> {
  const skillService = getServiceContainer().resolve('skillService')
  await skillService.syncBuiltinSkills()
}
```

## Function Arguments Boundaries

No more transport containers by parameters, Service:

```ts
// Not recommended: Caller must assemble stable dependence by layer.
await bootstrapBuiltinSkills({ skillService, upload, database })
```

However, the following parameters should be retained::

- This scanned `serverId`, URL and authentication configuration.
- Start task options, timeout and functionality switches.
- Current file, data stream, client or request context.
- Data for pure function calculation and format conversion.

Criteria for judgement: taken from containers with the application of harmonized management life-cycle stabilization capabilities; Describes the data and behavior options currently being used to import through parameters.

## Module duties

- Start-up and integration logic can combine multiple Service, but business rules should be achieved by the corresponding Service.
- Database access first down to Repository, not scattered search in generic lib.
- The current task resources that require visible release, such as network clients, timers, are still managed by the function that created it.
- Do not register temporary task status in global container.

## Patterns to avoid

```ts
// Avoid: Create a second set of containers.
const localContainer = initializeAppContainer()

// Avoid: Continue the container as a function parameter.
await scanServer(serverId, getServiceContainer())

// Avoid: Use the module variable cache that has not been initialized.
const cachedService = getServiceContainer().resolve('mcpService')

// Avoid: Pure formatted function to read global dependence.
function normalizeToolName(name: string): string {
  const config = getServiceContainer().resolve('wfeConfigService')
  return name.trim()
}
```

## Checklist

- Call `getServiceContainer()` only for function or callback execution.
- Use `resolve('serviceName')` to get close access to Service required for the current operation.
- No module top level resolution, duplicate initialization or cache.
- Stable Service relies on a hierarchy that does not follow the call chain.
- Current calls for data, configurations and resources still use clear parameters.
- Pure tool function to keep uncontainer-free.
- Combining logic does not invade the function of Service or Repository.
