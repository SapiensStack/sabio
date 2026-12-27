/**
 * Open API（无需鉴权）
 *
 * POST /open-api/channel-bindings/by-names
 *   按人名在 channel_bindings.config 中做 LIKE 包含查询。
 */
import type { FastifyInstance } from 'fastify'
import { and, eq, or, sql } from 'drizzle-orm'
import db from '../db/index.js'
import { channelBindings, type ChannelBindingRow } from '../db/schema.js'

interface ChannelBindingsByNamesBody {
  names?: unknown
}

const MAX_NAMES = 100

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

export default async function openApiRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.post<{ Body: ChannelBindingsByNamesBody }>(
    '/open-api/channel-bindings/by-names',
    async (req, reply) => {
      const { names } = req.body ?? {}
      if (!Array.isArray(names) || names.length === 0) {
        return reply.code(400).send({ error: 'names must be a non-empty string array' })
      }
      if (names.length > MAX_NAMES) {
        return reply.code(400).send({ error: `names must contain at most ${MAX_NAMES} items` })
      }
      if (names.some(name => typeof name !== 'string' || !name.trim())) {
        return reply.code(400).send({ error: 'names must contain only non-empty strings' })
      }

      const normalizedNames = [...new Set((names as string[]).map(name => name.trim()))]
      const escapedNames = new Map(normalizedNames.map(name => [name, escapeLike(name)]))
      const patterns = normalizedNames.map(name => `%${escapedNames.get(name)}%`)
      const configText = sql`CAST(${channelBindings.config} AS CHAR)`
      const nameConditions = patterns.map(pattern => sql`${configText} LIKE ${pattern} ESCAPE '\\\\'`)

      // 人名仅对应 person 绑定；公开接口不能返回可能含 appSecret 的 agent 配置。
      const rows = await db
        .select()
        .from(channelBindings)
        .where(and(
          eq(channelBindings.owner_type, 'person'),
          or(...nameConditions),
        ))

      const result: Record<string, ChannelBindingRow[]> = Object.fromEntries(
        normalizedNames.map(name => [name, []])
      )
      for (const name of normalizedNames) {
        result[name] = rows.filter(row => configContainsName(row.config, name))
      }

      return result
    }
  )
}

function configContainsName(config: Record<string, unknown> | null, name: string): boolean {
  return (JSON.stringify(config) ?? '').toLocaleLowerCase().includes(name.toLocaleLowerCase())
}
