import { randomUUID } from 'node:crypto'
import type { WebSocket } from 'ws'
import { eq, and, isNull } from 'drizzle-orm'
import { users, messages } from '../db/schema.js'
import type { AppCradle } from '../di/types.js'

export type DesktopService = ReturnType<typeof createDesktopService>

export function createDesktopService({ database: db, getVisibleUserIds }: Pick<AppCradle, 'database' | 'getVisibleUserIds'>) {
  let closed = false
  const desktops = new Map<string, DesktopRelay>()

  async function authority(token: string) {
    const [row] = await db.select({ agent: users.id }).from(users)
      .where(and(eq(users.api_token, token), eq(users.kind, 'agent'), eq(users.runtime, 'agno'),
        isNull(users.deleted_at)))
    return row?.agent
  }

  async function canChat(person: string, agent: string) {
    if (!person || typeof person !== 'string') return false
    const [active] = await db.select({ person: users.id }).from(users)
      .where(and(eq(users.id, person), eq(users.kind, 'person'), isNull(users.deleted_at)))
    return !!active && (await getVisibleUserIds(person)).has(agent)
  }

  async function authorize(token: string, person?: string, source?: string) {
    const agent = await authority(token)
    if (!agent) return
    if (person !== undefined || source !== undefined) {
      if (!person || !source || typeof source !== 'string' || !await canChat(person, agent)) return
      const [message] = await db.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.id, source), eq(messages.kind, 'direct'),
          eq(messages.from_id, person), eq(messages.to_id, agent)))
      if (!message) return
    }
    return agent
  }

  async function registerRuntime(socket: WebSocket, token: string, session: string, scope: string) {
    const agent = await authority(token)
    if (!agent || scope !== agent || typeof session !== 'string' || !session ||
        closed || desktops.has(agent) || socket.readyState !== 1) throw Error()
    const valid = async () => (await authority(token)) === scope
    const relay = new DesktopRelay(socket, session, valid)
    desktops.set(agent, relay)
    socket.once('close', () => desktops.delete(agent))
    return valid
  }

  async function canView(agent: string, user: { sub: string; kind: string }) {
    return user.kind === 'person' && await canChat(user.sub, agent)
  }

  async function findVisibleDesktop(agent: string, user: { sub: string; kind: string }) {
    const desk = desktops.get(agent)
    if (!desk || !await desk.valid() || !await canView(agent, user)) return
    if (desktops.get(agent) === desk && desk.runtime.readyState === 1) return desk
  }

  async function attachViewer(socket: WebSocket, agent: string, session: string,
    verify: () => { sub: string; kind: string }, control: boolean) {
    const desk = await findVisibleDesktop(agent, verify())
    if (!desk || desk.session !== session || socket.readyState !== 1) throw Error()
    desk.attach(socket, control)
    return async () => await findVisibleDesktop(agent, verify()) === desk
  }

  async function bindData(socket: WebSocket, agent: string, ticket: string) {
    const desk = desktops.get(agent)
    if (!desk || !await desk.valid() || desktops.get(agent) !== desk || socket.readyState !== 1) throw Error()
    desk.bind(socket, ticket)
  }

  function shutdown() {
    closed = true
    for (const desk of desktops.values()) desk.runtime.terminate()
    desktops.clear()
  }

  return { authorize, registerRuntime, canView, findVisibleDesktop, attachViewer, bindData, shutdown }
}

function send(socket: WebSocket, data: string | Buffer) {
  if (socket.readyState !== 1) return
  if (socket.bufferedAmount > 8 * 1024 * 1024) socket.terminate()
  else socket.send(data)
}

// One control connection and a fresh RFB transport for each ownership change.
export class DesktopRelay {
  private viewer?: WebSocket
  private data?: WebSocket
  private ticket?: { key: string; expires: number }
  private epoch = 0
  private pending = false
  private pasting = false
  mode = 'watch'

  constructor(readonly runtime: WebSocket, readonly session: string,
    readonly valid: () => Promise<boolean>) {
    runtime.on('message', (raw, binary) => {
      if (!Buffer.isBuffer(raw)) return runtime.terminate()
      if (binary) {
        if (this.data && raw.length > 4 && raw.readUInt32BE() === this.epoch)
          send(this.data, raw.subarray(4))
        return
      }
      try {
        const msg = JSON.parse(raw.toString())
        if (msg.epoch === this.epoch && this.pasting && typeof msg.pasted === 'boolean') {
          this.pasting = false
          if (this.viewer) send(this.viewer, JSON.stringify({ pasted: msg.pasted }))
        } else if (typeof msg.assist === 'boolean') {
          if (this.mode !== (msg.assist ? 'watch' : 'paused')) return
          this.mode = msg.assist ? 'paused' : 'watch'
          if (this.viewer) send(this.viewer, JSON.stringify({ mode: this.mode }))
        } else if (msg.ended === this.epoch) {
          this.viewer?.close()
        } else if (msg.epoch === this.epoch && this.pending) {
          this.pending = false
          this.mode = msg.mode
          if (!this.viewer) return
          this.ticket = { key: randomUUID(), expires: Date.now() + 10000 }
          send(this.viewer, JSON.stringify({ mode: this.mode, ticket: this.ticket.key }))
        }
      } catch { runtime.terminate() }
    })
    runtime.once('close', () => {
      this.ticket = undefined
      this.data?.terminate()
      this.viewer?.close()
    })
  }

  private rotate(op: string) {
    this.pasting = false
    this.pending = true
    this.ticket = undefined
    const old = this.data
    this.data = undefined
    old?.terminate()
    send(this.runtime, JSON.stringify({ op, epoch: ++this.epoch }))
  }

  attach(socket: WebSocket, mayControl: boolean) {
    if (this.viewer || this.runtime.readyState !== 1) return socket.close(4009, 'Busy')
    this.viewer = socket
    let takingControl = false
    socket.once('close', () => {
      if (this.viewer !== socket) return
      this.viewer = undefined
      this.rotate('detach')
    })
    socket.on('message', raw => {
      if (this.viewer !== socket) return
      const op = raw.toString()
      if (op === 'leave') {
        // Unbind before rotating so the close event cannot supersede release with detach.
        this.viewer = undefined
        this.rotate(mayControl && takingControl ? 'release' : 'detach')
        socket.close()
        return
      }
      if (!mayControl || this.pending || !this.data) return
      if (op.startsWith('paste:') && this.mode === 'control' && !this.pasting &&
          op.length > 6 && op.length <= 262) {
        this.pasting = true
        send(this.runtime, JSON.stringify({ op: 'paste', epoch: this.epoch, text: op.slice(6) }))
        return
      }
      if ((op === 'take' && this.mode !== 'control') || (op === 'release' && (this.mode === 'control' || this.mode === 'paused'))) {
        takingControl = op === 'take'
        this.rotate(op)
      }
    })
    this.rotate('view')
  }

  bind(socket: WebSocket, key: string) {
    if (!this.viewer || this.viewer.readyState !== 1 || !this.ticket ||
        this.ticket.key !== key || Date.now() >= this.ticket.expires) return socket.close(4003)
    this.ticket = undefined
    this.data = socket
    const prefix = Buffer.alloc(4)
    prefix.writeUInt32BE(this.epoch)
    socket.on('message', (raw, binary) => {
      if (this.data !== socket) return
      if (!binary || !Buffer.isBuffer(raw) || raw.length > 262144) return socket.terminate()
      send(this.runtime, Buffer.concat([prefix, raw]))
    })
    socket.once('close', () => {
      if (this.data === socket) this.viewer?.close()
    })
    send(socket, 'ready')
    send(this.runtime, JSON.stringify({ op: 'stream', epoch: this.epoch }))
  }
}
