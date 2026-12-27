/** Agent 运行时注册表与能力定义。 */

/** 合法的 Agent 运行时标识列表。 */
export const VALID_RUNTIMES = ['agno', 'wfe', 'paseo', 'app'] as const

export type AgentRuntime = typeof VALID_RUNTIMES[number]
export type AgentLaunchMode = 'container' | 'native'
export type ManagedContainerRuntime = 'agno' | 'paseo'

/** 单个运行时对平台暴露的稳定能力。 */
export interface AgentRuntimeDefinition {
  id: AgentRuntime
  label: string
  personCreatable: boolean
  publicRegistrable: boolean
  allowedLaunchModes: readonly AgentLaunchMode[]
  defaultLaunchMode: AgentLaunchMode
  managedContainerRuntime: ManagedContainerRuntime | null
}

/**
 * Agent 运行时的唯一事实源。
 *
 * 新增运行时时必须显式声明创建权限、启动方式和容器能力，避免未知类型静默回退为 Agno。
 */
export const AGENT_RUNTIME_DEFINITIONS: Record<AgentRuntime, AgentRuntimeDefinition> = {
  agno: {
    id: 'agno',
    label: 'Agno',
    personCreatable: true,
    publicRegistrable: true,
    allowedLaunchModes: ['container'],
    defaultLaunchMode: 'container',
    managedContainerRuntime: 'agno',
  },
  wfe: {
    id: 'wfe',
    label: 'WFE',
    personCreatable: false,
    publicRegistrable: false,
    allowedLaunchModes: ['native'],
    defaultLaunchMode: 'native',
    managedContainerRuntime: null,
  },
  paseo: {
    id: 'paseo',
    label: 'Paseo',
    personCreatable: true,
    publicRegistrable: true,
    allowedLaunchModes: ['container', 'native'],
    defaultLaunchMode: 'container',
    managedContainerRuntime: 'paseo',
  },
  app: {
    id: 'app',
    label: 'App',
    personCreatable: false,
    publicRegistrable: false,
    allowedLaunchModes: ['native'],
    defaultLaunchMode: 'native',
    managedContainerRuntime: null,
  },
}

/** 判断输入是否为已注册的 Agent 运行时。 */
export function isAgentRuntime(value: unknown): value is AgentRuntime {
  return typeof value === 'string' && Object.hasOwn(AGENT_RUNTIME_DEFINITIONS, value)
}

/** 获取运行时定义；未知运行时返回 null。 */
export function getAgentRuntimeDefinition(value: unknown): AgentRuntimeDefinition | null {
  return isAgentRuntime(value) ? AGENT_RUNTIME_DEFINITIONS[value] : null
}

/** 返回供 API 和管理端消费的运行时目录。 */
export function listAgentRuntimeDefinitions(): AgentRuntimeDefinition[] {
  return VALID_RUNTIMES.map(runtime => AGENT_RUNTIME_DEFINITIONS[runtime])
}

/** 获取 Sabio 可托管的容器运行时类型。 */
export function getManagedContainerRuntime(value: unknown): ManagedContainerRuntime | null {
  return getAgentRuntimeDefinition(value)?.managedContainerRuntime ?? null
}

/** 返回使用指定容器配置模型的业务运行时标识。 */
export function listRuntimesByManagedContainerRuntime(runtime: ManagedContainerRuntime): AgentRuntime[] {
  return VALID_RUNTIMES.filter(id => AGENT_RUNTIME_DEFINITIONS[id].managedContainerRuntime === runtime)
}

/** 返回所有由 Sabio 托管容器的业务运行时标识。 */
export function listManagedContainerRuntimeIds(): AgentRuntime[] {
  return VALID_RUNTIMES.filter(id => AGENT_RUNTIME_DEFINITIONS[id].managedContainerRuntime !== null)
}
