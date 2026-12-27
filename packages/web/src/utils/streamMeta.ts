import { findSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { StreamEventTypeEnum } from '@/types'

export interface StreamMarker {
  run_id: string
  event_type: StreamEventTypeEnum
  data: Record<string, unknown>
}

/** 解析 stream 协议字段，并将布尔值和 usage JSON 恢复为展示层类型。 */
export function parseStreamMarker(content: string): StreamMarker | null {
  const meta = findSabioMeta(content, 'stream', 1)
  if (!meta) return null

  const { event, runId, ...fields } = meta.fields
  if (!event || !runId) return null

  const data = Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    if (value === 'true') return [key, true]
    if (value === 'false') return [key, false]
    if (key !== 'usage') return [key, value]

    try {
      return [key, JSON.parse(value) as unknown]
    } catch {
      return [key, value]
    }
  }))

  return {
    run_id: runId,
    event_type: event as StreamEventTypeEnum,
    data,
  }
}

/** 仅在 usage 同时提供已用 token 和窗口上限时返回整数占用百分比。 */
export function getContextWindowUsagePercent(usage: unknown): number | null {
  const usageRecord = parseUsageRecord(usage)
  if (!usageRecord) return null

  const usedTokens = Number(usageRecord.contextWindowUsedTokens)
  const maxTokens = Number(usageRecord.contextWindowMaxTokens)
  if (!Number.isFinite(usedTokens) || usedTokens < 0 || !Number.isFinite(maxTokens) || maxTokens <= 0) return null

  return Math.round(Math.min(100, Math.max(0, usedTokens / maxTokens * 100)))
}

/** usage 有合法已用 token 时返回整数值，供缺少窗口上限的运行时展示。 */
export function getContextWindowUsedTokens(usage: unknown): number | null {
  const usageRecord = parseUsageRecord(usage)
  if (!usageRecord) return null

  const usedTokens = Number(usageRecord.contextWindowUsedTokens)
  if (!Number.isFinite(usedTokens) || usedTokens < 0) return null
  return Math.round(usedTokens)
}

/** 兼容 stream meta 中的 usage JSON 字符串及已解析对象。 */
function parseUsageRecord(usage: unknown): Record<string, unknown> | null {
  let parsedUsage = usage
  if (typeof parsedUsage === 'string') {
    try {
      parsedUsage = JSON.parse(parsedUsage) as unknown
    } catch {
      return null
    }
  }
  if (!parsedUsage || typeof parsedUsage !== 'object' || Array.isArray(parsedUsage)) return null
  return parsedUsage as Record<string, unknown>
}
