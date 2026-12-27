/**
 * 容器管理接口（admin JWT 认证）
 *
 * 路径前缀：/admin/users/:userId/container
 *
 * GET    /status        — 查询容器状态
 * POST   /start         — 启动容器
 * POST   /stop          — 停止运行时（Docker 删除容器；K8s 将 Deployment 缩容到 0）
 * GET    /logs          — 获取最近 N 行日志（?tail=200）
 * GET    /logs/stream   — SSE 实时日志流
 * DELETE /resources     — 清理运行时资源（不删除工作区数据）
 *
 * 批量接口（不含 userId 路径参数）：
 * POST   /admin/containers/batch-start   — 批量启动
 * POST   /admin/containers/batch-stop    — 批量停止
 * POST   /admin/containers/batch-restart — 批量重启
 */
import type { FastifyInstance } from 'fastify'
import pLimit from 'p-limit'
import { eq } from 'drizzle-orm'
import db from '../db/index.js'
import { systemConfigs, users } from '../db/schema.js'
import type { AppCradle } from '../di/container.js'
import { getContainerService } from '../container/ContainerService.js'
import { getContainerRuntimeMode, isRuntimeUnavailableError } from '../container/runtimeFactory.js'
import type { ContainerInfo } from '../container/types.js'
import { K8S_KEYS, resolvePositiveIntSystemConfig } from './configs.js'
import { getManagedContainerRuntime, type ManagedContainerRuntime } from '../config/agent.js'

interface UserParams {
  userId: string
}

interface LogsQuery {
  tail?: string
}

export default async function containerRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'agentWorkStatus'> },
): Promise<void> {
  const auth = { onRequest: [fastify.authenticateAdminOrUser] }
  const { agentWorkStatus } = options.dependencies

  /** 检查容器运行时服务是否已初始化 */
  function requireContainerService(reply: any): ReturnType<typeof getContainerService> {
    const svc = getContainerService()
    if (!svc) {
      reply.code(503).send({ error: 'Container runtime is not available on this server', error_code: 'containerRuntimeNotAvailable' })
      return null
    }
    return svc
  }

  /** 公共前置：按运行时注册表校验用户是否支持平台容器托管。 */
  async function resolveContainerUser(userId: string): Promise<{ id: string; runtime: ManagedContainerRuntime } | null> {
    const user = (await db
      .select({ id: users.id, kind: users.kind, runtime: users.runtime, launch_mode: users.launch_mode, deleted_at: users.deleted_at })
      .from(users)
      .where(eq(users.id, userId)))[0]
    if (!user || user.deleted_at != null) return null
    if (user.kind !== 'agent') return null
    const managedRuntime = getManagedContainerRuntime(user.runtime)
    if (!managedRuntime) return null
    if (user.launch_mode !== 'container') return null
    return { id: user.id, runtime: managedRuntime }
  }

  // ── GET /admin/users/:userId/container/status ─────────────
  fastify.get<{ Params: UserParams }>(
    '/admin/users/:userId/container/status',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      try {
        const info = await svc.getStatus(userId)
        return toContainerResponse(info)
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          return reply.code(503).send({ error: err.message, error_code: err.errorCode })
        }
        if (isContainerConfigError(err)) {
          return reply.code(400).send({ error: err.message, error_code: 'containerConfigMissing' })
        }
        fastify.log.error(`[container] getStatus ${userId}: ${err?.message}`)
        return reply.code(500).send({ error: 'Container runtime unreachable', error_code: 'containerRuntimeUnreachable', detail: err?.message })
      }
    }
  )

  // ── POST /admin/users/:userId/container/start ─────────────
  fastify.post<{ Params: UserParams }>(
    '/admin/users/:userId/container/start',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      try {
        const info = await svc.start(userId, user.runtime)
        return toContainerResponse(info)
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          return reply.code(503).send({ error: err.message, error_code: err.errorCode })
        }
        fastify.log.error(`[container] start ${userId}: ${err?.message}`)
        // 区分业务错误（配置缺失）和底层运行时错误
        const isConfig = isContainerConfigError(err)
        return reply.code(isConfig ? 400 : 500).send({
          error: err?.message ?? 'Start failed',
          error_code: isConfig ? 'containerConfigMissing' : 'containerStartFailed',
        })
      }
    }
  )

  // ── POST /admin/users/:userId/container/stop ──────────────
  fastify.post<{ Params: UserParams }>(
    '/admin/users/:userId/container/stop',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      try {
        await svc.stop(userId)
        return { ok: true }
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          return reply.code(503).send({ error: err.message, error_code: err.errorCode })
        }
        fastify.log.error(`[container] stop ${userId}: ${err?.message}`)
        return reply.code(500).send({ error: err?.message ?? 'Stop failed', error_code: 'containerStopFailed' })
      }
    }
  )

  // ── GET /admin/users/:userId/container/logs ───────────────
  fastify.get<{ Params: UserParams; Querystring: LogsQuery }>(
    '/admin/users/:userId/container/logs',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const tail = Math.min(1000, Math.max(1, parseInt(req.query.tail ?? '200') || 200))

      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      try {
        const lines = await svc.getLogs(userId, { tail })
        return { lines }
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          return reply.code(503).send({ error: err.message, error_code: err.errorCode })
        }
        if (isContainerConfigError(err)) {
          return reply.code(400).send({ error: err.message, error_code: 'containerConfigMissing' })
        }
        fastify.log.error(`[container] getLogs ${userId}: ${err?.message}`)
        return reply.code(500).send({ error: err?.message ?? 'Get logs failed', error_code: 'containerLogsFailed' })
      }
    }
  )

  // ── GET /admin/users/:userId/container/logs/export ───────
  // 下载全量日志为 .txt 文件
  fastify.get<{ Params: UserParams }>(
    '/admin/users/:userId/container/logs/export',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      try {
        const lines = await svc.getLogs(userId, { tail: 999999 })
        const content = lines.join('\n')
        const filename = `sabio-agent-${userId}-logs-${Date.now()}.txt`
        reply.header('Content-Type', 'text/plain; charset=utf-8')
        reply.header('Content-Disposition', `attachment; filename="${filename}"`)
        return reply.send(content)
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          return reply.code(503).send({ error: err.message, error_code: err.errorCode })
        }
        if (isContainerConfigError(err)) {
          return reply.code(400).send({ error: err.message, error_code: 'containerConfigMissing' })
        }
        fastify.log.error(`[container] exportLogs ${userId}: ${err?.message}`)
        return reply.code(500).send({ error: err?.message ?? 'Export logs failed', error_code: 'containerLogsFailed' })
      }
    }
  )

  // ── POST /admin/containers/batch-start ───────────────────
  fastify.post<{ Body: { userIds: string[] } }>(
    '/admin/containers/batch-start',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userIds } = req.body
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return reply.code(400).send({ error: 'userIds must be a non-empty array', error_code: 'INVALID_PARAMS' })
      }

      const runtimeMode = getContainerRuntimeMode()
      const settings = runtimeMode === 'k8s' ? await getBatchOperationSettings(reply) : null
      if (runtimeMode === 'k8s' && !settings) return
      const results = await Promise.allSettled(
        userIds.map(userId => runBatchItem(settings, async () => {
          const user = await resolveContainerUser(userId)
          if (!user) { const e = new Error('containerUserNotFound'); (e as any).error_code = 'containerUserNotFound'; throw e }
          const promise = svc.start(userId, user.runtime)
          const info = settings ? await withTimeout(promise, settings.timeoutMs, `Start timeout after ${settings.timeoutMs}ms`) : await promise
          return toContainerResponse(info)
        }))
      )

      return {
        results: results.map((r, i) => ({
          userId: userIds[i],
          ok: r.status === 'fulfilled',
          status: r.status === 'fulfilled' ? r.value.status : null,
          warnings: r.status === 'fulfilled' ? r.value.warnings : [],
          error: r.status === 'rejected' ? ((r.reason as any)?.message ?? 'Start failed') : null,
          error_code: r.status === 'rejected' ? ((r.reason as any)?.error_code ?? 'containerStartFailed') : null,
        }))
      }
    }
  )

  // ── POST /admin/containers/batch-stop ────────────────────
  fastify.post<{ Body: { userIds: string[] } }>(
    '/admin/containers/batch-stop',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userIds } = req.body
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return reply.code(400).send({ error: 'userIds must be a non-empty array', error_code: 'INVALID_PARAMS' })
      }

      const busyStatuses = agentWorkStatus.getAgentWorkStatusSnapshot()
      const busyIds = userIds.filter(id => busyStatuses[id] === 'busy')
      if (busyIds.length > 0) {
        return reply.code(409).send({ error: 'Cannot stop busy agents', error_code: 'AGENT_BUSY', busyIds })
      }

      const runtimeMode = getContainerRuntimeMode()
      const settings = runtimeMode === 'k8s' ? await getBatchOperationSettings(reply) : null
      if (runtimeMode === 'k8s' && !settings) return
      const results = await Promise.allSettled(
        userIds.map(userId => runBatchItem(settings, async () => {
          const user = await resolveContainerUser(userId)
          if (!user) { const e = new Error('containerUserNotFound'); (e as any).error_code = 'containerUserNotFound'; throw e }
          const promise = svc.stop(userId)
          if (settings) await withTimeout(promise, settings.timeoutMs, `Stop timeout after ${settings.timeoutMs}ms`)
          else await promise
        }))
      )

      return {
        results: results.map((r, i) => ({
          userId: userIds[i],
          ok: r.status === 'fulfilled',
          error: r.status === 'rejected' ? ((r.reason as any)?.message ?? 'Stop failed') : null,
          error_code: r.status === 'rejected' ? ((r.reason as any)?.error_code ?? 'containerStopFailed') : null,
        }))
      }
    }
  )

  // ── POST /admin/containers/batch-restart ─────────────────
  fastify.post<{ Body: { userIds: string[] } }>(
    '/admin/containers/batch-restart',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userIds } = req.body
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return reply.code(400).send({ error: 'userIds must be a non-empty array', error_code: 'INVALID_PARAMS' })
      }

      const busyStatuses = agentWorkStatus.getAgentWorkStatusSnapshot()
      const busyIds = userIds.filter(id => busyStatuses[id] === 'busy')
      if (busyIds.length > 0) {
        return reply.code(409).send({ error: 'Cannot restart busy agents', error_code: 'AGENT_BUSY', busyIds })
      }

      const runtimeMode = getContainerRuntimeMode()
      const settings = runtimeMode === 'k8s' ? await getBatchOperationSettings(reply) : null
      if (runtimeMode === 'k8s' && !settings) return
      const results = await Promise.allSettled(
        userIds.map(userId => runBatchItem(settings, async () => {
          const user = await resolveContainerUser(userId)
          if (!user) { const e = new Error('containerUserNotFound'); (e as any).error_code = 'containerUserNotFound'; throw e }
          // K8s stop 是异步缩容：必须等 Pod 退出后再 start，避免仍处于 stopping 时直接覆盖 Deployment。
          const stopPromise = svc.stop(userId)
          try {
            if (settings) await withTimeout(stopPromise, settings.timeoutMs, `Stop timeout after ${settings.timeoutMs}ms`)
            else await stopPromise
          } catch { /* ignore */ }
          if (settings) {
            await waitForContainerStopped(svc, userId, settings.timeoutMs)
          }
          const startPromise = svc.start(userId, user.runtime)
          const info = settings ? await withTimeout(startPromise, settings.timeoutMs, `Start timeout after ${settings.timeoutMs}ms`) : await startPromise
          return toContainerResponse(info)
        }))
      )

      return {
        results: results.map((r, i) => ({
          userId: userIds[i],
          ok: r.status === 'fulfilled',
          status: r.status === 'fulfilled' ? r.value.status : null,
          warnings: r.status === 'fulfilled' ? r.value.warnings : [],
          error: r.status === 'rejected' ? ((r.reason as any)?.message ?? 'Restart failed') : null,
          error_code: r.status === 'rejected' ? ((r.reason as any)?.error_code ?? 'containerRestartFailed') : null,
        }))
      }
    }
  )

  // ── GET /admin/users/:userId/container/logs/stream ────────
  // SSE 实时日志流，切换 tab 时前端断开连接
  fastify.get<{ Params: UserParams }>(
    '/admin/users/:userId/container/logs/stream',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      reply.raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      reply.raw.setHeader('Cache-Control', 'no-cache')
      reply.raw.setHeader('Connection', 'keep-alive')
      reply.raw.setHeader('X-Accel-Buffering', 'no')  // 关闭 nginx 缓冲
      reply.raw.flushHeaders()

      const writeEvent = (data: string): boolean => {
        return reply.raw.write(`data: ${JSON.stringify(data)}\n\n`)
      }

      // 客户端断开时终止流
      let aborted = false
      req.raw.on('close', () => { aborted = true })

      try {
        for await (const line of svc.streamLogs(userId)) {
          if (aborted) break
          writeEvent(line)
        }
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          if (!aborted) writeEvent(`[ERROR] ${err.message}`)
          return
        }
        if (!aborted) writeEvent(`[ERROR] ${err?.message ?? 'Stream failed'}`)
      } finally {
        if (!reply.raw.writableEnded) reply.raw.end()
      }
    }
  )

  // ── DELETE /admin/users/:userId/container/resources ────────
  fastify.delete<{ Params: UserParams }>(
    '/admin/users/:userId/container/resources',
    auth,
    async (req, reply) => {
      const svc = requireContainerService(reply)
      if (!svc) return

      const { userId } = req.params
      const user = await resolveContainerUser(userId)
      if (!user) return reply.code(404).send({ error: 'User not found or not a container-managed agent', error_code: 'containerUserNotFound' })

      try {
        await svc.deleteRuntimeResources(userId)
        return { ok: true }
      } catch (err: any) {
        if (isRuntimeUnavailableError(err)) {
          return reply.code(503).send({ error: err.message, error_code: err.errorCode })
        }
        if (isContainerConfigError(err)) {
          return reply.code(400).send({ error: err.message, error_code: 'containerConfigMissing' })
        }
        fastify.log.error(`[container] deleteRuntimeResources ${userId}: ${err?.message}`)
        return reply.code(500).send({ error: err?.message ?? 'Delete runtime resources failed', error_code: 'containerDeleteResourcesFailed' })
      }
    }
  )
}

async function getBatchOperationSettings(reply: any): Promise<{ limit: ReturnType<typeof pLimit>; timeoutMs: number } | null> {
  try {
    const [concurrency, timeoutMs] = await Promise.all([
      getBatchConcurrency(),
      getOperationTimeoutMs(),
    ])
    return { limit: pLimit(concurrency), timeoutMs }
  } catch (err: any) {
    reply.code(400).send({ error: err?.message ?? 'Container batch operation config invalid', error_code: 'containerConfigMissing' })
    return null
  }
}

async function runBatchItem<T>(settings: { limit: ReturnType<typeof pLimit>; timeoutMs: number } | null, fn: () => Promise<T>): Promise<T> {
  return settings ? settings.limit(fn) : fn()
}

async function waitForContainerStopped(
  svc: NonNullable<ReturnType<typeof getContainerService>>,
  userId: string,
  timeoutMs: number,
): Promise<void> {
  const startedAt = Date.now()
  while (true) {
    const info = await svc.getStatus(userId)
    if (info.status === 'stopped' || info.status === 'not_found') return
    if (Date.now() - startedAt >= timeoutMs) {
      const err = new Error(`Wait stopped timeout after ${timeoutMs}ms`)
      ;(err as any).error_code = 'containerStopTimeout'
      throw err
    }
    await sleep(1500)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 读取批量容器操作并发数。
 *
 * @returns 正整数并发数；配置缺失或非法时抛配置错误。
 */
async function getBatchConcurrency(): Promise<number> {
  // 运行时读取配置，允许管理员调整批量操作压力而无需重启服务。
  const row = (await db
    .select({ value: systemConfigs.value })
    .from(systemConfigs)
    .where(eq(systemConfigs.key, K8S_KEYS.operationConcurrency))
    .limit(1))[0]
  return resolvePositiveIntSystemConfig(row?.value, K8S_KEYS.operationConcurrency)
}

/**
 * 读取单个容器操作超时时间。
 *
 * @returns 正整数毫秒数；配置缺失或非法时抛配置错误。
 */
async function getOperationTimeoutMs(): Promise<number> {
  // 单项超时只影响当前成员的结果，不中断整批 Promise.allSettled。
  const row = (await db
    .select({ value: systemConfigs.value })
    .from(systemConfigs)
    .where(eq(systemConfigs.key, K8S_KEYS.operationTimeoutMs))
    .limit(1))[0]
  return resolvePositiveIntSystemConfig(row?.value, K8S_KEYS.operationTimeoutMs)
}

/**
 * 为单个异步操作增加超时保护。
 *
 * @param promise 需要执行的异步操作。
 * @param timeoutMs 超时时间，单位毫秒。
 * @param message 超时时抛出的错误信息。
 * @returns 原始 promise 成功时的返回值。
 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 将 Runtime 返回的 ContainerInfo 归一化为 API 响应。
 *
 * @param info DockerRuntime 或 K8sRuntime 返回的统一状态对象。
 * @returns 前端可稳定解构的响应对象；缺失字段统一返回 null 或空数组。
 */
function toContainerResponse(info: ContainerInfo): Record<string, unknown> {
  // API 路径保持不变，只把 K8s 可选详情补到响应里；Docker 字段为空时返回 null。
  return {
    status: info.status,
    containerId: info.containerId ?? null,
    startedAt: info.startedAt ?? null,
    warnings: info.warnings ?? [],
    reason: info.reason ?? null,
    message: info.message ?? null,
    podName: info.podName ?? null,
    deploymentName: info.deploymentName ?? null,
    ready: info.ready ?? null,
    restartCount: info.restartCount ?? null,
    image: info.image ?? null,
  }
}

function isContainerConfigError(err: any): boolean {
  return err?.error_code === 'containerConfigMissing'
    || String(err?.message ?? '').includes('not configured')
    || String(err?.message ?? '').includes('is required')
}

// ── 供 AgentRestartCoordinator 复用的单成员容器重启 ──────────────────────────

/**
 * 重启单个 Agent 容器：stop → 等待停止(K8s) → start。
 * 与 batch-restart 路由共享核心逻辑，协调器和路由均可调用。
 */
export async function restartAgentContainer(userId: string): Promise<void> {
  const svc = getContainerService()
  if (!svc) throw new Error('Container runtime is not available')

  const user = (await db
    .select({ id: users.id, kind: users.kind, runtime: users.runtime, launch_mode: users.launch_mode, deleted_at: users.deleted_at })
    .from(users)
    .where(eq(users.id, userId)))[0]

  if (!user || user.deleted_at != null || user.kind !== 'agent' || user.launch_mode !== 'container') {
    throw new Error(`User ${userId} is not a container-managed agent`)
  }
  const runtime = getManagedContainerRuntime(user.runtime)
  if (!runtime) {
    throw new Error(`User ${userId} has unsupported runtime: ${user.runtime}`)
  }
  const runtimeMode = getContainerRuntimeMode()

  let timeoutMs: number | null = null
  if (runtimeMode === 'k8s') {
    timeoutMs = await getOperationTimeoutMs()
  }

  // stop
  const stopPromise = svc.stop(userId)
  try {
    if (timeoutMs) await withTimeout(stopPromise, timeoutMs, `Stop timeout after ${timeoutMs}ms`)
    else await stopPromise
  } catch { /* 忽略 stop 错误，继续 start */ }

  // K8s 需要等 Pod 退出
  if (timeoutMs) {
    await waitForContainerStopped(svc, userId, timeoutMs)
  }

  // start
  const startPromise = svc.start(userId, runtime)
  if (timeoutMs) await withTimeout(startPromise, timeoutMs, `Start timeout after ${timeoutMs}ms`)
  else await startPromise
}
