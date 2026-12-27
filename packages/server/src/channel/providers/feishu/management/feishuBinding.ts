/**
 * 飞书 Agent 渠道绑定服务。
 *
 * 统一承载手动绑定和扫码注册完成后的凭据校验、落库与长连接重载，
 * 避免两条入口产生不同的绑定行为。
 */
import { Client as FeishuClient } from '@larksuiteoapi/node-sdk'
import { nanoid } from 'nanoid'
import { feishuAdapter } from '../feishuChannelAdapter.js'
import {
  findAgentFeishuBinding,
  findUserKindById,
  hasAgentLease,
  insertAgentFeishuBinding,
  listAgentFeishuAppBindingOwners,
  updateAgentFeishuBinding,
} from '../../../../db/repository.js'

/** 可由 HTTP 路由直接映射的飞书绑定业务错误。 */
export class FeishuBindingError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errorCode: string,
  ) {
    super(message)
    this.name = 'FeishuBindingError'
  }
}

/** 飞书绑定成功后的公开结果，不包含 App Secret。 */
export interface FeishuBindingResult {
  appId: string
  botName?: string
}

/** 校验并保存某个普通 Agent 的飞书应用凭据。 */
export async function bindFeishuAgent(
  agentId: string,
  appId: string,
  appSecret: string,
): Promise<FeishuBindingResult> {
  const normalizedAppId = appId.trim()
  const normalizedAppSecret = appSecret.trim()
  if (!normalizedAppId || !normalizedAppSecret) {
    throw new FeishuBindingError('appId and appSecret required', 400, 'FEISHU_CREDENTIALS_REQUIRED')
  }

  const user = await findUserKindById(agentId)
  if (!user) throw new FeishuBindingError('User not found', 404, 'USER_NOT_FOUND')
  if (user.kind !== 'agent') {
    throw new FeishuBindingError('Only agent users have channel bindings', 400, 'CHANNEL_BINDING_AGENT_ONLY')
  }

  if (await hasAgentLease(agentId)) {
    throw new FeishuBindingError(
      'Temporary agents cannot bind an independent Feishu bot; configure temporary_agent.feishu system config instead.',
      400,
      'TEMPORARY_AGENT_FEISHU_BINDING_FORBIDDEN',
    )
  }

  const conflict = (await listAgentFeishuAppBindingOwners(normalizedAppId))
    .find(row => row.owner_id !== agentId)
  if (conflict) {
    throw new FeishuBindingError(
      'This appId is already bound to another agent',
      409,
      'FEISHU_APP_ALREADY_BOUND',
    )
  }

  let botName: string | undefined
  try {
    const client = new FeishuClient({ appId: normalizedAppId, appSecret: normalizedAppSecret })
    const response = await client.request({
      url: '/open-apis/bot/v3/info',
      method: 'GET',
    }) as { code: number; msg?: string; bot?: { app_name?: string } }
    if (response.code === 0) botName = response.bot?.app_name
    else console.warn('[feishuBinding] feishu bot info returned a non-zero code', {
      agentId,
      appId: normalizedAppId,
      code: response.code,
      message: response.msg,
    })
  } catch (error) {
    console.warn('[feishuBinding] failed to verify feishu bot credentials', {
      agentId,
      appId: normalizedAppId,
      error,
    })
  }

  const existing = await findAgentFeishuBinding(agentId)

  const now = Date.now()
  const config = {
    appId: normalizedAppId,
    appSecret: normalizedAppSecret,
    ...(botName ? { name: botName } : {}),
  }
  if (existing) {
    await updateAgentFeishuBinding(existing.id, {
      externalId: normalizedAppId,
      // 同一应用更新凭据时保留已验证身份；更换应用必须立即清空旧身份。
      botUnionId: existing.external_id === normalizedAppId ? existing.bot_union_id : null,
      config,
      updatedAt: now,
    })
  } else {
    await insertAgentFeishuBinding({
      id: `cb_${nanoid(16)}`,
      agentId,
      appId: normalizedAppId,
      config,
      createdAt: now,
      updatedAt: now,
    })
  }

  try {
    feishuAdapter.botManager.unregister(agentId)
    await feishuAdapter.registerBot(agentId, normalizedAppId, normalizedAppSecret)
  } catch (error) {
    console.warn('[feishuBinding] failed to reload feishu bot after binding update', {
      agentId,
      appId: normalizedAppId,
      error,
    })
  }

  return {
    appId: normalizedAppId,
    ...(botName ? { botName } : {}),
  }
}
