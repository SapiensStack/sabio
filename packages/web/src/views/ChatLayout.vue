<template>
  <div class="flex h-screen w-full max-w-full bg-base-100 overflow-hidden">
    <!-- 移动端遮罩（小屏侧边栏展开时） -->
    <div
      v-if="sidebarOpen"
      class="fixed inset-0 z-20 bg-black/40 md:hidden"
      @click="sidebarOpen = false"
    />

    <!-- 左侧边栏 -->
    <aside :class="[
      'relative shrink-0 flex flex-col border-r border-base-300 bg-base-200 transition-transform duration-200',
      'md:relative md:translate-x-0',
      'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-30',
      sidebarOpen ? 'max-md:translate-x-0' : 'max-md:-translate-x-full',
    ]" :style="{ width: sidebarWidth + 'px' }">
      <!-- 顶部用户信息 -->
      <div class="p-4 border-b border-base-300 flex items-center gap-3">
        <div :class="auth.user?.avatar ? 'avatar' : 'avatar placeholder'">
          <div class="bg-primary text-primary-content rounded-full w-10">
            <img v-if="auth.user?.avatar" :src="auth.user.avatar" :alt="auth.user.name" class="rounded-full" />
            <span v-else class="text-lg">{{ userInitial }}</span>
          </div>
        </div>
        <div class="flex-1 min-w-0">
          <div class="font-semibold truncate">{{ auth.user?.name }}</div>
          <div class="text-xs text-base-content/50">{{ auth.user?.kind }}</div>
        </div>
        <!-- 设置 -->
        <button @click="settingsModal?.open()" class="btn btn-ghost btn-xs btn-circle" :title="t('chat.clientSettings')">
          <Settings :size="14" />
        </button>
        <button @click="handleLogout" class="btn btn-ghost btn-xs">{{ t('chat.logout') }}</button>
      </div>

      <!-- Tab 切换 -->
      <div class="flex border-b border-base-300">
        <button
          class="flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 transition-colors"
          :class="activeTab === 'direct' ? 'border-b-2 border-primary text-primary' : 'text-base-content/50 hover:text-base-content'"
          @click="activeTab = 'direct'"
        >
          <User :size="15" />
          {{ t('chat.direct') }}
          <span v-if="totalDirectUnread" class="badge badge-primary badge-xs">{{ totalDirectUnread }}</span>
        </button>
        <button
          class="flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 transition-colors"
          :class="activeTab === 'group' ? 'border-b-2 border-primary text-primary' : 'text-base-content/50 hover:text-base-content'"
          @click="activeTab = 'group'"
        >
          <Users :size="15" />
          {{ t('chat.group') }}
          <!-- 群组 tab 上的 badge：有 mention 时优先显示橙色 @，否则显示普通未读数 -->
          <span v-if="totalGroupMention" class="badge badge-warning badge-xs">@</span>
          <span v-else-if="totalGroupUnread" class="badge badge-primary badge-xs">{{ totalGroupUnread }}</span>
        </button>
      </div>

      <!-- 列表内容 -->
      <div class="flex-1 overflow-y-auto overflow-x-hidden min-h-0">
        <!-- 私聊 tab -->
        <ul v-if="activeTab === 'direct'" class="menu menu-sm gap-0.5 px-2 pt-2 w-full">
          <!-- 所有私聊会话（system 混入普通列表，icon 区别显示） -->
          <li v-for="u in directUsers" :key="u.id" class="relative min-w-0 w-full">
            <RouterLink
              :to="`/chat/direct/${u.id}`"
              class="flex items-center gap-2 w-full min-w-0 overflow-hidden"
              active-class="active"
              @click="sidebarOpen = false"
              @contextmenu.prevent="openSessionMenu(`direct:${u.id}`, $event)"
            >
              <!-- 头像 + 在线状态点 -->
              <div class="relative shrink-0">
                <div :class="u.kind !== 'system' && u.avatar ? 'avatar' : 'avatar placeholder'">
                  <div
                    :class="[
                      u.kind === 'system' ? 'bg-warning text-warning-content' : (u.avatar ? '' : 'bg-neutral text-neutral-content'),
                      u.kind !== 'system' && !tcStore.isOnline(u.id) ? 'grayscale opacity-50' : '',
                    ]"
                    class="rounded-full w-8"
                  >
                    <img v-if="u.kind !== 'system' && u.avatar" :src="u.avatar" :alt="u.name" class="rounded-full" />
                    <Bell v-if="u.kind === 'system'" :size="14" />
                    <span v-else class="text-sm">{{ u.name[0] }}</span>
                  </div>
                </div>
                <!-- 在线状态圆点（system 不显示） -->
                <span
                  v-if="u.kind !== 'system'"
                  class="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-base-200"
                  :class="tcStore.isOnline(u.id) ? 'bg-success' : 'bg-base-300'"
                />
              </div>
              <span class="flex-1 truncate" :title="u.name">{{ u.name }}</span>
              <span v-if="unread('direct', u.id)" :class="u.kind === 'system' ? 'badge-warning' : 'badge-primary'" class="badge badge-sm shrink-0">
                {{ unread('direct', u.id) }}
              </span>
            </RouterLink>
            <!-- 会话右键菜单 -->
            <Teleport to="body">
              <div
                v-if="sessionMenu.key === `direct:${u.id}`"
                class="session-context-menu fixed z-[9999] bg-base-100 border border-base-200 rounded-md shadow-lg py-1 min-w-max whitespace-nowrap cursor-pointer"
                :style="sessionMenu.style"
              >
                <button
                  class="w-full flex items-center gap-2 px-3 py-2 text-sm bg-transparent hover:bg-base-200 active:bg-base-200 transition-colors cursor-pointer outline-none border-none"
                  @click="markAllRead(`direct:${u.id}`)"
                >
                  <Check :size="14" class="text-success" />
                  {{ t('chat.markAllRead') }}
                </button>
              </div>
            </Teleport>
          </li>
        </ul>

        <!-- 群组 tab：列表顶部工具栏 -->
        <div v-if="activeTab === 'group'" class="flex items-center justify-between px-3 pt-2 pb-1">
          <span class="text-xs text-base-content/40 font-medium">{{ t('chat.groupLabel') }}</span>
          <button
            class="btn btn-ghost btn-xs btn-circle"
            :title="t('createGroup.title')"
            @click="openCreateGroup"
          >
            <Plus :size="14" />
          </button>
        </div>
        <ul v-if="activeTab === 'group'" class="menu menu-sm gap-0.5 px-2 pb-2 w-full">
          <li v-for="g in sortedGroups" :key="g.id" class="relative min-w-0 w-full">
            <!-- 有 mention 时跳转到 mentionMsgId，否则普通进入 -->
            <RouterLink
              :to="getMentionForGroup(g.id)
                ? `/chat/group/${g.id}?mentionMsgId=${getMentionForGroup(g.id)!.msgId}`
                : `/chat/group/${g.id}`"
              class="flex items-center gap-2 w-full min-w-0 overflow-hidden"
              active-class="active"
              @click="sidebarOpen = false"
              @contextmenu.prevent="openSessionMenu(`group:${g.id}`, $event)"
            >
              <div class="avatar placeholder shrink-0">
                <div class="bg-secondary text-secondary-content rounded-full w-8">
                  <span class="text-sm">#</span>
                </div>
              </div>
              <!-- 群名 + mention 副标题 -->
              <span class="flex-1 min-w-0">
                <span class="truncate block" :title="g.name">{{ g.name }}</span>
                <span
                  v-if="getMentionForGroup(g.id)"
                  class="text-warning text-xs truncate block leading-tight"
                >{{ t('chat.mentionedYou', { name: getMentionForGroup(g.id)!.fromName }) }}</span>
              </span>
              <!-- badge：mention 时橙色 @，否则普通未读数 -->
              <span v-if="getMentionForGroup(g.id)" class="badge badge-warning badge-sm shrink-0">
                @{{ unread('group', g.id) ? ` · ${unread('group', g.id)}` : '' }}
              </span>
              <span v-else-if="unread('group', g.id)" class="badge badge-primary badge-sm shrink-0">
                {{ unread('group', g.id) }}
              </span>
            </RouterLink>
            <!-- 群组会话右键菜单 -->
            <Teleport to="body">
              <div
                v-if="sessionMenu.key === `group:${g.id}`"
                class="session-context-menu fixed z-[9999] bg-base-100 border border-base-200 rounded-md shadow-lg py-1 min-w-max whitespace-nowrap cursor-pointer"
                :style="sessionMenu.style"
              >
                <button
                  class="w-full flex items-center gap-2 px-3 py-2 text-sm bg-transparent hover:bg-base-200 active:bg-base-200 transition-colors cursor-pointer outline-none border-none"
                  @click="markAllRead(`group:${g.id}`)"
                >
                  <Check :size="14" class="text-success" />
                  {{ t('chat.markAllRead') }}
                </button>
              </div>
            </Teleport>
          </li>
        </ul>
      </div>

      <!-- 左下角快捷入口 -->
      <div class="p-3 border-t border-base-300 shrink-0 space-y-1">
        <button
          class="btn btn-ghost btn-xs w-full justify-start gap-2 text-base-content/50 hover:text-base-content"
          @click="openDocs"
        >
          <BookOpen :size="14" />
          <span>{{ t('chat.docs') }}</span>
        </button>
        <button
          class="btn btn-ghost btn-xs w-full justify-start gap-2 text-base-content/50 hover:text-base-content"
          :disabled="adminJumping"
          @click="openAdmin"
        >
          <LayoutGrid :size="14" />
          <span v-if="adminJumping">{{ t('chat.jumping') }}</span>
          <span v-else>{{ t('chat.adminPortal') }}</span>
        </button>
      </div>

      <!-- 拖拽调宽 handle -->
      <div
        class="absolute top-0 right-0 h-full w-1 cursor-col-resize hover:bg-primary/40 active:bg-primary/60 transition-colors z-10"
        @mousedown.prevent="startSidebarResize"
      />
    </aside>

    <!-- 右侧内容区 -->
    <main class="flex-1 min-w-0 flex flex-col overflow-hidden">
      <!-- 小屏汉堡按钮（md 以上隐藏） -->
      <div class="md:hidden flex items-center gap-2 px-3 py-2 border-b border-base-300 bg-base-100">
        <button @click="sidebarOpen = true" class="btn btn-ghost btn-sm btn-square">
          <Menu :size="18" />
        </button>
        <span class="text-sm font-medium text-base-content/60">Sabio</span>
      </div>
      <RouterView />
    </main>
  </div>

  <!-- 创建群聊弹窗 -->
  <div :class="['modal', showCreateGroup && 'modal-open']">
    <div class="modal-box w-96 max-w-full">
      <h3 class="font-bold text-lg mb-4">{{ t('createGroup.title') }}</h3>
      <form @submit.prevent="handleCreateGroup">
        <div class="form-control mb-3">
          <label class="label"><span class="label-text">{{ t('createGroup.nameLabel') }}</span></label>
          <input
            v-model="createGroupName"
            type="text"
            class="input input-bordered input-sm"
            :placeholder="t('createGroup.namePlaceholder')"
            :disabled="createGrouping"
            maxlength="50"
            autofocus
          />
        </div>
        <div class="form-control mb-4">
          <label class="label"><span class="label-text">{{ t('createGroup.membersLabel') }}</span></label>
          <MultiSelect
            v-model="createGroupMembers"
            :options="(createGroupUsers as Record<string, unknown>[])"
            label-key="name"
            value-key="id"
            sub-label-key="id"
            :placeholder="t('createGroup.membersPlaceholder')"
          />
          <span class="label-text-alt text-base-content/40 mt-1">{{ t('createGroup.memberHint', { count: createGroupMembers.length }) }}</span>
        </div>
        <div v-if="createGroupError" class="alert alert-error py-2 text-sm mb-3">{{ createGroupError }}</div>
        <div class="modal-action mt-0">
          <button type="button" class="btn btn-ghost btn-sm" :disabled="createGrouping" @click="showCreateGroup = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="createGrouping">
            <span v-if="createGrouping" class="loading loading-spinner loading-xs"></span>
            {{ createGrouping ? t('createGroup.creating') : t('createGroup.createBtn') }}
          </button>
        </div>
      </form>
    </div>
    <div class="modal-backdrop" @click="showCreateGroup = false"></div>
  </div>

  <!-- 配置弹层 -->
  <SettingsModal ref="settingsModal" />
</template>

<script setup lang="ts">
import { ref, computed, watch, watchEffect, onMounted, onUnmounted } from 'vue'
import { RouterView, RouterLink, useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useChatStore } from '@/stores/chat'
import { useWebSocket } from '@/composables/useWebSocket'
import { requestPermission } from '@/composables/useNotification'
import { useClientSettings } from '@/composables/useClientSettings'
import { teamchat } from '@/composables/useTeamchat'
import { useTeamchatStore } from '@/composables/useTeamchatStore'
import { api } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import SettingsModal from '@/components/SettingsModal.vue'
import MultiSelect from '@/components/MultiSelect.vue'
import { User, Users, Check, Plus, LayoutGrid, Menu, Settings, Bell, BookOpen } from 'lucide-vue-next'
import type { MemberJoinedEvent, MemberLeftEvent } from '@sanguinius/sabio-client-sdk'

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const auth = useAuthStore()
const chat = useChatStore()
const tcStore = useTeamchatStore()
const router = useRouter()
const route = useRoute()
const { connect, disconnect } = useWebSocket()
const settingsModal = ref<InstanceType<typeof SettingsModal> | null>(null)

const userInitial = computed<string>(() => auth.user?.name?.[0] ?? '?')

/** 当前激活 tab：根据当前路由初始化，避免刷新时默认回到私聊 tab */
const activeTab = ref<'direct' | 'group'>(
  route.path.startsWith('/chat/group') ? 'group' : 'direct'
)

// 路由变化时同步 tab（如从群组成员抑屉跳转私聊）
watch(() => route.path, (path) => {
  if (path.startsWith('/chat/group')) activeTab.value = 'group'
  else if (path.startsWith('/chat/direct')) activeTab.value = 'direct'
})

/** 小屏侧边栏展开状态（md 以上永远展开） */
const sidebarOpen = ref<boolean>(false)

// ── 侧边栏拖拽调宽 ──────────────────────────────────────────────
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 480

const sidebarWidth = computed({
  get: () => clientSettings.value.sidebarWidth,
  set: (v: number) => { clientSettings.value = { ...clientSettings.value, sidebarWidth: v } },
})

function startSidebarResize(e: MouseEvent): void {
  const startX = e.clientX
  const startWidth = sidebarWidth.value

  const onMove = (ev: MouseEvent) => {
    const delta = ev.clientX - startX
    sidebarWidth.value = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startWidth + delta))
  }
  const onUp = () => {
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', onUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', onUp)
}

/** 私聊列表：来自 sessions（已按 lastMsgAt 排序，过滤自己） */
const directUsers = computed(() => {
  const myId = auth.user?.id
  return tcStore.directSessions.value.filter(u => u.id !== myId)
})

/** 获取某会话的未读数（响应式） */
function unread(kind: 'direct' | 'group', peerId: string): number {
  return tcStore.unreadCount(kind, peerId)
}

/** 获取某群的 mention 信息，无则返回 null */
function getMentionForGroup(groupId: string) {
  return chat.getMention(groupId)
}

/** 私聊未读总数 */
const totalDirectUnread = computed(() =>
  directUsers.value.reduce((sum, u) => sum + unread('direct', u.id), 0)
)

/** 群组列表：有 mention 的排最前，其余按 sessions 内部排序（lastMsgAt） */
const sortedGroups = computed(() => {
  return tcStore.groupSessions.value.slice().sort((a, b) => {
    const ma = getMentionForGroup(a.id)
    const mb = getMentionForGroup(b.id)
    if (ma && !mb) return -1
    if (!ma && mb) return 1
    return 0  // sessions 内部已按 lastMsgAt 排序
  })
})

/** 群组未读总数 */
const totalGroupUnread = computed(() =>
  tcStore.groupSessions.value.reduce((sum, g) => sum + unread('group', g.id), 0)
)

/** 是否有任意群组有 mention（用于 tab badge） */
const totalGroupMention = computed(() =>
  tcStore.groupSessions.value.some(g => !!getMentionForGroup(g.id))
)

/** 浏览器 tab 标题：有未读时显示数字角标 */
const BASE_TITLE = document.title || 'Sabio'
watchEffect(() => {
  const total = totalDirectUnread.value + totalGroupUnread.value
  document.title = total > 0 ? `(${total}) ${BASE_TITLE}` : BASE_TITLE
})

const { settings: clientSettings } = useClientSettings()

function openDocs(): void {
  window.open('/doc/', '_blank', 'noopener')
}

// ── 会话右键菜单 ────────────────────────────────────────────────

const sessionMenu = ref<{ key: string | null; style: { top: string; left: string } }>({
  key: null,
  style: { top: '0px', left: '0px' },
})

function openSessionMenu(sessionKey: string, e: MouseEvent): void {
  e.stopPropagation()
  sessionMenu.value = {
    key: sessionKey,
    style: { top: `${e.clientY}px`, left: `${e.clientX}px` },
  }
  const close = (ev: MouseEvent) => {
    if (!(ev.target as HTMLElement).closest('.session-context-menu')) {
      sessionMenu.value.key = null
      document.removeEventListener('click', close)
    }
  }
  setTimeout(() => document.addEventListener('click', close), 0)
}

function markAllRead(sessionKey: string): void {
  // 解析 key 得到 kind + peerId
  const [kind, ...rest] = sessionKey.split(':')
  const peerId = rest.join(':')
  if (kind === 'direct' || kind === 'group') {
    chat.clearUnread(kind as 'direct' | 'group', peerId)
  }
  sessionMenu.value.key = null
}

// ── 创建群聊 ────────────────────────────────────────────────────────

interface SelectableUser { id: string; name: string; kind: string }

const showCreateGroup   = ref(false)
const createGroupName   = ref('')
const createGroupMembers = ref<SelectableUser[]>([])
const createGroupUsers  = ref<SelectableUser[]>([])  // 可选成员列表
const createGrouping    = ref(false)
const createGroupError  = ref('')

function openCreateGroup(): void {
  createGroupName.value    = ''
  createGroupMembers.value = []
  createGroupError.value   = ''
  showCreateGroup.value    = true
  // 懒加载可见成员列表（排除自己和 system）
  if (createGroupUsers.value.length === 0) {
    api.get<SelectableUser[]>('/users').then(list => {
      createGroupUsers.value = list.filter(u => u.id !== auth.user?.id && u.kind !== 'system')
    }).catch(() => {})
  }
}

async function handleCreateGroup(): Promise<void> {
  createGroupError.value = ''
  if (!createGroupName.value.trim()) {
    createGroupError.value = t('createGroup.nameRequired')
    return
  }
  if (createGroupMembers.value.length === 0) {
    createGroupError.value = t('createGroup.memberRequired')
    return
  }
  createGrouping.value = true
  try {
    const res = await api.post<{ id: string; name: string; created_at: number }>(
      '/groups',
      { name: createGroupName.value.trim(), memberIds: createGroupMembers.value.map(u => u.id) }
    )
    showCreateGroup.value = false
    // 刷新群组列表后跳转
    await teamchat.sessions.fetchGroups()
    activeTab.value = 'group'
    router.push(`/chat/group/${res.id}`)
  } catch (e) {
    createGroupError.value = apiErrorMessage(e)
  } finally {
    createGrouping.value = false
  }
}

// ── 管理后台快捷入口 ────────────────────────────────────────────────
const adminJumping = ref(false)

async function openAdmin(): Promise<void> {
  adminJumping.value = true
  try {
    const res = await api.post<{ token: string }>('/auth/admin-access-token', {})
    const url = `/admin?admin_token=${encodeURIComponent(res.token)}`
    window.open(url, '_blank')
  } catch (e) {
    console.error('[openAdmin]', e)
  } finally {
    adminJumping.value = false
  }
}

// ── member_joined / member_left 事件处理 ───────────────────────

function onMemberJoined(_evt: MemberJoinedEvent): void {
  // groupSessions 已由 useTeamchatStore 通过 groupSessionsChanged 自动更新
  // 自动切换到群组 tab，让用户注意到新群
  activeTab.value = 'group'
}

function onMemberLeft(evt: MemberLeftEvent): void {
  // groupSessions 已由 useTeamchatStore 自动更新
  // 若当前正在该群页面，跳回欢迎页
  if (route.path === `/chat/group/${evt.groupId}`) {
    router.push('/chat')
  }
}

onUnmounted(() => {
  teamchat.off('member_joined', onMemberJoined)
  teamchat.off('member_left', onMemberLeft)
})

async function handleLogout(): Promise<void> {
  await auth.logout()
}

onMounted(async () => {
  // 用当前登录用户的 token 恢复 SDK 登录态（覆盖正常登录 + 第三方自动登录两种场景）
  // restoreSession 内部拉取 /api/auth/me 补全 currentUser 和 myId
  await teamchat.restoreSession(auth.token, '/ws/client').catch(err => {
    console.warn('[sabio] restoreSession 失败', err)
    void auth.logout()
    router.push('/login')
    return
  })
  // 监听群组创建/解散推送
  teamchat.on('member_joined', onMemberJoined)
  teamchat.on('member_left', onMemberLeft)
  // 强制断开旧连接再重连，确保用当前登录用户的 token
  disconnect()
  connect()
  // syncReadStatus 要在 connect 之后、fetchUsers/fetchGroups 之前完成
  await teamchat.sessions.syncReadStatus().catch(() => {})
  tcStore.markSynced()  // 标记 unreadCount 已就绪，ChatWindow 可以安全读取
  await Promise.all([
    teamchat.sessions.fetchUsers(),
    teamchat.sessions.fetchGroups(),
  ])
  // 页面卸载时立即上报已读
  window.addEventListener('beforeunload', () => {
    teamchat.sessions.flushReadStatus()
  })
  // 申请浏览器通知权限（仅当设置开启时）
  if (clientSettings.value.notificationsOn) {
    requestPermission()
  }
})
</script>
