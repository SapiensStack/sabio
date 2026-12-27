import assert from 'node:assert/strict'
import test from 'node:test'
import type { Db } from '../src/db/index.js'
import { createAgentRestartCoordinator } from '../src/services/AgentRestartCoordinator.js'

interface RestartJobState {
  status: string
  active_agent_id: string | null
  attempts: number
  next_run_at: number
  last_error: string | null
}

/** 创建只覆盖重启协调器查询路径的内存数据库替身。 */
function createRestartJobDb(job: RestartJobState) {
  const updates: Array<Partial<RestartJobState>> = []

  const database = {
    update() {
      return {
        set(values: Partial<RestartJobState>) {
          return {
            async where() {
              updates.push(values)
              Object.assign(job, values)
              return [{ affectedRows: 1 }]
            },
          }
        },
      }
    },
    select() {
      return {
        from() {
          return {
            async where() {
              return [{
                id: 'restart-job-1',
                agent_id: 'agent-1',
                restart_type: 'service',
                ...job,
              }]
            },
          }
        },
      }
    },
  }

  return { database: database as unknown as Db, updates }
}

test('captures service restart delivery failures and schedules a retry', async () => {
  const job: RestartJobState = {
    status: 'pending',
    active_agent_id: 'agent-1',
    attempts: 0,
    next_run_at: Date.now(),
    last_error: null,
  }
  const { database, updates } = createRestartJobDb(job)
  const coordinator = createAgentRestartCoordinator({
    database,
    agentWorkStatus: {
      getAgentWorkStatusSnapshot: () => ({}),
    } as never,
    systemNotification: {
      sendSystemBroadcast: async () => ({ sent: 0, failed: [] }),
    } as never,
  })
  coordinator.setRestartCoordinatorLogger({
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  })

  await coordinator.processAgent('agent-1')

  assert.equal(job.status, 'pending')
  assert.equal(job.active_agent_id, 'agent-1')
  assert.equal(job.attempts, 1)
  assert.match(job.last_error ?? '', /not connected/)
  assert.equal(updates.some(update => update.status === 'succeeded'), false)
})

test('catches failures from deferred background restart processing', async () => {
  let updateCalls = 0
  const backgroundFailure = new Error('database unavailable')
  const backgroundErrorLogged = new Promise<void>(resolve => {
    const database = {
      select() {
        return {
          from() {
            return {
              async where() {
                return [{ id: 'restart-job-1' }]
              },
            }
          },
        }
      },
      update() {
        updateCalls += 1
        if (updateCalls === 2) throw backgroundFailure
        return {
          set() {
            return {
              async where() {
                return [{ affectedRows: 1 }]
              },
            }
          },
        }
      },
    }
    const coordinator = createAgentRestartCoordinator({
      database: database as unknown as Db,
      agentWorkStatus: {
        getAgentWorkStatusSnapshot: () => ({}),
      } as never,
      systemNotification: {
        sendSystemBroadcast: async () => ({ sent: 1, failed: [] }),
      } as never,
    })
    coordinator.setRestartCoordinatorLogger({
      info: () => undefined,
      warn: () => undefined,
      error: (details: unknown) => {
        if ((details as { err?: unknown }).err === backgroundFailure) resolve()
      },
    })

    void coordinator.notifyAgentIdle('agent-1')
  })

  await Promise.race([
    backgroundErrorLogged,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('background error was not captured')), 2_000)),
  ])
})
