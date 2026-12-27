/**
 * Agent OnBoarding 引导流程 — 类型定义
 *
 * Onboarding 领域层只关心 Sabio 世界的对象和 Sabio 消息格式；
 * 外部渠道（如飞书交互卡片）的协议翻译由各自的 ChannelAdapter 负责，
 * 在此文件内不再有任何渠道特化的类型。
 */

// ── 步骤 ──────────────────────────────────────────────────────────────────

export const ONBOARDING_STEPS = [
  'welcome',
  'select_departments',
  'select_visibility_mode',
  'set_role_desc',
  'select_template',
  'feishu_manage_permission',
  'feishu_group_collaboration',
  'confirm',
] as const

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

// ── Session State ─────────────────────────────────────────────────────────

export interface DepartmentSelection {
  dept_id: string
  dept_name: string
  dept_path: string
}

export interface OnboardingState {
  departments: DepartmentSelection[]

  /** Agent 成员可见性模式：默认按组织关系，company 表示同公司双向可见。 */
  visibility_mode?: 'default' | 'company'

  /**
   * 每个已选部门单独的职责描述,key 为 dept_id。
   * 优先级高于 role_desc:apply 时 role_descs[dept_id] 优先,缺失回退 role_desc。
   * 为方便老会话向前兼容,两个字段并存。
   */
  role_descs?: Record<string, string>

  /** 兼容字段:早期版本所有部门共用一段职责描述;新流程按部门分别填写。 */
  role_desc?: string

  template_id?: string
  template_name?: string

  /** 飞书“修改应用信息”权限申请已通过扫码流程提交。 */
  feishu_management_permission_submitted?: boolean

  /** 飞书多 Agent 群聊能力与权限版本已提交审核。 */
  feishu_group_collaboration_submitted?: boolean
}

export interface OnboardingSession {
  id: string
  agent_id: string
  person_id: string | null
  step: OnboardingStep
  state: OnboardingState
  status: 'pending' | 'active' | 'completed' | 'skipped'
  created_at: number
  updated_at: number
}

// ── Guide Message（状态机产出的渠道无关引导载荷）─────────────────────────
// 通过 protocol.encodeGuide 编码进 Sabio 消息的 sabio://onboarding meta，
// Web 前端和外部渠道 adapter 各自解读该载荷进行本地渲染。

export interface GuideOption {
  id: string
  label: string
  group?: string
  description?: string
}

export type GuideInputType = 'select' | 'multi_select' | 'tree_multi_select' | 'text' | 'multi_text' | 'confirm' | 'done'

/** multi_text 使用:一组带 id/label 的输入框,每个独立填写。 */
export interface GuideTextField {
  id: string
  label: string
  placeholder?: string
  /** 只读回显时显示的初始文本(继承自 session.state 的历史答案)。 */
  initial?: string
}

export interface GuideMessage {
  step: OnboardingStep
  text: string
  input_type: GuideInputType
  options?: GuideOption[]
  /** tree_multi_select 使用：级联树结构；叶子/父节点都可勾选。 */
  tree?: DeptTreeNode[]
  /** tree_multi_select 使用：树所属的公司名，展示在选择器顶部。 */
  company_name?: string
  /** multi_text 使用:并列的输入框列表。 */
  fields?: GuideTextField[]
  summary?: Record<string, string>
  placeholder?: string
  /** 需要跳转到外部系统完成操作时展示的链接。 */
  action_url?: string
  action_label?: string
  /** confirm 卡片是否展示“修改已有配置”按钮，默认展示。 */
  allow_edit?: boolean
  confirm_label?: string
}

// ── Step Handler ──────────────────────────────────────────────────────────

export type StepAction =
  | { action: 'next' }
  | { action: 'jump'; target: OnboardingStep }
  | { action: 'retry'; message: string }
  | { action: 'done' }

export interface ParsedInput {
  type: 'select' | 'multi_select' | 'text' | 'multi_text' | 'confirm_yes' | 'confirm_edit'
  values?: string[]
  text?: string
  /** multi_text 使用:id -> 文本 的映射。 */
  texts?: Record<string, string>
  edit_target?: OnboardingStep
}

export interface StepHandler {
  enter(session: OnboardingSession): Promise<GuideMessage>
  handle(session: OnboardingSession, input: ParsedInput): Promise<StepAction>
}

// ── Department tree ───────────────────────────────────────────────────────

export interface DeptTreeNode {
  id: string
  name: string
  path: string
  children: DeptTreeNode[]
}
