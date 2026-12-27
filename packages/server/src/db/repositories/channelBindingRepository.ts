/**
 * channel_bindings 数据访问层。
 */

import { and, eq, inArray } from 'drizzle-orm'
import db from '../index.js'
import { channelBindings, type ChannelBindingRow } from '../schema.js'

/** 飞书应用绑定冲突检查结果。 */
export interface FeishuAppBindingOwner {
  owner_id: string
}

/** 更新 Agent 飞书绑定所需字段。 */
export interface UpdateAgentFeishuBindingInput {
  externalId: string
  botUnionId: string | null
  config: Record<string, unknown>
  updatedAt: number
}

/** 新增 Agent 飞书绑定所需字段。 */
export interface InsertAgentFeishuBindingInput {
  id: string
  agentId: string
  appId: string
  config: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

/** Bot 身份绑定事务结果。 */
export type BindAgentFeishuBotIdentityResult = 'bound' | 'conflict' | 'binding_changed'

/** 按渠道外部 ID 查询人员绑定。 */
export async function listExternalPersonBindings(channel: string, externalIds: string[]) {
  return db
    .select({ external_id: channelBindings.external_id, owner_id: channelBindings.owner_id })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'person'),
      inArray(channelBindings.external_id, externalIds),
    ))
}

/** 按渠道外部 ID 查询群组绑定。 */
export async function listExternalGroupBindings(channel: string, externalIds: string[]) {
  return db
    .select({ external_id: channelBindings.external_id, owner_id: channelBindings.owner_id })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'group'),
      inArray(channelBindings.external_id, externalIds),
    ))
}

/** 按 Sabio 用户 ID 查询人员渠道绑定。 */
export async function listPersonExternalBindings(channel: string, ownerIds: string[]) {
  return db
    .select({ owner_id: channelBindings.owner_id, external_id: channelBindings.external_id })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'person'),
      inArray(channelBindings.owner_id, ownerIds),
    ))
}

/** 按 Sabio 群组 ID 查询群组渠道绑定。 */
export async function listGroupExternalBindings(channel: string, ownerIds: string[]) {
  return db
    .select({ owner_id: channelBindings.owner_id, external_id: channelBindings.external_id })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'group'),
      inArray(channelBindings.owner_id, ownerIds),
    ))
}

/** 按 Sabio Agent ID 查询渠道应用绑定。 */
export async function listAgentExternalBindings(channel: string, ownerIds: string[]) {
  return db
    .select({
      owner_id: channelBindings.owner_id,
      external_id: channelBindings.external_id,
      config: channelBindings.config,
    })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'agent'),
      inArray(channelBindings.owner_id, ownerIds),
    ))
}

/** 按渠道应用 ID 查询 Agent 绑定。 */
export async function listExternalAgentBindings(channel: string, externalIds: string[]) {
  return db
    .select({ external_id: channelBindings.external_id, owner_id: channelBindings.owner_id })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'agent'),
      inArray(channelBindings.external_id, externalIds),
    ))
}

/** 按 Bot unionId 查询 Agent 绑定。 */
export async function listBotUnionAgentBindings(channel: string, botUnionIds: string[]) {
  return db
    .select({
      bot_union_id: channelBindings.bot_union_id,
      owner_id: channelBindings.owner_id,
    })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, channel),
      eq(channelBindings.owner_type, 'agent'),
      inArray(channelBindings.bot_union_id, botUnionIds),
    ))
}

/** 查询需要建立连接的飞书 Agent 绑定。 */
export async function listFeishuAgentConnectionBindings() {
  return db
    .select({
      owner_id: channelBindings.owner_id,
      external_id: channelBindings.external_id,
      config: channelBindings.config,
    })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.owner_type, 'agent'),
      eq(channelBindings.channel, 'feishu'),
    ))
}

/** 查询飞书群全量成员对应的渠道绑定。 */
export async function listFeishuGroupMemberMentionBindings(memberIds: string[]) {
  return db
    .select({ owner_id: channelBindings.owner_id, external_id: channelBindings.external_id, config: channelBindings.config })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, 'feishu'),
      memberIds.length === 1 ? eq(channelBindings.owner_id, memberIds[0]) : inArray(channelBindings.owner_id, memberIds),
    ))
}

/** 查询飞书消息明确提及成员对应的渠道绑定。 */
export async function listFeishuExplicitMentionBindings(userIds: string[]) {
  return db
    .select({ owner_id: channelBindings.owner_id, external_id: channelBindings.external_id, config: channelBindings.config })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, 'feishu'),
      userIds.length === 1 ? eq(channelBindings.owner_id, userIds[0]) : inArray(channelBindings.owner_id, userIds),
    ))
}

/** 更新飞书群绑定中的群名称。 */
export async function updateFeishuGroupBindingName(groupId: string, name: string): Promise<void> {
  await db.update(channelBindings)
    .set({ config: { name } })
    .where(and(
      eq(channelBindings.owner_type, 'group'),
      eq(channelBindings.owner_id, groupId),
      eq(channelBindings.channel, 'feishu'),
    ))
}

/** 删除指定飞书群绑定。 */
export async function deleteFeishuGroupBinding(groupId: string, chatId: string): Promise<void> {
  await db.delete(channelBindings)
    .where(and(
      eq(channelBindings.owner_type, 'group'),
      eq(channelBindings.owner_id, groupId),
      eq(channelBindings.channel, 'feishu'),
      eq(channelBindings.external_id, chatId),
    ))
}

/** 查询使用指定飞书 appId 的 Agent 绑定。 */
export async function listAgentFeishuAppBindingOwners(appId: string): Promise<FeishuAppBindingOwner[]> {
  return db
    .select({ owner_id: channelBindings.owner_id })
    .from(channelBindings)
    .where(and(
      eq(channelBindings.channel, 'feishu'),
      eq(channelBindings.owner_type, 'agent'),
      eq(channelBindings.external_id, appId),
    ))
}

/** 查询指定 Agent 的飞书渠道绑定。 */
export async function findAgentFeishuBinding(agentId: string): Promise<ChannelBindingRow | undefined> {
  return (await db
    .select()
    .from(channelBindings)
    .where(and(
      eq(channelBindings.owner_type, 'agent'),
      eq(channelBindings.owner_id, agentId),
      eq(channelBindings.channel, 'feishu'),
    ))
    .limit(1))[0]
}

/** 更新指定 Agent 的飞书渠道绑定。 */
export async function updateAgentFeishuBinding(
  bindingId: string,
  input: UpdateAgentFeishuBindingInput,
): Promise<void> {
  await db.update(channelBindings)
    .set({
      external_id: input.externalId,
      bot_union_id: input.botUnionId,
      config: input.config,
      updated_at: input.updatedAt,
    })
    .where(eq(channelBindings.id, bindingId))
}

/** 新增 Agent 的飞书渠道绑定。 */
export async function insertAgentFeishuBinding(input: InsertAgentFeishuBindingInput): Promise<void> {
  await db.insert(channelBindings).values({
    id: input.id,
    owner_type: 'agent',
    owner_id: input.agentId,
    channel: 'feishu',
    external_id: input.appId,
    config: input.config,
    created_at: input.createdAt,
    updated_at: input.updatedAt,
  })
}

/** 更新 Agent 飞书绑定的配置与更新时间。 */
export async function updateAgentFeishuBindingConfig(
  bindingId: string,
  config: Record<string, unknown>,
  updatedAt: number,
): Promise<void> {
  await db.update(channelBindings)
    .set({ config, updated_at: updatedAt })
    .where(eq(channelBindings.id, bindingId))
}

/** 在事务内校验 Bot unionId 唯一性并写入对应 Agent 绑定。 */
export async function bindAgentFeishuBotIdentity(
  agentId: string,
  appId: string,
  unionId: string,
): Promise<BindAgentFeishuBotIdentityResult> {
  return db.transaction(async transaction => {
    const conflict = (await transaction
      .select({ owner_id: channelBindings.owner_id })
      .from(channelBindings)
      .where(and(
        eq(channelBindings.channel, 'feishu'),
        eq(channelBindings.owner_type, 'agent'),
        eq(channelBindings.bot_union_id, unionId),
      ))
      .limit(1))[0]
    if (conflict && conflict.owner_id !== agentId) return 'conflict'

    const updated = await transaction.update(channelBindings)
      .set({ bot_union_id: unionId, updated_at: Date.now() })
      .where(and(
        eq(channelBindings.owner_type, 'agent'),
        eq(channelBindings.owner_id, agentId),
        eq(channelBindings.channel, 'feishu'),
        eq(channelBindings.external_id, appId),
      ))
    return updated[0].affectedRows === 1 ? 'bound' : 'binding_changed'
  })
}
