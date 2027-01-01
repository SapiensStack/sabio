import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import type { AppCradle } from '../di/types.js'

function handshake(socket: WebSocket, init: (msg: Record<string, string>) => Promise<void>) {
  const timer = setTimeout(() => socket.terminate(), 10000)
  socket.once('close', () => clearTimeout(timer))
  socket.once('message', async (raw, binary) => {
    try {
      if (binary || !Buffer.isBuffer(raw) || raw.length > 8192) throw Error()
      await init(JSON.parse(raw.toString()))
      clearTimeout(timer)
    } catch { socket.close(4003, 'Denied') }
  })
}

function lease(socket: WebSocket, valid?: () => Promise<boolean>) {
  if (socket.readyState !== 1) return
  let alive = true
  socket.on('pong', () => { alive = true })
  const timer = setInterval(async () => {
    if (socket.readyState !== 1) return
    if (!alive) return socket.terminate()
    alive = false
    socket.ping()
    try {
      if (valid && !await valid()) socket.terminate()
    } catch { socket.terminate() }
  }, 10000)
  socket.once('close', () => clearInterval(timer))
}

export default async function desktopRoutes(
  app: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'desktopService'> },
) {
  const { desktopService } = options.dependencies
  app.addHook('preClose', async () => desktopService.shutdown())
  // 无远程观看时也需要为本地 GUI 工具校验私聊身份。
  app.post<{ Body: { person?: string; source?: string } }>('/api/desktop/runtime/authorize', async (req, reply) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
    if (!token) return reply.code(401).send()
    const scope = await desktopService.authorize(token, req.body?.person, req.body?.source)
    if (!scope) return reply.code(403).send()
    return { scope }
  })

  const origin = process.env.SABIO_DESKTOP_ORIGIN
  if (!origin) {
    app.get('/api/desktop/:agent', async () => ({ available: false, disabled: true }))
    return
  }
  const control = process.env.SABIO_DESKTOP_CONTROL === 'true'
  app.get('/ws/desktop/runtime', { websocket: true }, ({ socket }, req) => {
    handshake(socket, async ({ session, scope }) => {
      const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
      if (!token) throw Error()
      const valid = await desktopService.registerRuntime(socket, token, session, scope)
      lease(socket, valid)
      socket.send(control ? 'ready' : 'watch-only')
    })
  })

  app.get<{ Querystring: { viewer?: string } }>('/api/desktop/:agent', { preHandler: app.authenticate }, async (req, reply) => {
    const { agent } = req.params as { agent: string }
    const desk = await desktopService.findVisibleDesktop(agent, req.user)
    // Only the open desktop needs to distinguish a reconnectable outage from revoked access.
    if (!desk && req.query.viewer === '1' && !await desktopService.canView(agent, req.user))
      return reply.code(403).send()
    if (!desk) return { available: false }
    return { available: true, session: desk.session, mode: desk.mode, control }
  })

  app.get('/ws/desktop/view', { websocket: true }, ({ socket }, req) => {
    if (req.headers.origin !== origin) return socket.close(4003)
    handshake(socket, async ({ agent, token, session }) => {
      const verify = () => app.jwt.verify<{ sub: string; kind: string }>(token)
      const valid = await desktopService.attachViewer(socket, agent, session, verify, control)
      lease(socket, valid)
    })
  })

  app.get('/ws/desktop/data', { websocket: true }, ({ socket }, req) => {
    if (req.headers.origin !== origin) return socket.close(4003)
    handshake(socket, async ({ agent, ticket }) => {
      await desktopService.bindData(socket, agent, ticket)
      // Protocol ping/pong keeps static RFB streams alive without injecting screen data.
      // Authorization is renewed on the paired viewer socket.
      lease(socket)
    })
  })
}
