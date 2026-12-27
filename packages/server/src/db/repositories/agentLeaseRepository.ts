/**
 * agent_leases 数据访问层。
 */

import { eq } from 'drizzle-orm'
import db from '../index.js'
import { agentLeases } from '../schema.js'

/** 查询指定用户是否存在 Agent 租约。 */
export async function hasAgentLease(userId: string): Promise<boolean> {
  const lease = (await db
    .select({ user_id: agentLeases.user_id })
    .from(agentLeases)
    .where(eq(agentLeases.user_id, userId))
    .limit(1))[0]
  return Boolean(lease)
}
