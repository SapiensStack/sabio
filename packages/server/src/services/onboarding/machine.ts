/**
 * Agent OnBoarding 引导流程 — 步骤状态机
 *
 * 每个步骤实现 StepHandler 接口：
 *  - enter()  → 进入步骤时产出渠道无关的 GuideMessage
 *  - handle() → 处理 person 的结构化输入，返回流转动作
 */
import { eq } from 'drizzle-orm'
import type { Db } from '../../db/index.js'
import { departments, agentTemplates, users, companies } from '../../db/schema.js'
import {
  configureAndPublishFeishuGroupCollaboration,
  feishuManagementPermissionService,
  getFeishuAppSetupProgress,
  isFeishuManagementPermissionPendingError,
} from '../../channel/providers/feishu/management/index.js'
import { resolveNextOnboardingStep } from './stepFlow.js'
import type {
  OnboardingSession, StepHandler, ParsedInput, StepAction, GuideMessage,
  OnboardingStep, DeptTreeNode,
} from './types.js'

export interface OnboardingMachineDependencies {
  database: Db
}


// ── Helpers ──────────────────────────────────────────────────────────────

export function createOnboardingMachine(dependencies: OnboardingMachineDependencies) {
  const db = dependencies.database

  /** 将扁平的部门行列表构建为带完整路径的树结构，用于展示层级化的部门选择列表。 */
  function buildDeptTree(rows: { id: string; name: string; parent_id: string | null }[]): DeptTreeNode[] {
    const map = new Map<string, DeptTreeNode>()
    for (const r of rows) map.set(r.id, { id: r.id, name: r.name, path: r.name, children: [] })

    const roots: DeptTreeNode[] = []
    for (const r of rows) {
      const node = map.get(r.id)!
      if (r.parent_id && map.has(r.parent_id)) {
        const parent = map.get(r.parent_id)!
        node.path = `${parent.path} / ${node.name}`
        parent.children.push(node)
      } else {
        roots.push(node)
      }
    }

    // 递归修正深层路径
    function fixPaths(nodes: DeptTreeNode[], prefix: string) {
      for (const n of nodes) {
        if (prefix) n.path = `${prefix} / ${n.name}`
        fixPaths(n.children, n.path)
      }
    }
    fixPaths(roots, '')
    return roots
  }

  /** 将部门树深度优先展开为扁平列表，label 按层级缩进用于文本展示。 */
  function flattenTree(tree: DeptTreeNode[]): { id: string; label: string; path: string }[] {
    const result: { id: string; label: string; path: string }[] = []
    function walk(nodes: DeptTreeNode[], depth: number) {
      for (const n of nodes) {
        result.push({ id: n.id, label: '  '.repeat(depth) + n.name, path: n.path })
        walk(n.children, depth + 1)
      }
    }
    walk(tree, 0)
    return result
  }

  /** 查询 agent 所属的 company_id，用于限定部门查询范围。 */
  async function getAgentCompanyId(agentId: string): Promise<string | null> {
    const row = (await db.select({ company_id: users.company_id }).from(users).where(eq(users.id, agentId)).limit(1))[0]
    return row?.company_id ?? null
  }

  /**
   * 从用户输入中提取选中的 option ID 列表。
   * 支持两种来源：
   *  - input.values（来自 parseInput 的 multi_select）
   *  - input.text（前端直接发送的逗号分隔 ID）
   *
   * 每个值先尝试直接匹配 validIds，若未命中且为数字则当作 1-based 序号解析。
   */
  function resolveSelectedIds(
    input: ParsedInput,
    validIds: string[],
  ): string[] {
    const raw = input.values?.length
      ? input.values
      : (input.text ?? '').split(/[,，]+/).map(s => s.trim()).filter(Boolean)

    const idSet = new Set(validIds)
    return raw
      .map(v => {
        if (idSet.has(v)) return v                       // 直接 ID 匹配
        const idx = parseInt(v, 10)
        if (!isNaN(idx) && idx >= 1 && idx <= validIds.length) return validIds[idx - 1]  // 1-based 序号
        return null
      })
      .filter((v): v is string => v !== null)
  }

  // ── Step: welcome — 欢迎步骤，展示引导流程概览，任意回复即进入下一步 ────

  const welcomeHandler: StepHandler = {
    /** 展示欢迎信息和引导流程概览。 */
    async enter(session) {
      const agentRow = (await db.select({ name: users.name }).from(users).where(eq(users.id, session.agent_id)).limit(1))[0]
      return {
        step: 'welcome',
        text: `你好！我是 ${agentRow?.name ?? 'Agent'} 的初始化引导助手。\n\n接下来将帮你完成以下配置：\n1. 选择所属部门\n2. 设置成员可见性\n3. 填写职责描述\n4. 选择能力模板\n5. 按模板能力完成后续配置\n\n准备好了吗？回复任意内容开始。`,
        input_type: 'text',
      }
    },
    /** 接收任意输入，直接流转到下一步。 */
    async handle() {
      return { action: 'next' }
    },
  }

  // ── Step: select_departments — 从公司部门树中多选 agent 要加入的部门 ────

  const selectDepartmentsHandler: StepHandler = {
    /** 加载 agent 所属公司的部门树，生成多选引导消息。 */
    async enter(session) {
      const companyId = await getAgentCompanyId(session.agent_id)
      const rows = companyId
        ? await db.select({ id: departments.id, name: departments.name, parent_id: departments.parent_id })
          .from(departments).where(eq(departments.company_id, companyId))
        : await db.select({ id: departments.id, name: departments.name, parent_id: departments.parent_id })
          .from(departments)

      // 顶部展示 agent 所属公司名，方便使用者确认选择范围
      const companyName = companyId
        ? (await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1))[0]?.name
        : undefined

      if (rows.length === 0) {
        return {
          step: 'select_departments',
          text: '当前没有可用的部门，请先在系统中维护后重试。',
          input_type: 'text' as const,
        }
      }

      const tree = buildDeptTree(rows)
      const flat = flattenTree(tree)

      return {
        step: 'select_departments',
        text: '请选择 agent 要加入的部门（可多选）：',
        input_type: 'tree_multi_select' as const,
        tree,
        company_name: companyName,
        // 保留扁平 options 作为 fallback，供飞书卡片等不支持树渲染的渠道使用
        options: flat.map(f => ({ id: f.id, label: f.path })),
      }
    },
    /** 解析用户选择的部门 ID 列表，写入 session.state.departments。 */
    async handle(session, input) {
      const companyId = await getAgentCompanyId(session.agent_id)
      const allDepts = companyId
        ? await db.select({ id: departments.id, name: departments.name, parent_id: departments.parent_id })
          .from(departments).where(eq(departments.company_id, companyId))
        : await db.select({ id: departments.id, name: departments.name, parent_id: departments.parent_id })
          .from(departments)

      if (allDepts.length === 0) {
        return { action: 'retry', message: '当前没有可用的部门，请先在系统中维护后重试。' }
      }

      const tree = buildDeptTree(allDepts)
      const flat = flattenTree(tree)
      const flatMap = new Map(flat.map(f => [f.id, f]))

      const selectedIds = resolveSelectedIds(input, flat.map(f => f.id))

      if (selectedIds.length === 0) {
        return { action: 'retry', message: '请至少选择一个部门。' }
      }

      session.state.departments = selectedIds
        .filter(id => flatMap.has(id))
        .map(id => {
          const f = flatMap.get(id)!
          return { dept_id: id, dept_name: f.label.trim(), dept_path: f.path }
        })

      if (session.state.departments.length === 0) {
        return { action: 'retry', message: '选择的部门无效，请重新选择。' }
      }

      return { action: 'next' }
    },
  }

  // ── Step: select_visibility_mode — 选择组织默认或同公司互见 ─────────────

  const selectVisibilityModeHandler: StepHandler = {
    /** 展示 Agent 支持的两种成员可见性模式。 */
    async enter(session) {
      const companyId = await getAgentCompanyId(session.agent_id)
      return {
        step: 'select_visibility_mode',
        text: '请选择 agent 的成员可见性：',
        input_type: 'select' as const,
        options: [
          {
            id: 'default',
            label: '默认（按组织关系）',
            description: '沿用同部门、直属上下级等现有可见性规则',
          },
          ...(companyId ? [{
            id: 'company',
            label: '同公司互相可见',
            description: '该 Agent 与所属公司内全部有效成员双向可见',
          }] : []),
        ],
      }
    },
    /** 校验并保存所选可见性模式。 */
    async handle(session, input) {
      const companyId = await getAgentCompanyId(session.agent_id)
      const modes = companyId ? ['default', 'company'] as const : ['default'] as const
      const selected = resolveSelectedIds(input, [...modes])[0]
      if (selected !== 'default' && selected !== 'company') {
        return { action: 'retry', message: '请选择有效的成员可见性模式。' }
      }
      session.state.visibility_mode = selected
      return { action: 'next' }
    },
  }

  // ── Step: set_role_desc — 为每个已选部门分别填写职责描述 ─────────────────

  const setRoleDescHandler: StepHandler = {
    /** 展示已选部门列表,每个部门一个独立输入框。 */
    async enter(session) {
      const depts = session.state.departments
      const existing = session.state.role_descs ?? {}
      return {
        step: 'set_role_desc',
        text: '请分别为 agent 在下列部门的职责填写描述：',
        input_type: 'multi_text' as const,
        fields: depts.map(d => ({
          id: d.dept_id,
          label: d.dept_path,
          placeholder: '例如：负责 code review、API 设计和技术方案评审',
          initial: existing[d.dept_id] ?? '',
        })),
      }
    },
    /**
     * 支持两种输入形态:
     *  - multi_text:按部门映射保存到 state.role_descs
     *  - text(兼容):把整段文本保存到 state.role_desc,所有部门共享
     */
    async handle(session, input) {
      if (input.type === 'multi_text') {
        const raw = input.texts ?? {}
        const validDeptIds = new Set(session.state.departments.map(d => d.dept_id))
        const cleaned: Record<string, string> = {}
        for (const [id, text] of Object.entries(raw)) {
          if (!validDeptIds.has(id)) continue
          const t = text.trim()
          if (t) cleaned[id] = t
        }
        // 每个部门都必须填写职责,不允许留空。
        const missing = session.state.departments.filter(d => !cleaned[d.dept_id])
        if (missing.length > 0) {
          return {
            action: 'retry',
            message: `请为以下部门填写职责描述：${missing.map(d => d.dept_path).join('、')}`,
          }
        }
        session.state.role_descs = cleaned
        return { action: 'next' }
      }

      const text = input.text?.trim()
      if (!text) {
        return { action: 'retry', message: '请输入职责描述。' }
      }
      // 文本兜底:所有部门共用同一段描述
      session.state.role_desc = text
      session.state.role_descs = Object.fromEntries(
        session.state.departments.map(d => [d.dept_id, text]),
      )
      return { action: 'next' }
    },
  }

  // ── Step: select_template — 单选一个 agent 能力模板 ─────────────────────

  const selectTemplateHandler: StepHandler = {
    /** 查询所有可用模板，生成单选引导消息。 */
    async enter() {
      const templates = await db.select({
        id: agentTemplates.id,
        name: agentTemplates.name,
        description: agentTemplates.description,
        isDefault: agentTemplates.isDefault,
      }).from(agentTemplates)

      if (templates.length === 0) {
        return {
          step: 'select_template',
          text: '当前没有可用的模板，请先在系统中维护后重试。',
          input_type: 'text' as const,
        }
      }

      return {
        step: 'select_template',
        text: '请选择 agent 的能力模板：',
        input_type: 'select' as const,
        options: templates.map(t => ({
          id: t.id,
          label: `${t.name}${t.isDefault ? ' (默认)' : ''}`,
          description: t.description ?? undefined,
        })),
      }
    },
    /** 解析用户选中的模板 ID，写入 session.state.template_id/template_name。 */
    async handle(session, input) {
      const templates = await db.select({ id: agentTemplates.id, name: agentTemplates.name }).from(agentTemplates)
      if (templates.length === 0) {
        return { action: 'retry', message: '当前没有可用的模板，请先在系统中维护后重试。' }
      }

      const selectedIds = resolveSelectedIds(input, templates.map(t => t.id))
      const match = selectedIds.length ? templates.find(t => t.id === selectedIds[0]) : null
      if (!match) {
        return { action: 'retry', message: '无效的模板选择，请重新选择。' }
      }

      session.state.template_id = match.id
      session.state.template_name = match.name
      return { action: 'next' }
    },
  }

  // ── Step: feishu_manage_permission — 为已绑定应用申请管理权限 ──────────────

  const feishuManagePermissionHandler: StepHandler = {
    /** 创建已有应用权限更新会话，并展示飞书授权入口。 */
    async enter(session) {
      const progress = await getFeishuAppSetupProgress(session.agent_id)
      if (!progress.bound) {
        return {
          step: 'feishu_manage_permission',
          text: '当前 Agent 未绑定飞书应用，将跳过飞书权限配置。',
          input_type: 'confirm' as const,
          allow_edit: false,
          confirm_label: '继续',
        }
      }
      if (progress.managementPermissionSubmitted) {
        return {
          step: 'feishu_manage_permission',
          text: '“修改应用信息”权限申请已提交。请等待企业管理员审核通过后继续下一步。',
          input_type: 'confirm' as const,
          allow_edit: false,
          confirm_label: '已审核通过，继续',
        }
      }

      try {
        const permissionSession = await feishuManagementPermissionService.createSession(
          session.agent_id,
          `onboarding:${session.id}`,
        )
        return {
          step: 'feishu_manage_permission',
          text: '请打开飞书授权页，为当前机器人申请“修改应用信息”权限并提交版本。扫码确认完成后回到这里继续。',
          input_type: 'confirm' as const,
          action_url: permissionSession.verificationUrl,
          action_label: '打开飞书权限申请',
          allow_edit: false,
          confirm_label: '已提交权限申请',
        }
      } catch (error) {
        return {
          step: 'feishu_manage_permission',
          text: `权限申请链接生成失败：${error instanceof Error ? error.message : String(error)}。请稍后重试。`,
          input_type: 'confirm' as const,
          allow_edit: false,
          confirm_label: '重试',
        }
      }
    },
    /** 确认权限申请已提交后进入能力配置步骤。 */
    async handle(session, input) {
      if (input.type !== 'confirm_yes') return { action: 'retry', message: '请先完成飞书权限申请。' }
      const progress = await getFeishuAppSetupProgress(session.agent_id)
      if (!progress.bound) return { action: 'next' }
      if (!progress.managementPermissionSubmitted) {
        return { action: 'retry', message: '尚未检测到权限申请已提交，请完成飞书授权后重试。' }
      }
      session.state.feishu_management_permission_submitted = true
      return { action: 'next' }
    },
  }

  // ── Step: feishu_group_collaboration — 开启互邀并申请群消息权限 ──────────

  const feishuGroupCollaborationHandler: StepHandler = {
    /** 提示用户确认管理权限已审核，随后由系统自动提交群协作配置。 */
    async enter(session) {
      const progress = await getFeishuAppSetupProgress(session.agent_id)
      if (!progress.bound) {
        return {
          step: 'feishu_group_collaboration',
          text: '当前 Agent 未绑定飞书应用，将跳过飞书群协作配置。',
          input_type: 'confirm' as const,
          allow_edit: false,
          confirm_label: '继续',
        }
      }
      if (progress.groupCollaborationSubmitted) {
        return {
          step: 'feishu_group_collaboration',
          text: '机器人互邀能力和群消息权限版本已经提交审核。',
          input_type: 'confirm' as const,
          allow_edit: false,
          confirm_label: '继续',
        }
      }
      return {
        step: 'feishu_group_collaboration',
        text: '确认“修改应用信息”权限已审核通过后，系统将自动开启“允许被其他机器人邀请进群”，申请群消息权限并提交新版本审核。',
        input_type: 'confirm' as const,
        allow_edit: false,
        confirm_label: '自动配置并提交审核',
      }
    },
    /** 调用飞书应用管理接口完成能力配置、权限申请和版本提交。 */
    async handle(session, input) {
      if (input.type !== 'confirm_yes') return { action: 'retry', message: '请确认后继续。' }
      const progress = await getFeishuAppSetupProgress(session.agent_id)
      if (!progress.bound) return { action: 'next' }
      if (!progress.groupCollaborationSubmitted) {
        try {
          await configureAndPublishFeishuGroupCollaboration(session.agent_id)
        } catch (error) {
          console.warn('[Onboarding] failed to configure Feishu group collaboration', {
            agentId: session.agent_id,
            error,
          })
          const errorMessage = error instanceof Error ? error.message : String(error)
          const retryHint = isFeishuManagementPermissionPendingError(error)
            ? ''
            : '请确认“修改应用信息”权限已审核通过后重试。'
          return {
            action: 'retry',
            message: `自动配置失败：${errorMessage}。${retryHint}`,
          }
        }
      }
      session.state.feishu_group_collaboration_submitted = true
      return { action: 'next' }
    },
  }

  // ── Step: confirm — 展示配置摘要，用户确认后完成或跳回修改 ──────────────

  const confirmHandler: StepHandler = {
    /** 汇总已收集的部门、职责、模板、项目配置生成确认摘要。 */
    async enter(session) {
      const { departments: depts, visibility_mode, role_descs, role_desc, template_name } = session.state
      const summary: Record<string, string> = {}

      summary['所属部门'] = depts.map(d => d.dept_path).join('\n')
      summary['成员可见性'] = visibility_mode === 'company' ? '同公司互相可见' : '默认（按组织关系）'
      // 职责描述:优先按部门分别展示;老会话只有共享 role_desc 时保持原有展示形态。
      if (role_descs && Object.keys(role_descs).length > 0) {
        summary['职责描述'] = depts
          .map(d => `${d.dept_path}: ${role_descs[d.dept_id] ?? (role_desc ?? '')}`)
          .join('\n')
      } else {
        summary['职责描述'] = role_desc ?? ''
      }
      summary['能力模板'] = template_name ?? ''
      if (session.state.feishu_management_permission_submitted) {
        summary['飞书应用管理权限'] = '已提交申请'
      }
      if (session.state.feishu_group_collaboration_submitted) {
        summary['飞书群协作配置'] = '已提交审核'
      }

      return {
        step: 'confirm',
        text: '请确认以下配置：',
        input_type: 'confirm' as const,
        summary,
      }
    },
    /** 确认 → done 完成；修改 → jump 跳回对应步骤。 */
    async handle(_session, input) {
      if (input.type === 'confirm_yes') return { action: 'done' }
      if (input.type === 'confirm_edit' && input.edit_target) {
        return { action: 'jump', target: input.edit_target }
      }
      return { action: 'retry', message: '请确认配置或选择要修改的项目。' }
    },
  }

  // ── Handler Registry ────────────────────────────────────────────────────

  const STEP_HANDLERS: Record<OnboardingStep, StepHandler> = {
    welcome: welcomeHandler,
    select_departments: selectDepartmentsHandler,
    select_visibility_mode: selectVisibilityModeHandler,
    set_role_desc: setRoleDescHandler,
    select_template: selectTemplateHandler,
    feishu_manage_permission: feishuManagePermissionHandler,
    feishu_group_collaboration: feishuGroupCollaborationHandler,
    confirm: confirmHandler,
  }

  /** 按步骤顺序返回下一步，并跳过渠道未绑定的可选步骤。 */
  async function nextStep(session: OnboardingSession): Promise<OnboardingStep | null> {
    const progress = await getFeishuAppSetupProgress(session.agent_id)
    return resolveNextOnboardingStep(session.step, {
      feishuBound: progress.bound,
    })
  }

  return { STEP_HANDLERS, nextStep }
}

export type OnboardingMachine = ReturnType<typeof createOnboardingMachine>
