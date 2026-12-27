[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/lib/README.md) · **简体中文**

# Lib 目录依赖注入范式

`lib` 目录承载启动引导、扫描器、运行时集成和跨模块基础能力。这些模块通常由应用启动流程、后台任务或外部客户端回调直接调用，不需要为了访问 Service 而给每一层函数增加依赖参数。本目录允许通过全局服务容器按需访问依赖。

## 基本原则

1. 使用 `getServiceContainer()` 获取应用唯一的 Awilix 容器。
2. 只在函数执行时调用 `resolve('serviceName')`，禁止模块顶层解析依赖。
3. 不在 `lib` 中调用 `initializeAppContainer()` 或 `setServiceContainer()`，容器只能由应用组合根创建并设置。
4. Service 依赖不逐层传参，也不新增 `injectXxx`、`setDependencies` 等包装。
5. 当前调用的输入、配置和资源对象仍通过参数传递。
6. 无运行时依赖的通用工具函数保持纯函数，不读取容器。

需要多个 Service 时，先获取一次容器，再分别调用 `resolve()`；不要通过 `container.cradle` 批量获取依赖。

## 标准写法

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

## 使用时机

`getServiceContainer()` 必须在应用组合根完成 `setServiceContainer()` 后调用。适合访问容器的位置包括：

- `bootstrapXxx()` 启动任务函数内部。
- 扫描器或同步任务的公开入口内部。
- 外部客户端事件回调执行时。
- 确实需要 Service 的内部异步函数中。

禁止在 import 阶段读取：

```ts
// 禁止：应用组合根尚未完成容器初始化。
const skillService = getServiceContainer().resolve('skillService')

export async function bootstrapBuiltinSkills(): Promise<void> {
  await skillService.syncBuiltinSkills()
}
```

正确写法：

```ts
/** 同步内建技能。 */
export async function bootstrapBuiltinSkills(): Promise<void> {
  const skillService = getServiceContainer().resolve('skillService')
  await skillService.syncBuiltinSkills()
}
```

## 函数参数边界

不再通过参数传递容器 Service：

```ts
// 不推荐：调用方必须逐层组装稳定依赖。
await bootstrapBuiltinSkills({ skillService, upload, database })
```

但以下参数仍应保留：

- 本次扫描的 `serverId`、URL 和认证配置。
- 启动任务的选项、超时时间和功能开关。
- 当前文件、数据流、客户端或请求上下文。
- 用于纯函数计算和格式转换的数据。

判断标准：由应用统一管理生命周期的稳定能力从容器获取；描述当前调用的数据和行为选项通过参数传入。

## 模块职责

- 启动和集成逻辑可以组合多个 Service，但业务规则应由对应 Service 实现。
- 数据库访问优先下沉到 Repository，不在通用 lib 中散落重复查询。
- 网络客户端、定时器等需要显式释放的当前任务资源仍由创建它的函数管理。
- 不把临时任务状态注册到全局容器。

## 禁止写法

```ts
// 禁止：创建第二套容器。
const localContainer = initializeAppContainer()

// 禁止：把容器继续作为函数参数传递。
await scanServer(serverId, getServiceContainer())

// 禁止：使用模块变量缓存尚未初始化的 Service。
const cachedService = getServiceContainer().resolve('mcpService')

// 禁止：纯格式化函数读取全局依赖。
function normalizeToolName(name: string): string {
  const config = getServiceContainer().resolve('wfeConfigService')
  return name.trim()
}
```

## 检查清单

- 仅在函数或回调执行时调用 `getServiceContainer()`。
- 使用 `resolve('serviceName')` 就近获取当前操作所需的 Service。
- 没有模块顶层解析、重复初始化或缓存 Service。
- 稳定 Service 依赖没有沿调用链逐级传参。
- 当前调用数据、配置和资源仍使用明确参数。
- 纯工具函数保持无容器依赖。
- 组合逻辑没有侵入 Service 或 Repository 的职责。
