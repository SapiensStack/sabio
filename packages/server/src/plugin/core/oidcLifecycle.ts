/** OIDC 生命周期 Hook 只读执行服务。 */
import type { AppCradle } from '../../di/types.js'
import type {
  OidcLifecycleContext,
  OidcLifecycleHookContribution,
  OidcLifecycleService,
  OidcRegistrationContext,
  OidcRegistrationUserResolution,
} from './types.js'

export type OidcLifecycleEvent = 'onRegisterSuccess' | 'onLoginSuccess'

/** 使用插件注册阶段已冻结的贡献列表创建运行期执行器。 */
export function createOidcLifecycleService(
  contributions: readonly OidcLifecycleHookContribution[],
  dependencies: AppCradle,
): OidcLifecycleService {
  const lifecycleHooks = Object.freeze([...contributions])

  /** 在默认用户创建前执行 Provider 解析器，并拒绝多个 Hook 同时认领用户。 */
  async function resolveRegistrationUser(
    context: OidcRegistrationContext,
  ): Promise<OidcRegistrationUserResolution | null> {
    let resolved: OidcRegistrationUserResolution | null = null
    for (const contribution of lifecycleHooks) {
      if (contribution.providerId && contribution.providerId !== context.provider.id) continue
      if (!contribution.resolveRegistrationUser) continue
      try {
        const candidate = await contribution.resolveRegistrationUser(context, dependencies)
        if (!candidate) continue
        if (resolved) {
          throw new Error(`multiple OIDC registration user resolvers matched provider: ${context.provider.id}`)
        }
        if (candidate.userId !== undefined && !candidate.userId.trim()) {
          throw new Error(`OIDC registration user resolver returned an empty user ID: ${contribution.id}`)
        }
        resolved = candidate
      } catch (err) {
        if (contribution.failureMode === 'fail-login') throw err
        context.log.warn({
          err,
          hookId: contribution.id,
          providerId: context.provider.id,
          event: 'resolveRegistrationUser',
        }, '[oidc-lifecycle] hook failed')
      }
    }
    return resolved
  }

  /** 按注册顺序执行匹配 Provider 的 Hook，并应用显式失败策略。 */
  async function run(event: OidcLifecycleEvent, context: OidcLifecycleContext): Promise<void> {
    for (const contribution of lifecycleHooks) {
      if (contribution.providerId && contribution.providerId !== context.provider.id) continue
      const handler = contribution[event]
      if (!handler) continue
      try {
        await handler(context, dependencies)
      } catch (err) {
        if (contribution.failureMode === 'fail-login') throw err
        context.log.warn({
          err,
          hookId: contribution.id,
          providerId: context.provider.id,
          event,
          userId: context.user.id,
        }, '[oidc-lifecycle] hook failed')
      }
    }
  }

  return {
    resolveRegistrationUser,
    runRegisterSuccess: (context: OidcLifecycleContext) => run('onRegisterSuccess', context),
    runLoginSuccess: (context: OidcLifecycleContext) => run('onLoginSuccess', context),
  }
}
