/**
 * MCP per-request 上下文存储
 *
 * 利用 Node.js AsyncLocalStorage 在每次 handleRequest 调用链内
 * 存储 per-request 上下文（callerAgentId、source_session_id），
 * 工具 handler 里直接读取，无需改工具签名，也无需闭包绑定。
 *
 * source_session_id 格式：
 *   - 私聊：direct:{userId}
 *   - 群聊：group:{groupId}
 *   - 空字符串：未提供（向后兼容）
 */

import { AsyncLocalStorage } from 'node:async_hooks'

export interface McpRequestContext {
  callerAgentId: string
  sourceSessionId: string
  sourceChatUi: string
}

export const mcpRequestStorage = new AsyncLocalStorage<McpRequestContext>()

/** 读取当前请求的 callerAgentId，不在 run 上下文中时返回空字符串 */
export function getCallerAgentId(): string {
  return mcpRequestStorage.getStore()?.callerAgentId ?? ''
}

/** 读取当前请求的 sourceSessionId，不在 run 上下文中时返回空字符串 */
export function getSourceSessionId(): string {
  return mcpRequestStorage.getStore()?.sourceSessionId ?? ''
}

/** 读取当前请求的 sourceChatUi，不在 run 上下文中时返回空字符串 */
export function getSourceChatUi(): string {
  return mcpRequestStorage.getStore()?.sourceChatUi ?? ''
}