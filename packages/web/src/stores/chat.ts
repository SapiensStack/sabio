/**
 * chat store — UI 状态层
 *
 * 数据层（消息缓存、会话列表、在线状态、typing、已读状态）全部委托给
 * SDK SessionManager，通过 useTeamchatStore() composable 暴露给组件。
 *
 * 本 store 只保留 UI 专用状态：
 *   - activeKey:   当前打开的会话
 *   - waitingKeys: 等待 agent 回复的会话集合（转圈动画）
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { teamchat } from '@/composables/useTeamchat'
import type { ChatMessage } from '@sanguinius/sabio-client-sdk'

export const useChatStore = defineStore('chat', () => {
  /** 当前用户正在查看的会话 key */
  const activeKey = ref<string | null>(null)

  /** 正在等待 agent 回复的会话 key 集合 */
  const waitingKeys = ref<Set<string>>(new Set())
  const waitingTimers: Record<string, ReturnType<typeof setTimeout>> = {}

  // ── activeKey ─────────────────────────────────────────────

  function setActiveKey(key: string | null): void {
    activeKey.value = key
  }

  // ── waiting ───────────────────────────────────────────────

  function setWaiting(key: string, val: boolean, timeoutMs = 60000): void {
    if (waitingTimers[key]) {
      clearTimeout(waitingTimers[key])
      delete waitingTimers[key]
    }
    if (val) {
      waitingKeys.value.add(key)
      waitingTimers[key] = setTimeout(() => {
        waitingKeys.value.delete(key)
        waitingKeys.value = new Set(waitingKeys.value)
        delete waitingTimers[key]
      }, timeoutMs)
    } else {
      waitingKeys.value.delete(key)
    }
    waitingKeys.value = new Set(waitingKeys.value)
  }

  function isWaiting(key: string): boolean {
    return waitingKeys.value.has(key)
  }

  // ── 已读/未读（委托给 sessions）──────────────────────────

  function getUnreadCount(kind: 'direct' | 'group', peerId: string, msgs: ChatMessage[]): number {
    const myId = teamchat.currentUser?.id ?? ''
    return teamchat.sessions.getUnreadCount(kind, peerId, msgs, myId)
  }

  function getFirstUnreadMsgId(kind: 'direct' | 'group', peerId: string, msgs: ChatMessage[]): string | null {
    const myId = teamchat.currentUser?.id ?? ''
    return teamchat.sessions.getFirstUnreadMsgId(kind, peerId, msgs, myId)
  }

  function isMessageRead(kind: 'direct' | 'group', peerId: string, msg: ChatMessage): boolean {
    return teamchat.sessions.isRead(kind, peerId, msg)
  }

  function markRead(kind: 'direct' | 'group', peerId: string, msgTs: number): void {
    teamchat.sessions.markRead(kind, peerId, msgTs)
  }

  function clearUnread(kind: 'direct' | 'group', peerId: string): void {
    teamchat.sessions.markRead(kind, peerId, Date.now())
  }

  function getMention(groupId: string): { msgId: string; fromName: string } | null {
    return teamchat.sessions.getFirstMention(groupId)
  }

  // ── 会话列表（委托给 sessions）───────────────────────────

  async function fetchUsers(): Promise<void> {
    await teamchat.sessions.fetchUsers()
  }

  async function fetchGroups(): Promise<void> {
    await teamchat.sessions.fetchGroups()
  }

  return {
    activeKey, waitingKeys,
    setActiveKey,
    setWaiting, isWaiting,
    getUnreadCount, getFirstUnreadMsgId, isMessageRead, markRead, clearUnread,
    getMention,
    fetchUsers, fetchGroups,
  }
})
