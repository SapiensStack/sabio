import { createHash } from 'crypto'

/**
 * 外部渠道事件幂等键。
 *
 * channel_msg_id 只描述 Sabio 消息与渠道消息的映射，流式分片允许复用；
 * channel_event_key 描述一次实际入站事件，必须全局唯一。
 */
export function buildChannelEventKey(
  channel: string,
  channelMsgId: string,
  inboundMessageId?: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify([channel, channelMsgId, inboundMessageId ?? null]))
    .digest('hex')
}

/** 判断数据库错误是否为唯一键冲突。 */
export function isDuplicateEntryError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: unknown; errno?: unknown }
  return candidate.code === 'ER_DUP_ENTRY' || candidate.errno === 1062
}
