/** 消息保留策略：按创建时间分批清理过期消息及其关联数据。 */
import { asc, inArray, lt } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { broadcastRecipients, messageAttachments, messageMentions, messages } from '../db/schema.js'
import type { UploadService } from './upload.js'

const DAY_MS = 24 * 60 * 60 * 1000

export interface MessageRetentionConfig {
  enabled: boolean
  retentionDays: number
  dailyAt: string
  batchSize: number
}

export interface MessageRetentionDependencies {
  database: Db
  upload: Pick<UploadService, 'safeUnlink'>
}

export interface MessageRetentionResult {
  cutoff: number
  deletedMessages: number
  deletedAttachmentFiles: number
  batches: number
}

/** 根据固定天数计算清理截止时间，便于任务全程使用同一边界。 */
export function calculateMessageRetentionCutoff(now: number, retentionDays: number): number {
  return now - retentionDays * DAY_MS
}

/**
 * 删除截止时间之前的消息。
 *
 * 每批先收集附件路径，再在事务内清理软关联、mention 和主消息；事务提交后删除附件文件，
 * 避免数据库回滚时文件已经不可恢复。
 */
export function createMessageRetentionService(dependencies: MessageRetentionDependencies) {
  /** 从环境变量读取消息保留配置，并拒绝无效配置以避免误删。 */
  function resolveConfig(env: NodeJS.ProcessEnv = process.env): MessageRetentionConfig {
    const enabled = env.SABIO_MESSAGE_RETENTION_ENABLED !== 'false'
    const retentionDays = parsePositiveInteger(env.SABIO_MESSAGE_RETENTION_DAYS ?? '30', 'SABIO_MESSAGE_RETENTION_DAYS')
    const batchSize = parsePositiveInteger(env.SABIO_MESSAGE_RETENTION_BATCH_SIZE ?? '1000', 'SABIO_MESSAGE_RETENTION_BATCH_SIZE')
    const dailyAt = env.SABIO_MESSAGE_RETENTION_DAILY_AT ?? '03:30'
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyAt)) {
      throw new Error(`invalid SABIO_MESSAGE_RETENTION_DAILY_AT: ${dailyAt} (expected HH:MM)`)
    }
    return { enabled, retentionDays, dailyAt, batchSize }
  }

  /** 按固定截止时间分批删除过期消息及其关联数据。 */
  async function pruneExpiredMessages(
    options: { retentionDays: number; batchSize: number; now?: number },
  ): Promise<MessageRetentionResult> {
    const cutoff = calculateMessageRetentionCutoff(options.now ?? Date.now(), options.retentionDays)
    let deletedMessages = 0
    let deletedAttachmentFiles = 0
    let batches = 0

    while (true) {
      const expiredRows = await dependencies.database
        .select({ id: messages.id })
        .from(messages)
        .where(lt(messages.created_at, cutoff))
        .orderBy(asc(messages.created_at), asc(messages.id))
        .limit(options.batchSize)

      if (expiredRows.length === 0) break

      const messageIds = expiredRows.map(row => row.id)
      const batchResult = await dependencies.database.transaction(async transaction => {
        const attachments = await transaction
          .select({ storagePath: messageAttachments.storage_path })
          .from(messageAttachments)
          .where(inArray(messageAttachments.message_id, messageIds))
        // broadcast_recipients 使用软关联，主消息删除前显式置空，避免残留失效消息 ID。
        await transaction.update(broadcastRecipients)
          .set({ msg_id: null })
          .where(inArray(broadcastRecipients.msg_id, messageIds))
        await transaction.update(broadcastRecipients)
          .set({ reply_msg_id: null })
          .where(inArray(broadcastRecipients.reply_msg_id, messageIds))
        // message_mentions 当前没有外键级联，必须先于 messages 显式删除。
        await transaction.delete(messageMentions).where(inArray(messageMentions.message_id, messageIds))
        const deleteResult = await transaction.delete(messages).where(inArray(messages.id, messageIds))
        return { deletedMessages: deleteResult[0].affectedRows, attachments }
      })

      for (const attachment of batchResult.attachments) {
        dependencies.upload.safeUnlink(attachment.storagePath)
      }

      deletedMessages += batchResult.deletedMessages
      deletedAttachmentFiles += batchResult.attachments.length
      batches += 1

      // 查询批次未满代表截止时间前的数据已经取完，无需再发起一次空查询。
      if (expiredRows.length < options.batchSize) break
    }

    return { cutoff, deletedMessages, deletedAttachmentFiles, batches }
  }

  return { resolveConfig, pruneExpiredMessages }
}

/** 消息保留服务公开 API。 */
export type MessageRetentionService = ReturnType<typeof createMessageRetentionService>

/** 解析必须大于零的整数配置。 */
function parsePositiveInteger(rawValue: string, key: string): number {
  const value = Number(rawValue)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`invalid ${key}: ${rawValue} (expected positive integer)`)
  }
  return value
}
