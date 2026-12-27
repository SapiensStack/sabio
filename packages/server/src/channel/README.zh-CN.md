[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/channel/README.md) · **简体中文**

# Channel 目录依赖注入范式

`channel` 目录负责外部消息渠道的协议适配、身份映射、消息收发和连接生命周期管理。渠道回调通常由外部 SDK、WebSocket 或长生命周期 Adapter 触发，不适合在每一层函数签名中持续传递 Service 依赖，因此本目录允许通过全局服务容器按需访问依赖。

## 基本原则

1. 使用 `getServiceContainer()` 获取全局 Awilix 容器。
2. 只在函数、方法或回调执行时读取容器，禁止在模块顶层解析依赖。
3. 使用 `container.resolve('serviceName')` 定位 Service，并在当前操作入口一次性解构所需方法。
4. Service 依赖不需要沿内部函数调用链逐级传参。
5. 请求数据、渠道事件、认证结果等运行时上下文仍通过函数参数显式传递。
6. 类型、异常类、常量和纯函数继续使用普通模块导入。
7. 全局容器只用于运行时依赖访问，不能替代 Channel 与 Service 的职责边界。

需要多个 Service 时，先获取一次容器，再分别调用 `resolve()`；不要通过 `container.cradle` 批量获取依赖。

## 标准写法

```ts
import { getServiceContainer } from '../di/serviceContainer.js'

/** 处理渠道入站消息。 */
export async function handleInboundMessage(event: ChannelMessageEvent): Promise<void> {
  const container = getServiceContainer()
  const messageService = container.resolve('messageService')
  const messageAttachment = container.resolve('messageAttachment')
  const { sendMessage } = messageService
  const { storeInboundMessageAttachment } = messageAttachment

  const attachments = await Promise.all(
    event.attachments.map(attachment => storeInboundMessageAttachment(attachment)),
  )

  await sendMessage({
    from: event.senderId,
    to: event.targetId,
    content: event.content,
    attachments,
  })
}
```

文件位于子目录时，按实际层级调整 `serviceContainer.js` 的相对路径。

## 为什么必须在使用时读取

`src/di/container.ts` 在初始化时会导入 `channel` 中的单例对象。若 Channel 模块在顶层立即调用 `getServiceContainer()`，容器尚未完成初始化，会产生启动异常或循环依赖问题。

正确方式：

```ts
/** 连接建立后同步渠道状态。 */
async function syncChannelState(): Promise<void> {
  const group = getServiceContainer().resolve('group')
  await group.updateGroupName(groupId, channelName)
}
```

禁止方式：

```ts
// 禁止：模块加载时容器可能尚未初始化。
const group = getServiceContainer().resolve('group')
```

`getServiceContainer()` 在应用组合根调用 `setServiceContainer()` 前会明确抛错。不要捕获该错误后创建备用容器，也不要在 Channel 中主动初始化或设置容器。

## 内部函数与类

Channel 的公开方法、SDK 回调或长任务入口可以直接获取容器。内部辅助函数不需要增加 `dependencies` 参数：

```ts
class ChannelAdapter {
  /** 发送渠道消息。 */
  async send(message: OutboundMessage): Promise<void> {
    const messageAttachment = getServiceContainer().resolve('messageAttachment')
    const attachment = await messageAttachment.readStoredMessageAttachment(message.attachmentId)
    await this.sendToProvider(message, attachment)
  }

  /** 纯渠道协议转换不访问容器。 */
  private normalizeMessage(message: ProviderMessage): OutboundMessage {
    return mapProviderMessage(message)
  }
}
```

- 依赖 Service 的方法在执行时读取容器。
- 纯协议转换、签名校验和数据格式化函数不读取容器。
- 不要新增 `setDependencies()`、`injectXxx()` 或构造函数层层传依赖的模式。
- 本目录不保留 `setDependencies()` 等状态式注入方式，也不为旧方式增加兼容分支。

## 职责边界

Channel 可以调用容器中的 Service，但不应绕过 Service 重复实现业务规则：

- 渠道协议解析、外部 ID 映射和 SDK 调用留在 Channel。
- 消息、群组、附件、临时 Agent 等业务操作调用对应 Service。
- 可复用的数据访问逻辑由 Repository 承担，不在渠道回调中新增 Drizzle 查询。
- 渠道事件和连接对象属于当前调用上下文，不放入全局服务容器。

## 禁止写法

```ts
// 禁止：模块顶层解析，存在初始化时序和循环依赖风险。
const messageService = getServiceContainer().resolve('messageService')

// 禁止：重新创建容器，会产生两套 singleton。
const localContainer = initializeAppContainer()

// 禁止：继续逐层传递 Service 依赖。
await handleEvent(event, { messageService, group })

// 禁止：把全局容器整体传给内部函数。
await handleEvent(event, getServiceContainer())
```

## 检查清单

- 只在函数、方法或回调执行时调用 `getServiceContainer()`。
- 使用 `resolve('serviceName')` 获取最小范围的 Service，并就近解构所需方法。
- 没有模块顶层容器解析、备用容器或动态注册。
- Service 依赖没有出现在多层内部函数参数中。
- 请求和渠道事件上下文仍通过参数传递。
- 纯函数和类型模块没有无意义地访问全局容器。
