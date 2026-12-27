/** 宿主提供的 person 短期 JWT 授权信息。 */
export interface EmbedAuth {
  type: 'person'
  token: string
}

/** 嵌入页初始化后要打开的聊天目标；群聊会用 peerId 自动创建双人临时群。 */
export interface EmbedChatTarget {
  kind: 'direct' | 'group'
  peerId: string
}

/** iframe 向宿主申请授权。 */
export interface EmbedAuthRequestMessage {
  type: 'sabio:auth-request'
  requestId: string
}

/** 宿主返回授权和聊天目标。 */
export interface EmbedAuthResponseMessage {
  type: 'sabio:auth-response'
  requestId: string
  auth: EmbedAuth
  chat: EmbedChatTarget
  options?: {
    theme?: string
    locale?: 'zh-CN' | 'en'
  }
}

/** iframe 向宿主同步生命周期状态。 */
export interface EmbedStatusMessage {
  type: 'sabio:ready' | 'sabio:authenticated' | 'sabio:error'
  requestId: string
  error?: string
}
