/**
 * WebSocket 模块统一出口。
 * 外部模块必须通过此文件使用连接生命周期、出站通信和协议类型能力。
 */
export {
  register,
  registerAdmin,
  unregisterAdmin,
  unregisterAndCheck,
} from './manager.js'
export {
  broadcast,
  broadcastAdmin,
  isOnline,
  onlineUsers,
  send,
} from './gateway.js'
export type { WsIncomingMsg, WsOutgoingMsg } from './types.js'
