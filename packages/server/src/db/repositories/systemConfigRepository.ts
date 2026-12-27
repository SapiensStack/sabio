/**
 * system_configs 数据访问层。
 */

import { eq } from 'drizzle-orm'
import db from '../index.js'
import { systemConfigs } from '../schema.js'

/** 查询渠道优先级配置记录。 */
export async function findChannelPriorityConfigRows() {
  return db
    .select({ value: systemConfigs.value })
    .from(systemConfigs)
    .where(eq(systemConfigs.key, 'channel_priority'))
    .limit(1)
}
