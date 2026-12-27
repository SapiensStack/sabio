/**
 * ChannelRouter — 渠道路由决策器
 *
 * 职责：判断走哪个渠道，返回对应的 ChannelAdapter 实例。
 * 调用方拿到 adapter 后自行调用 send() 完成实际投递。
 *
 * route(msg) 根据 msg.sourceChannel 自动决定策略：
 *
 * sourceChannel === null（主动发送）：
 *   按 system_configs.channel_priority 顺序依次检查外部渠道可用性，
 *   返回第一个可用的 adapter；全部外部渠道不可用时返回 null，
 *   由上游 WS 主流程兜底（消息已落库并推送，无需重复处理）。
 *
 * sourceChannel !== null（被动回复）：
 *   严格按 msg.sourceChannel 原路返回对应 adapter；
 *   渠道适配器不存在或 isAvailable=false 时返回 null 并记录错误日志
 *   （不降级——保持行为可观测，便于排查）。
 */

import { findChannelPriorityConfigRows } from '../../db/repository.js'
import type {
  ChannelAdapter,
  ActiveRouteRequest,
  ReplyRouteRequest,
  ChannelPriorityConfig,
  Channel,
} from './types.js'
import { isReplyRouteRequest } from './types.js'

export class ChannelRouter {
  /**
   * @param adapters 已注册的外部渠道适配器 Map（channel → adapter）
   *                 不需要也不应包含 sabio 适配器
   */
  constructor(private readonly adapters: Map<Channel, ChannelAdapter>) {}

  // ── 统一路由入口 ───────────────────────────────────────────────────────────

  /**
   * 根据请求类型决定投递渠道，返回对应 adapter。
   * 返回 null 表示走 sabio 原生 WS 主流程（上游已处理或不降级）。
   */
  async route(req: ActiveRouteRequest | ReplyRouteRequest): Promise<ChannelAdapter | null> {
    if (isReplyRouteRequest(req)) {
      return this.resolveReply(req)
    } else {
      return this.resolveActive(req)
    }
  }

  /**
   * 群操作路由：按渠道优先级返回第一个已注册 adapter。
   *
   * 群操作使用 createGroup / dissolveGroup / updateGroup / addMembers / removeMembers
   * 这些专用接口，不复用消息发送的 isAvailable(req) 判断。
   */
  async routeGroupOperation(): Promise<ChannelAdapter | null> {
    const priority = await this.loadPriority()
    console.info('[ChannelRouter] routeGroupOperation priority loaded', {
      priority,
      registeredChannels: [...this.adapters.keys()],
    })

    for (const channel of priority) {
      const adapter = this.adapters.get(channel)
      if (adapter) {
        console.info('[ChannelRouter] routeGroupOperation selected channel', { channel })
        return adapter
      }
      console.info('[ChannelRouter] routeGroupOperation skip unregistered channel', { channel })
    }

    console.info('[ChannelRouter] routeGroupOperation no external channel selected')
    return null
  }

  // ── 主动发送：按优先级返回第一个可用 adapter ───────────────────────────────

  private async resolveActive(req: ActiveRouteRequest): Promise<ChannelAdapter | null> {
    const priority = await this.loadPriority()
    console.info('[ChannelRouter] active route priority loaded', {
      msgId: req.msgId,
      fromId: req.fromId,
      toId: req.toId,
      kind: req.kind,
      contentLength: req.content.length,
      priority,
      registeredChannels: [...this.adapters.keys()],
    })

    if (priority.length === 0) {
      console.info('[ChannelRouter] active route skipped: channel_priority empty', {
        msgId: req.msgId,
        fromId: req.fromId,
        toId: req.toId,
        kind: req.kind,
      })
      return null
    }

    for (const channel of priority) {
      const adapter = this.adapters.get(channel)
      if (!adapter) {
        console.info('[ChannelRouter] active route skip channel: adapter not registered', {
          msgId: req.msgId,
          channel,
        })
        continue
      }

      let available = false
      try {
        available = await adapter.isAvailable(req)
      } catch (err) {
        console.warn('[ChannelRouter] active route availability check failed', {
          msgId: req.msgId,
          channel,
          error: formatError(err),
        })
        throw err
      }
      if (!available) {
        console.info('[ChannelRouter] active route skip channel: unavailable', {
          msgId: req.msgId,
          channel,
          fromId: req.fromId,
          toId: req.toId,
          kind: req.kind,
        })
        continue
      }

      console.info('[ChannelRouter] active route selected channel', {
        msgId: req.msgId,
        channel,
      })
      return adapter
    }

    // 全部外部渠道不可用：返回 null，上游 WS 主流程已兜底
    console.info('[ChannelRouter] active route no available external channel', {
      msgId: req.msgId,
      fromId: req.fromId,
      toId: req.toId,
      kind: req.kind,
      priority,
    })
    return null
  }

  // ── 被动回复：按来源渠道原路返回 adapter ──────────────────────────────────

  private async resolveReply(req: ReplyRouteRequest): Promise<ChannelAdapter | null> {
    const channel = req.sourceChannel
    console.info('[ChannelRouter] reply route requested', {
      msgId: req.msgId,
      fromId: req.fromId,
      toId: req.toId,
      kind: req.kind,
      contentLength: req.content.length,
      sourceChannel: channel,
      registeredChannels: [...this.adapters.keys()],
    })

    const adapter = this.adapters.get(channel)
    if (!adapter) {
      console.error(
        `[ChannelRouter] 被动回复：渠道 ${channel} 无对应适配器（不降级）`,
        { msgId: req.msgId, fromId: req.fromId, toId: req.toId }
      )
      return null
    }

    let available = false
    try {
      available = await adapter.isAvailable(req)
    } catch (err) {
      console.error(
        `[ChannelRouter] 被动回复：渠道 ${channel} 可用性检查异常（不降级）`,
        { msgId: req.msgId, fromId: req.fromId, toId: req.toId, error: formatError(err) }
      )
      throw err
    }
    if (!available) {
      console.error(
        `[ChannelRouter] 被动回复：渠道 ${channel} 当前不可用（不降级）`,
        { msgId: req.msgId, fromId: req.fromId, toId: req.toId }
      )
      return null
    }

    console.info('[ChannelRouter] reply route selected channel', {
      msgId: req.msgId,
      channel,
    })
    return adapter
  }

  // ── 内部：加载渠道优先级配置 ───────────────────────────────────────────────

  private async loadPriority(): Promise<Channel[]> {
    try {
      const rows = await findChannelPriorityConfigRows()

      if (!rows.length || !rows[0].value) {
        console.info('[ChannelRouter] channel_priority config missing or empty')
        return []
      }

      const parsed = JSON.parse(rows[0].value) as ChannelPriorityConfig
      if (!Array.isArray(parsed)) {
        console.warn('[ChannelRouter] channel_priority config is not an array', {
          value: rows[0].value,
        })
        return []
      }
      return parsed
    } catch (err) {
      // 配置缺失或解析失败时降级为空（跳过外部渠道投递）
      console.warn('[ChannelRouter] load channel_priority failed, fallback to empty priority', {
        error: formatError(err),
      })
      return []
    }
  }
}

function formatError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  return String(err)
}
