/**
 * 拉取指定 Agent 当前活跃 OnBoarding 会话的快照(step/status/state)。
 *
 * - session 不存在时 session.value = null(GET 返回 404,视为无活跃引导)。
 * - refresh() 由调用方在: 进入会话 / 收到 onboarding meta 消息 时手动触发。
 * - 历史卡片按 session.state 里的字段回显用户已提交的答案。
 */
import { ref, watch, type Ref } from 'vue'
import { api } from './api'

// 后端 types.ts 的语义副本(前端专用,避免跨包导入服务端类型)。
export type OnboardingStep =
  | 'welcome'
  | 'select_departments'
  | 'select_visibility_mode'
  | 'set_role_desc'
  | 'select_template'
  | 'feishu_manage_permission'
  | 'feishu_group_collaboration'
  | 'confirm'

export type OnboardingStatus = 'pending' | 'active' | 'completed' | 'skipped'

export interface DepartmentSelection {
  dept_id: string
  dept_name: string
  dept_path: string
}

export interface OnboardingState {
  departments: DepartmentSelection[]
  /** Agent 成员可见性模式。 */
  visibility_mode?: 'default' | 'company'
  /** 按部门 id 单独填写的职责描述,新流程默认字段。 */
  role_descs?: Record<string, string>
  /** 兼容字段:早期版本共享同一段职责描述。 */
  role_desc?: string
  template_id?: string
  template_name?: string
  feishu_management_permission_submitted?: boolean
  feishu_group_collaboration_submitted?: boolean
}

export interface OnboardingSessionSnapshot {
  id: string
  step: OnboardingStep
  status: OnboardingStatus
  person_id: string | null
  state: OnboardingState
}

export function useOnboardingSession(agentId: Ref<string | null | undefined>) {
  const session = ref<OnboardingSessionSnapshot | null>(null)

  async function refresh(): Promise<void> {
    const id = agentId.value
    if (!id) {
      session.value = null
      return
    }
    try {
      const res = await api.get<OnboardingSessionSnapshot>(`/agents/${encodeURIComponent(id)}/onboarding`)
      session.value = res
    } catch (err) {
      // 404 → 无活跃引导会话,静默降级
      const status = (err as { status?: number })?.status
      if (status === 404) {
        session.value = null
        return
      }
      // 其它错误不阻塞聊天正常渲染,仅打印
      console.warn('[useOnboardingSession] refresh failed:', err)
      session.value = null
    }
  }

  // agentId 变化时自动重拉
  watch(agentId, () => { void refresh() }, { immediate: true })

  return { session, refresh }
}
