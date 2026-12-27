/**
 * 全局 TeamchatClient 单例
 * 整个应用共享同一个 SDK 实例
 */
import { TeamchatClient } from '@sanguinius/sabio-client-sdk'

// 运行时 serverUrl：开发环境用 vite proxy，生产环境直接相对路径
const SERVER_URL = window.location.origin

export const teamchat = new TeamchatClient({
  serverUrl: SERVER_URL,
  reconnect: {
    baseDelay: 1000,
    maxDelay: 30000,
  },
})
