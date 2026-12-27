/** 外部插件可使用的 Sabio 扩展能力。 */
import type { Resolver } from 'awilix'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { AppCradle } from '../../di/types.js'
import type { McpToolItem } from '../../services/mcpService.js'
import type { McpService } from '../../services/mcpService.js'
import type { OidcIdentityClaims, SabioOidcUser } from '../../services/oidcIdentity.js'
import type { PresetEnvVarsService } from '../../services/presetEnvVars.js'
import type { CredentialService } from './credentials.js'

/**
 * 外部插件注册的依赖注入服务类型集合。
 * Provider 通过 TypeScript 模块声明合并扩展该接口。
 */
export interface ExternalPluginServices {}

/** 通过核心权限检查后交给凭据插件的目标 Agent。 */
export interface CredentialAgent {
  id: string
  name: string
  avatar: string | null
}

/** 插件内部凭据查询结果；content 仅用于运行时记忆，管理接口必须过滤。 */
export interface CredentialState {
  configured: boolean
  data?: Record<string, unknown>
  /** 已保存的凭据原文，严禁直接返回管理端或记录日志。 */
  content?: string
}

/** 插件凭据管理契约：元数据、查询与开户。 */
export interface CredentialProvider {
  readonly id: string
  readonly name: string
  readonly description: string
  /** 查询 Agent 的凭据配置状态。 */
  query(agent: CredentialAgent, dependencies: AppCradle): Promise<CredentialState>
  /** 创建或复用第三方账号，并由插件持久化凭据。 */
  provision(agent: CredentialAgent, dependencies: AppCradle): Promise<void>
}

/** 插件 HTTP Route 的挂载范围。 */
export type PluginHttpRouteScope = 'root' | 'api'

/** 插件声明的 HTTP Route 贡献。 */
export interface PluginHttpRouteContribution {
  /** Route 贡献唯一标识。 */
  readonly id: string
  /** root 直接挂载，api 挂载在现有 /api 前缀下。 */
  readonly scope: PluginHttpRouteScope
  /** 在 Fastify 基础设施准备完成后注册 Route。 */
  register(
    fastify: FastifyInstance,
    dependencies: AppCradle,
  ): void | Promise<void>
}

/** 插件声明的内建 MCP Tool 贡献。 */
export interface PluginMcpToolContribution extends Required<McpToolItem> {
  /** 在新 MCP Session 创建时注册 Tool 的 Schema 和 Handler。 */
  register(server: McpServer, dependencies: AppCradle): void
}

/** OIDC 注册用户解析 Hook 可读取的认证上下文。 */
export interface OidcRegistrationContext {
  /** 当前完成认证的 Provider；不包含 Client Secret。 */
  readonly provider: {
    readonly id: string
    readonly issuer: string
  }
  /** 经 OIDC 校验并合并 UserInfo 后的身份 Claims。 */
  readonly claims: Readonly<OidcIdentityClaims>
  /** 仅在本次 Callback 生命周期内可用的 Provider Token。 */
  readonly tokens: {
    readonly accessToken?: string
  }
  /** Hook 应使用的结构化日志实例。 */
  readonly log: FastifyBaseLogger
}

/** Provider 在创建 OIDC 用户前返回的存量用户解析结果。 */
export interface OidcRegistrationUserResolution {
  /** 应复用的 Sabio person 用户；省略时继续创建默认 OIDC 用户。 */
  readonly userId?: string
  /** 传递给后续注册成功 Hook 的 Provider 私有数据。 */
  readonly data?: unknown
}

/** OIDC 生命周期 Hook 可读取的本次登录上下文。 */
export interface OidcLifecycleContext extends OidcRegistrationContext {
  /** 已解析或创建的 Sabio 用户。 */
  readonly user: SabioOidcUser
  /** 首次注册时由用户解析 Hook 返回的 Provider 私有数据。 */
  readonly registrationData?: unknown
}

/** OIDC Hook 失败时对本次登录的处理方式。 */
export type OidcLifecycleFailureMode = 'fail-login' | 'log-and-continue'

/** 外部插件声明的 OIDC 生命周期扩展。 */
export interface OidcLifecycleHookContribution {
  /** Hook 贡献唯一标识。 */
  readonly id: string
  /** 仅处理指定 Provider；省略时处理全部 Provider。 */
  readonly providerId?: string
  /** 明确声明 Hook 失败是否阻断登录。 */
  readonly failureMode: OidcLifecycleFailureMode
  /** OIDC 身份首次注册前解析需要复用的存量 Sabio 用户。 */
  resolveRegistrationUser?(
    context: OidcRegistrationContext,
    dependencies: AppCradle,
  ): OidcRegistrationUserResolution | null | Promise<OidcRegistrationUserResolution | null>
  /** 首次成功创建 OIDC 用户绑定后执行。 */
  onRegisterSuccess?(
    context: OidcLifecycleContext,
    dependencies: AppCradle,
  ): void | Promise<void>
  /** 每次 OIDC 身份解析成功后执行，首次注册时在注册 Hook 之后执行。 */
  onLoginSuccess?(
    context: OidcLifecycleContext,
    dependencies: AppCradle,
  ): void | Promise<void>
}

/** 插件核心提供给应用运行期使用的 OIDC 生命周期执行服务。 */
export interface OidcLifecycleService {
  resolveRegistrationUser(context: OidcRegistrationContext): Promise<OidcRegistrationUserResolution | null>
  runRegisterSuccess(context: OidcLifecycleContext): Promise<void>
  runLoginSuccess(context: OidcLifecycleContext): Promise<void>
}

/** 由插件框架注册、外部 Provider 不可覆盖的核心服务。 */
export interface PluginCoreServices {
  oidcLifecycle: OidcLifecycleService
  credentials: CredentialService
}

/** 插件声明完成后供应用组合根调用的只读运行时。 */
export interface PluginRuntime {
  /** 挂载不带 /api 前缀的插件 Route。 */
  registerRootRoutes(fastify: FastifyInstance): Promise<void>
  /** 挂载在 /api 前缀下的插件 Route。 */
  registerApiRoutes(fastify: FastifyInstance): Promise<void>
  /** 向新建的 MCP Session 注册全部插件 Tool。 */
  registerBuiltinMcpTools(server: McpServer): void
  /** 返回插件 Tool 的市场元数据。 */
  listBuiltinMcpTools(): McpToolItem[]
}

/** 外部插件初始化上下文。 */
export interface ExternalPluginContext {
  presetEnvVars: Pick<PresetEnvVarsService, 'registerAgentPreset'>
  mcpService: Pick<McpService, 'registerMcpServer'>
  /** 向应用依赖注入容器注册插件服务。 */
  registerService<Name extends keyof ExternalPluginServices & string>(
    name: Name,
    resolver: Resolver<ExternalPluginServices[Name]>,
  ): void
  /** 声明一个延迟挂载的 HTTP Route。 */
  registerHttpRoute(contribution: PluginHttpRouteContribution): void
  /** 注册一个凭据管理 Provider，ID 在全部插件中唯一。 */
  registerCredentialProvider(provider: CredentialProvider): void
  /** 声明一个内建 MCP Tool。 */
  registerBuiltinMcpTool(contribution: PluginMcpToolContribution): void
  /** 声明一个按 Provider 过滤的 OIDC 生命周期 Hook。 */
  registerOidcLifecycleHook(contribution: OidcLifecycleHookContribution): void
}

/** 外部系统或平台接入 Sabio 时需要实现的插件契约。 */
export interface ExternalPlugin {
  /** 插件唯一标识。 */
  readonly id: string
  /** 在应用启动阶段注册插件提供的扩展能力。 */
  register(context: ExternalPluginContext): void | Promise<void>
}
