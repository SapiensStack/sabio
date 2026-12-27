/** 插件凭据注册快照、配置管理及运行时记忆组装服务。 */
import type { AppCradle } from '../../di/types.js'
import type { CredentialAgent, CredentialProvider } from './types.js'
import { userConfigs } from '../../db/schema.js'

/** 每个 Agent、每项凭据独立保存注入记忆开关；未配置时默认开启。 */
export function credentialMemoryKey(providerId: string): string {
  return `credentials.${providerId}.inject_memory`
}

/** 可安全展示给管理端的凭据操作错误。 */
export class CredentialError extends Error {
  constructor(message: string, readonly statusCode: number, readonly errorCode: string) {
    super(message)
    this.name = 'CredentialError'
  }
}

/** 基于启动时声明的 Provider 创建凭据服务，不暴露插件实现或凭据明文。 */
export function createCredentialService(providers: readonly CredentialProvider[], dependencies: AppCradle) {
  const registered = new Map<string, CredentialProvider>()
  for (const provider of providers) {
    if (!provider.id.trim() || !provider.name.trim() || !provider.description.trim()) {
      throw new Error('credential provider metadata must not be empty')
    }
    if (registered.has(provider.id)) {
      throw new Error(`credential provider already registered: ${provider.id}`)
    }
    registered.set(provider.id, Object.freeze({ ...provider }))
  }

  /** 单个插件查询失败不会阻断其他插件的凭据展示。 */
  async function query(agent: CredentialAgent, configs: ReadonlyMap<string, string> = new Map()) {
    return Promise.all([...registered.values()].map(async provider => {
      const metadata = {
        id: provider.id, name: provider.name, description: provider.description,
        injectMemory: configs.get(credentialMemoryKey(provider.id)) !== 'false',
      }
      try {
        const state = await provider.query(agent, dependencies)
        return { ...metadata, configured: state.configured, error: null }
      } catch (error) {
        return {
          ...metadata,
          configured: null,
          error: error instanceof CredentialError ? error.message : 'Credential query failed',
        }
      }
    }))
  }

  /** 执行指定插件开户，插件负责幂等开户及保存凭据。 */
  async function provision(providerId: string, agent: CredentialAgent): Promise<void> {
    const provider = registered.get(providerId)
    if (!provider) throw new CredentialError('Credential provider not found', 404, 'CREDENTIAL_PROVIDER_NOT_FOUND')
    await provider.provision(agent, dependencies)
  }

  /** 即时保存开关，不修改管理员手工编写的初始记忆或凭据原文。 */
  async function setMemoryInjection(providerId: string, agent: CredentialAgent, enabled: boolean): Promise<void> {
    if (!registered.has(providerId)) throw new CredentialError('Credential provider not found', 404, 'CREDENTIAL_PROVIDER_NOT_FOUND')
    const value = String(enabled)
    const updatedAt = Date.now()
    await dependencies.database.insert(userConfigs)
      .values({ user_id: agent.id, key: credentialMemoryKey(providerId), value, updated_at: updatedAt })
      .onDuplicateKeyUpdate({ set: { value, updated_at: updatedAt } })
  }

  /** 在运行时组装初始记忆，仅包含该 Agent 已配置且开启注入的凭据。 */
  async function buildInitialMemory(agent: CredentialAgent, initialMemory: string, configs: ReadonlyMap<string, string>): Promise<string> {
    const sections = initialMemory ? [initialMemory] : []
    for (const provider of registered.values()) {
      if (configs.get(credentialMemoryKey(provider.id)) === 'false') continue
      try {
        const state = await provider.query(agent, dependencies)
        if (state.configured && state.content) {
          sections.push(`## ${provider.name}凭据\n\n${provider.description}\n\n${state.content}`)
        }
      } catch {
        // 单项凭据不可用不阻断 Agent 启动，不记录可能包含密钥的异常。
      }
    }
    return sections.join('\n\n')
  }

  async function getMcpContext(agent: CredentialAgent): Promise<Record<string, unknown>> {
    const entries = await Promise.all([...registered.values()].map(async provider => {
      const state = await provider.query(agent, dependencies)
      if (!state.configured) return null
      if (!state.data) throw new Error('Structured credential data unavailable')
      return [provider.id, state.data] as const
    }))
    return Object.fromEntries(entries.filter(entry => entry !== null))
  }

  return { query, provision, setMemoryInjection, buildInitialMemory, getMcpContext }
}

/** 核心凭据管理服务。 */
export type CredentialService = ReturnType<typeof createCredentialService>
