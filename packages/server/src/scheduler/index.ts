import type { FastifyBaseLogger } from 'fastify'

export interface ScheduledJob {
  name: string
  handler: () => Promise<void>
  /** 固定间隔（毫秒），与 dailyAt 互斥。 */
  intervalMs?: number
  /** 每日定时执行，格式 "HH:MM"（服务器本地时区），与 intervalMs 互斥。 */
  dailyAt?: string
  runOnStart?: boolean
}

type RegisteredJob = ScheduledJob & {
  running: boolean
  timer?: NodeJS.Timeout
}

const jobs = new Map<string, RegisteredJob>()
let schedulerLogger: FastifyBaseLogger | null = null

/**
 * 注册一个进程内周期任务。
 *
 * 当前 scheduler 是轻量封装，只负责单实例内的 interval 执行和防重入；
 * 不做跨进程/多副本互斥。
 */
export function registerJob(job: ScheduledJob): void {
  if (jobs.has(job.name)) {
    throw new Error(`scheduled job already registered: ${job.name}`)
  }
  if (job.intervalMs != null && job.dailyAt != null) {
    throw new Error(`scheduled job ${job.name}: intervalMs and dailyAt are mutually exclusive`)
  }
  if (job.intervalMs != null && (!Number.isFinite(job.intervalMs) || job.intervalMs <= 0)) {
    throw new Error(`invalid interval for scheduled job ${job.name}: ${job.intervalMs}`)
  }
  if (job.dailyAt != null && !/^\d{2}:\d{2}$/.test(job.dailyAt)) {
    throw new Error(`invalid dailyAt for scheduled job ${job.name}: ${job.dailyAt} (expected HH:MM)`)
  }
  if (job.intervalMs == null && job.dailyAt == null) {
    throw new Error(`scheduled job ${job.name}: must specify either intervalMs or dailyAt`)
  }
  jobs.set(job.name, { ...job, running: false })
}

/**
 * 执行一次任务，并在上一轮尚未结束时跳过本次触发。
 */
async function runJob(job: RegisteredJob): Promise<void> {
  const logger = schedulerLogger
  if (job.running) {
    logger?.warn(`[scheduler] skip ${job.name}: previous run still active`)
    return
  }

  job.running = true
  const startedAt = Date.now()
  try {
    logger?.info(`[scheduler] start ${job.name}`)
    await job.handler()
    logger?.info(`[scheduler] complete ${job.name} in ${Date.now() - startedAt}ms`)
  } catch (err) {
    logger?.error({ err }, `[scheduler] failed ${job.name}`)
  } finally {
    job.running = false
  }
}

/** 计算从当前时刻到下一个 HH:MM 的毫秒差。 */
function msUntilNext(hourMinute: string): number {
  const [h, m] = hourMinute.split(':').map(Number)
  const now = new Date()
  const target = new Date(now)
  target.setHours(h, m, 0, 0)
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1)
  }
  return target.getTime() - now.getTime()
}

/** 为 dailyAt 任务设置下一次 setTimeout 并在执行后自动续约。 */
function scheduleDailyJob(job: RegisteredJob): void {
  const delay = msUntilNext(job.dailyAt!)
  schedulerLogger?.info(`[scheduler] ${job.name} next run in ${Math.round(delay / 60_000)}min`)
  job.timer = setTimeout(async () => {
    await runJob(job)
    scheduleDailyJob(job)
  }, delay)
}

/**
 * 启动所有已注册任务。
 *
 * 如果任务配置了 runOnStart，会在 interval 计时前立即异步执行一次。
 */
export function startScheduler(logger: FastifyBaseLogger): void {
  schedulerLogger = logger
  for (const job of jobs.values()) {
    if (job.timer) continue

    if (job.runOnStart) {
      void runJob(job)
    }

    if (job.dailyAt) {
      scheduleDailyJob(job)
      logger.info(`[scheduler] registered ${job.name}, dailyAt=${job.dailyAt}`)
    } else {
      job.timer = setInterval(() => {
        void runJob(job)
      }, job.intervalMs!)
      logger.info(`[scheduler] registered ${job.name}, interval=${job.intervalMs}ms`)
    }
  }
}

/**
 * 停止所有任务计时器。
 *
 * Fastify onClose 钩子调用该函数，避免服务关闭后遗留 interval。
 */
export function stopScheduler(): void {
  for (const job of jobs.values()) {
    if (job.timer) {
      clearTimeout(job.timer)
      clearInterval(job.timer)
      job.timer = undefined
    }
  }
}
