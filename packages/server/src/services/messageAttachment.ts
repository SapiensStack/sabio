/** 消息附件上传记录的校验、绑定与查询。 */
import { createHash, randomUUID } from 'crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { join } from 'path'
import { mkdir, readFile, writeFile } from 'fs/promises'
import type { Db } from '../db/index.js'
import { messageAttachments } from '../db/schema.js'
import { getPublicBaseUrl } from '../utils/publicBaseUrl.js'
import { MAX_MESSAGE_ATTACHMENT_BYTES } from './messageAttachmentFile.js'
import type { UploadService } from './upload.js'

/** 消息附件服务依赖。 */
export interface MessageAttachmentServiceDependencies {
  database: Db
  upload: Pick<UploadService, 'getAttachmentsDir' | 'safeUnlink'>
  messageAttachmentFile: Pick<typeof import('./messageAttachmentFile.js'), 'normalizeMessageAttachmentFile'>
}

export { MAX_MESSAGE_ATTACHMENT_BYTES } from './messageAttachmentFile.js'

export interface MessageAttachmentView {
  id: string
  sourceRef: string
  url: string
  name: string
  kind: 'image' | 'file'
  mimeType: string
  size: number
}

const MAX_MESSAGE_ATTACHMENTS = 20

export function createMessageAttachmentService(dependencies: MessageAttachmentServiceDependencies) {
  const db = dependencies.database
  /** 根据会话信息生成与聊天上传接口一致的附件目录。 */
  function getMessageAttachmentSessionSubdir(kind: 'direct' | 'group', from: string, to: string): string {
    const raw = kind === 'group'
      ? `group:${to}`
      : `direct:${[from, to].sort().join(':')}`
    return createHash('sha1').update(raw).digest('hex').slice(0, 16)
  }

  /** 将外部渠道下载得到的二进制资源写入 Sabio 附件目录，并创建待绑定记录。 */
  async function storeInboundMessageAttachment(params: {
    channel: string
    channelMessageId: string
    resourceKey: string
    uploaderId: string
    kind: 'direct' | 'group'
    to: string
    fileName: string
    fileKind: 'image' | 'file'
    mimeType: string
    content: Buffer
  }): Promise<MessageAttachmentView> {
    // 外部渠道资源先在内存中完成大小校验，保持与聊天上传接口相同的单文件限制。
    if (params.content.length === 0) throw new Error('Empty files are not allowed')
    if (params.content.length > MAX_MESSAGE_ATTACHMENT_BYTES) {
      throw new Error(`Attachment exceeds ${MAX_MESSAGE_ATTACHMENT_BYTES} byte limit`)
    }

    // 渠道消息可能因事件重试或多个 Bot 同时消费而重复到达；确定性 ID 用于复用同一附件记录。
    const attachmentId = `channel_${createHash('sha256')
      .update(`${params.channel}:${params.channelMessageId}:${params.resourceKey}`)
      .digest('hex')
      .slice(0, 56)}`
    const existing = (await db.select().from(messageAttachments).where(eq(messageAttachments.id, attachmentId)).limit(1))[0]
    // 已处理过的资源直接返回云端映射，避免重复落盘和创建待绑定记录。
    if (existing) {
      return {
        id: existing.id,
        sourceRef: existing.source_ref,
        url: existing.storage_url,
        name: existing.file_name,
        kind: existing.file_kind,
        mimeType: existing.mime_type,
        size: existing.size,
      }
    }

    // 仅保留安全的展示文件名；存储扩展名优先使用可信原扩展名，否则根据 MIME 推断并兜底为 .bin。
    const normalizedFile = dependencies.messageAttachmentFile.normalizeMessageAttachmentFile(params.fileName, params.mimeType)
    const subdir = getMessageAttachmentSessionSubdir(params.kind, params.uploaderId, params.to)
    const storageName = `${randomUUID()}${normalizedFile.extension}`
    const attachmentsDir = await dependencies.upload.getAttachmentsDir()
    const storagePath = join(attachmentsDir, subdir, storageName)
    const url = `${getPublicBaseUrl()}/uploads/attachments/${subdir}/${storageName}`

    await mkdir(join(attachmentsDir, subdir), { recursive: true })
    try {
      // 文件成功落盘后创建待绑定记录，后续由 sendMessage 校验会话归属并绑定最终消息 ID。
      await writeFile(storagePath, params.content)
      await db.insert(messageAttachments).values({
        id: attachmentId,
        uploader_id: params.uploaderId,
        conversation_kind: params.kind,
        conversation_to: params.to,
        source_ref: url,
        storage_url: url,
        storage_path: storagePath,
        file_name: normalizedFile.displayName,
        file_kind: params.fileKind,
        mime_type: normalizedFile.mimeType,
        size: params.content.length,
      })
    } catch (error) {
      // 任一步骤失败都清理本次生成的文件，避免数据库插入失败后遗留孤儿文件。
      dependencies.upload.safeUnlink(storagePath)
      const racedExisting = (await db.select().from(messageAttachments).where(eq(messageAttachments.id, attachmentId)).limit(1))[0]
      // 并发消费者可能已率先插入相同确定性 ID；此时复用胜出记录，而不是将唯一键冲突上抛。
      if (racedExisting) {
        return {
          id: racedExisting.id,
          sourceRef: racedExisting.source_ref,
          url: racedExisting.storage_url,
          name: racedExisting.file_name,
          kind: racedExisting.file_kind,
          mimeType: racedExisting.mime_type,
          size: racedExisting.size,
        }
      }
      throw error
    }

    return {
      id: attachmentId,
      sourceRef: url,
      url,
      name: normalizedFile.displayName,
      kind: params.fileKind,
      mimeType: normalizedFile.mimeType,
      size: params.content.length,
    }
  }

  /** 读取已校验消息附件的本地存储内容，供外部渠道上传原生资源。 */
  async function readStoredMessageAttachment(attachmentId: string): Promise<Buffer> {
    const attachment = (await db
      .select({ storagePath: messageAttachments.storage_path })
      .from(messageAttachments)
      .where(eq(messageAttachments.id, attachmentId))
      .limit(1))[0]
    if (!attachment) throw new Error(`Message attachment not found: ${attachmentId}`)
    return readFile(attachment.storagePath)
  }

  /** 校验待绑定附件归属和会话，返回可直接用于渠道渲染的映射。 */
  async function resolvePendingMessageAttachments(params: {
    ids?: string[]
    uploaderId: string
    kind: 'direct' | 'group'
    to: string
  }): Promise<MessageAttachmentView[]> {
    const ids = [...new Set(params.ids?.filter(Boolean) ?? [])]
    if (ids.length === 0) return []
    if (ids.length > MAX_MESSAGE_ATTACHMENTS) {
      throw new Error(`A message can contain at most ${MAX_MESSAGE_ATTACHMENTS} attachments`)
    }

    const rows = await db
      .select()
      .from(messageAttachments)
      .where(and(
        inArray(messageAttachments.id, ids),
        eq(messageAttachments.uploader_id, params.uploaderId),
        eq(messageAttachments.conversation_kind, params.kind),
        eq(messageAttachments.conversation_to, params.to),
        isNull(messageAttachments.message_id),
      ))

    if (rows.length !== ids.length) {
      throw new Error('One or more attachments are invalid, already bound, or belong to another conversation')
    }

    const byId = new Map(rows.map(row => [row.id, row]))
    return ids.map(id => {
      const row = byId.get(id)!
      return {
        id: row.id,
        sourceRef: row.source_ref,
        url: row.storage_url,
        name: row.file_name,
        kind: row.file_kind,
        mimeType: row.mime_type,
        size: row.size,
      }
    })
  }

  /** 将已校验的待绑定附件关联到最终消息。 */
  async function bindMessageAttachments(messageId: string, attachmentIds: string[]): Promise<void> {
    if (attachmentIds.length === 0) return
    await db
      .update(messageAttachments)
      .set({ message_id: messageId, bound_at: Date.now() })
      .where(and(inArray(messageAttachments.id, attachmentIds), isNull(messageAttachments.message_id)))
  }

  /** 批量查询消息附件，供历史消息接口组装响应。 */
  async function getMessageAttachmentsByMessageIds(
    messageIds: string[],
  ): Promise<Map<string, MessageAttachmentView[]>> {
    const result = new Map<string, MessageAttachmentView[]>()
    if (messageIds.length === 0) return result

    const rows = await db
      .select()
      .from(messageAttachments)
      .where(inArray(messageAttachments.message_id, messageIds))

    for (const row of rows) {
      if (!row.message_id) continue
      const attachments = result.get(row.message_id) ?? []
      attachments.push({
        id: row.id,
        sourceRef: row.source_ref,
        url: row.storage_url,
        name: row.file_name,
        kind: row.file_kind,
        mimeType: row.mime_type,
        size: row.size,
      })
      result.set(row.message_id, attachments)
    }
    return result
  }

  return {
    MAX_MESSAGE_ATTACHMENT_BYTES,
    getMessageAttachmentSessionSubdir,
    storeInboundMessageAttachment,
    readStoredMessageAttachment,
    resolvePendingMessageAttachments,
    bindMessageAttachments,
    getMessageAttachmentsByMessageIds,
  }
}

/** 消息附件服务类型。 */
export type MessageAttachmentService = ReturnType<typeof createMessageAttachmentService>
