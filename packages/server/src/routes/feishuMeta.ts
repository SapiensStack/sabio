/**
 * 飞书富文本 Meta 占位路由。
 *
 * 飞书消息中的不可见链接可能被用户或客户端访问；该路由仅返回 204，
 * 不解析、不跳转也不执行 query 中携带的内部 Sabio Meta。
 */
import type { FastifyInstance } from 'fastify'
import { FEISHU_META_LINK_PATH } from '../channel/providers/feishu/index.js'

/** 注册飞书 Meta 的无副作用占位接口。 */
export default async function feishuMetaRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get(FEISHU_META_LINK_PATH, async (_req, reply) => {
    return reply
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .code(204)
      .send()
  })
}
