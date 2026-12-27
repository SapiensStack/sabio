/** 广播消息结构化元数据的解析服务。 */
import { findSabioMeta } from '@sanguinius/sabio-client-sdk'

/** 提取 sabio://broadcast/v1 元数据中的广播 ID。 */
export function extractBroadcastId(content: string): string | null {
  const meta = findSabioMeta(content, 'broadcast', 1)
  const broadcastId = meta?.fields.broadcastId?.trim()
  return broadcastId || null
}
