
/** WFE 工作流信息服务依赖。 */
export interface WfeWorkflowInfoServiceDependencies {
  wfeConfigService: Pick<import('./wfeConfigService.js').WfeConfigService, 'getWfeUrl'>
}

export type WfeStepTeamchatContext = {
  workflowName?: string
  stepName?: string
  createdBy?: string
  requirementFrom?: string
  ownerId?: string
  memberIds: string[]
}

const WFE_CONTEXT_TIMEOUT_MS = 1200

export function createWfeWorkflowInfoService(dependencies: WfeWorkflowInfoServiceDependencies) {
  /**
   * 从 WFE 查询某个 task/review 节点的小群成员上下文。
   *
   * 该查询只用于增强临时 agent 小群成员；失败必须降级，不阻断任务派发。
   */
  async function fetchWfeStepTeamchatContext(params: {
    workflowInstanceId: string
    stepId: string
    ownerId?: string
  }): Promise<WfeStepTeamchatContext | null> {
    const baseUrl = await dependencies.wfeConfigService.getWfeUrl()
    if (!baseUrl) return null

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), WFE_CONTEXT_TIMEOUT_MS)
    try {
      const url = new URL(
        `/api/workflow/instances/${encodeURIComponent(params.workflowInstanceId)}/steps/${encodeURIComponent(params.stepId)}/teamchat-context`,
        baseUrl,
      )
      const resp = await fetch(url, { signal: controller.signal })
      if (!resp.ok) {
        console.warn('[wfeWorkflowInfo] failed to fetch WFE teamchat context', {
          workflowInstanceId: params.workflowInstanceId,
          stepId: params.stepId,
          status: resp.status,
        })
        return null
      }

      const data = await resp.json() as Partial<WfeStepTeamchatContext>
      if (params.ownerId && data.ownerId && data.ownerId !== params.ownerId) {
        console.warn('[wfeWorkflowInfo] WFE teamchat context owner mismatch', {
          workflowInstanceId: params.workflowInstanceId,
          stepId: params.stepId,
          expectedOwnerId: params.ownerId,
          actualOwnerId: data.ownerId,
        })
        return null
      }

      return {
        workflowName: typeof data.workflowName === 'string' ? data.workflowName : undefined,
        stepName: typeof data.stepName === 'string' ? data.stepName : undefined,
        createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
        requirementFrom: typeof data.requirementFrom === 'string' ? data.requirementFrom : undefined,
        ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
        memberIds: Array.isArray(data.memberIds) ? data.memberIds.filter((id): id is string => typeof id === 'string' && !!id.trim()) : [],
      }
    } catch (err) {
      console.warn('[wfeWorkflowInfo] failed to fetch WFE teamchat context', {
        workflowInstanceId: params.workflowInstanceId,
        stepId: params.stepId,
        error: err instanceof Error ? err.message : String(err),
      })
      return null
    } finally {
      clearTimeout(timeout)
    }
  }

  return {
    fetchWfeStepTeamchatContext,
  }
}

/** WFE 工作流信息服务类型。 */
export type WfeWorkflowInfoService = ReturnType<typeof createWfeWorkflowInfoService>
