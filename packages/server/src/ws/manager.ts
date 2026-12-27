/**
 * WebSocket 底层连接管理器。
 * 负责连接注册、注销和原始消息投递；外部模块统一通过 ws/index 使用公开能力。
 */
import type { WebSocket } from 'ws'
import type { WsOutgoingMsg } from './types.js'

/** userId → WebSocket 连接映射 */
const connections = new Map<string, WebSocket>()

/** 管理员 WebSocket 连接集合 */
const adminConnections = new Set<WebSocket>()

/** 注册管理员连接。 */
export function registerAdmin(ws: WebSocket): void {
  adminConnections.add(ws)
}

/** 注销管理员连接。 */
export function unregisterAdmin(ws: WebSocket): void {
  adminConnections.delete(ws)
}

/** 向所有管理员底层连接发送消息。 */
export function sendToAdmins(payload: WsOutgoingMsg): void {
  const dead: WebSocket[] = []
  for (const ws of adminConnections) {
    if (ws.readyState === 1 /* OPEN */) {
      ws.send(JSON.stringify(payload))
    } else {
      dead.push(ws)
    }
  }
  for (const ws of dead) adminConnections.delete(ws)
}

/** 注册用户连接，如有旧连接则关闭它。 */
export function register(userId: string, ws: WebSocket): void {
  const existing = connections.get(userId)
  if (existing && existing !== ws && existing.readyState < 2 /* OPEN or CONNECTING */) {
    existing.close(1000, 'replaced by new connection')
  }
  connections.set(userId, ws)
}

/**
 * 注销用户连接。
 * 必须传入 ws 实例，只有当前活跃连接匹配时才删除，避免旧连接关闭事件误删新连接。
 */
export function unregister(userId: string, ws: WebSocket): void {
  if (connections.get(userId) === ws) {
    connections.delete(userId)
  }
}

/** 注销用户连接，并返回该连接是否为当前活跃连接。 */
export function unregisterAndCheck(userId: string, ws: WebSocket): boolean {
  if (connections.get(userId) === ws) {
    connections.delete(userId)
    return true
  }
  return false
}

/** 向单个用户底层连接发送消息，返回是否成功提交。 */
export function send(userId: string, payload: WsOutgoingMsg): boolean {
  const ws = connections.get(userId)
  if (!ws || ws.readyState !== 1 /* OPEN */) {
    const reason = ws ? `socket_not_open readyState=${ws.readyState}` : 'connection_not_found'
    console.warn(`[ws/manager] send failed: userId=${userId} type=${payload.type} reason=${reason}`)
    return false
  }

  try {
    ws.send(JSON.stringify(payload), error => {
      // ws.send 的异步写入错误只能通过回调获取。
      if (error) {
        console.error(`[ws/manager] send failed: userId=${userId} type=${payload.type} reason=write_error`, error)
      }
    })
    return true
  } catch (error) {
    console.error(`[ws/manager] send failed: userId=${userId} type=${payload.type} reason=send_exception`, error)
    return false
  }
}

/** 判断用户当前是否存在可用连接。 */
export function hasOpenConnection(userId: string): boolean {
  return connections.get(userId)?.readyState === 1 /* OPEN */
}

/** 获取当前已注册连接的用户 ID 列表。 */
export function listConnectedUserIds(): string[] {
  return [...connections.keys()]
}
