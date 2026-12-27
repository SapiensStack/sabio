/** 飞书单次最多允许邀请的机器人数。 */
export const FEISHU_BOT_INVITE_BATCH_SIZE = 5

/** 飞书单个群允许存在的机器人总数。 */
export const FEISHU_GROUP_BOT_LIMIT = 15

/** 飞书建群时的机器人邀请计划。 */
export interface FeishuGroupBotInvitePlan {
  initialBotAppIds: string[]
  additionalBotAppIdBatches: string[][]
  totalBotCount: number
}

/** 将机器人 App ID 去重后按飞书单次邀请上限分批。 */
export function batchFeishuBotAppIds(botAppIds: string[]): string[][] {
  const uniqueBotAppIds = [...new Set(botAppIds)]
  const batches: string[][] = []
  for (let index = 0; index < uniqueBotAppIds.length; index += FEISHU_BOT_INVITE_BATCH_SIZE) {
    batches.push(uniqueBotAppIds.slice(index, index + FEISHU_BOT_INVITE_BATCH_SIZE))
  }
  return batches
}

/**
 * 生成飞书建群的机器人邀请计划。
 * 操作机器人会自动入群，因此必须从邀请列表排除，并计入群机器人总数。
 */
export function planFeishuGroupBotInvites(
  operatorAppId: string,
  resolvedBotAppIds: string[],
): FeishuGroupBotInvitePlan {
  const invitedBotAppIds = [...new Set(resolvedBotAppIds)]
    .filter(botAppId => botAppId !== operatorAppId)
  const totalBotCount = 1 + invitedBotAppIds.length
  if (totalBotCount > FEISHU_GROUP_BOT_LIMIT) {
    throw new Error(
      `[FeishuChannelAdapter] 飞书群最多支持 ${FEISHU_GROUP_BOT_LIMIT} 个机器人，当前需要 ${totalBotCount} 个`,
    )
  }

  const [initialBotAppIds = [], ...additionalBotAppIdBatches] = batchFeishuBotAppIds(invitedBotAppIds)
  return { initialBotAppIds, additionalBotAppIdBatches, totalBotCount }
}

/** 建群后追加机器人失败且补偿删除也失败时的组合错误。 */
export class FeishuGroupRollbackError extends Error {
  readonly chatId: string
  readonly rollbackError: unknown

  constructor(chatId: string, inviteError: unknown, rollbackError: unknown) {
    const inviteMessage = inviteError instanceof Error ? inviteError.message : String(inviteError)
    const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
    super(`飞书群 ${chatId} 追加机器人失败且回滚失败：${inviteMessage}；回滚错误：${rollbackMessage}`, {
      cause: inviteError,
    })
    this.name = 'FeishuGroupRollbackError'
    this.chatId = chatId
    this.rollbackError = rollbackError
  }
}

/** 执行飞书建群及后续分批邀请，追加失败时删除刚创建的群。 */
export async function executeFeishuGroupCreation(params: {
  plan: FeishuGroupBotInvitePlan
  createGroup: (initialBotAppIds: string[]) => Promise<string>
  addBotBatch: (chatId: string, botAppIds: string[]) => Promise<void>
  rollbackGroup: (chatId: string) => Promise<void>
}): Promise<string> {
  const chatId = await params.createGroup(params.plan.initialBotAppIds)
  try {
    for (const botAppIds of params.plan.additionalBotAppIdBatches) {
      await params.addBotBatch(chatId, botAppIds)
    }
  } catch (inviteError) {
    try {
      await params.rollbackGroup(chatId)
    } catch (rollbackError) {
      throw new FeishuGroupRollbackError(chatId, inviteError, rollbackError)
    }
    throw inviteError
  }
  return chatId
}
