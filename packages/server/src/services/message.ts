/**
 * Message Service — 消息发送业务逻辑层
 *
 * sendMessage 是唯一权威实现，供 wsService、MCP 工具、飞书 adapter 等所有入口复用。
 *
 * 渠道路由策略（由 ChannelRouter 决定）：
 *   - 仅当 sender 为 agent、sourceMessageId 有值，且来源消息与当前发送处于同一 session 时：
 *     读取来源消息的 channel 字段，原路投递
 *   - 其他情况：主动发送，按 channel_priority 优先级选渠道；全部不可用则走 sabio WS 兜底
 */

import { nanoid } from 'nanoid'
import { eq, and, isNull, or, sql } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { users, groups, groupMembers, messages, broadcastRecipients, topicParticipants, topics } from '../db/schema.js'
import { send, broadcast, isOnline, type WsOutgoingMsg } from '../ws/index.js'
import { getVisibleUserIds } from '../utils/orgVisibility.js'
import { onMessageSaved } from '../engine/trigger.js'
import type { Channel } from '../channel/core/types.js'
import type { MessageAttachmentView } from './messageAttachment.js'
import {
  getMessageByChannelEventKey,
  persistChannelMessageWithMentions,
  persistMessageWithMentions,
} from '../db/repositories/messageMentionRepository.js'
import type { ChannelRouter } from '../channel/core/channelRouter.js'
import { injectAgentMention } from './groupResponseRouter.js'
import type { GroupResponseRouterService } from './groupResponseRouter.js'
import type { TeamchatMessageContextService } from './teamchatMessageContext.js'
import type { ParsedWfeMessageContext } from './wfeMessageContext.js'
import type { WfeStepTeamchatContext } from './wfeWorkflowInfo.js'
import { buildChannelEventKey } from './channelEventIdempotency.js'
import { appendGroupMemberMeta, stripGroupMemberMeta } from './groupMemberMeta.js'

/** 消息服务依赖。 */
export interface MessageServiceDependencies {
  database: Db
  broadcastMeta: typeof import('./broadcastMeta.js')
  group: Pick<import('./group.js').GroupService, 'getGroup'>
  groupResponseRouter: Pick<GroupResponseRouterService, 'resolve'>
  temporaryAgentGroup: Pick<
    import('./temporaryAgentGroup.js').TemporaryAgentGroupService,
    'isTemporaryAgent' | 'resolveTemporaryAgentTaskGroup' | 'TemporaryAgentGroupConflictError'
  >
  wfeMessageContext: typeof import('./wfeMessageContext.js')
  wfeWorkflowInfo: Pick<import('./wfeWorkflowInfo.js').WfeWorkflowInfoService, 'fetchWfeStepTeamchatContext'>
  messageAttachment: import('./messageAttachment.js').MessageAttachmentService
  onboarding: Pick<import('./onboarding/index.js').OnboardingService, 'tryInterceptOnboarding'>
  teamchatMessageContext: TeamchatMessageContextService
  temporaryTaskNotice: typeof import('./temporaryTaskNotice.js')
  channelRouter: ChannelRouter
}

// ── 错误码枚举 ────────────────────────────────────────────────────────────────

export type SendMessageErrorCode =
  | 'MISSING_FIELDS'
  | 'INVALID_KIND'
  | 'USER_NOT_FOUND'
  | 'GROUP_NOT_FOUND'
  | 'NOT_VISIBLE'
  | 'RECIPIENT_OFFLINE'
  | 'NOT_GROUP_MEMBER'
  | 'CHANNEL_UNAVAILABLE'
  | 'ONBOARDING_IN_PROGRESS'
  | 'TEMPORARY_AGENT_GROUP_CONFLICT'
  | 'INVALID_ATTACHMENTS'
  | 'INTERNAL_ERROR'

const ERROR_MESSAGES: Record<SendMessageErrorCode, string> = {
  MISSING_FIELDS: 'Required fields are missing.',
  INVALID_KIND: 'Message kind must be "direct" or "group".',
  USER_NOT_FOUND: 'Target user does not exist or is not visible.',
  GROUP_NOT_FOUND: 'Target group does not exist.',
  NOT_VISIBLE: 'Sender does not have permission to message this user.',
  RECIPIENT_OFFLINE: 'The recipient is currently offline.',
  NOT_GROUP_MEMBER: 'Sender is not a member of the target group.',
  CHANNEL_UNAVAILABLE: 'No available channel to deliver the message.',
  ONBOARDING_IN_PROGRESS: 'The target agent is currently being initialized by another user.',
  TEMPORARY_AGENT_GROUP_CONFLICT: 'Temporary agent group mapping conflict.',
  INVALID_ATTACHMENTS: 'One or more message attachments are invalid or unavailable.',
  INTERNAL_ERROR: 'An internal error occurred while sending the message.',
}

const GROUP_MENTION_RE = /^\s*@(\S+)\s+/

const fail = (error: SendMessageErrorCode): SendMessageResult =>
  ({ ok: false, error, message: ERROR_MESSAGES[error] })

function getMessageSessionKey(kind: 'direct' | 'group', toId: string): string {
  return `${kind}:${toId}`
}

function getSourceMessageSessionKey(
  kind: 'direct' | 'group',
  sourceFromId: string,
  sourceToId: string,
  currentFromId: string,
): string | null {
  if (kind === 'group') return getMessageSessionKey('group', sourceToId)
  if (sourceFromId === currentFromId) return getMessageSessionKey('direct', sourceToId)
  if (sourceToId === currentFromId) return getMessageSessionKey('direct', sourceFromId)
  return null
}

function formatError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  return String(err)
}

/**
 * 入站 WS fanout 进程内去重。
 *
 * 背景：
 * - agent 主动发送到飞书成功后，本服务会先把消息落库，并且因为“飞书侧已送达”不会走 sabio WS 推送。
 * - 飞书随后会把同一条消息回推给群内各个我方 bot；普通消息使用 channelMsgId 标识事件，
 *   编辑复用的流式消息使用 Sabio msgId 区分每个 delta。
 * - 第一条回推即使发现 DB 已存在，也必须补一次 sabio WS fanout，让其它 sabio 客户端/agent 收到消息。
 * - 后续其它 bot 收到的同一事件回推，则必须跳过 WS，避免重复推送。
 *
 * 因此不能简单用“DB 已存在”判断是否跳过 WS；需要单独记录渠道事件是否已经做过入站 WS fanout。
 *
 * 边界：
 * - 这是进程内内存状态，服务重启后会丢失。重启后飞书若重放旧事件，可能再次 fanout 一次。
 * - 要做到跨重启严格幂等，需要把“入站 WS 已 fanout”持久化到 DB。
 * 
 * TODO: 待优化：如果服务不重启，inboundWsPushedKeys 会无限增长，可能导致内存泄漏。可以考虑定期清理过期的 channelMsgId，或者使用 LRU 缓存。
 */
const inboundWsPushedKeys = new Set<string>()

function reserveInboundWsPush(channel: Channel, channelMsgId: string, inboundMessageId?: string): boolean {
  const key = `${channel}:${channelMsgId}:${inboundMessageId ?? channelMsgId}`
  if (inboundWsPushedKeys.has(key)) return false
  inboundWsPushedKeys.add(key)
  return true
}

// ── 返回类型 ──────────────────────────────────────────────────────────────────

/** sendMessage 成功时固定返回普通聊天消息，不包含其它 WS 事件类型。 */
type MessageWsPayload = Extract<WsOutgoingMsg, { type: 'message' }>

export type SendMessageResult =
  | { ok: true; msgId: string; payload: MessageWsPayload }
  | { ok: false; error: SendMessageErrorCode; message: string }

export function createMessageService(dependencies: MessageServiceDependencies) {
  const db = dependencies.database
  /**
   * 以 fromId 身份向 to（用户或群组）发送消息。
   * 包含权限校验、写库、WS 广播、topic 关联、broadcastRecipients 回写、渠道路由。
   * 不依赖 SocketStream，可在任意服务层（MCP 工具、wsService 等）直接调用。
   *
   * @param fromKind     发送方身份（agent | person），用于 WS 自回显判断（handleSend 传入）
   * @param topicId      topic 关联 ID，有值时写 topic_participants
   * @param sourceMessageId 仅在 agent 且同 session 时作为被动回复依据，用于查来源消息 channel 做原路投递
   */
  async function sendMessage(params: {
    fromId: string
    fromKind?: 'agent' | 'person'
    kind: 'direct' | 'group'
    to: string
    content: string
    topicId?: string
    sourceMessageId?: string
    /** SDK 预上传后返回的待绑定附件 ID。 */
    attachmentIds?: string[]
    /**
     * 入站场景专用：外部渠道（如飞书）已收到消息并完成字段映射，直接跳过渠道路由，
     * 走落库 + WS 推送。inboundChannel + channelMsgId 同时传入时生效。
     */
    inboundChannel?: Channel
    channelMsgId?: string
    /** Sabio 出站消息回流时携带的原始消息 ID，用于区分复用同一渠道消息的流式分片。 */
    inboundMessageId?: string
  }): Promise<SendMessageResult> {
    const { isTemporaryAgent, resolveTemporaryAgentTaskGroup } = dependencies.temporaryAgentGroup
    const { parseWfeMessageContext } = dependencies.wfeMessageContext
    const { bindMessageAttachments, getMessageAttachmentsByMessageIds, resolvePendingMessageAttachments } = dependencies.messageAttachment
    const { channelRouter } = dependencies
    const { fromId, fromKind, kind, content, topicId, sourceMessageId, attachmentIds, inboundChannel, channelMsgId, inboundMessageId } = params
    let to = params.to
    // 复用现有群查询读取版本；不在发送路径查询成员列表或初始化空版本。
    let memberVersion: string | null | undefined
    const trimmed = content.trim()
    if (!trimmed) return fail('MISSING_FIELDS')
    if (kind !== 'direct' && kind !== 'group') return fail('INVALID_KIND')

    // ── Onboarding 拦截 ────────────────────────────────────────────────────────
    // person → agent 的 direct 消息，若目标 agent 处于活跃引导会话，则由 onboarding
    // 状态机代替 LLM 回复。person 的原始消息仍要落库、topic/broadcast 关联也保留,
    // 但必须跳过 WS 推送到 agent（否则 paseo-agent 会收到并触发 LLM 回复,和 onboarding
    // 引导消息重复）以及跳过引擎摘要触发（onboarding 期间的消息不参与主题聚类)。
    // 外部渠道（如飞书）的交互卡片回调由各自 adapter 翻译成 Sabio 文本后回落到本入口。
  const interception = await dependencies.onboarding.tryInterceptOnboarding({ fromId, fromKind, kind, to, content: trimmed })
    if (interception && 'conflict' in interception) return fail('ONBOARDING_IN_PROGRESS')
    const onboardingDrive = interception?.intercepted ? interception.drive : null

    let toKind: string | undefined

    // ── 0. 入站旁路 ──────────────────────────────────────────────────────────────
    // 场景：飞书代理层收到消息，身份映射完成后调此函数"模拟发送一遍"。
    // 入站消息来自外部渠道已完成的投递，不再套用 sabio 主动发送的群成员权限校验；
    // direct 仍需校验目标可见性，避免外部渠道绕过 Sabio 成员权限。
    if (inboundChannel && channelMsgId) {
      if (kind === 'direct') {
        const target = (
          await db
            .select({ id: users.id, kind: users.kind, deleted_at: users.deleted_at })
            .from(users)
            .where(eq(users.id, to))
        )[0]
        if (!target || target.deleted_at != null) return fail('USER_NOT_FOUND')
        toKind = target.kind

        if (target.kind !== 'system') {
          const visibleIds = await getVisibleUserIds(fromId)
          if (!visibleIds.has(to)) return fail('NOT_VISIBLE')
          // 仅 agent 依赖 WebSocket 在线状态接收消息，person 可通过持久化消息离线接收。
          if (target.kind === 'agent' && !isOnline(to)) return fail('RECIPIENT_OFFLINE')
        }
      } else {
        const group = (
          await db
            .select({ id: groups.id, deleted_at: groups.deleted_at, member_version: groups.member_version })
            .from(groups)
            .where(eq(groups.id, to))
        )[0]
        if (!group || group.deleted_at != null) return fail('GROUP_NOT_FOUND')
        memberVersion = group.member_version
      }

      // Sabio 出站消息回流时沿用 sender meta 中的原始消息 ID，确保即使飞书回调
      // 先于出站落库到达，最终权威记录仍使用调用方已知的 msgId。
      const msgId = inboundMessageId ?? nanoid()
      const ts = Date.now()
      const channelEventKey = buildChannelEventKey(inboundChannel, channelMsgId, inboundMessageId)

      // 快速返回已经完成的重复事件，尤其避免媒体消息在附件已被首个回调绑定后，
      // 后续重试先触发“附件已绑定”校验失败。并发正确性仍由唯一索引保证。
      const existing = await getMessageByChannelEventKey(db, channelEventKey)
      if (existing) {
        const existingAttachments = (await getMessageAttachmentsByMessageIds([existing.id])).get(existing.id) ?? []
        const payload = await buildPayload({
          msgId: existing.id,
          kind: existing.kind,
          fromId: existing.from_id,
          to: existing.to_id,
          trimmed: existing.content,
          ts: existing.created_at,
          attachments: existingAttachments,
        })
        const shouldPushWs = reserveInboundWsPush(inboundChannel, channelMsgId, inboundMessageId)
        if (shouldPushWs && !onboardingDrive) {
          await pushWs({ kind: existing.kind, fromId: existing.from_id, to: existing.to_id, payload })
        }
        return { ok: true, msgId: existing.id, payload }
      }

      let inboundAttachments: MessageAttachmentView[] = []
      try {
        inboundAttachments = await resolvePendingMessageAttachments({
          ids: attachmentIds,
          uploaderId: fromId,
          kind,
          to,
        })
      } catch (error) {
        console.warn('[sendMessage] inbound attachment validation failed', { fromId, kind, to, error: formatError(error) })
        return fail('INVALID_ATTACHMENTS')
      }
      const storedContent = await buildStoredMessageContent({
        messageId: msgId,
        kind,
        fromId,
        to,
        content: trimmed,
        memberVersion,
      })
      const persisted = await persistChannelMessageWithMentions(db, {
        id: msgId, kind, from_id: fromId, to_id: to,
        content: storedContent, topic_id: topicId ?? null, created_at: ts,
        channel: inboundChannel,
        channel_msg_id: channelMsgId,
        channel_event_key: channelEventKey,
      })
      const canonical = persisted.message
      // 只有消息已成功落库或确认命中权威记录后才预占 WS 推送，避免校验/写库失败
      // 的首次回调永久吞掉后续正常重试。
      const shouldPushWs = reserveInboundWsPush(inboundChannel, channelMsgId, inboundMessageId)
      const canonicalAttachments = persisted.created
        ? inboundAttachments
        : (await getMessageAttachmentsByMessageIds([canonical.id])).get(canonical.id) ?? []
      if (!persisted.created) {
        console.debug('[sendMessage] duplicate inbound channel event reused canonical message', {
          channel: inboundChannel,
          channelMsgId,
          inboundMessageId: inboundMessageId ?? null,
          canonicalMessageId: canonical.id,
        })
      }
      if (persisted.created) {
        await bindMessageAttachments(canonical.id, inboundAttachments.map(attachment => attachment.id))
        await writeTopicAndBroadcast({
          msgId: canonical.id,
          kind: canonical.kind,
          fromId: canonical.from_id,
          to: canonical.to_id,
          toKind,
          topicId: canonical.topic_id ?? undefined,
          trimmed: canonical.content,
        })
      }
      const [payload] = await Promise.all([
        buildPayload({
          msgId: canonical.id,
          kind: canonical.kind,
          fromId: canonical.from_id,
          to: canonical.to_id,
          trimmed: canonical.content,
          ts: canonical.created_at,
          attachments: canonicalAttachments,
        }),
        // onboarding 拦截时：不触发引擎摘要，onboarding 期间的消息不参与主题聚类
        persisted.created && !onboardingDrive
          ? triggerSummary({ kind: canonical.kind, fromId: canonical.from_id, to: canonical.to_id })
          : Promise.resolve(),
      ])
      if (shouldPushWs && !onboardingDrive) {
        await pushWs({ kind: canonical.kind, fromId: canonical.from_id, to: canonical.to_id, payload })
      }
      if (persisted.created && onboardingDrive) await onboardingDrive(canonical.id, sendMessage)
      return { ok: true, msgId: canonical.id, payload }
    }

    if (kind === 'direct') {
      const target = (
        await db
          .select({ id: users.id, kind: users.kind, deleted_at: users.deleted_at })
          .from(users)
          .where(eq(users.id, to))
      )[0]
      if (!target || target.deleted_at != null) return fail('USER_NOT_FOUND')

      toKind = target.kind

      // 可见性校验（system 账号豁免）
      if (target.kind !== 'system') {
        const visibleIds = await getVisibleUserIds(fromId)
        if (!visibleIds.has(to)) return fail('NOT_VISIBLE')
        // 仅 agent 依赖 WebSocket 在线状态接收消息，person 可通过持久化消息离线接收。
        if (target.kind === 'agent' && !isOnline(to)) return fail('RECIPIENT_OFFLINE')
      }
    } else {
      const group = (
        await db
          .select({ id: groups.id, deleted_at: groups.deleted_at, member_version: groups.member_version })
          .from(groups)
          .where(eq(groups.id, to))
      )[0]
      if (!group || group.deleted_at != null) return fail('GROUP_NOT_FOUND')
      memberVersion = group.member_version

      const member = (
        await db
          .select({ group_id: groupMembers.group_id })
          .from(groupMembers)
          .where(and(eq(groupMembers.group_id, to), eq(groupMembers.user_id, fromId)))
      )[0]
      if (!member) return fail('NOT_GROUP_MEMBER')

      // WFE 协议上下文按 paseo-agent-core 同款规则解析；群消息开头的 @user 只作为 Sabio 路由 owner。
      const workflowContext = parseWfeMessageContext(trimmed)
      const resolvedOwner = workflowContext
        ? await resolveWfeMentionedOwner(trimmed, to, fromId, workflowContext)
        : null
      const mentionedOwnerId = resolvedOwner?.ownerId ?? null
      if (workflowContext && mentionedOwnerId && await isTemporaryAgent(mentionedOwnerId, { activeOnly: true })) {
        try {
          const routed = await resolveTemporaryAgentTaskGroup({
            originalGroupId: to,
            context: { ...workflowContext, ownerId: mentionedOwnerId },
            createdBy: fromId,
            wfeContext: resolvedOwner?.wfeContext,
          })
          if (routed.created && routed.redirected) {
            // 只有固定大群/自动大群首次创建任务小群时，才向原大群发轻量提示。
            // 这条提示走 sendMessage 统一流程：Sabio 原生和外部渠道由 channelRouter 一致决策。
            await sendMessage({
              fromId,
              fromKind,
              kind: 'group',
              to: routed.originalGroupId,
              content: await buildTemporaryAgentTaskNotice({
                workflowInstanceId: routed.context.workflowInstanceId,
                stepId: routed.context.stepId,
                taskGroupId: routed.taskGroupId,
                temporaryAgentId: routed.context.ownerId,
                temporaryAgentName: await getUserDisplayName(routed.context.ownerId),
              }),
            })
          }
          if (routed.redirected) {
            // 固定大群/自动大群下，完整任务消息必须进入临时 agent 小群；
            // 原大群只保留轻量提示，避免泄露长 prompt/callback 格式。
            console.info('[sendMessage] temporary agent workflow message redirected to task group', { ownerId: mentionedOwnerId, sourceKey: `${workflowContext.workflowInstanceId}:${workflowContext.stepId}`, originalGroupId: to, taskGroupId: routed.taskGroupId, created: routed.created })
            to = routed.taskGroupId
            // 重定向后必须使用目标群版本，不能沿用原群成员快照的版本。
            const targetGroup = await dependencies.group.getGroup(to)
            if (!targetGroup) return fail('GROUP_NOT_FOUND')
            memberVersion = targetGroup.member_version
          }
        } catch (err) {
          if (err instanceof dependencies.temporaryAgentGroup.TemporaryAgentGroupConflictError) {
            console.error('[sendMessage] temporary agent group conflict:', err.message)
            return fail('TEMPORARY_AGENT_GROUP_CONFLICT')
          }
          throw err
        }
      }
    }

    const msgId = nanoid()
    const ts = Date.now()
    let resolvedAttachments: MessageAttachmentView[] = []
    try {
      resolvedAttachments = await resolvePendingMessageAttachments({
        ids: attachmentIds,
        uploaderId: fromId,
        kind,
        to: params.to,
      })
    } catch (error) {
      console.warn('[sendMessage] attachment validation failed', { fromId, kind, to: params.to, error: formatError(error) })
      return fail('INVALID_ATTACHMENTS')
    }
    const storedContent = await buildStoredMessageContent({
      messageId: msgId,
      kind,
      fromId,
      to,
      content: trimmed,
      memberVersion,
    })

    // ── 渠道路由：决策 → 先 send → 成功再落库 ────────────────────────────────────
    //
    // 步骤：
    //   0. 入站旁路：外部渠道已收到消息并完成字段映射，直接落库 + WS 推送，不走路由决策
    //   1. 统一决策：拿到 adapter（或 null）
    //   2. adapter 不为 null：先调外部渠道 send()，成功后再落库（channel 字段天然准确）
    //      - 主动发 send 失败 → 兜底 sabio（不需要 UPDATE 回写）
    //      - 被动回复 send 失败 → 直接返回 CHANNEL_UNAVAILABLE（不降级）
    //   3. adapter 为 null / 无外部渠道：走 sabio 原生主流程
    //   落库、topic、broadcastRecipients 回写、WS 推送 统一走底部公共出口

    let resolvedChannel: Channel | null = null  // 最终写库时的 channel 字段值

    const senderKind = fromKind ?? await getUserKind(fromId)
    console.info('[sendMessage] outbound route entry', { msgId, fromId, senderKind, toId: to, kind, sourceMessageId: sourceMessageId ?? null, topicId: topicId ?? null, contentLength: storedContent.length })

    if (senderKind === 'agent') {
      try {
        // ── 1. 统一决策 ─────────────────────────────────────────────────────────────
        let adapter: Awaited<ReturnType<typeof channelRouter.route>> = null
        let isReply = false
        const routeActive = async (reason: string) => {
          adapter = await channelRouter.route({ type: 'active', msgId, fromId, toId: to, kind, content: storedContent })
          if (adapter) {
            resolvedChannel = adapter.channel
            console.info('[sendMessage] active route selected external channel', { msgId, channel: resolvedChannel, fromId, toId: to, kind, reason })
          } else {
            console.info('[sendMessage] active route returned no external channel, fallback to sabio native', { msgId, fromId, toId: to, kind, reason })
          }
        }

        if (sourceMessageId) {
          // 被动回复：查来源消息的 channel / session 字段
          const srcMsg = (
            await db
              .select({
                kind: messages.kind,
                from_id: messages.from_id,
                to_id: messages.to_id,
                channel: messages.channel,
              })
              .from(messages)
              .where(eq(messages.id, sourceMessageId))
              .limit(1)
          )[0]
          const currentSessionKey = getMessageSessionKey(kind, to)
          const sourceSessionKey = srcMsg
            ? getSourceMessageSessionKey(srcMsg.kind, srcMsg.from_id, srcMsg.to_id, fromId)
            : null
          // 判断来源消息是否与当前发送处于同一 session
          const isSameSession = sourceSessionKey === currentSessionKey
          // 只有带有来源消息id且同 session 的 sabio 原生消息才算被动回复，才会原路投递到来源消息的 channel。
          isReply = isSameSession
          const sourceChannel = srcMsg?.channel as Channel | null | undefined
          console.info('[sendMessage] reply route source resolved', { msgId, sourceMessageId, sourceChannel: sourceChannel ?? null, sourceSessionKey, currentSessionKey, isSameSession, fromId, toId: to, kind })

          if (isReply && sourceChannel) {
            // 被动回复并且带有来源外部渠道的时候，原路投递到来源消息的 channel
            adapter = await channelRouter.route({ type: 'reply', msgId, fromId, toId: to, kind, content: storedContent, sourceChannel })
            if (!adapter) {
              // 被动回复，渠道不可用，不降级
              console.warn('[sendMessage] reply route unavailable, return CHANNEL_UNAVAILABLE', { msgId, sourceMessageId, sourceChannel, fromId, toId: to, kind })
              return fail('CHANNEL_UNAVAILABLE')
            }
            resolvedChannel = sourceChannel
            console.info('[sendMessage] reply route selected external channel', { msgId, channel: resolvedChannel, fromId, toId: to, kind })
          } else if (isReply) {
            // 被动回复但没有外部渠道：走 sabio 原生主流程
            console.info('[sendMessage] reply route uses sabio native channel', { msgId, sourceMessageId, fromId, toId: to, kind, sourceSessionKey, currentSessionKey })
          } else {
            // 虽然带有来源消息id，但不属于同 session 的 消息，不管有没有来源外部渠道，都按主动发送逻辑走渠道路由
            console.info('[sendMessage] reply route skipped, fallback to active route', { msgId, sourceMessageId, fromId, toId: to, kind, sourceChannel: sourceChannel ?? null, sourceSessionKey, currentSessionKey, isSameSession })
          }
          // sourceMessageId 指向不同 session 时才回到主动发送逻辑；同 session 的 sabio 原生消息直接走下方原生出口。
          if (!isReply) {
            await routeActive('source_message_not_reply')
            // 此时会尝试按优先级选第一个可用外部渠道，若没有可用渠道则走 sabio 原生主流程
          }
        } else {
          // 主动发：按优先级选第一个可用外部渠道
          await routeActive('no_source_message')
          // 此时会尝试按优先级选第一个可用外部渠道，若没有可用渠道则走 sabio 原生主流程
        }

        // ── 2. 有外部渠道：先 send，成功再落库 ──────────────────────────────────────
        if (adapter) {
          try {
            console.info('[sendMessage] external channel send start', { msgId, channel: resolvedChannel, isReply, fromId, toId: to, kind })
            const { channelMsgId, replayInboundAfterPersist } = await adapter.send({ msgId, fromId, toId: to, kind, content: storedContent, attachments: resolvedAttachments })
            console.info('[sendMessage] external channel send succeeded', { msgId, channel: resolvedChannel, channelMsgId: channelMsgId || null, isReply, fromId, toId: to, kind })
            // send 成功，落库（channel / channel_msg_id 字段天然准确，无需任何补丁回写）
            let canonicalMessageId = msgId
            let created = true
            if (channelMsgId && resolvedChannel) {
              const persisted = await persistChannelMessageWithMentions(db, {
                id: msgId, kind, from_id: fromId, to_id: to,
                content: storedContent, topic_id: topicId ?? null, created_at: ts,
                channel: resolvedChannel,
                channel_msg_id: channelMsgId,
                channel_event_key: buildChannelEventKey(resolvedChannel, channelMsgId, msgId),
              })
              canonicalMessageId = persisted.message.id
              created = persisted.created
            } else {
              await persistMessageWithMentions(db, {
                id: msgId, kind, from_id: fromId, to_id: to,
                content: storedContent, topic_id: topicId ?? null, created_at: ts,
                channel: resolvedChannel,
                channel_msg_id: null,
              })
            }
            await bindMessageAttachments(canonicalMessageId, resolvedAttachments.map(attachment => attachment.id))
            // 外部渠道发送成功：补写 topic/broadcastRecipients，触发摘要，直接返回
            // 不走 sabio WS 推送链路（飞书侧已送达，推送会造成重复）
            if (created) {
              await writeTopicAndBroadcast({
                msgId: canonicalMessageId,
                kind,
                fromId,
                to,
                toKind,
                topicId,
                trimmed: storedContent,
              })
            }
            if (replayInboundAfterPersist) {
              await replayInboundAfterPersist().catch(err => {
                console.warn('[sendMessage] external channel post-persist inbound replay failed', {
                  msgId,
                  channel: resolvedChannel,
                  channelMsgId: channelMsgId || null,
                  error: formatError(err),
                })
              })
            }
            const payload = await buildPayload({
              msgId: canonicalMessageId,
              kind,
              fromId,
              to,
              trimmed: storedContent,
              ts,
              attachments: resolvedAttachments,
            })
            if (created) await triggerSummary({ kind, fromId, to })
            return { ok: true, msgId: canonicalMessageId, payload }
          } catch (err) {
            if (isReply) {
              // 被动回复失败：不降级，直接返回错误
              console.error(`[sendMessage] 被动回复渠道 ${resolvedChannel} send 失败（不降级）:`, err)
              console.error('[sendMessage] reply external channel send failed', { msgId, channel: resolvedChannel, fromId, toId: to, kind, error: formatError(err) })
              return fail('CHANNEL_UNAVAILABLE')
            }
            // 主动发失败：兜底 sabio，resolvedChannel 重置为 null，继续向下
            console.warn(`[sendMessage] 外部渠道 ${resolvedChannel} send 失败，兜底 sabio:`, err)
            console.warn('[sendMessage] active external channel send failed, fallback to sabio native', { msgId, channel: resolvedChannel, fromId, toId: to, kind, error: formatError(err) })
            resolvedChannel = null
            // 落库在下方公共出口处理
          }
        }
      } catch (err) {
        // 渠道路由决策异常时直接走 sabio 主流程。
        console.warn('[sendMessage] channel route failed before external send, fallback to sabio native', { msgId, fromId, toId: to, kind, sourceMessageId: sourceMessageId ?? null, error: formatError(err) })
      }
    } else {
      console.info('[sendMessage] skip external route: sender is not agent', { msgId, fromId, senderKind, toId: to, kind })
    }

    // ── sabio 原生主流程：落库（外部渠道已落库的不重复写） ────────────────────────
    if (!resolvedChannel) {
      // 无外部渠道成功落库：写库 channel=null（sabio 原生）
      console.info('[sendMessage] persist sabio native message', { msgId, fromId, toId: to, kind })
      await persistMessageWithMentions(db, {
        id: msgId, kind, from_id: fromId, to_id: to,
        content: storedContent, topic_id: topicId ?? null, created_at: ts,
      }, { ignoreDuplicate: true })
      await bindMessageAttachments(msgId, resolvedAttachments.map(attachment => attachment.id))
    }

    await writeTopicAndBroadcast({ msgId, kind, fromId, to, toKind, topicId, trimmed: storedContent })

    const [payload] = await Promise.all([
      buildPayload({ msgId, kind, fromId, to, trimmed: storedContent, ts, attachments: resolvedAttachments }),
      // onboarding 拦截时：不触发引擎摘要，onboarding 期间的消息不参与主题聚类
      onboardingDrive ? Promise.resolve() : triggerSummary({ kind, fromId, to }),
    ])
    // onboarding 拦截时：跳过 WS 推送到 agent（避免 paseo-agent 触发 LLM 回复)。
    // direct 消息只推给 to (agent)，此处直接整体跳过即可；agent 会通过 onboardingDrive
    // 产出的引导消息经 sendMessage 递归调用后正常送达自己。
    if (!onboardingDrive) {
      await pushWs({ kind, fromId, to, payload })
    }
    if (onboardingDrive) await onboardingDrive(msgId, sendMessage)
    return { ok: true, msgId, payload }
  }

  /**
   * 在消息入库前构建标准正文。
   *
   * 多成员群未 mention 消息先经语义路由选择响应 Agent，再把合成 mention
   * 写入标准正文；随后追加既有前置消息 Meta，供实时投递和历史补拉共同使用。
   */
  async function buildStoredMessageContent(params: {
    messageId: string
    kind: 'direct' | 'group'
    fromId: string
    to: string
    content: string
    memberVersion?: string | null
  }): Promise<string> {
    const { messageId, kind, fromId, to, content, memberVersion } = params
    let routedContent = content

    if (kind === 'group') {
      // 群成员版本仅信任服务端群记录，先移除输入携带的旧版本或伪造版本。
      routedContent = stripGroupMemberMeta(content)
      const responseRoute = await dependencies.groupResponseRouter.resolve({
        messageId,
        groupId: to,
        fromId,
        content: routedContent,
        isAgentOnline: isOnline,
      })
      for (const responderAgentId of responseRoute.responderAgentIds) {
        routedContent = injectAgentMention(routedContent, responderAgentId)
      }
      // 空版本不回填、不发送此 Meta，Agent 沿用原有 5 秒缓存刷新策略。
      if (memberVersion != null) routedContent = appendGroupMemberMeta(routedContent, to, memberVersion)
    }

    return dependencies.teamchatMessageContext.appendPrecedingMessageMeta({
      kind,
      fromId,
      toId: to,
      content: routedContent,
    })
  }

  // ── 内部：topic_participants 关联 + broadcastRecipients 回写（两条路径共用） ──

  async function writeTopicAndBroadcast(params: {
    msgId: string
    kind: 'direct' | 'group'
    fromId: string
    to: string
    toKind: string | undefined
    topicId: string | undefined
    trimmed: string
  }): Promise<void> {
    const { msgId, kind, fromId, to, toKind, topicId, trimmed } = params

    // topic_participants 关联
    if (topicId) {
      const topicExists = (
        await db.select({ id: topics.id }).from(topics).where(eq(topics.id, topicId))
      )[0]
      if (topicExists) {
        const recipients = kind === 'direct'
          ? [fromId, to]
          : (await db
            .select({ user_id: groupMembers.user_id })
            .from(groupMembers)
            .where(eq(groupMembers.group_id, to))
          ).map(r => r.user_id)
        const now = Date.now()
        for (const uid of recipients) {
          await db.insert(topicParticipants)
            .values({ topic_id: topicId, agent_id: uid, first_seen: now })
            .onDuplicateKeyUpdate({ set: { first_seen: now } })
        }
      }
    }

    // broadcastRecipients.reply_msg_id 回写
    // agent 发消息给 system 时，尝试匹配广播记录并回写 reply_msg_id
    if (kind === 'direct' && toKind === 'system') {
      const broadcastId = dependencies.broadcastMeta.extractBroadcastId(trimmed)
      if (broadcastId) {
        await db
          .update(broadcastRecipients)
          .set({ reply_msg_id: msgId })
          .where(and(
            eq(broadcastRecipients.broadcast_id, broadcastId),
            eq(broadcastRecipients.user_id, fromId),
            isNull(broadcastRecipients.reply_msg_id),
          ))
      } else {
        const pending = (await db
          .select({ broadcast_id: broadcastRecipients.broadcast_id })
          .from(broadcastRecipients)
          .where(and(
            eq(broadcastRecipients.user_id, fromId),
            isNull(broadcastRecipients.reply_msg_id),
          ))
          .orderBy(broadcastRecipients.broadcast_id)
          .limit(1))[0]
        if (pending) {
          await db
            .update(broadcastRecipients)
            .set({ reply_msg_id: msgId })
            .where(and(
              eq(broadcastRecipients.broadcast_id, pending.broadcast_id),
              eq(broadcastRecipients.user_id, fromId),
            ))
        }
      }
    }
  }

  async function getUserKind(userId: string): Promise<'agent' | 'person' | 'system' | null> {
    const row = (
      await db
        .select({ kind: users.kind })
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deleted_at)))
        .limit(1)
    )[0]
    return row?.kind ?? null
  }

  async function getUserDisplayName(userId: string): Promise<string> {
    const row = (await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1))[0]
    return row?.name ?? userId
  }

  async function buildTemporaryAgentTaskNotice(params: {
    workflowInstanceId: string
    stepId: string
    taskGroupId: string
    temporaryAgentId: string
    temporaryAgentName: string
  }): Promise<string> {
    const group = await dependencies.group.getGroup(params.taskGroupId)
    const taskGroupName = group?.name ?? params.taskGroupId
    const visibleContent = [
      `工作流 ${params.workflowInstanceId} 已唤起临时成员「${params.temporaryAgentName}」处理节点 ${params.stepId}。`,
      `请进入临时 agent 小群「${taskGroupName}」继续沟通。`,
      `任务小群 ID：${params.taskGroupId}`,
    ].join('\n')
    return dependencies.temporaryTaskNotice.appendTemporaryTaskNoticeMeta(visibleContent, {
      workflowInstanceId: params.workflowInstanceId,
      stepId: params.stepId,
      taskGroupId: params.taskGroupId,
      temporaryAgentId: params.temporaryAgentId,
      taskGroupName,
      temporaryAgentName: params.temporaryAgentName,
    })
  }

  async function resolveLeadingMentionedGroupMemberId(content: string, groupId: string): Promise<string | null> {
    const token = GROUP_MENTION_RE.exec(content)?.[1]?.trim()
    if (!token) return null

    const candidates = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .innerJoin(groupMembers, eq(groupMembers.user_id, users.id))
      .where(and(
        eq(groupMembers.group_id, groupId),
        isNull(users.deleted_at),
        or(eq(users.id, token), eq(users.name, token)),
      ))

    const idMatch = candidates.find(user => user.id === token)
    if (idMatch) return idMatch.id

    const nameMatches = candidates.filter(user => user.name === token)
    return nameMatches.length === 1 ? nameMatches[0].id : null
  }

  /**
   * 解析 WFE 群消息中的 owner。
   *
   * 普通成员仍要求已在群内；runtime=wfe 的发送者可通过节点真实 owner 的 userId 或显示名
   * 指向未加入父群的临时 Agent。
   */
  async function resolveWfeMentionedOwner(
    content: string,
    groupId: string,
    fromId: string,
    workflowContext: ParsedWfeMessageContext,
  ): Promise<{ ownerId: string; wfeContext?: WfeStepTeamchatContext } | null> {
    const sender = (await db
      .select({ runtime: users.runtime })
      .from(users)
      .where(and(eq(users.id, fromId), isNull(users.deleted_at)))
      .limit(1))[0]
    if (sender?.runtime !== 'wfe') {
      const memberId = await resolveLeadingMentionedGroupMemberId(content, groupId)
      return memberId ? { ownerId: memberId } : null
    }

    const token = GROUP_MENTION_RE.exec(content)?.[1]?.trim()
    if (!token) return null

    const wfeContext = await dependencies.wfeWorkflowInfo.fetchWfeStepTeamchatContext({
      workflowInstanceId: workflowContext.workflowInstanceId,
      stepId: workflowContext.stepId,
    })
    if (!wfeContext) return null
    const ownerId = wfeContext.ownerId?.trim()
    if (!ownerId) return null

    const owner = (await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.id, ownerId), isNull(users.deleted_at)))
      .limit(1))[0]
    if (!owner || (token !== owner.id && token !== owner.name)) return null
    return { ownerId, wfeContext }
  }

  // ── 内部：构造 WS payload（纯函数，无副作用） ────────────────────────────────

  async function buildPayload(params: {
    msgId: string
    kind: 'direct' | 'group'
    fromId: string
    to: string
    trimmed: string
    ts: number
    attachments?: MessageAttachmentView[]
  }): Promise<MessageWsPayload> {
    const { msgId, kind, fromId, to, trimmed, ts, attachments = [] } = params

    const fromUser = (
      await db.select({ name: users.name }).from(users).where(eq(users.id, fromId))
    )[0]
    const fromName = fromUser?.name ?? fromId

    let groupName: string | undefined
    if (kind === 'group') {
      const grp = (
        await db.select({ name: groups.name }).from(groups).where(eq(groups.id, to))
      )[0]
      groupName = grp?.name ?? to
    }

    return {
      type: 'message',
      id: msgId,
      kind,
      from: fromId,
      fromName,
      to,
      content: trimmed,
      ts,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(groupName ? { groupName } : {}),
    }
  }

  // ── 内部：WS 投递（direct 推给接收方，group 广播排除发送者） ─────────────────

  async function pushWs(params: {
    kind: 'direct' | 'group'
    fromId: string
    to: string
    payload: MessageWsPayload
  }): Promise<void> {
    const { kind, fromId, to, payload } = params

    if (kind === 'direct') {
      const content = await dependencies.teamchatMessageContext.buildViewerMessageContent({
        kind,
        fromId,
        toId: to,
        content: payload.content,
        viewerId: to,
      })
      send(to, { ...payload, content })
    } else {
      const members = (
        await db
          .select({ user_id: groupMembers.user_id })
          .from(groupMembers)
          .where(eq(groupMembers.group_id, to))
      )
        .map(r => r.user_id)
        .filter(id => id !== fromId) // 排除发送者自己，防止回声

      const precedingSenderId = await dependencies.teamchatMessageContext.getPrecedingMessageSender({
        kind,
        fromId,
        toId: to,
        content: payload.content,
      })
      if (!precedingSenderId || !members.includes(precedingSenderId)) {
        broadcast(members, payload)
        return
      }

      const content = await dependencies.teamchatMessageContext.buildViewerMessageContent({
        kind,
        fromId,
        toId: to,
        content: payload.content,
        viewerId: precedingSenderId,
      })
      send(precedingSenderId, { ...payload, content })
      broadcast(members.filter(id => id !== precedingSenderId), payload)
    }
  }

  // ── 内部：触发摘要计算（通知 trigger，与 WS 推送无关） ───────────────────────

  /** 通知摘要服务处理新写入的会话消息。 */
  async function triggerSummary(params: {
    kind: 'direct' | 'group'
    fromId: string
    to: string
  }): Promise<void> {
    const { kind, fromId, to } = params

    if (kind === 'direct') {
      onMessageSaved([...new Set([fromId, to])])
    } else {
      const memberIds = (
        await db
          .select({ user_id: groupMembers.user_id })
          .from(groupMembers)
          .where(eq(groupMembers.group_id, to))
      ).map(row => row.user_id)
      onMessageSaved(memberIds)
    }
  }

  return { sendMessage }
}

/** 消息服务类型。 */
export type MessageService = ReturnType<typeof createMessageService>
