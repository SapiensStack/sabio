/**
 * IdentityMapper — 渠道身份双向反查
 *
 * 基于 channel_bindings 表做 sabio id ↔ 渠道 external_id 的双向映射。
 * 不做内存缓存，直接走 DB 索引（channel_bindings 已建 idx_channel_bindings_reverse）。
 *
 * 「收」方向：渠道 external_id → sabio userId / groupId
 *   WHERE channel=? AND owner_type=? AND external_id IN (...)
 *
 * 「发」方向：sabio userId / groupId → 渠道 external_id
 *   WHERE owner_type=? AND owner_id IN (...) AND channel=?
 *
 * 所有方法均提供批量版本（返回 Map），单条版本内部复用批量实现。
 */

import {
  listAgentExternalBindings,
  listBotUnionAgentBindings,
  listExternalAgentBindings,
  listExternalGroupBindings,
  listExternalPersonBindings,
  listGroupExternalBindings,
  listPersonExternalBindings,
} from '../../db/repository.js'
import type { Channel } from './types.js'

export class IdentityMapper {
  constructor(private readonly channel: Channel) {}

  // ── 「收」方向：external_id → sabio owner_id ──────────────────────────────

  /**
   * 批量：飞书 unionId[] → Map<unionId, sabioUserId>
   * 未命中的 key 不出现在 Map 中
   */
  async batchExternalToPersonId(externalIds: string[]): Promise<Map<string, string>> {
    if (externalIds.length === 0) return new Map()
    const rows = await listExternalPersonBindings(this.channel, externalIds)
    return new Map(rows.map(r => [r.external_id, r.owner_id]))
  }

  /**
   * 单条：飞书 unionId → sabio userId
   * 查不到时返回 null
   */
  async externalToPersonId(externalId: string): Promise<string | null> {
    const m = await this.batchExternalToPersonId([externalId])
    return m.get(externalId) ?? null
  }

  /**
   * 批量：飞书 chatId[] → Map<chatId, sabioGroupId>
   * 未命中的 key 不出现在 Map 中
   */
  async batchExternalToGroupId(externalIds: string[]): Promise<Map<string, string>> {
    if (externalIds.length === 0) return new Map()
    const rows = await listExternalGroupBindings(this.channel, externalIds)
    return new Map(rows.map(r => [r.external_id, r.owner_id]))
  }

  /**
   * 单条：飞书 chatId → sabio groupId
   * 查不到时返回 null
   */
  async externalToGroupId(externalId: string): Promise<string | null> {
    const m = await this.batchExternalToGroupId([externalId])
    return m.get(externalId) ?? null
  }

  // ── 「发」方向：sabio owner_id → external_id ──────────────────────────────

  /**
   * 批量：sabio userId[] → Map<sabioUserId, unionId>
   * 未命中的 key 不出现在 Map 中
   */
  async batchPersonIdToExternal(sabioUserIds: string[]): Promise<Map<string, string>> {
    if (sabioUserIds.length === 0) return new Map()
    const rows = await listPersonExternalBindings(this.channel, sabioUserIds)
    return new Map(rows.map(r => [r.owner_id, r.external_id]))
  }

  /**
   * 单条：sabio userId → 飞书 unionId
   * 查不到时返回 null
   */
  async personIdToExternal(sabioUserId: string): Promise<string | null> {
    const m = await this.batchPersonIdToExternal([sabioUserId])
    return m.get(sabioUserId) ?? null
  }

  /**
   * 批量：sabio groupId[] → Map<sabioGroupId, chatId>
   * 未命中的 key 不出现在 Map 中
   */
  async batchGroupIdToExternal(sabioGroupIds: string[]): Promise<Map<string, string>> {
    if (sabioGroupIds.length === 0) return new Map()
    const rows = await listGroupExternalBindings(this.channel, sabioGroupIds)
    return new Map(rows.map(r => [r.owner_id, r.external_id]))
  }

  /**
   * 单条：sabio groupId → 飞书 chatId
   * 查不到时返回 null
   */
  async groupIdToExternal(sabioGroupId: string): Promise<string | null> {
    const m = await this.batchGroupIdToExternal([sabioGroupId])
    return m.get(sabioGroupId) ?? null
  }

  /**
   * 批量：sabio agentId[] → Map<sabioAgentId, { appId, config }>
   * 未命中的 key 不出现在 Map 中
   */
  async batchAgentIdToExternal(sabioAgentIds: string[]): Promise<Map<string, {
    appId: string
    config: Record<string, unknown> | null
  }>> {
    if (sabioAgentIds.length === 0) return new Map()
    const rows = await listAgentExternalBindings(this.channel, sabioAgentIds)
    return new Map(rows.map(r => [r.owner_id, { appId: r.external_id, config: r.config ?? null }]))
  }

  /**
   * 单条：sabio agentId → 飞书 appId（及附属 config）
   * 查不到时返回 null
   */
  async agentIdToExternal(sabioAgentId: string): Promise<{
    appId: string
    config: Record<string, unknown> | null
  } | null> {
    const m = await this.batchAgentIdToExternal([sabioAgentId])
    return m.get(sabioAgentId) ?? null
  }

  /**
   * 批量：飞书 appId[] → Map<appId, sabioAgentId>
   * 未命中的 key 不出现在 Map 中
   */
  async batchExternalToAgentId(appIds: string[]): Promise<Map<string, string>> {
    if (appIds.length === 0) return new Map()
    const rows = await listExternalAgentBindings(this.channel, appIds)
    return new Map(rows.map(r => [r.external_id, r.owner_id]))
  }

  /**
   * 单条：飞书 appId → sabio agentId
   * 查不到时返回 null
   */
  async externalToAgentId(appId: string): Promise<string | null> {
    const m = await this.batchExternalToAgentId([appId])
    return m.get(appId) ?? null
  }

  /**
   * 批量：飞书 bot unionId[] → Map<unionId, sabioAgentId>
   *
   * bot unionId 跨接收应用保持稳定，专门用于群消息里的 bot mention 反查；
   * appId 仍保存在 external_id 中，用于机器人连接和发送。
   */
  async batchBotUnionIdToAgentId(botUnionIds: string[]): Promise<Map<string, string>> {
    if (botUnionIds.length === 0) return new Map()
    const rows = await listBotUnionAgentBindings(this.channel, botUnionIds)
    return new Map(rows.flatMap(row => (
      row.bot_union_id ? [[row.bot_union_id, row.owner_id] as const] : []
    )))
  }
}
