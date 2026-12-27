<template>
  <div class="p-6 space-y-6">
    <h1 class="text-xl font-bold">{{ t('broadcast.title') }}</h1>

    <!-- 发送区 -->
    <div class="card bg-base-100 shadow">
      <div class="card-body gap-4">
        <div class="flex flex-wrap items-start gap-3">
          <div class="form-control">
            <label class="label"><span class="label-text font-medium">{{ t('broadcast.targetLabel') }}</span></label>
            <select v-model="targetType" class="select select-bordered select-sm w-40" @change="() => { targetId = ''; targetIds = [] }">
              <option value="all_agents">{{ t('broadcast.targetAllAgents') }}</option>
              <option value="group">{{ t('broadcast.targetGroup') }}</option>
              <option value="company">{{ t('broadcast.targetCompany') }}</option>
              <option value="user">{{ t('broadcast.targetUser') }}</option>
            </select>
          </div>

          <div v-if="targetType === 'group'" class="form-control">
            <label class="label"><span class="label-text">{{ t('broadcastExtra.selectGroupLabel') }}</span></label>
            <select v-model="targetId" class="select select-bordered select-sm w-56" :disabled="loadingGroups">
              <option value="" disabled>{{ loadingGroups ? t('broadcastExtra.loadingOption') : t('broadcastExtra.selectGroupPlaceholder') }}</option>
              <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }}（{{ g.id }}）</option>
            </select>
          </div>

          <div v-if="targetType === 'company'" class="form-control">
            <label class="label"><span class="label-text">{{ t('broadcastExtra.selectCompanyLabel') }}</span></label>
            <select v-model="targetId" class="select select-bordered select-sm w-56" :disabled="loadingCompanies">
              <option value="" disabled>{{ loadingCompanies ? t('broadcastExtra.loadingOption') : t('broadcastExtra.selectCompanyPlaceholder') }}</option>
              <option v-for="c in companies" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>

          <div v-if="targetType === 'user'" class="form-control">
            <label class="label"><span class="label-text">{{ t('broadcastExtra.selectUserLabel') }}</span></label>
            <div style="width: calc(50vw - 160px)">
              <MultiSelect
                v-model="targetIds"
                :options="(selectableUsers as Record<string, unknown>[])"
                label-key="name"
                value-key="id"
                sub-label-key="id"
                :placeholder="t('broadcastExtra.selectUserPlaceholder')"
                :loading="loadingUsers"
              />
            </div>
          </div>
        </div>

        <div class="form-control">
          <label class="label"><span class="label-text font-medium">{{ t('broadcastExtra.contentLabel') }}</span></label>
          <textarea
            v-model="content"
            class="textarea textarea-bordered resize-none"
            rows="4"
            :placeholder="t('broadcastExtra.contentPlaceholder')"
            :disabled="sending"
            autocomplete="off"
          ></textarea>
        </div>

        <div class="flex items-center gap-3">
          <button
            class="btn btn-warning btn-sm px-5"
            :disabled="!canSend || sending"
            @click="handleSend"
          >
            <span v-if="sending" class="loading loading-spinner loading-xs"></span>
            {{ sending ? t('broadcast.sending') : t('broadcast.sendBtn') }}
          </button>
          <span v-if="sendResult" :class="['text-sm', sendResult.ok ? 'text-success' : 'text-error']">
            {{ sendResult.msg }}
          </span>
        </div>
      </div>
    </div>

    <!-- 广播历史 -->
    <div>
      <div class="flex items-center justify-between mb-3">
        <h2 class="font-semibold">{{ t('broadcast.historyTitle') }}</h2>
        <button class="btn btn-xs btn-ghost" @click="loadBroadcasts">{{ t('logs.refresh') }}</button>
      </div>

      <div v-if="loadingHistory" class="flex justify-center py-8">
        <span class="loading loading-spinner loading-md"></span>
      </div>

      <div v-else-if="broadcastList.length === 0" class="text-center text-base-content/40 py-8 text-sm">
        {{ t('broadcast.noHistory') }}
      </div>

      <div v-else class="space-y-3">
        <div
          v-for="b in broadcastList"
          :key="b.id"
          class="card bg-base-100 shadow-sm border border-base-300"
        >
          <!-- 广播摘要行 -->
          <div
          class="card-body py-3 px-4 cursor-pointer flex flex-row items-center gap-3"
          @click="toggleExpand(b.id)"
        >
          <div class="flex-1 min-w-0">
              <div class="text-sm font-medium truncate">{{ stripBroadcastId(b.content) }}</div>
              <div class="text-xs text-base-content/50 mt-0.5">
                {{ formatTime(b.created_at) }} · {{ formatTarget(b.target) }}
              </div>
            </div>
            <!-- 回复进度 -->
            <div class="flex items-center gap-2 shrink-0">
              <div class="text-xs">
                <span :class="b.replied === b.total ? 'text-success' : 'text-warning'">
                  {{ b.replied }}/{{ b.total }}
                </span>
                <span class="text-base-content/40 ml-1">{{ t('broadcastExtra.repliedCount') }}</span>
              </div>
              <span class="text-base-content/40 text-xs">{{ expandedId === b.id ? '▲' : '▼' }}</span>
            </div>
          </div>

          <!-- 回执详情面板 -->
          <div v-if="expandedId === b.id" class="border-t border-base-300 px-4 py-3">
            <div v-if="loadingReplies[b.id]" class="flex justify-center py-4">
              <span class="loading loading-spinner loading-sm"></span>
            </div>
            <AdminTable v-else max-height="18rem" table-class="table table-xs">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>{{ t('broadcastExtra.colStatus') }}</th>
                  <th>{{ t('broadcastExtra.colReplyContent') }}</th>
                  <th>{{ t('broadcastExtra.colReplyTime') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in repliesMap[b.id]" :key="r.userId">
                  <td class="font-medium">{{ r.userName }}</td>
                  <td>
                    <span v-if="r.replyMsgId" class="text-success">{{ t('broadcastExtra.repliedCount') }}</span>
                    <span v-else class="text-warning">{{ t('broadcastExtra.notReplied') }}</span>
                  </td>
                  <td class="max-w-xs truncate text-base-content/70 text-xs">
                    {{ r.replyContent ? stripBroadcastId(r.replyContent) : '—' }}
                  </td>
                  <td class="text-xs text-base-content/50">
                    {{ r.replyAt ? formatTime(r.replyAt) : '—' }}
                  </td>
                </tr>
              </tbody>
            </AdminTable>
          </div>
        </div>
      </div>
    </div>

    <!-- 说明 -->
    <div class="text-xs text-base-content/40 space-y-1">
      <p>• {{ t('broadcastExtra.tipLine1') }}</p>
      <p>• {{ t('broadcastExtra.tipLine2') }}</p>
      <p>• {{ t('broadcastExtra.tipLine3') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminApi } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import MultiSelect from '@/components/MultiSelect.vue'
import AdminTable from '@/components/AdminTable.vue'
import { stripSabioMeta } from '@sanguinius/sabio-client-sdk'


interface Group   { id: string; name: string }
interface Company { id: string; name: string }
interface User    { id: string; name: string; kind: string }
interface BroadcastRow {
  id: string; content: string; target: string; created_at: number
  total: number; replied: number
}
interface ReplyRow {
  userId: string; userName: string; msgId: string
  replyMsgId: string | null; replyContent: string | null; replyAt: number | null
}

// ── 发送区 ────────────────────────────────────────────────

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const targetType = ref<'all_agents' | 'group' | 'company' | 'user'>('all_agents')
const targetId   = ref<string>('')
const targetIds  = ref<User[]>([])
const content    = ref<string>('')
const sending    = ref<boolean>(false)
const sendResult = ref<{ ok: boolean; msg: string } | null>(null)

const groups          = ref<Group[]>([])
const companies       = ref<Company[]>([])
const users           = ref<User[]>([])
const loadingGroups   = ref<boolean>(false)
const loadingCompanies = ref<boolean>(false)
const loadingUsers    = ref<boolean>(false)

const selectableUsers = computed(() => users.value.filter(u => u.kind !== 'system'))

const canSend = computed<boolean>(() => {
  if (!content.value.trim()) return false
  if (targetType.value === 'group'   && !targetId.value) return false
  if (targetType.value === 'company' && !targetId.value) return false
  if (targetType.value === 'user'    && targetIds.value.length === 0) return false
  return true
})

const target = computed<string>(() => {
  if (targetType.value === 'all_agents') return 'all_agents'
  if (targetType.value === 'user') return `user:${targetIds.value.map(u => u.id).join(',')}`
  return `${targetType.value}:${targetId.value}`
})

async function handleSend(): Promise<void> {
  if (!canSend.value) return
  sending.value  = true
  sendResult.value = null
  try {
    const res = await adminApi.post<{ broadcastId: string; sent: number }>('/admin/broadcast', {
      target: target.value,
      content: content.value.trim(),
    })
    sendResult.value = { ok: true, msg: t('broadcastExtra.sentCount', { count: res.sent }) }
    content.value = ''
    // 刷新广播历史
    await loadBroadcasts()
  } catch (err: unknown) {
    sendResult.value = { ok: false, msg: apiErrorMessage(err) }
  } finally {
    sending.value = false
  }
}

// ── 广播历史 ──────────────────────────────────────────────

const broadcastList  = ref<BroadcastRow[]>([])
const loadingHistory = ref<boolean>(false)
const expandedId     = ref<string | null>(null)
const repliesMap     = ref<Record<string, ReplyRow[]>>({})
const loadingReplies = ref<Record<string, boolean>>({})

async function loadBroadcasts(): Promise<void> {
  loadingHistory.value = true
  try {
    broadcastList.value = await adminApi.get<BroadcastRow[]>('/admin/broadcasts')
  } finally {
    loadingHistory.value = false
  }
}

async function loadReplies(broadcastId: string): Promise<void> {
  if (repliesMap.value[broadcastId] && !loadingReplies.value[broadcastId]) {
    // 已有缓存，静默刷新
  }
  loadingReplies.value[broadcastId] = true
  try {
    const res = await adminApi.get<{ recipients: ReplyRow[] }>(`/admin/broadcasts/${broadcastId}/replies`)
    repliesMap.value[broadcastId] = res.recipients
    // 更新广播列表里的进度
    const b = broadcastList.value.find(x => x.id === broadcastId)
    if (b) {
      b.total   = res.recipients.length
      b.replied = res.recipients.filter(r => r.replyMsgId != null).length
    }
  } finally {
    loadingReplies.value[broadcastId] = false
  }
}

async function toggleExpand(broadcastId: string): Promise<void> {
  if (expandedId.value === broadcastId) {
    expandedId.value = null
    return
  }
  expandedId.value = broadcastId
  await loadReplies(broadcastId)
}

// 自动轮询：展开的广播未全部回复时，每 5s 刷新一次
let pollTimer: ReturnType<typeof setInterval> | null = null

function startPoll(): void {
  stopPoll()
  pollTimer = setInterval(async () => {
    if (!expandedId.value) return
    const b = broadcastList.value.find(x => x.id === expandedId.value)
    if (b && b.replied < b.total) {
      await loadReplies(expandedId.value)
    }
  }, 5000)
}

function stopPoll(): void {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

// ── 工具函数 ──────────────────────────────────────────────

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

function formatTarget(target: string): string {
  if (target === 'all_agents') return t('broadcastExtra.targetAllAgents')
  if (target.startsWith('group:'))   return t('broadcastExtra.targetGroup', { id: target.slice(6) })
  if (target.startsWith('user:'))    return t('broadcastExtra.targetUser', { id: target.slice(5) })
  if (target.startsWith('company:')) {
    const cid = target.slice(8)
    const company = companies.value.find(c => c.id === cid)
    return t('broadcastExtra.targetCompany', { name: company?.name ?? cid })
  }
  return target
}

/** 广播历史/回执展示前剥掉 sabio 机器协议，避免控制/回执 meta 出现在列表里。 */
function stripBroadcastId(content: string): string {
  return stripSabioMeta(content).trim()
}

// ── 生命周期 ──────────────────────────────────────────────

onMounted(async () => {
  loadingGroups.value    = true
  loadingCompanies.value = true
  loadingUsers.value     = true
  await loadBroadcasts()
  try {
    groups.value = await adminApi.get<Group[]>('/admin/groups')
  } finally { loadingGroups.value = false }
  try {
    companies.value = await adminApi.get<Company[]>('/admin/companies')
  } finally { loadingCompanies.value = false }
  try {
    users.value = await adminApi.get<User[]>('/admin/users')
  } finally { loadingUsers.value = false }
  startPoll()
})

onUnmounted(() => stopPoll())
</script>
