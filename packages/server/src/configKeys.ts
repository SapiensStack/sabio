/** 存储空间 key */
export const STORAGE_KEYS = {
  basePath: 'storage.base_path',
  avatar: 'storage.dir.avatar',
  attachments: 'storage.dir.attachments',
  skills: 'storage.dir.skills',
} as const

/** Agent 工作区 key */
export const WORKSPACE_KEYS = {
  basePath: 'agent.workspace.base_path',
} as const

/** Agent 运行时 key */
export const AGENT_KEYS = {
  image: 'agent.runtime.image',
  env:   'agent.runtime.env',
  skipVersionCheckRuntimes: 'agent.runtime.skip_version_check_runtimes',
} as const

/** Paseo 运行时 key */
export const PASEO_KEYS = {
  image: 'paseo.runtime.image',
  env:   'paseo.runtime.env',
} as const

/** 系统全局默认配置 key */
export const SYSTEM_KEYS = {
  rules:   'rules.default',
  persona: 'persona.default',
} as const

/** WFE 相关 key */
export const WFE_KEYS = {
  url: 'wfe.url',
  publicUrl: 'wfe.public_url',
  tasksDir: 'wfe.dir.tasks',
} as const

/**
 * 容器运行时 / K8s 相关 key。
 *
 * docker/k8s 运行时类型只通过 SABIO_CONTAINER_RUNTIME 环境变量控制；这些 key 仅保存 K8s 运行参数。
 */
export const K8S_KEYS = {
  controlNamespace: 'k8s.control_namespace',
  agentNamespace: 'k8s.agent_namespace',
  imagePullSecret: 'k8s.image_pull_secret',
  storagePvc: 'k8s.storage.pvc',
  tasksPvc: 'k8s.tasks.pvc',
  workspacePvc: 'k8s.workspace.pvc',
  workspaceMountPath: 'k8s.workspace.mount_path',
  serverServiceAccountName: 'k8s.server.service_account_name',
  defaultCpuRequest: 'k8s.agent.resources.default_cpu_request',
  defaultMemoryRequest: 'k8s.agent.resources.default_memory_request',
  defaultCpuLimit: 'k8s.agent.resources.default_cpu_limit',
  defaultMemoryLimit: 'k8s.agent.resources.default_memory_limit',
  nodeSelector: 'k8s.node_selector',
  imagePullPolicy: 'k8s.image_pull_policy',
  initContainerImage: 'k8s.init_container.image',
  fsGroup: 'k8s.security_context.fs_group',
  runAsUser: 'k8s.security_context.run_as_user',
  runAsGroup: 'k8s.security_context.run_as_group',
  operationConcurrency: 'k8s.operation.concurrency',
  operationTimeoutMs: 'k8s.operation.timeout_ms',
} as const

/** 消息渠道相关 key */
export const CHANNEL_KEYS = {
  priority: 'channel_priority',
} as const
