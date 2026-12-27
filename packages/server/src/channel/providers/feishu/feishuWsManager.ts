/**
 * FeishuWSManager — 飞书 bot 长连接管理器
 *
 * 职责：
 *   - 维护 agentId → WSClient 注册表
 *   - 每个 bot 独立长连接（飞书服务端 SDK，免公网回调）
 *   - 连接生命周期管理：启动、关闭、健康查询
 *   - 为 FeishuChannelAdapter 提供「当前是否在线」查询
 *
 * 消息事件由上层（FeishuChannelAdapter）在注册 bot 时传入 eventDispatcher，
 * FeishuWSManager 只负责连接管理，不处理业务逻辑。
 */

import { Client, WSClient, EventDispatcher } from '@larksuiteoapi/node-sdk'
import { getServiceContainer } from '../../../di/serviceContainer.js'

/** 单个 bot 实例的运行状态 */
export interface BotEntry {
  agentId:    string
  appId:      string
  /** HTTP REST 客户端（出站发消息、主动群操作等，复用不重建） */
  httpClient: Client
  wsClient:   WSClient
  dispatcher: EventDispatcher
  /** 是否已成功建立过连接（onReady 触发后置为 true） */
  online:     boolean
}

export type TemporaryBotEntry = Omit<BotEntry, 'agentId'>

export class FeishuWSManager {
  private readonly bots = new Map<string, BotEntry>()
  private temporaryAgentBotEntry: TemporaryBotEntry | null = null

  /**
   * 注册并启动一个 bot 长连接。
   *
   * @param agentId   sabio agent userId
   * @param appId     飞书 appId
   * @param appSecret 飞书 appSecret（明文，调用方负责解密后传入）
   * @param dispatcher 已注册好事件处理器的 EventDispatcher 实例（由 FeishuChannelAdapter 创建）
   */
  async register(
    agentId:    string,
    appId:      string,
    appSecret:  string,
    dispatcher: EventDispatcher,
  ): Promise<void> {
    // 已注册过则报错退出，不应该发生，调用方有 bug
    if (this.bots.has(agentId)) {
      const err = new Error(`[FeishuWSManager] register() called on already-registered agentId: ${agentId}. This is a bug in the caller.`)
      console.error(err)
      throw err
    }

    // HTTP REST 客户端：每个 bot 只创建一次，出站操作全程复用
    const httpClient = new Client({ appId, appSecret })

    const wsClient = new WSClient({
      appId,
      appSecret,
      autoReconnect: true,
      onReady: () => {
        const entry = this.bots.get(agentId)
        if (entry) {
          entry.online = true
          console.info(`[FeishuWSManager] bot online: agentId=${agentId} appId=${appId}`)
        }
      },
      onError: (err: Error) => {
        const entry = this.bots.get(agentId)
        if (entry) entry.online = false
        console.error(`[FeishuWSManager] bot error: agentId=${agentId} appId=${appId}`, err)
      },
      onReconnecting: () => {
        const entry = this.bots.get(agentId)
        if (entry) entry.online = false
        console.warn(`[FeishuWSManager] bot reconnecting: agentId=${agentId} appId=${appId}`)
      },
      onReconnected: () => {
        const entry = this.bots.get(agentId)
        if (entry) {
          entry.online = true
          console.info(`[FeishuWSManager] bot reconnected: agentId=${agentId} appId=${appId}`)
        }
      },
    })

    const entry: BotEntry = { agentId, appId, httpClient, wsClient, dispatcher, online: false }
    this.bots.set(agentId, entry)

    // start 是异步的，不阻塞注册流程，连接建立后 onReady 会触发
    wsClient.start({ eventDispatcher: dispatcher }).catch((err: Error) => {
      console.error(`[FeishuWSManager] bot start failed: agentId=${agentId} appId=${appId}`, err)
      entry.online = false
    })
  }

  async registerTemporaryBotEntry(
    appId:      string,
    appSecret:  string,
    dispatcher: EventDispatcher,
  ): Promise<void> {
    this.unregisterTemporaryBotEntry()
    const httpClient = new Client({ appId, appSecret })
    const wsClient = new WSClient({
      appId,
      appSecret,
      autoReconnect: true,
      onReady: () => {
        if (this.temporaryAgentBotEntry) {
          this.temporaryAgentBotEntry.online = true
          console.info(`[FeishuWSManager] temporary bot online: appId=${appId}`)
        }
      },
      onError: (err: Error) => {
        if (this.temporaryAgentBotEntry) this.temporaryAgentBotEntry.online = false
        console.error(`[FeishuWSManager] temporary bot error: appId=${appId}`, err)
      },
      onReconnecting: () => {
        if (this.temporaryAgentBotEntry) this.temporaryAgentBotEntry.online = false
        console.warn(`[FeishuWSManager] temporary bot reconnecting: appId=${appId}`)
      },
      onReconnected: () => {
        if (this.temporaryAgentBotEntry) {
          this.temporaryAgentBotEntry.online = true
          console.info(`[FeishuWSManager] temporary bot reconnected: appId=${appId}`)
        }
      },
    })
    this.temporaryAgentBotEntry = { appId, httpClient, wsClient, dispatcher, online: false }
    wsClient.start({ eventDispatcher: dispatcher }).catch((err: Error) => {
      console.error(`[FeishuWSManager] temporary bot start failed: appId=${appId}`, err)
      if (this.temporaryAgentBotEntry) this.temporaryAgentBotEntry.online = false
    })
  }

  unregisterTemporaryBotEntry(): void {
    if (!this.temporaryAgentBotEntry) return
    this.closeEntry(this.temporaryAgentBotEntry)
    this.temporaryAgentBotEntry = null
    console.info('[FeishuWSManager] temporary bot unregistered')
  }

  /**
   * 注销并关闭一个 bot 长连接。
   */
  unregister(agentId: string): void {
    const entry = this.bots.get(agentId)
    if (!entry) return
    this.closeEntry(entry)
    this.bots.delete(agentId)
    console.info(`[FeishuWSManager] bot unregistered: agentId=${agentId}`)
  }

  /**
   * 查询某个 agent 的 bot 当前是否在线可用。
   * 供 FeishuChannelAdapter.isAvailable() 调用。
   */
  async isOnline(agentId: string): Promise<boolean> {
    return (await this.resolveEntry(agentId))?.online ?? false
  }

  /**
   * 获取某个 agent 对应的飞书 Client（用于出站发消息）。
   * 未注册时返回 null。
   */
  async getEntry(agentId: string): Promise<BotEntry | TemporaryBotEntry | null> {
    return this.resolveEntry(agentId)
  }

  getTemporaryEntry(): TemporaryBotEntry | null {
    return this.temporaryAgentBotEntry
  }

  /**
   * 返回所有已注册的 agentId 列表。
   */
  registeredAgentIds(): string[] {
    return [...this.bots.keys()]
  }

  /**
   * 关闭所有 bot 连接（进程退出时调用）。
   */
  closeAll(): void {
    for (const entry of this.bots.values()) {
      this.closeEntry(entry)
    }
    this.bots.clear()
    this.unregisterTemporaryBotEntry()
  }

  private closeEntry(entry: BotEntry | TemporaryBotEntry): void {
    try {
      entry.wsClient.close({ force: true })
    } catch {
      // ignore
    }
    entry.online = false
  }

  private async resolveEntry(agentId: string): Promise<BotEntry | TemporaryBotEntry | null> {
    const ownEntry = this.bots.get(agentId)
    if (ownEntry) return ownEntry
    const temporaryAgentGroupRegistry = getServiceContainer().resolve('temporaryAgentGroupRegistry')
    if (await temporaryAgentGroupRegistry.isTemporaryAgent(agentId, { activeOnly: true })) return this.temporaryAgentBotEntry
    return null
  }
}
