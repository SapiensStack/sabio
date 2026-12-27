/**
 * 飞书远程 MCP 代理路由。
 *
 * POST /mcp/feishu 使用 Sabio Agent API Token 认证，并由服务端托管飞书 TAT。
 */
import type { FastifyInstance } from 'fastify'
import type { AuthUser } from '../types.js'
import type { AppCradle } from '../di/container.js'

/** 注册飞书远程 MCP 代理接口。 */
export default async function feishuMcpRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'feishuMcpProxy'> },
): Promise<void> {
  const { proxyFeishuMcpRequest, resolveAgentFeishuApp } = options.dependencies.feishuMcpProxy
  fastify.post(
    '/mcp/feishu',
    { onRequest: [fastify.authenticateIdentity] },
    async (req, reply) => {
      const caller = req.user as AuthUser
      if (caller.kind !== 'agent') {
        return reply.code(403).send({ error: 'Only agent API tokens can access Feishu MCP' })
      }

      try {
        const credentials = await resolveAgentFeishuApp(caller.sub)
        const upstream = await proxyFeishuMcpRequest(credentials, req.body, req.headers)
        for (const [name, value] of Object.entries(upstream.headers)) reply.header(name, value)
        return reply.code(upstream.status).send(upstream.body)
      } catch (error) {
        fastify.log.error({ err: error, agentId: caller.sub }, '[feishu-mcp] proxy request failed')
        return reply.code(502).send({
          error: 'Feishu MCP service unavailable',
          error_code: 'FEISHU_MCP_UNAVAILABLE',
        })
      }
    },
  )
}
