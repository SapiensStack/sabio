/**
 * 容器运行时抽象层
 * 目前实现：
 * - DockerRuntime：本地 /var/run/docker.sock
 * - K8sRuntime：Kubernetes API 管理 agent Deployment
 */
import type { ManagedContainerRuntime } from '../config/agent.js'

export type ContainerStatus =
  /** 运行实例已就绪，可对外提供服务 */
  | 'running'
  /** 运行实例已被主动停止；K8s 下表示 Deployment replicas=0 */
  | 'stopped'
  /** 停止操作已发起，K8s Pod 仍在 terminating 或等待删除 */
  | 'stopping'
  /** 运行时资源不存在；K8s 下表示 Deployment 未创建 */
  | 'not_found'
  /** 运行时资源已创建但尚未 Ready，例如 Pod 调度中或镜像拉取中 */
  | 'pending'
  /** K8s 镜像拉取失败或进入 ImagePullBackOff */
  | 'image_pull_error'
  /** K8s 容器反复崩溃重启，通常对应 CrashLoopBackOff */
  | 'crash_loop'
  /** 运行时返回明确失败状态，例如配置错误、OOMKilled 或 Pod Failed */
  | 'error'

export interface ContainerInfo {
  status: ContainerStatus
  /** 容器 ID（Docker container ID 或 K8s pod name） */
  containerId?: string
  /** 容器启动时间（Unix ms），仅 running 时有值 */
  startedAt?: number
  /** 非致命警告（如未配置工作区挂载），启动成功但需提示用户 */
  warnings?: string[]
  /** K8s reason / Docker state detail */
  reason?: string
  /** K8s condition/container status message */
  message?: string
  /** K8s pod name */
  podName?: string
  /** K8s deployment name */
  deploymentName?: string
  /** K8s Ready condition */
  ready?: boolean
  /** K8s container restart count */
  restartCount?: number
  /** Runtime image */
  image?: string
}

export interface RuntimeEnv {
  /** 明文环境变量，K8s 直接写入 Deployment env.value */
  plain: Record<string, string>
  /** 敏感环境变量，K8s 写入 per-agent Secret 后用 secretKeyRef 注入 */
  secret: Record<string, string>
}

export interface RuntimeVolume {
  /** 运行时内部 volume 名称；K8s 中必须是合法 volume name */
  name: string
  /** 容器内挂载路径 */
  mountPath: string
  /** Docker 使用的宿主机路径 */
  hostPath?: string
  /** K8s 使用的 PVC 名称 */
  pvcName?: string
  /** K8s PVC subPath，Docker 忽略 */
  subPath?: string
  /** 是否只读挂载；Docker 转换为 :ro，K8s 转换为 volumeMount.readOnly */
  readOnly?: boolean
}

export interface StartContainerOptions {
  /** 运行时实例名称。Docker 直接作为容器名；K8s 会从中提取原始 userId 后转换为合法资源名。 */
  name: string
  /** 镜像（image:tag） */
  image: string
  /** 注入的环境变量，plain 直接注入，secret 通过运行时密钥注入 */
  env: RuntimeEnv
  /** Volume 挂载 */
  volumes: RuntimeVolume[]
  /** Docker 重启策略；K8s Runtime 当前通过 Deployment replicas/restartPolicy 管理，不直接使用该字段 */
  restartPolicy?: 'no' | 'always' | 'unless-stopped' | 'on-failure'
  /** agent runtime 类型 */
  runtime?: ManagedContainerRuntime
  /** 原始成员 user id */
  userId?: string
}

export interface LogsOptions {
  /** 返回最近 N 行，默认 200；传 999999 时等效全量 */
  tail?: number
}

export interface ContainerRuntime {
  /** 查询单个容器状态 */
  getStatus(containerName: string): Promise<ContainerInfo>

  /**
   * 批量查询多个容器状态（运行时应尽量一次 API 调用）
   * 返回 Map<containerName, ContainerInfo>，不存在的容器返回 { status: 'not_found' }
   */
  batchGetStatus(containerNames: string[]): Promise<Map<string, ContainerInfo>>

  /**
   * 启动容器
   * - 已 running：直接返回 running
   * - 已 stopped：重新启动（env 可能已更新）
   * - not_found：create + start
   */
  start(options: StartContainerOptions): Promise<ContainerInfo>

  /**
   * 停止容器/运行时
   * not_found 时静默成功
   */
  stop(containerName: string): Promise<void>

  /** 获取最近 N 行日志 */
  getLogs(containerName: string, options?: LogsOptions): Promise<string[]>

  /**
   * 实时日志流
   * 返回 AsyncIterable，调用方 break 或 throw 即可中断
   */
  streamLogs(containerName: string): AsyncIterable<string>

  /**
   * 清理运行时资源。
   *
   * Docker 下删除同名容器；K8s 下删除 Deployment 和 per-agent Secret。
   * PVC 数据不在这里删除。
   */
  deleteRuntimeResources(containerName: string): Promise<void>
}
