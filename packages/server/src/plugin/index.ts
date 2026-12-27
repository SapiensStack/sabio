/** 外部插件模块统一出口与轻量注册入口。 */
import { asValue, type AwilixContainer } from 'awilix'
import type { AppCradle } from '../di/types.js'
import { createOidcLifecycleService } from './core/oidcLifecycle.js'
import { createCredentialService } from './core/credentials.js'
import type {
  CredentialProvider,
  ExternalPlugin,
  ExternalPluginContext,
  ExternalPluginServices,
  OidcLifecycleHookContribution,
  PluginHttpRouteContribution,
  PluginHttpRouteScope,
  PluginMcpToolContribution,
  PluginRuntime,
} from './core/types.js'
import { externalPlugins } from './providers/index.js'

export type {
  CredentialAgent,
  CredentialProvider,
  CredentialState,
  ExternalPlugin,
  ExternalPluginContext,
  ExternalPluginServices,
  OidcLifecycleContext,
  OidcLifecycleFailureMode,
  OidcLifecycleHookContribution,
  OidcLifecycleService,
  OidcRegistrationContext,
  OidcRegistrationUserResolution,
  PluginCoreServices,
  PluginHttpRouteContribution,
  PluginHttpRouteScope,
  PluginMcpToolContribution,
  PluginRuntime,
} from './core/types.js'

/** 外部插件注册选项。 */
export interface RegisterExternalPluginsOptions {
  /** 核心 MCP Tool 名称，插件不得覆盖。 */
  reservedMcpToolNames: readonly string[]
}

/** 注册所有已启用的外部插件，并冻结声明阶段的扩展贡献。 */
export async function registerExternalPlugins(
  container: AwilixContainer<AppCradle>,
  options: RegisterExternalPluginsOptions,
): Promise<PluginRuntime> {
  const registeredPluginIds = new Set<string>()
  const httpRoutes = new Map<string, PluginHttpRouteContribution>()
  const builtinMcpTools = new Map<string, PluginMcpToolContribution>()
  const oidcLifecycleHooks = new Map<string, OidcLifecycleHookContribution>()
  const credentialProviders = new Map<string, CredentialProvider>()
  const reservedMcpToolNames = new Set(options.reservedMcpToolNames)
  let registryFrozen = false

  /** 确保请求处理阶段不能继续修改插件 Registry。 */
  function assertRegistryMutable(): void {
    if (registryFrozen) {
      throw new Error('external plugin registry is frozen')
    }
  }

  const context: ExternalPluginContext = {
    presetEnvVars: container.resolve('presetEnvVars'),
    mcpService: container.resolve('mcpService'),
    registerService(name, resolver) {
      assertRegistryMutable()
      if (container.hasRegistration(name)) {
        throw new Error(`dependency injection service already registered: ${name}`)
      }
      container.register(name, resolver)
    },
    registerHttpRoute(contribution) {
      assertRegistryMutable()
      if (httpRoutes.has(contribution.id)) {
        throw new Error(`external plugin HTTP route already registered: ${contribution.id}`)
      }
      httpRoutes.set(contribution.id, contribution)
    },
    registerCredentialProvider(provider) {
      assertRegistryMutable()
      if (credentialProviders.has(provider.id)) {
        throw new Error(`credential provider already registered: ${provider.id}`)
      }
      credentialProviders.set(provider.id, Object.freeze({ ...provider }))
    },
    registerBuiltinMcpTool(contribution) {
      assertRegistryMutable()
      if (reservedMcpToolNames.has(contribution.name)) {
        throw new Error(`external plugin MCP tool conflicts with core tool: ${contribution.name}`)
      }
      if (builtinMcpTools.has(contribution.name)) {
        throw new Error(`external plugin MCP tool already registered: ${contribution.name}`)
      }
      builtinMcpTools.set(contribution.name, contribution)
    },
    registerOidcLifecycleHook(contribution) {
      assertRegistryMutable()
      if (!contribution.resolveRegistrationUser && !contribution.onRegisterSuccess && !contribution.onLoginSuccess) {
        throw new Error(`external plugin OIDC lifecycle hook has no handler: ${contribution.id}`)
      }
      if (oidcLifecycleHooks.has(contribution.id)) {
        throw new Error(`external plugin OIDC lifecycle hook already registered: ${contribution.id}`)
      }
      oidcLifecycleHooks.set(contribution.id, contribution)
    },
  }

  for (const plugin of externalPlugins) {
    if (registeredPluginIds.has(plugin.id)) {
      throw new Error(`external plugin already registered: ${plugin.id}`)
    }
    registeredPluginIds.add(plugin.id)
    await plugin.register(context)
  }

  registryFrozen = true
  container.register({
    credentials: asValue(createCredentialService([...credentialProviders.values()], container.cradle)),
    oidcLifecycle: asValue(createOidcLifecycleService(
      [...oidcLifecycleHooks.values()],
      container.cradle,
    )),
  })

  /** 按插件声明顺序挂载指定 scope 的 Route。 */
  async function registerRoutes(
    scope: PluginHttpRouteScope,
    fastify: Parameters<PluginRuntime['registerRootRoutes']>[0],
  ): Promise<void> {
    for (const contribution of httpRoutes.values()) {
      if (contribution.scope !== scope) continue
      // 每个贡献使用独立 Fastify 作用域，避免 parser、hook 等配置污染其它 Route。
      await fastify.register(async (routeFastify) => {
        await contribution.register(routeFastify, container.cradle)
      })
    }
  }

  const runtime: PluginRuntime = {
    registerRootRoutes: (fastify) => registerRoutes('root', fastify),
    registerApiRoutes: (fastify) => registerRoutes('api', fastify),
    registerBuiltinMcpTools(server) {
      for (const contribution of builtinMcpTools.values()) {
        contribution.register(server, container.cradle)
      }
    },
    listBuiltinMcpTools() {
      return [...builtinMcpTools.values()].map(({ name, description }) => ({ name, description }))
    },
  }
  return Object.freeze(runtime)
}
