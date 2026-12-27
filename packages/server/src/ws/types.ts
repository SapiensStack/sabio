/**
 * WebSocket 协议消息类型。
 * 统一定义客户端入站消息和服务端出站消息结构。
 */
import type { TopicWsSnapshot } from '../types.js'

/** 客户端发送的 WebSocket 消息。 */
export type WsIncomingMsg =
  | { type: 'send'; kind: 'direct' | 'group'; to: string; content: string; reqId?: string; topic_id?: string; source_message_id?: string; attachment_ids?: string[] }
  | { type: 'typing'; kind: 'direct' | 'group'; to: string; status: 'start' | 'stop' }
  | { type: 'ping'; work_status?: 'busy' | 'idle' }
  | { type: 'runtime_status'; status: 'busy' | 'idle' }
  | { type: 'stream'; kind: 'direct' | 'group'; to: string; run_id: string; event_type: string; data: Record<string, unknown> }

/** 服务端推送的 WebSocket 消息。 */
export type WsOutgoingMsg =
  | {
      type: 'message'
      id: string
      kind: 'direct' | 'group'
      from: string
      fromName: string
      to: string
      content: string
      attachments?: import('../services/messageAttachment.js').MessageAttachmentView[]
      ts: number
      groupName?: string
    }
  | { type: 'typing'; from: string; fromName: string; kind: 'direct' | 'group'; to: string; status: 'start' | 'stop' }
  | { type: 'ack'; msgId: string; reqId?: string }
  | { type: 'pong' }
  | { type: 'error'; code: string; reqId?: string }
  | { type: 'topic_created'; topic: TopicWsSnapshot }
  | { type: 'topic_updated'; topic: TopicWsSnapshot }
  | { type: 'presence'; userId: string; status: 'online' | 'offline' }
  | { type: 'presence_snapshot'; onlineIds: string[] }
  | { type: 'member_joined'; groupId: string; groupName: string; userId: string }
  | { type: 'member_left'; groupId: string; userId: string }
  | { type: 'agent_status_changed'; agentId: string; workStatus: 'busy' | 'idle' }
  | { type: 'agent_work_status_snapshot'; statuses: Record<string, 'busy' | 'idle'> }
  | {
      type: 'stream'
      kind: 'direct' | 'group'
      from: string
      fromName: string
      to: string
      run_id: string
      event_type: string
      data: Record<string, unknown>
      ts: number
      groupName?: string
    }
