/**
 * 渠道抽象层 — 类型定义
 *
 * 设计原则：
 *   - agent 收发一律走 sabio sdk，渠道对 agent 完全透明
 *   - 渠道路由决策在 sabio server 内部完成（ChannelRouter）
 *   - ChannelAdapter 只负责外部渠道（feishu 等）的出站投递与可用性判定
 *   - sabio 原生消息走现有 WS 主流程，不封装为 Adapter
 *   - 本期支持外部渠道：feishu
 */
import type { MessageAttachmentView } from '../../services/messageAttachment.js'

// ── 路由请求模型 ──────────────────────────────────────────────────────────────

/**
 * 路由请求公共基类。
 * ActiveRouteRequest 和 ReplyRouteRequest 共享这些字段；
 * ChannelAdapter.isAvailable 只接收路由决策所需字段。
 */
export interface RouteRequest {
  /** sabio 消息 id */
  msgId: string
  /** 发送方 sabio userId（agent） */
  fromId: string
  /** 接收方 sabio userId（私聊）或 groupId（群聊） */
  toId: string
  /** 会话类型 */
  kind: 'direct' | 'group'
  /** 消息正文（本期仅纯文本） */
  content: string
}

/** 渠道实际投递请求；附件只影响渲染和发送，不参与渠道路由决策。 */
export interface ChannelSendRequest extends RouteRequest {
  /** 原始正文中的附件引用与上传后地址映射。 */
  attachments?: MessageAttachmentView[]
}

/**
 * agent 主动发消息的路由请求。
 * ChannelRouter 根据渠道优先级决定走哪个外部渠道；
 * 所有外部渠道不可用时返回 null，上游 WS 主流程已兜底。
 */
export interface ActiveRouteRequest extends RouteRequest {
  readonly type: 'active'
}

/**
 * agent 被动回复消息的路由请求。
 * ChannelRouter 严格按 sourceChannel 原路返回对应 adapter；
 * 渠道不可用时返回 null 并记录错误日志（不降级）。
 */
export interface ReplyRouteRequest extends RouteRequest {
  readonly type: 'reply'
  /** 来源渠道（必须有值，来自被回复消息的 messages.channel 字段） */
  sourceChannel: Channel
}

/** 类型守卫：判断是否为被动回复路由请求 */
export function isReplyRouteRequest(
  req: ActiveRouteRequest | ReplyRouteRequest
): req is ReplyRouteRequest {
  return req.type === 'reply'
}

// ── 渠道标识 ──────────────────────────────────────────────────────────────────

/** 当前支持的外部渠道标识（不含 sabio 本身） */
export type Channel = 'feishu'

// ── ChannelAdapter 接口 ───────────────────────────────────────────────────────

/**
 * 单一外部渠道适配器接口。
 *
 * 每个外部渠道（feishu 等）实现此接口。
 * ChannelRouter 只负责决策返回 adapter 实例，调用方拿到后自行调用 send()。
 */
export interface ChannelAdapter {
  /** 渠道标识 */
  readonly channel: Channel

  /**
   * 判断当前渠道对指定路由请求是否可用。
   *
   * 私聊可用条件（feishu）：目标 person 有 unionId AND 对应 bot 实例在线
   * 群聊可用条件（feishu）：目标群有 chatId AND 对应 bot 实例在线
   */
  isAvailable(req: RouteRequest): Promise<boolean>

  /**
   * 投递消息到当前渠道。
   *
   * 实现方负责：external_id 反查、格式转换、实际 API 调用。
   * 成功时返回渠道侧消息 id（如飞书 message_id），供调用方写库 channel_msg_id 字段。
   * 失败时抛出异常，由调用方决定是否降级或记录错误日志。
   */
  send(req: ChannelSendRequest): Promise<{
    channelMsgId: string
    /** 渠道投递落库后模拟一次入站回流；用于不会产生渠道消息事件的编辑操作。 */
    replayInboundAfterPersist?: () => Promise<void>
  }>

  // ── 群操作 ────────────────────────────────────────────────

  /**
   * 在渠道侧创建群。
   * 成功后返回渠道侧群 id（如飞书 chatId）。
   * 此方法只负责渠道侧操作，sabio 侧群组与 channel_bindings 由上层服务负责写入。
   */
  createGroup(params: {
    agentId:      string    // 发起操作的 agent（需已注册对应渠道 bot）
    name:         string
    memberIds:    string[]  // 成员 sabio userId 列表，内部自行转换为渠道 id
  }): Promise<string>       // 返回渠道侧群 id

  /**
   * 解散渠道侧群。
   * sabio 侧软删除由上层服务负责。
   */
  dissolveGroup(params: {
    agentId:      string
    sabioGroupId: string
  }): Promise<void>

  /**
   * 更新渠道侧群名称。
   * sabio 侧群名更新由上层服务负责。
   */
  updateGroup(params: {
    agentId:      string
    sabioGroupId: string
    name:         string
  }): Promise<void>

  /**
   * 向渠道侧群拉入成员。
   * sabio 侧成员写入由上层服务负责。
   */
  addMembers(params: {
    agentId:      string
    sabioGroupId: string
    memberIds:    string[]  // sabio userId 列表，内部转换为渠道 id
  }): Promise<void>

  /**
   * 从渠道侧群踢出成员。
   * sabio 侧成员删除由上层服务负责。
   */
  removeMembers(params: {
    agentId:      string
    sabioGroupId: string
    memberIds:    string[]  // sabio userId 列表，内部转换为渠道 id
  }): Promise<void>
}

// ── 渠道优先级配置 ────────────────────────────────────────────────────────────

/**
 * system_configs 中 key='channel_priority' 对应的 value 格式（JSON 字符串）。
 * 示例：["feishu"]
 * 仅包含外部渠道，sabio 不出现在列表中。
 */
export type ChannelPriorityConfig = Channel[]
