/**
 * wfe API 封装
 * 开发时走 vite proxy /wfe → http://localhost:3201/api/workflow
 * 生产时 nginx 做同样的转发即可
 */

const BASE = '/wfe'

function getViewerToken(): string {
  return localStorage.getItem('tc_admin_token') ?? ''
}

async function request<T = unknown>(
  method: string,
  path: string,
  params?: Record<string, unknown>,
): Promise<T> {
  let url = `${BASE}${path}`
  let body: string | undefined
  const token = getViewerToken()
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`

  if (params) {
    if (method === 'GET' || method === 'HEAD') {
      // GET 请求：params 拼 querystring
      const qs = Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
      if (qs) url += `?${qs}`
    } else {
      // POST 等请求：params 作为 JSON body
      body = JSON.stringify(params)
      headers['content-type'] = 'application/json'
    }
  }

  const res = await fetch(url, { method, headers, body })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText })) as { error?: string }
    throw Object.assign(new Error(err.error ?? 'wfe request failed'), { status: res.status })
  }
  return res.json() as Promise<T>
}

// ── 类型定义（与 wfe schema 对齐）─────────────────────────────

export type InstanceStatus = 'running' | 'paused' | 'completed' | 'failed'

export interface WfeInstance {
  instance_id:   string
  workflow_id:   string
  workflow_name: string
  status:        InstanceStatus
  created_by:    string
  created_at:    number
  updated_at:    number
}

export interface ListInstancesResult {
  list:     WfeInstance[]
  total:    number
  page:     number
  pageSize: number
}

export interface WfeStepState {
  instance_id:   string
  step_id:       string
  execute_seq:   number
  status:        'pending' | 'paused' | 'dispatched' | 'running' | 'completed' | 'failed'
  output:        unknown
  dispatched_at: number | null
  inject_input:  Record<string, string> | null
  created_at:    number
}

export interface WfeEdgeState {
  instance_id:       string
  from_step_id:      string
  to_step_id:        string
  from_execute_seq:  number
  kind:              'normal' | 'condition' | 'error'
  branch:            'yes' | 'no' | null
  status:            'unreach' | 'passed' | 'skipped'
  updated_at:        number
}

export type StepType = 'start' | 'task' | 'review' | 'validate' | 'condition' | 'join' | 'end'

export interface WfeStep {
  id:           string
  type:         StepType
  name:         string
  description:  string
  dependsOn?:   string[]
  onError?:     string
  owner?:       string
  gotoOnYes?:   string[]
  gotoOnNo?:    string[]
  when?:        string
  status?:      'success' | 'failed'
  reason?:      string
}

export interface WfeDefinition {
  workflowId:   string
  name:         string
  description:  string
  createdBy:    string
  steps:        WfeStep[]
}

export interface InstanceDetailResult {
  instance:   Omit<WfeInstance, 'workflow_name'>
  definition: WfeDefinition | null
  stepStates: WfeStepState[]
  edgeStates?: WfeEdgeState[]
}

export interface StepHistoryResult {
  instanceId: string
  stepId:     string
  history:    WfeStepState[]
}

export interface TerminateResult {
  instanceId: string
  message:    string
}

export interface PauseResult {
  instanceId:    string
  status:        'paused'
  pausedStepIds: string[]
}

export interface ResumeResult {
  instanceId:     string
  status:         'running'
  resumedStepIds: string[]
}

export interface WfeLogsResult {
  lines: string[]
  total: number
  page: number
  pageSize: number
  pages: number
}

export interface ListInstancesParams {
  status?:     string       // 逗号分隔
  createdBy?:  string
  workflowId?: string
  page?:       number
  pageSize?:   number
}

// ── API 方法 ──────────────────────────────────────────────────

export const wfeApi = {
  /** 分页查询实例列表 */
  listInstances(params: ListInstancesParams = {}): Promise<ListInstancesResult> {
    return request<ListInstancesResult>('GET', '/instances', {
      status:     params.status,
      createdBy:  params.createdBy,
      workflowId: params.workflowId,
      page:       params.page,
      pageSize:   params.pageSize,
    })
  },

  /** 查询实例详情（含 definition + stepStates） */
  getInstance(instanceId: string): Promise<InstanceDetailResult> {
    return request<InstanceDetailResult>('GET', `/instances/${instanceId}`)
  },

  /** 查询某节点的完整执行历史 */
  getStepHistory(instanceId: string, stepId: string): Promise<StepHistoryResult> {
    return request<StepHistoryResult>('GET', `/instances/${instanceId}/steps/${stepId}/history`)
  },

  /** 查询 WFE 自身运行/错误日志 */
  getLogs(params: { type: 'out' | 'error'; page: number; pageSize: number }): Promise<WfeLogsResult> {
    return request<WfeLogsResult>('GET', '/logs', params)
  },

  /** 终止运行中的实例 */
  terminate(instanceId: string, reason?: string): Promise<TerminateResult> {
    return request<TerminateResult>('POST', '/terminate', { instanceId, reason })
  },

  /** 暂停运行中的实例 */
  pause(instanceId: string): Promise<PauseResult> {
    return request<PauseResult>('POST', `/instances/${instanceId}/pause`)
  },

  /** 继续已暂停的实例 */
  resume(instanceId: string): Promise<ResumeResult> {
    return request<ResumeResult>('POST', `/instances/${instanceId}/resume`)
  },
}
