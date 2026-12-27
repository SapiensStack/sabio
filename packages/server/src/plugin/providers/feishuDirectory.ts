import { asFunction } from 'awilix'
import pLimit from 'p-limit'
import type { FeishuExternalIdentityService, FeishuExternalRegistrationResult } from '../../channel/providers/feishu/feishuExternalIdentity.js'
import type { FeishuIdentityService } from '../../services/feishuIdentity.js'
import type { ExternalPlugin } from '../core/types.js'

type DirectoryIdentity = Pick<FeishuIdentityService,
  'getMainTenantKey' | 'findSabioUserIdByFeishuUnionId' | 'fetchFeishuDirectoryUserByUnionId' | 'resolveSabioUserByFeishuUnionId'>

export function createDirectoryIdentity(identity: DirectoryIdentity): FeishuExternalIdentityService {
  const pending = new Map<string, Promise<FeishuExternalRegistrationResult>>()
  const limit = pLimit(4)

  async function register(unionId: string): Promise<FeishuExternalRegistrationResult> {
    const existing = await identity.findSabioUserIdByFeishuUnionId(unionId)
    if (existing) return { sabioUserId: existing }
    const profile = await identity.fetchFeishuDirectoryUserByUnionId(unionId)
    const name = profile?.name?.trim()
    if (!profile || !name) return { sabioUserId: null, failReason: 'directory_user_unavailable' }
    const user = await identity.resolveSabioUserByFeishuUnionId({
      unionId, name, avatar: profile.avatar, email: profile.email,
      bindingConfig: { source: 'feishu_external' },
    })
    return { sabioUserId: user.id }
  }

  return {
    async tryAutoRegister(unionId, tenantKey) {
      if (!tenantKey || tenantKey !== await identity.getMainTenantKey()) {
        return { sabioUserId: null, failReason: 'tenant_not_allowed' }
      }
      const current = pending.get(unionId)
      if (current) return current
      const task = limit(() => register(unionId)).finally(() => pending.delete(unionId))
      pending.set(unionId, task)
      return task
    },
  }
}

export const feishuDirectoryPlugin: ExternalPlugin = {
  id: 'feishu-directory',
  register({ registerService }) {
    if (!process.env.SABIO_FEISHU_APP_ID?.trim() || !process.env.SABIO_FEISHU_APP_SECRET?.trim()) return
    registerService('feishuExternalIdentity', asFunction(({ feishuIdentity }: { feishuIdentity: FeishuIdentityService }) =>
      createDirectoryIdentity(feishuIdentity),
    ).singleton())
  },
}
