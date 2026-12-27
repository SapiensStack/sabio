/**
 * WebSocket 出站网关。
 * 为应用层提供实时消息投递和在线状态查询能力，隐藏底层连接实现。
 */
import type { WsOutgoingMsg } from './types.js'
import {
  hasOpenConnection,
  listConnectedUserIds,
  send as sendConnection,
  sendToAdmins,
} from './manager.js'

/** 向单个用户发送实时消息。 */
export function send(userId: string, payload: WsOutgoingMsg): boolean {
  return sendConnection(userId, payload)
}

/** 向多个用户发送实时消息。 */
export function broadcast(userIds: string[], payload: WsOutgoingMsg): void {
  for (const userId of userIds) {
    sendConnection(userId, payload)
  }
}

/** 向所有管理员连接广播实时消息。 */
export function broadcastAdmin(payload: WsOutgoingMsg): void {
  sendToAdmins(payload)
}

/** 判断用户当前是否在线。 */
export function isOnline(userId: string): boolean {
  return hasOpenConnection(userId)
}

/** 获取当前在线用户 ID 列表。 */
export function onlineUsers(): string[] {
  return listConnectedUserIds()
}
