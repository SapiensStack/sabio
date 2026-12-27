/**
 * teamchat_send 前置消息上下文。
 *
 * 关联关系通过 Sabio Meta 保存在 messages.content 中，不新增数据库字段。
 * 当前只关联同一会话内由 teamchat_send 发出的直接前一条消息。
 */
import { and, desc, eq, inArray, or } from 'drizzle-orm'
import {
  appendSabioMeta,
  buildSabioMeta,
  findSabioMeta,
  stripSabioMeta,
} from '@sanguinius/sabio-client-sdk'
import type { Db } from '../db/index.js'
import { messages, users } from '../db/schema.js'

const TEAMCHAT_SEND_META_NAMESPACE = 'teamchat-send'
const TEAMCHAT_CONTEXT_META_NAMESPACE = 'teamchat-context'
const META_VERSION = 1

interface MessageContextInput {
  kind: 'direct' | 'group'
  fromId: string
  toId: string
  content: string
}

interface ViewerMessageInput {
  kind: 'direct' | 'group'
  fromId: string
  toId: string
  content: string
  viewerId: string
}

interface PrecedingMessage {
  id: string
  kind: 'direct' | 'group'
  fromId: string
  fromName: string
  toId: string
  content: string
}

/** TeamChat 消息上下文服务依赖。 */
export interface TeamchatMessageContextServiceDependencies {
  database: Db
}

/** 创建 TeamChat 消息上下文服务。 */
export function createTeamchatMessageContextService(dependencies: TeamchatMessageContextServiceDependencies) {
  const db = dependencies.database

  /** 从当前消息中读取前置消息 ID。 */
  function getPrecedingMessageId(content: string): string | null {
    const meta = findSabioMeta(content, TEAMCHAT_CONTEXT_META_NAMESPACE, META_VERSION)
    return meta?.fields.precedingMessageId || null
  }

  /** 为 teamchat_send 消息追加上下文锚点 Meta。 */
  function appendTeamchatSendContextAnchor(content: string): string {
    return appendSabioMeta(content, buildSabioMeta({
      namespace: TEAMCHAT_SEND_META_NAMESPACE,
      version: META_VERSION,
      fields: { contextAnchor: true },
    }))
  }

  /** 判断消息是否包含服务端生成的 teamchat_send 上下文锚点。 */
  function hasTeamchatSendContextAnchor(content: string): boolean {
    const meta = findSabioMeta(content, TEAMCHAT_SEND_META_NAMESPACE, META_VERSION)
    return meta?.fields.contextAnchor === 'true'
  }

  /** 查询当前消息所在会话中的直接前一条消息。 */
  async function findDirectlyPrecedingMessage(input: MessageContextInput): Promise<PrecedingMessage | null> {
    const sessionCondition = input.kind === 'direct'
      ? or(
        and(eq(messages.from_id, input.fromId), eq(messages.to_id, input.toId)),
        and(eq(messages.from_id, input.toId), eq(messages.to_id, input.fromId)),
      )
      : eq(messages.to_id, input.toId)

    const row = (await db
      .select({
        id: messages.id,
        kind: messages.kind,
        fromId: messages.from_id,
        fromName: users.name,
        toId: messages.to_id,
        content: messages.content,
      })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.from_id))
      .where(and(eq(messages.kind, input.kind), sessionCondition))
      .orderBy(desc(messages.created_at), desc(messages.id))
      .limit(1))[0]

    if (!row) return null
    return {
      ...row,
      fromName: row.fromName ?? row.fromId,
    }
  }

  /** 校验直接前一条消息是否可作为当前消息的上下文锚点。 */
  function isValidPrecedingAnchor(input: MessageContextInput, preceding: PrecedingMessage): boolean {
    if (!hasTeamchatSendContextAnchor(preceding.content)) return false
    if (preceding.fromId === input.fromId) return false

    if (input.kind === 'direct') {
      return preceding.fromId === input.toId && preceding.toId === input.fromId
    }
    return preceding.toId === input.toId
  }

  /**
   * 为当前消息追加前置消息 Meta。
   *
   * 当前消息本身是 teamchat_send 锚点时不追加，避免连续主动发送时互相引用。
   */
  async function appendPrecedingMessageMeta(input: MessageContextInput): Promise<string> {
    if (hasTeamchatSendContextAnchor(input.content)) return input.content
    if (findSabioMeta(input.content, TEAMCHAT_CONTEXT_META_NAMESPACE, META_VERSION)) return input.content

    const preceding = await findDirectlyPrecedingMessage(input)
    if (!preceding || !isValidPrecedingAnchor(input, preceding)) return input.content

    return appendSabioMeta(input.content, buildSabioMeta({
      namespace: TEAMCHAT_CONTEXT_META_NAMESPACE,
      version: META_VERSION,
      fields: { precedingMessageId: preceding.id },
    }))
  }

  /** 校验 Meta 指向的消息是否确实属于当前会话。 */
  function isValidResolvedPreceding(
    input: Omit<ViewerMessageInput, 'viewerId'>,
    row: PrecedingMessage,
  ): boolean {
    if (!hasTeamchatSendContextAnchor(row.content)) return false
    if (row.kind !== input.kind || row.fromId === input.fromId) return false
    if (input.kind === 'direct') {
      return row.fromId === input.toId && row.toId === input.fromId
    } else if (row.toId !== input.toId) {
      return false
    }
    return true
  }

  /** 将数据库查询结果转换为稳定的前置消息结构。 */
  function normalizePrecedingMessage(row: {
    id: string
    kind: 'direct' | 'group'
    fromId: string
    fromName: string | null
    toId: string
    content: string
  }): PrecedingMessage {
    return {
      ...row,
      fromName: row.fromName ?? row.fromId,
    }
  }

  /** 根据当前消息 Meta 查询并校验前置消息。 */
  async function resolvePrecedingMessage(input: Omit<ViewerMessageInput, 'viewerId'>): Promise<PrecedingMessage | null> {
    const precedingMessageId = getPrecedingMessageId(input.content)
    if (!precedingMessageId) return null

    const row = (await db
      .select({
        id: messages.id,
        kind: messages.kind,
        fromId: messages.from_id,
        fromName: users.name,
        toId: messages.to_id,
        content: messages.content,
      })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.from_id))
      .where(eq(messages.id, precedingMessageId))
      .limit(1))[0]

    if (!row) return null
    const preceding = normalizePrecedingMessage(row)
    if (!isValidResolvedPreceding(input, preceding)) return null

    return preceding
  }

  /** 生成供前置消息发送者查看或供其 Runtime 消费的增强正文。 */
  function formatViewerContent(currentContent: string, preceding: PrecedingMessage): string {
    const precedingContent = stripSabioMeta(preceding.content)
    return [
      '<teamchat_preceding_message>',
      '这是你此前通过 teamchat_send 发送的消息：',
      '',
      precedingContent,
      '</teamchat_preceding_message>',
      '',
      currentContent,
    ].join('\n')
  }

  /**
   * 按查看者身份生成消息正文。
   *
   * 只有前置消息发送者会获得增强正文，其他接收者继续看到原始 content。
   */
  async function buildViewerMessageContent(input: ViewerMessageInput): Promise<string> {
    const preceding = await resolvePrecedingMessage(input)
    if (!preceding || preceding.fromId !== input.viewerId) return input.content
    return formatViewerContent(input.content, preceding)
  }

  /**
   * 批量生成历史消息正文。
   *
   * 所有前置消息 ID 一次性查询，避免历史列表逐条解析时产生 N+1 查询。
   */
  async function buildViewerMessageContents(inputs: ViewerMessageInput[]): Promise<string[]> {
    if (inputs.length === 0) return []

    const precedingIds = inputs.map(input => getPrecedingMessageId(input.content))
    const uniqueIds = [...new Set(precedingIds.filter((id): id is string => Boolean(id)))]
    if (uniqueIds.length === 0) return inputs.map(input => input.content)

    const rows = await db
      .select({
        id: messages.id,
        kind: messages.kind,
        fromId: messages.from_id,
        fromName: users.name,
        toId: messages.to_id,
        content: messages.content,
      })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.from_id))
      .where(inArray(messages.id, uniqueIds))

    const precedingById = new Map(
      rows.map(row => [row.id, normalizePrecedingMessage(row)]),
    )

    return inputs.map((input, index) => {
      const precedingId = precedingIds[index]
      const preceding = precedingId ? precedingById.get(precedingId) : undefined
      if (!preceding || preceding.fromId !== input.viewerId) return input.content
      if (!isValidResolvedPreceding(input, preceding)) return input.content
      return formatViewerContent(input.content, preceding)
    })
  }

  /** 返回当前消息所引用的前置消息发送者，用于群聊按接收者拆分广播。 */
  async function getPrecedingMessageSender(input: Omit<ViewerMessageInput, 'viewerId'>): Promise<string | null> {
    return (await resolvePrecedingMessage(input))?.fromId ?? null
  }

  return {
    appendTeamchatSendContextAnchor,
    appendPrecedingMessageMeta,
    buildViewerMessageContent,
    buildViewerMessageContents,
    getPrecedingMessageSender,
  }
}

/** TeamChat 消息上下文服务公开 API。 */
export type TeamchatMessageContextService = ReturnType<typeof createTeamchatMessageContextService>
