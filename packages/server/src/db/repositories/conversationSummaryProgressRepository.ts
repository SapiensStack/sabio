/**
 * conversation_summary_progress 数据访问层。
 */

import { and, eq } from 'drizzle-orm'
import db, { upsert as dbUpsert } from '../index.js'
import { conversationSummaryProgress } from '../schema.js'

export async function getSystemProgress(
  agentId:        string,
  conversationId: string,
): Promise<number | undefined> {
  return db
    .select({ covers_until: conversationSummaryProgress.covers_until })
    .from(conversationSummaryProgress)
    .where(and(
      eq(conversationSummaryProgress.agent_id, agentId),
      eq(conversationSummaryProgress.conversation_id, conversationId),
    ))
    .then((r: { covers_until: number }[]) => r[0]?.covers_until)
}

export async function batchUpdateSystemProgress(
  agentId: string,
  entries: { conversationId: string; coversUntil: number }[],
): Promise<void> {
  for (const { conversationId, coversUntil } of entries) {
    await dbUpsert(
      db.insert(conversationSummaryProgress)
        .values({ agent_id: agentId, conversation_id: conversationId, covers_until: coversUntil }),
      {
        target: [conversationSummaryProgress.agent_id, conversationSummaryProgress.conversation_id],
        set: { covers_until: coversUntil },
      }
    )
  }
}
