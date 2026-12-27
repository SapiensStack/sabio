/**
 * Agent OnBoarding 引导流程 — 配置写入
 *
 * confirm 步骤完成后调用，将引导期间收集的配置一次性写入。
 */
import { eq } from 'drizzle-orm'
import type { Db } from '../../db/index.js'
import { departmentMembers, users } from '../../db/schema.js'
import type { OnboardingState } from './types.js'

export interface ApplyOnboardingConfigDependencies {
  database: Db
  agentRestartImpact: Pick<import('../agentRestartImpact.js').AgentRestartImpactService, 'requestAffectedAgentRestart'>
}

export function createApplyOnboardingConfig(dependencies: ApplyOnboardingConfigDependencies) {
  const db = dependencies.database

  /**
   * 将引导期间收集的配置一次性写入系统。
   * 包括：1) 批量 upsert 部门成员关系 2) 更新可见性模式 3) 更新 agent 模板并触发重启。
   */
  async function applyOnboardingConfig(agentId: string, state: OnboardingState): Promise<void> {
    const { requestAffectedAgentRestart } = dependencies.agentRestartImpact
    // 1. 部门：批量 upsert department_members
    if (state.departments?.length) {
      const perDept = state.role_descs ?? {}
      // 兼容老 session:role_descs 未填或某个 dept 缺失时回退到共享 role_desc。
      const fallback = state.role_desc ?? null
      await db.transaction(async (tx) => {
        for (const dept of state.departments) {
          const roleDesc = perDept[dept.dept_id] ?? fallback
          await tx.insert(departmentMembers).values({
            dept_id: dept.dept_id,
            user_id: agentId,
            role_desc: roleDesc,
            created_at: Date.now(),
          }).onDuplicateKeyUpdate({ set: { role_desc: roleDesc } })
        }
      })
    }

    // 2. 成员可见性：更新 Agent 的组织可见性模式并刷新相关 Agent 上下文。
    if (state.visibility_mode) {
      await db.update(users).set({ visibility_mode: state.visibility_mode }).where(eq(users.id, agentId))
      void requestAffectedAgentRestart([{ type: 'member', userId: agentId, changedFields: ['visibility_mode'] }])
    }

    // 3. 模板：更新 users.template_id
    if (state.template_id) {
      await db.update(users).set({ template_id: state.template_id }).where(eq(users.id, agentId))
      void requestAffectedAgentRestart([{ type: 'template', templateId: state.template_id }])
    }
  }

  return applyOnboardingConfig
}
