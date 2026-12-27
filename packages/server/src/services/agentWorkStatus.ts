/**
 * Agent 工作状态服务。
 * 管理 Agent busy/idle 状态，并发布状态变更事件。
 */
import { broadcastAdmin } from '../ws/index.js'

/** Agent 工作状态。 */
export type AgentWorkStatus = 'busy' | 'idle'

/** Agent 工作状态变更监听器。 */
export type WorkStatusListener = (agentId: string, status: AgentWorkStatus) => void

/** Agent 工作状态服务接口。 */
export interface AgentWorkStatusService {
  onAgentWorkStatusChanged(listener: WorkStatusListener): void
  setAgentWorkStatus(agentId: string, status: AgentWorkStatus): void
  clearAgentWorkStatus(agentId: string): void
  getAgentWorkStatusSnapshot(): Record<string, AgentWorkStatus>
}

/** 默认 Agent 工作状态服务实现。 */
class DefaultAgentWorkStatusService implements AgentWorkStatusService {
  /** Agent 运行状态：agentId → busy / idle。 */
  private readonly statuses = new Map<string, AgentWorkStatus>()

  /** 工作状态变更监听器列表。 */
  private readonly listeners: WorkStatusListener[] = []

  /** 注册 Agent 工作状态变更监听器。 */
  onAgentWorkStatusChanged(listener: WorkStatusListener): void {
    this.listeners.push(listener)
  }

  /** 更新 Agent 工作状态并广播给管理员。 */
  setAgentWorkStatus(agentId: string, status: AgentWorkStatus): void {
    const previousStatus = this.statuses.get(agentId)
    if (previousStatus === status) return
    this.statuses.set(agentId, status)
    broadcastAdmin({ type: 'agent_status_changed', agentId, workStatus: status })
    this.notifyListeners(agentId, status)
  }

  /** 清除 Agent 工作状态，断开时按 idle 通知订阅方。 */
  clearAgentWorkStatus(agentId: string): void {
    if (this.statuses.delete(agentId)) {
      broadcastAdmin({ type: 'agent_status_changed', agentId, workStatus: 'idle' })
      this.notifyListeners(agentId, 'idle')
    }
  }

  /** 获取所有 Agent 工作状态快照。 */
  getAgentWorkStatusSnapshot(): Record<string, AgentWorkStatus> {
    return Object.fromEntries(this.statuses)
  }

  /** 通知所有状态监听器，单个监听器异常不影响主流程。 */
  private notifyListeners(agentId: string, status: AgentWorkStatus): void {
    for (const listener of this.listeners) {
      try { listener(agentId, status) } catch { /* 监听器异常不影响主流程 */ }
    }
  }
}

/** Agent 工作状态服务单例。 */
export const agentWorkStatus: AgentWorkStatusService = new DefaultAgentWorkStatusService()
