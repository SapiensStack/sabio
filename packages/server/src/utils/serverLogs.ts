import { existsSync, readFileSync } from 'fs'
import { createRequire } from 'module'
import { join } from 'path'
import { fileURLToPath } from 'url'
import * as k8s from '@kubernetes/client-node'
import { readFilteredTailLines, readTailLines, type TailResult } from './readTailLines.js'

const SERVICEACCOUNT_NAMESPACE_PATH = '/var/run/secrets/kubernetes.io/serviceaccount/namespace'
const DEFAULT_K8S_TAIL_LINES = 5000
const ERROR_PATTERNS = [
  'error',
  '[ERROR]',
  'exception',
  'failed',
  'failure',
  'fatal',
  'panic',
  'unhandled',
]

/** 从 PM2 配置读取服务日志路径；配置不存在时使用默认路径。 */
function getPm2LogPaths(): { out: string; error: string } {
  const defaults = {
    out:   '/tmp/sabio-server.log',
    error: '/tmp/sabio-server-error.log',
  }
  try {
    const dirname = fileURLToPath(new URL('.', import.meta.url))
    const configPath = join(dirname, '../../../../ecosystem.config.cjs')
    if (!existsSync(configPath)) return defaults
    const require = createRequire(import.meta.url)
    const config = require(configPath)
    const app = Array.isArray(config?.apps) ? config.apps[0] : null
    return {
      out:   app?.out_file   ?? defaults.out,
      error: app?.error_file ?? defaults.error,
    }
  } catch {
    return defaults
  }
}

/** Sabio 服务 PM2 日志路径，供管理 Route 和 MCP Service 复用。 */
export const PM2_LOG_PATHS = getPm2LogPaths()

export type ServerLogType = 'out' | 'error' | 'engine'

export interface ServerLogQuery {
  type:     ServerLogType
  page:     number
  pageSize: number
  filePath?: string
}

export async function readServerLogs(query: ServerLogQuery): Promise<TailResult> {
  const skip = (query.page - 1) * query.pageSize
  if (query.filePath && existsSync(query.filePath)) {
    if (query.type === 'engine') {
      return readFilteredTailLines(query.filePath, '[engine:', skip, query.pageSize)
    }
    return readTailLines(query.filePath, skip, query.pageSize)
  }

  const lines = await readCurrentPodLogs(Math.max(DEFAULT_K8S_TAIL_LINES, skip + query.pageSize))
  const filtered = filterK8sLogLines(lines, query.type)
  return {
    lines: filtered.slice(skip, skip + query.pageSize),
    totalLines: filtered.length,
  }
}

function filterK8sLogLines(lines: string[], type: ServerLogType): string[] {
  if (type === 'engine') return lines.filter(line => line.includes('[engine:'))
  if (type === 'error') {
    return lines.filter(line => {
      const lower = line.toLowerCase()
      return ERROR_PATTERNS.some(pattern => lower.includes(pattern.toLowerCase()))
    })
  }
  return lines
}

async function readCurrentPodLogs(tailLines: number): Promise<string[]> {
  if (!isK8sRuntime()) return []

  const podName = process.env.SABIO_SERVER_POD_NAME?.trim() || process.env.HOSTNAME?.trim()
  const namespace = resolveNamespace()
  const container = process.env.SABIO_SERVER_CONTAINER_NAME?.trim() || 'server'
  if (!podName || !namespace) return []

  const kc = new k8s.KubeConfig()
  const inCluster = process.env.SABIO_K8S_IN_CLUSTER?.trim().toLowerCase()
  if (inCluster === 'false') {
    kc.loadFromDefault()
  } else {
    kc.loadFromCluster()
  }

  const core = kc.makeApiClient(k8s.CoreV1Api)
  try {
    const res = await core.readNamespacedPodLog({
      name: podName,
      namespace,
      container,
      tailLines,
      timestamps: true,
    })
    return String(res ?? '')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .reverse()
  } catch (err) {
    if (statusCode(err) === 404) return []
    throw err
  }
}

function isK8sRuntime(): boolean {
  return Boolean(process.env.KUBERNETES_SERVICE_HOST || process.env.SABIO_CONTAINER_RUNTIME?.trim().toLowerCase() === 'k8s')
}

function resolveNamespace(): string {
  const fromEnv = process.env.SABIO_SERVER_NAMESPACE?.trim() || process.env.POD_NAMESPACE?.trim()
  if (fromEnv) return fromEnv
  try {
    if (existsSync(SERVICEACCOUNT_NAMESPACE_PATH)) {
      return readFileSync(SERVICEACCOUNT_NAMESPACE_PATH, 'utf8').trim()
    }
  } catch {
    // Fall through to the default.
  }
  return 'sabio-agents'
}

function statusCode(err: unknown): number | undefined {
  const anyErr = err as any
  return anyErr?.statusCode
    ?? anyErr?.status
    ?? anyErr?.response?.statusCode
    ?? anyErr?.response?.status
    ?? anyErr?.body?.code
}
