/**
 * topic_summaries 数据访问层（客观层，agent_id IS NULL）。
 */

import { and, eq, isNull, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import db, { upsert as dbUpsert } from '../index.js'
import { topicSummaries } from '../schema.js'

export async function upsertObjectiveSummary(topicId: string, content: string, keywords?: string[]): Promise<void> {
  const now = Date.now()
  await dbUpsert(
    db.insert(topicSummaries)
      .values({ id: nanoid(), topic_id: topicId, agent_id: null, content, keywords: keywords ?? null, version: 1, updated_at: now }),
    {
      target: [topicSummaries.topic_id, topicSummaries.agent_id],
      set: {
        content,
        ...(keywords !== undefined ? { keywords } : {}),
        version: sql`${topicSummaries.version} + 1`,
        updated_at: now,
      },
    }
  )
}

export async function getObjectiveSummaryContent(topicId: string): Promise<string | undefined> {
  const rows = await db
    .select({ content: topicSummaries.content })
    .from(topicSummaries)
    .where(and(eq(topicSummaries.topic_id, topicId), isNull(topicSummaries.agent_id)))
  return rows[0]?.content
}
