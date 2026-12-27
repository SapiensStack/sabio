**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/channel/README.zh-CN.md)

# Dependency injection in channel

The `channel` directory adapts external messaging protocols, maps identities, sends and receives messages and manages connections. Long-lived adapters and SDK or WebSocket callbacks may resolve services on demand.

## Core principles

1. Use `getServiceContainer()` to obtain the global Awilix container.
2. Resolve dependencies inside functions, methods or callbacks. Never resolve at module scope.
3. Use `container.resolve('serviceName')` and destructure the required methods once at the start of the operation.
4. Avoid passing services through every internal function.
5. Pass request data, channel events and authentication results explicitly.
6. Import types, exceptions, constants and pure functions directly.
7. Global containers are used only for runtime dependencies, and cannot replace Channel 's functional boundaries with Service.

When multiple Service is required, first take the container and then call `resolve()` separately; do not rely on `container.cradle` batches.

## Recommended implementation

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

When the file is in a subdirectorial, adjusts the relative path of `serviceContainer.js` to the actual level.

## Why must read while using

`src/di/container.ts` Imports a single case object from `channel` at initialization. If the Channel module is called immediately at the top `getServiceContainer()`, the packaging has not been initialized, and problems of initiating abnormality or recycling dependence arise.

The right way:

```ts
/** 连接建立后同步渠道状态。 */
async function syncChannelState(): Promise<void> {
  const group = getServiceContainer().resolve('group')
  await group.updateGroupName(groupId, channelName)
}
```

Prohibition:

```ts
// Avoid: The container may not have been initialized when the module is loaded.
const group = getServiceContainer().resolve('group')
```

`getServiceContainer()` Quite wrongs before applying a combination root to call `setServiceContainer()`.Do not capture the error and create a back-up container, or actively initialize or set up containers in Channel.

## Internal Functions and Classes

Channel Open method, SDK callback or long mission entrance to access the container. Internal support functions do not need to add `dependencies` arguments:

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

- Use Service to read containers during execution.
- Pure protocol conversion, signature verification and data formatting functions do not read containers.
- Do not add a new mode of `setDependencies()`, `injectXxx()` or tectonic layer transfer.
- This directory does not retain `setDependencies()`-state injections, nor does it add compatible branches to old ones.

## Boundary of responsibility

Channel You can call Service in a container, but you should not circumvent Service to duplicate operational rules:

- Channel protocol resolution, external ID map and SDK call left in Channel.
- Messages, clusters, attachments, temporary Agent operations callback corresponding to Service.
- Reusable data access logic is performed by Repivory and does not add Drizzle query to the callback channel.
- Channel events and connect objects are currently called context, not placed in global service containers.

## Patterns to avoid

```ts
// Avoid: Module top layer resolution, with initialization time series and recycling dependence risk.
const messageService = getServiceContainer().resolve('messageService')

// Avoid: Recreate containers, resulting in two sets of singleton.
const localContainer = initializeAppContainer()

// Avoid: Continue to transfer Service dependent.
await handleEvent(event, { messageService, group })

// Avoid: transmit global containers as a whole to internal functions.
await handleEvent(event, getServiceContainer())
```

## Checklist

- Call `getServiceContainer()` only for function, method or callback execution.
- Use `resolve('serviceName')` to obtain the minimum level of Service and the method required for close decomposition.
- No module top packaging resolution, backup container or dynamic registration.
- Service Dependence does not appear in multilayer internal function parameters.
- The context of the request and channel events is still transmitted through parameters.
- Pure functions and type modules do not have meaningful access to global containers.
