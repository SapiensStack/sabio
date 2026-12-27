/**
 * topic_relations 数据访问层（客观层，agent_id IS NULL）。
 */

import { and, eq, isNull } from 'drizzle-orm'
import db from '../index.js'
import { topicRelations } from '../schema.js'

export async function getObjectiveRelation(
  fromTopicId: string,
  toTopicId:   string,
): Promise<{ weight: number; co_occur_count: number } | undefined> {
  const rows = await db
    .select({ weight: topicRelations.weight, co_occur_count: topicRelations.co_occur_count })
    .from(topicRelations)
    .where(and(
      isNull(topicRelations.agent_id),
      eq(topicRelations.from_topic_id, fromTopicId),
      eq(topicRelations.to_topic_id, toTopicId),
    ))
  return rows[0]
}

export async function updateObjectiveRelation(
  fromTopicId:     string,
  toTopicId:       string,
  newWeight:       number,
  newCoOccurCount: number,
): Promise<void> {
  await db
    .update(topicRelations)
    .set({ weight: newWeight, co_occur_count: newCoOccurCount, last_updated: Date.now() })
    .where(and(
      isNull(topicRelations.agent_id),
      eq(topicRelations.from_topic_id, fromTopicId),
      eq(topicRelations.to_topic_id, toTopicId),
    ))
}

export async function insertObjectiveRelation(
  fromTopicId:  string,
  toTopicId:    string,
  weight:       number,
  coOccurCount: number,
): Promise<void> {
  const now = Date.now()
  await db.insert(topicRelations).values({
    agent_id:      null,
    from_topic_id: fromTopicId,
    to_topic_id:   toTopicId,
    relation:      'auto',
    weight,
    co_occur_count: coOccurCount,
    last_updated:  now,
    created_at:    now,
  })
}

export async function listObjectiveRelations(): Promise<{
  from_topic_id: string
  to_topic_id:   string
  weight:        number
}[]> {
  return db
    .select({
      from_topic_id: topicRelations.from_topic_id,
      to_topic_id:   topicRelations.to_topic_id,
      weight:        topicRelations.weight,
    })
    .from(topicRelations)
    .where(isNull(topicRelations.agent_id))
}
