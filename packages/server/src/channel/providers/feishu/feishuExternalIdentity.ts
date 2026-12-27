import { getServiceContainer } from '../../../di/serviceContainer.js'

export interface FeishuExternalRegistrationResult {
  sabioUserId: string | null
  failReason?: string
}

export interface FeishuExternalIdentityService {
  tryAutoRegister(unionId: string, tenantKey: string): Promise<FeishuExternalRegistrationResult>
}

declare module '../../../plugin/core/types.js' {
  interface ExternalPluginServices {
    feishuExternalIdentity: FeishuExternalIdentityService
  }
}

export async function registerFeishuMember(unionId: string, tenantKey?: string): Promise<string | null> {
  if (!unionId.trim() || !tenantKey?.trim()) return null
  const container = getServiceContainer()
  if (!container.hasRegistration('feishuExternalIdentity')) return null
  const result = await container.resolve('feishuExternalIdentity').tryAutoRegister(unionId, tenantKey)
  return result.sabioUserId
}
