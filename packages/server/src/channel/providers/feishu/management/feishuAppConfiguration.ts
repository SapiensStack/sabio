/**
 * 飞书应用能力配置与发布服务。
 *
 * 使用应用自身的 tenant_access_token 更新机器人能力，并提交待审核版本。
 */
import { findAgentFeishuBinding, updateAgentFeishuBindingConfig } from '../../../../db/repository.js'
import { getServiceContainer } from '../../../../di/serviceContainer.js'

const FEISHU_APPLICATION_API_BASE = 'https://open.feishu.cn/open-apis/application/v7/applications'
const FEISHU_APPLICATION_REQUEST_TIMEOUT_MS = 10_000
const FEISHU_APPLICATION_CONTACTS_RANGE_PERMISSION_DENIED_CODE = 99991672
const FEISHU_REVIEW_SCOPES = [
  'im:message.group_msg.include_bot:read',
] as const

/** 已绑定飞书应用的内部凭据。 */
export interface FeishuBoundAppCredentials {
  bindingId: string
  appId: string
  appSecret: string
  config: Record<string, unknown>
}

/** 渠道绑定页面展示的飞书后续配置进度。 */
export interface FeishuAppSetupProgress {
  bound: boolean
  appId?: string
  managementPermissionSubmitted: boolean
  groupCollaborationSubmitted: boolean
}

interface FeishuApplicationApiResponse {
  code: number
  msg?: string
}

/** 飞书应用自动配置失败，保留接口错误码供注册流程记录和排障。 */
export class FeishuAppConfigurationError extends Error {
  constructor(
    message: string,
    readonly errorCode: string,
  ) {
    super(message)
    this.name = 'FeishuAppConfigurationError'
  }
}

/** 判断自动配置失败是否由“修改应用信息”权限尚未生效导致。 */
export function isFeishuManagementPermissionPendingError(error: unknown): boolean {
  return error instanceof FeishuAppConfigurationError
    && error.errorCode === String(FEISHU_APPLICATION_CONTACTS_RANGE_PERMISSION_DENIED_CODE)
}

/** 读取 Agent 已绑定飞书应用的凭据；未绑定或密钥缺失时返回 null。 */
export async function getFeishuBoundAppCredentials(agentId: string): Promise<FeishuBoundAppCredentials | null> {
  const binding = await findAgentFeishuBinding(agentId)
  if (!binding) return null

  const config = binding.config ?? {}
  const appSecret = typeof config.appSecret === 'string' ? config.appSecret.trim() : ''
  if (!appSecret) return null
  return {
    bindingId: binding.id,
    appId: binding.external_id,
    appSecret,
    config,
  }
}

/** 返回不含密钥的飞书后续配置进度。 */
export async function getFeishuAppSetupProgress(agentId: string): Promise<FeishuAppSetupProgress> {
  const binding = await getFeishuBoundAppCredentials(agentId)
  if (!binding) {
    return {
      bound: false,
      managementPermissionSubmitted: false,
      groupCollaborationSubmitted: false,
    }
  }
  return {
    bound: true,
    appId: binding.appId,
    managementPermissionSubmitted: typeof binding.config.managementPermissionSubmittedAt === 'number',
    groupCollaborationSubmitted: typeof binding.config.groupCollaborationSubmittedAt === 'number',
  }
}

/** 记录“修改应用信息”权限申请已通过扫码流程提交。 */
export async function markFeishuManagementPermissionSubmitted(agentId: string): Promise<void> {
  const binding = await getFeishuBoundAppCredentials(agentId)
  if (!binding) throw new FeishuAppConfigurationError('Feishu application is not bound', 'FEISHU_APP_NOT_BOUND')
  await updateFeishuSetupProgress(binding, { managementPermissionSubmittedAt: Date.now() })
}

/** 开启机器人互邀进群能力，补充需审核权限和全员可用范围，并提交以机器人为默认能力的审核版本。 */
export async function configureAndPublishFeishuGroupCollaboration(
  agentId: string,
  signal?: AbortSignal,
): Promise<void> {
  const binding = await getFeishuBoundAppCredentials(agentId)
  if (!binding) throw new FeishuAppConfigurationError('Feishu application is not bound', 'FEISHU_APP_NOT_BOUND')
  const feishuTenantToken = getServiceContainer().resolve('feishuTenantToken')
  const tenantAccessToken = await feishuTenantToken.getFeishuTenantAccessToken(binding)

  // 先通过 V7 应用配置接口设置通讯录范围，以此校验“修改应用信息”权限，避免留下部分配置。
  await requestFeishuApplicationApi(
    `${FEISHU_APPLICATION_API_BASE}/${encodeURIComponent(binding.appId)}/config`,
    'PATCH',
    tenantAccessToken,
    {
      contacts: {
        contacts_range_type: 'all',
      },
    },
    signal,
  )

  await requestFeishuApplicationApi(
    `${FEISHU_APPLICATION_API_BASE}/${encodeURIComponent(binding.appId)}/ability`,
    'PATCH',
    tenantAccessToken,
    {
      bot: {
        enable: true,
        allow_invited_to_group_by_other_app_switch_open: true,
      },
    },
    signal,
  )

  // 审核权限必须在能力配置之后添加，否则应用会先进入审核态，导致能力接口返回 210020。
  await requestFeishuApplicationApi(
    `${FEISHU_APPLICATION_API_BASE}/${encodeURIComponent(binding.appId)}/config`,
    'PATCH',
    tenantAccessToken,
    {
      scope: {
        add_scopes: FEISHU_REVIEW_SCOPES.map(scopeName => ({
          scope_name: scopeName,
          token_type: 'tenant',
        })),
      },
    },
    signal,
  )

  await requestFeishuApplicationApi(
    `${FEISHU_APPLICATION_API_BASE}/${encodeURIComponent(binding.appId)}/publish`,
    'POST',
    tenantAccessToken,
    {
      mobile_default_ability: 'bot',
      pc_default_ability: 'bot',
      remark: '启用 Sabio 多 Agent 群聊协作能力',
      changelog: '允许机器人被其他应用邀请进群',
    },
    signal,
  )

  await updateFeishuSetupProgress(binding, {
    managementPermissionSubmittedAt: binding.config.managementPermissionSubmittedAt ?? Date.now(),
    groupCollaborationSubmittedAt: Date.now(),
  })
}

/** 在保留 App Secret 等原配置的前提下更新后续引导进度。 */
async function updateFeishuSetupProgress(
  binding: FeishuBoundAppCredentials,
  patch: Record<string, unknown>,
): Promise<void> {
  await updateAgentFeishuBindingConfig(
    binding.bindingId,
    { ...binding.config, ...patch },
    Date.now(),
  )
}

/** 调用飞书应用管理接口，并统一校验 HTTP 状态与业务错误码。 */
async function requestFeishuApplicationApi(
  url: string,
  method: 'PATCH' | 'POST',
  tenantAccessToken: string,
  body: Record<string, unknown>,
  parentSignal?: AbortSignal,
): Promise<void> {
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, AbortSignal.timeout(FEISHU_APPLICATION_REQUEST_TIMEOUT_MS)])
    : AbortSignal.timeout(FEISHU_APPLICATION_REQUEST_TIMEOUT_MS)
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${tenantAccessToken}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(body),
    signal,
  })
  const result = await response.json() as FeishuApplicationApiResponse
  if (!response.ok || result.code !== 0) {
    // 权限申请提交不等于审核生效，向 onboarding 返回可直接操作的提示。
    if (result.code === FEISHU_APPLICATION_CONTACTS_RANGE_PERMISSION_DENIED_CODE) {
      throw new FeishuAppConfigurationError(
        '飞书“修改应用信息”权限尚未审核通过或尚未生效，请管理员完成审核后重试',
        String(result.code),
      )
    }
    throw new FeishuAppConfigurationError(
      `Feishu application configuration failed: ${result.msg ?? response.statusText} (code=${result.code})`,
      String(result.code),
    )
  }
}
