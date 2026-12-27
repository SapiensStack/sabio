/**
 * Agent OnBoarding 引导流程 — 对外 API
 *
 * 本模块是引导功能的唯一入口，只与 Sabio 世界（person / agent / Sabio 消息）打交道：
 *   1. Session CRUD（create / get / skip）
 *   2. 消息拦截 tryInterceptOnboarding（由 services/message.ts 调用）
 *
 * 外部渠道的协议翻译（例如飞书交互卡片渲染、卡片回调转 Sabio 文本）在各自的
 * ChannelAdapter 内部完成，本模块**不感知任何 channel**。
 */
import { nanoid } from 'nanoid'
import { and, count as drizzleCount, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { Db } from '../../db/index.js'
import { onboardingSessions, users } from '../../db/schema.js'
import { batchUpsertReadStatus } from '../../db/repository.js'
import { createOnboardingMachine } from './machine.js'
import { encodeGuide, parseUserInput } from './protocol.js'
import { createApplyOnboardingConfig } from './apply.js'
import type {
  OnboardingSession, OnboardingStep, OnboardingState,
  ParsedInput, GuideMessage,
} from './types.js'

/**
 * 出站消息发送函数的最小接口。由调用方（services/message.ts）注入，
 * 避免 onboarding 反向依赖 message.ts 形成模块循环依赖。
 * 结构与 sendMessage 参数子集兼容，返回值不关心。
 */
export type OnboardingMessageSender = (params: {
  fromId: string
  fromKind: 'agent'
  kind: 'direct'
  to: string
  content: string
  sourceMessageId?: string
}) => Promise<unknown>

export interface OnboardingServiceDependencies {
  database: Db
  agentRestartImpact: Pick<import('../agentRestartImpact.js').AgentRestartImpactService, 'requestAffectedAgentRestart'>
}

/** 管理后台引导会话列表的分页查询参数。 */
export interface ListOnboardingSessionsParams {
  page: number
  pageSize: number
  status?: OnboardingSession['status']
}

/**
 * 拦截结果：
 *   - `null`：不属于引导流程，继续走 sendMessage 正常路径
 *   - `{ conflict: true }`：另一个 person 试图在活跃 session 期间对话，短路返回 ONBOARDING_IN_PROGRESS
 *   - `{ intercepted: true, drive() }`：属于引导流程，person 消息应按正常入站落库/推送，
 *     sendMessage 完成落库后应调用 `drive(msgId, sender)` 让领域层推进状态机；
 *     sender 由 sendMessage 自身传入（依赖注入），避免 onboarding 反向 import message.ts
 */
export type OnboardingInterception =
  | null
  | { conflict: true }
  | { intercepted: true; drive: (personMessageId: string, sender: OnboardingMessageSender) => Promise<void> }

// ── Session CRUD ─────────────────────────────────────────────────────────

/** 引导会话创建失败时返回稳定的业务错误，供 REST 与自动注册入口统一处理。 */
export class OnboardingCreateError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly errorCode: 'ONBOARDING_AGENT_NOT_FOUND' | 'ONBOARDING_AGENT_REQUIRED',
  ) {
    super(message)
    this.name = 'OnboardingCreateError'
  }
}

export function createOnboardingService(dependencies: OnboardingServiceDependencies) {
  const db = dependencies.database
  const { STEP_HANDLERS, nextStep } = createOnboardingMachine(dependencies)
  const applyOnboardingConfig = createApplyOnboardingConfig(dependencies)

  /** 为指定 agent 创建 onboarding 会话。若已有活跃会话则复用并返回其 ID。 */
  async function createOnboarding(agentId: string): Promise<string> {
    const agent = (await db
      .select({ kind: users.kind, visibility_mode: users.visibility_mode })
      .from(users)
      .where(and(eq(users.id, agentId), isNull(users.deleted_at)))
      .limit(1))[0]
    if (!agent) {
      throw new OnboardingCreateError('Agent member not found', 404, 'ONBOARDING_AGENT_NOT_FOUND')
    }
    if (agent.kind !== 'agent') {
      throw new OnboardingCreateError('Onboarding is only available for agent members', 400, 'ONBOARDING_AGENT_REQUIRED')
    }

    const existing = (await db.select({ id: onboardingSessions.id })
      .from(onboardingSessions)
      .where(and(
        eq(onboardingSessions.agent_id, agentId),
        inArray(onboardingSessions.status, ['pending', 'active']),
      ))
      .limit(1))[0]

    if (existing) return existing.id

    const id = `onboard_${nanoid(12)}`
    const now = Date.now()
    await db.insert(onboardingSessions).values({
      id,
      agent_id: agentId,
      step: 'welcome',
      state: {
        departments: [],
        visibility_mode: agent.visibility_mode === 'company' ? 'company' : 'default',
      },
      status: 'pending',
      created_at: now,
      updated_at: now,
    })
    return id
  }

  /** 查询指定 agent 当前活跃的 onboarding 会话（pending/active），不存在返回 null。 */
  async function getOnboardingStatus(agentId: string): Promise<OnboardingSession | null> {
    const agent = (await db.select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, agentId), eq(users.kind, 'agent'), isNull(users.deleted_at)))
      .limit(1))[0]
    if (!agent) return null

    const row = (await db.select()
      .from(onboardingSessions)
      .where(and(
        eq(onboardingSessions.agent_id, agentId),
        inArray(onboardingSessions.status, ['pending', 'active']),
      ))
      .limit(1))[0]

    return row ? rowToSession(row) : null
  }

  /** 跳过指定 agent 的活跃 onboarding 会话，将状态置为 skipped。 */
  async function skipOnboarding(agentId: string): Promise<void> {
    await db.update(onboardingSessions)
      .set({ status: 'skipped', updated_at: Date.now() })
      .where(and(
        eq(onboardingSessions.agent_id, agentId),
        inArray(onboardingSessions.status, ['pending', 'active']),
      ))
  }

  /** 分页查询全部 Agent 引导记录，并补充 Agent 与引导成员名称。 */
  async function listOnboardingSessions(params: ListOnboardingSessionsParams): Promise<{
    items: Array<typeof onboardingSessions.$inferSelect & { agent_name: string | null; person_name: string | null }>
    total: number
  }> {
    const where = params.status ? eq(onboardingSessions.status, params.status) : undefined
    const offset = (params.page - 1) * params.pageSize
    const [rows, totalRows] = await Promise.all([
      db.select().from(onboardingSessions)
        .where(where)
        .orderBy(desc(onboardingSessions.updated_at))
        .limit(params.pageSize)
        .offset(offset),
      db.select({ total: drizzleCount() }).from(onboardingSessions).where(where),
    ])
    const relatedUserIds = Array.from(new Set(
      rows.flatMap(row => [row.agent_id, row.person_id].filter((id): id is string => Boolean(id))),
    ))
    const relatedUsers = relatedUserIds.length > 0
      ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, relatedUserIds))
      : []
    const userNameMap = new Map(relatedUsers.map(user => [user.id, user.name]))

    return {
      items: rows.map(row => ({
        ...row,
        agent_name: userNameMap.get(row.agent_id) ?? null,
        person_name: row.person_id ? (userNameMap.get(row.person_id) ?? null) : null,
      })),
      total: totalRows[0]?.total ?? 0,
    }
  }

  /** 将指定记录恢复为唯一活跃的初始引导会话；记录不存在时返回 false。 */
  async function resetOnboardingSession(sessionId: string): Promise<boolean> {
    const session = (await db.select({
      id: onboardingSessions.id,
      agent_id: onboardingSessions.agent_id,
      visibility_mode: users.visibility_mode,
    })
      .from(onboardingSessions)
      .innerJoin(users, and(
        eq(users.id, onboardingSessions.agent_id),
        eq(users.kind, 'agent'),
        isNull(users.deleted_at),
      ))
      .where(eq(onboardingSessions.id, sessionId))
      .limit(1))[0]
    if (!session) return false

    const now = Date.now()
    await db.transaction(async (tx) => {
      await tx.update(onboardingSessions)
        .set({ status: 'skipped', updated_at: now })
        .where(and(
          eq(onboardingSessions.agent_id, session.agent_id),
          ne(onboardingSessions.id, session.id),
          inArray(onboardingSessions.status, ['pending', 'active']),
        ))
      await tx.update(onboardingSessions)
        .set({
          person_id: null,
          step: 'welcome',
          state: {
            departments: [],
            visibility_mode: session.visibility_mode === 'company' ? 'company' : 'default',
          },
          status: 'pending',
          updated_at: now,
        })
        .where(eq(onboardingSessions.id, session.id))
    })
    return true
  }

  /** 将数据库行映射为类型安全的 OnboardingSession 对象。 */
  function rowToSession(row: typeof onboardingSessions.$inferSelect): OnboardingSession {
    return {
      id: row.id,
      agent_id: row.agent_id,
      person_id: row.person_id,
      step: row.step as OnboardingStep,
      state: (row.state ?? { departments: [] }) as OnboardingState,
      status: row.status as OnboardingSession['status'],
      created_at: row.created_at,
      updated_at: row.updated_at,
    }
  }

  // ── 状态机驱动 ────────────────────────────────────────────────────────────

  /**
   * 状态机核心驱动函数。
   * input 为 null 时发送当前步骤的 enter 引导消息（首次进入）；
   * 否则将用户输入交给步骤 handler 处理，根据返回的 StepAction 执行流转。
   * 出站引导消息由调用方注入的 sender 发出，onboarding 不直接依赖 message 模块。
   */
  async function driveSession(
    session: OnboardingSession,
    input: ParsedInput | null,
    sourceMessageId: string,
    sendMessage: OnboardingMessageSender,
  ): Promise<void> {
    const sendGuide = async (guide: GuideMessage): Promise<void> => {
      await sendMessage({
        fromId: session.agent_id,
        fromKind: 'agent',
        kind: 'direct',
        to: session.person_id!,
        content: encodeGuide(session.id, guide),
        sourceMessageId,
      })
    }

    console.info('[Onboarding] driveSession enter', {
      sessionId: session.id,
      agentId: session.agent_id,
      personId: session.person_id,
      step: session.step,
      status: session.status,
      inputIsNull: input === null,
      inputType: input?.type ?? null,
      inputText: input?.text ?? null,
      inputValues: input?.values ?? null,
      sourceMessageId,
    })

    if (input === null) {
      const handler = STEP_HANDLERS[session.step]
      const guide = await handler.enter(session)
      console.info('[Onboarding] first enter, send guide only', {
        sessionId: session.id,
        step: session.step,
      })
      await sendGuide(guide)
      return
    }

    const handler = STEP_HANDLERS[session.step]
    const result = await handler.handle(session, input)
    console.info('[Onboarding] handler result', {
      sessionId: session.id,
      step: session.step,
      action: result.action,
      // @ts-expect-error - message/target 仅部分 action 存在
      message: result.message ?? null,
      // @ts-expect-error
      target: result.target ?? null,
    })

    switch (result.action) {
      case 'retry': {
        await sendGuide({ step: session.step, text: result.message, input_type: 'text' })
        const guide = await handler.enter(session)
        await sendGuide(guide)
        break
      }
      case 'next': {
        const next = await nextStep(session)
        console.info('[Onboarding] transition next', {
          sessionId: session.id,
          from: session.step,
          to: next,
        })
        if (!next) {
          await completeOnboarding(session)
          await sendGuide({ step: 'confirm', text: '配置已完成！Agent 现在可以正常工作了。', input_type: 'done' })
          return
        }
        session.step = next
        await persistSession(session)
        const guide = await STEP_HANDLERS[next].enter(session)
        await sendGuide(guide)
        break
      }
      case 'jump': {
        session.step = result.target
        await persistSession(session)
        const guide = await STEP_HANDLERS[result.target].enter(session)
        await sendGuide(guide)
        break
      }
      case 'done': {
        await completeOnboarding(session)
        await sendGuide({ step: 'confirm', text: '配置已完成！Agent 现在可以正常工作了。', input_type: 'done' })
        break
      }
    }
  }

  /** 将 session 的当前状态（step/state/status/person_id）持久化到数据库。 */
  async function persistSession(session: OnboardingSession): Promise<void> {
    await db.update(onboardingSessions).set({
      step: session.step,
      state: session.state,
      status: session.status,
      person_id: session.person_id,
      updated_at: Date.now(),
    }).where(eq(onboardingSessions.id, session.id))
  }

  /** 完成引导：调用 applyOnboardingConfig 写入配置，然后将 session 状态置为 completed。 */
  async function completeOnboarding(session: OnboardingSession): Promise<void> {
    try {
      await applyOnboardingConfig(session.agent_id, session.state)
    } catch (err) {
      console.error('[Onboarding] Failed to apply config:', err)
    }
    session.status = 'completed'
    await db.update(onboardingSessions).set({
      status: 'completed',
      updated_at: Date.now(),
    }).where(eq(onboardingSessions.id, session.id))
  }

  // ── 消息拦截（services/message.ts 调用）─────────────────────────────────

  /**
   * 消息拦截入口。仅在 person → agent 的 direct 消息且目标 agent 存在活跃引导会话时接管。
   *
   * 领域层只关心 Sabio 语义（fromId/kind/to/content），不感知任何外部渠道信息。
   * 消息本身的落库、WS 推送、幂等去重全部由 sendMessage 主流程完成；
   * 本函数返回 drive 回调，供 sendMessage 在 person 消息落库成功后触发状态机推进。
   */
  async function tryInterceptOnboarding(params: {
    fromId: string
    fromKind?: 'agent' | 'person'
    kind: 'direct' | 'group'
    to: string
    content: string
  }): Promise<OnboardingInterception> {
    console.info('[Onboarding] tryInterceptOnboarding called', {
      fromId: params.fromId,
      fromKind: params.fromKind,
      kind: params.kind,
      to: params.to,
      contentPreview: params.content.slice(0, 80),
    })
    if (params.kind !== 'direct') return null
    if (params.fromKind && params.fromKind !== 'person') return null

    const targetAgent = (await db.select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, params.to), eq(users.kind, 'agent'), isNull(users.deleted_at)))
      .limit(1))[0]
    if (!targetAgent) return null

    if (!params.fromKind) {
      const sender = (await db.select({ kind: users.kind })
        .from(users)
        .where(eq(users.id, params.fromId))
        .limit(1))[0]
      if (sender?.kind !== 'person') return null
    }

    const row = (await db.select()
      .from(onboardingSessions)
      .where(and(
        eq(onboardingSessions.agent_id, params.to),
        inArray(onboardingSessions.status, ['pending', 'active']),
      ))
      .limit(1))[0]

    if (!row) {
      console.info('[Onboarding] no active session for target agent', { to: params.to })
      return null
    }

    const session = rowToSession(row)
    console.info('[Onboarding] active session matched', {
      sessionId: session.id,
      step: session.step,
      status: session.status,
      personIdBefore: session.person_id,
      rowStatus: row.status,
    })

    // 首次交互锁定 person；已锁定但不匹配则冲突。
    // wasFirstInteraction 判断"这是不是本 session 的首个入站消息"，用于决定
    // 是发送首个 step 的 enter 引导，还是把消息作为用户输入推进状态机。
    // 只用 row.status === 'pending' 判断不可靠：session 可能是通过外部脚本/迁移
    // 插入的，person_id 已预填但 status 仍留在 pending，导致每次都被当作首次交互，
    // 永远只重发欢迎消息、状态机永不推进。
    const wasFirstInteraction = !session.person_id
    if (!session.person_id) {
      session.person_id = params.fromId
      session.status = 'active'
      await persistSession(session)
    } else if (session.person_id !== params.fromId) {
      console.warn('[Onboarding] person conflict', {
        sessionId: session.id,
        lockedPersonId: session.person_id,
        requesterId: params.fromId,
      })
      return { conflict: true }
    } else if (session.status === 'pending') {
      // person_id 已绑定但状态还停在 pending（异常数据 / 外部迁移）：修正为 active，
      // 避免每次进来都被当作首次交互。
      session.status = 'active'
      await persistSession(session)
    }

    const content = params.content

    return {
      intercepted: true,
      drive: async (personMessageId: string, sender: OnboardingMessageSender) => {
        console.info('[Onboarding] drive callback invoked', {
          sessionId: session.id,
          step: session.step,
          wasFirstInteraction,
          personMessageId,
        })
        if (wasFirstInteraction) {
          await driveSession(session, null, personMessageId, sender)
        } else {
          await driveSession(session, parseUserInput(content), personMessageId, sender)
        }
        // 引导路径下，agent 侧不会收到 WS 推送（被主流程刻意跳过以避免 LLM 触发），
        // 因此客户端 markRead 回调永远不会被走。这里显式为 agent 更新对该 person 的已读时间戳,
        // 保证引导交互产生的 person 消息不会一直挂在未读列表里。
        await batchUpsertReadStatus(session.agent_id, [{
          kind: 'direct',
          peerId: session.person_id!,
          lastReadAt: Date.now(),
        }])
      },
    }
  }

  return {
    createOnboarding,
    getOnboardingStatus,
    skipOnboarding,
    listOnboardingSessions,
    resetOnboardingSession,
    tryInterceptOnboarding,
  }
}

export type OnboardingService = ReturnType<typeof createOnboardingService>
