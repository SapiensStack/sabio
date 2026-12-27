/**
 * Agent 统一重启协调器
 *
 * 职责：
 *  1. 合并同一 Agent 的多次重启需求（service / container 归并为 container）
 *  2. 判断 busy/idle 和运行状态，空闲时立即执行、忙碌时持久化等待
 *  3. 调用现有容器重启和服务重启能力
 *  4. 失败后更新重试时间
 *
 * 不直接发起容器/WS 操作，而是通过注入的执行函数解耦。
 */
import { nanoid } from 'nanoid'
import { eq, and, lte, inArray, isNotNull, sql } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { agentRestartJobs } from '../db/schema.js'
import { onlineUsers } from '../ws/index.js'
import { appendSabioMeta, buildSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { RestartTarget } from './agentRestartImpact.js'
import type { SystemNotificationService } from './systemNotification.js'

/** Agent 重启协调服务依赖。 */
export interface AgentRestartCoordinatorDependencies {
  database: Db
  agentWorkStatus: import('./agentWorkStatus.js').AgentWorkStatusService
  systemNotification: Pick<SystemNotificationService, 'sendSystemBroadcast'>
}

// ── 配置常量 ──────────────────────────────────────────────────────────────────

/** 失败后退避基数（毫秒） */
const RETRY_BACKOFF_BASE_MS = 10_000

/** 最大重试次数 */
const MAX_RETRY_ATTEMPTS = 5

/** 单次 processPendingBatch 最多领取的任务数 */
const BATCH_LIMIT = 20

// ── 活动状态集合：活动状态下 active_agent_id 有值，终态下置 NULL ────────────

const ACTIVE_STATUSES = ['pending', 'waiting_busy', 'executing'] as const
const TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled', 'skipped'] as const

// ── 类型 ──────────────────────────────────────────────────────────────────────

export interface EnqueueResult {
  restarted: string[]
  pending_busy: string[]
  not_running: string[]
  failed: string[]
}

/** 重启原因，存储为 JSON 数组元素 */
export interface RestartReason {
  [key: string]: unknown
  ts: number
}

// ── Logger 接口，由外部注入 ──────────────────────────────────────────────────

interface Logger {
  info(msg: string, ...args: any[]): void
  warn(msg: string, ...args: any[]): void
  error(msg: string | object, ...args: any[]): void
}

export function createAgentRestartCoordinator(dependencies: AgentRestartCoordinatorDependencies) {
  const db = dependencies.database
  let logger: Logger = console

  function setRestartCoordinatorLogger(l: Logger) {
    logger = l
  }

  // ── 容器重启执行函数，由外部注入 ──────────────────────────────────────────────

  type ContainerRestartFn = (userId: string) => Promise<void>
  let containerRestartFn: ContainerRestartFn | null = null

  function setContainerRestartFn(fn: ContainerRestartFn) {
    containerRestartFn = fn
  }

  /** 启动后台重启处理，并拦截任务领取、数据库访问等外围异常。 */
  function processAgentInBackground(agentId: string): void {
    void processAgent(agentId).catch(err => {
      logger.error({ err, agentId }, `[restart-coordinator] background processing failed for agent ${agentId}`)
    })
  }

  // ── 公共接口 ──────────────────────────────────────────────────────────────────

  /**
   * 入队重启任务。
   * 业务变更成功后调用，先按 agent_id 聚合，再写入或合并到任务表。
   */
  async function enqueue(targets: RestartTarget[], reason: RestartReason): Promise<EnqueueResult> {
    const result: EnqueueResult = { restarted: [], pending_busy: [], not_running: [], failed: [] }
    if (targets.length === 0) return result

    const now = Date.now()
    const onlineSet = new Set(onlineUsers())
    const workStatuses = dependencies.agentWorkStatus.getAgentWorkStatusSnapshot()

    // 按 agent_id 聚合，取最高优先级的 restart_type
    const agentMap = new Map<string, 'service' | 'container'>()
    for (const t of targets) {
      const existing = agentMap.get(t.agentId)
      if (existing === 'container') continue
      agentMap.set(t.agentId, t.restartType)
    }

    for (const [agentId, restartType] of agentMap) {
      try {
        // 查询是否已有活动任务
        const [existingJob] = await db
          .select()
          .from(agentRestartJobs)
          .where(eq(agentRestartJobs.active_agent_id, agentId))

        if (existingJob) {
          // 合并：升级 restart_type，追加 reason
          const mergedType = restartType === 'container' || existingJob.restart_type === 'container'
            ? 'container' : 'service'
          const existingReasons = (existingJob.reasons ?? []) as object[]
          await db.update(agentRestartJobs)
            .set({
              restart_type: mergedType,
              reasons: [...existingReasons, reason],
              config_revision: now,
              updated_at: now,
            })
            .where(eq(agentRestartJobs.id, existingJob.id))

          // 状态分类沿用原任务状态
          classifyResult(result, existingJob.status, agentId)
        } else {
          // 创建新任务
          const isOnline = onlineSet.has(agentId)
          const workStatus = workStatuses[agentId]
          let status: string
          if (!isOnline) {
            status = 'skipped'
          } else if (workStatus === 'busy') {
            status = 'waiting_busy'
          } else {
            status = 'pending'
          }

          const jobId = `rj_${nanoid(16)}`
          await db.insert(agentRestartJobs).values({
            id: jobId,
            agent_id: agentId,
            active_agent_id: status === 'skipped' ? null : agentId,
            restart_type: restartType,
            reasons: [reason],
            config_revision: now,
            status,
            attempts: 0,
            next_run_at: now,
            created_at: now,
            updated_at: now,
          })

          classifyResult(result, status, agentId)

          // pending 任务立即尝试执行
          if (status === 'pending') {
            processAgentInBackground(agentId)
          }
        }
      } catch (err) {
        logger.error({ err, agentId }, `[restart-coordinator] enqueue failed for agent ${agentId}`)
        result.failed.push(agentId)
      }
    }

    return result
  }

  /**
   * 处理单个 Agent 的待重启任务（合并窗口到期或 idle 事件触发时调用）
   */
  async function processAgent(agentId: string): Promise<void> {
    const now = Date.now()

    // 原子领取：仅当 pending 且合并窗口到期时更新为 executing
    const updateResult = await db.update(agentRestartJobs)
      .set({ status: 'executing', updated_at: now })
      .where(and(
        eq(agentRestartJobs.active_agent_id, agentId),
        inArray(agentRestartJobs.status, ['pending']),
        lte(agentRestartJobs.next_run_at, now),
      ))

    if (updateResult[0].affectedRows === 0) return

    // 重新读取任务
    const [job] = await db
      .select()
      .from(agentRestartJobs)
      .where(and(eq(agentRestartJobs.active_agent_id, agentId), eq(agentRestartJobs.status, 'executing')))
    if (!job) return

    // 再次确认 Agent 工作状态
    const workStatuses = dependencies.agentWorkStatus.getAgentWorkStatusSnapshot()
    if (workStatuses[agentId] === 'busy') {
      await db.update(agentRestartJobs)
        .set({ status: 'waiting_busy', updated_at: Date.now() })
        .where(eq(agentRestartJobs.id, job.id))
      logger.info(`[restart-coordinator] agent ${agentId} became busy, deferred`)
      return
    }

    // 执行重启
    try {
      if (job.restart_type === 'container') {
        await executeContainerRestart(agentId)
      } else {
        await executeServiceRestart(agentId)
      }

      // 成功：终态
      await db.update(agentRestartJobs)
        .set({
          status: 'succeeded',
          active_agent_id: null,
          updated_at: Date.now(),
        })
        .where(eq(agentRestartJobs.id, job.id))
      logger.info(`[restart-coordinator] ${job.restart_type} restart succeeded for agent ${agentId}`)
    } catch (err: any) {
      const attempts = job.attempts + 1
      const nextStatus = attempts >= MAX_RETRY_ATTEMPTS ? 'failed' : 'pending'
      const nextRunAt = Date.now() + RETRY_BACKOFF_BASE_MS * Math.pow(2, Math.min(attempts - 1, 4))

      await db.update(agentRestartJobs)
        .set({
          status: nextStatus,
          active_agent_id: nextStatus === 'failed' ? null : agentId,
          attempts,
          next_run_at: nextRunAt,
          last_error: err?.message ?? 'Unknown error',
          updated_at: Date.now(),
        })
        .where(eq(agentRestartJobs.id, job.id))
      logger.error({ err, agentId }, `[restart-coordinator] ${job.restart_type} restart failed for agent ${agentId}, attempt ${attempts}`)
    }
  }

  /**
   * 批量扫描到期任务（scheduler 兜底调用）
   */
  async function processPendingBatch(): Promise<void> {
    const now = Date.now()

    // 查找到期的 pending 任务
    const pendingJobs = await db
      .select({ agent_id: agentRestartJobs.agent_id })
      .from(agentRestartJobs)
      .where(and(
        inArray(agentRestartJobs.status, ['pending']),
        lte(agentRestartJobs.next_run_at, now),
        isNotNull(agentRestartJobs.active_agent_id),
      ))
      .limit(BATCH_LIMIT)

    for (const job of pendingJobs) {
      await processAgent(job.agent_id)
    }

    // 处理 waiting_busy 中已变为 idle 的任务
    const waitingJobs = await db
      .select({ agent_id: agentRestartJobs.agent_id })
      .from(agentRestartJobs)
      .where(and(
        eq(agentRestartJobs.status, 'waiting_busy'),
        isNotNull(agentRestartJobs.active_agent_id),
      ))
      .limit(BATCH_LIMIT)

    if (waitingJobs.length > 0) {
      const workStatuses = dependencies.agentWorkStatus.getAgentWorkStatusSnapshot()
      const onlineSet = new Set(onlineUsers())
      for (const job of waitingJobs) {
        if (!onlineSet.has(job.agent_id)) continue
        if (workStatuses[job.agent_id] !== 'busy') {
          // 转为 pending 并立即处理
          await db.update(agentRestartJobs)
            .set({ status: 'pending', next_run_at: Date.now(), updated_at: Date.now() })
            .where(and(
              eq(agentRestartJobs.active_agent_id, job.agent_id),
              eq(agentRestartJobs.status, 'waiting_busy'),
            ))
          await processAgent(job.agent_id)
        }
      }
    }
  }

  /**
   * Agent 从 busy 变为 idle 时的通知入口
   */
  async function notifyAgentIdle(agentId: string): Promise<void> {
    // 查找该 Agent 是否有 waiting_busy 任务
    const [job] = await db
      .select({ id: agentRestartJobs.id })
      .from(agentRestartJobs)
      .where(and(
        eq(agentRestartJobs.active_agent_id, agentId),
        eq(agentRestartJobs.status, 'waiting_busy'),
      ))
    if (!job) return

    // 转为 pending 并异步处理
    await db.update(agentRestartJobs)
      .set({ status: 'pending', next_run_at: Date.now(), updated_at: Date.now() })
      .where(eq(agentRestartJobs.id, job.id))

    logger.info(`[restart-coordinator] agent ${agentId} now idle, triggering deferred restart`)
    // 延迟一小段时间避免 idle 状态抖动
    setTimeout(() => processAgentInBackground(agentId), 1_000)
  }

  // ── 执行函数 ──────────────────────────────────────────────────────────────────

  async function executeContainerRestart(agentId: string): Promise<void> {
    if (!containerRestartFn) {
      throw new Error('Container restart function not configured')
    }
    await containerRestartFn(agentId)
  }

  /**
   * 通过系统广播投递重启控制消息（持久化到广播表，不写 messages 表，避免 catch-up 重复执行）
   */
  async function executeServiceRestart(agentId: string): Promise<void> {
    const content = appendSabioMeta(
      '系统配置已更新，正在自动重启 Agent 服务以加载最新配置。',
      buildSabioMeta({ namespace: 'agent', version: 1, fields: { command: 'restart' } }),
    )
    const result = await dependencies.systemNotification.sendSystemBroadcast({
      target: `user:${agentId}`,
      recipientIds: [agentId],
      content,
      persistMessage: false,
    })
    if (result.sent === 0) {
      throw new Error(`Agent ${agentId} is not connected, cannot send restart command`)
    }
  }

  function classifyResult(result: EnqueueResult, status: string, agentId: string) {
    switch (status) {
      case 'pending':
      case 'executing':
        result.restarted.push(agentId)
        break
      case 'waiting_busy':
        result.pending_busy.push(agentId)
        break
      case 'skipped':
        result.not_running.push(agentId)
        break
      default:
        break
    }
  }

  return {
    setRestartCoordinatorLogger,
    setContainerRestartFn,
    enqueue,
    processAgent,
    processPendingBatch,
    notifyAgentIdle,
  }
}

/** Agent 重启协调服务类型。 */
export type AgentRestartCoordinatorService = ReturnType<typeof createAgentRestartCoordinator>
