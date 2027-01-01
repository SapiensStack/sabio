<template>
  <div class="chat-window flex flex-col h-full">
    <!-- 顶部标题 -->
    <div class="chat-window-header px-5 py-3 border-b border-base-300 flex items-center gap-3 bg-base-100">
      <div :class="peerAvatar ? 'avatar' : 'avatar placeholder'">
        <div
          :class="[
            peerAvatar ? '' : avatarClass,
            props.kind === 'direct' && !isSystemPeer && !tcStore.isOnline(props.peerId) ? 'grayscale opacity-50' : '',
          ]"
          class="rounded-full w-9"
        >
          <img v-if="peerAvatar" :src="peerAvatar" :alt="title" class="rounded-full" />
          <Bell v-else-if="isSystemPeer" :size="16" />
          <span v-else>{{ titleInitial }}</span>
        </div>
      </div>
      <div class="chat-window-heading">
        <div class="chat-window-title font-semibold flex items-center gap-1.5">
          {{ title }}
          <span
            v-if="props.kind === 'direct' && !isSystemPeer"
            class="text-xs font-normal"
            :class="tcStore.isOnline(props.peerId) ? 'text-success' : 'text-base-content/40'"
          >{{ tcStore.isOnline(props.peerId) ? t('chat.online') : t('chat.offline') }}</span>
        </div>
        <div class="text-xs text-base-content/50">{{ subtitle }}</div>
      </div>
      <div v-if="isSystemPeer" class="ml-auto badge badge-warning badge-sm gap-1"><BellOff :size="11" /> {{ t('chat.readonly') }}</div>
      <DesktopPanel v-if="props.kind === 'direct' && !props.embedded && peer && 'kind' in peer && peer.kind === 'agent'" :key="props.peerId" :agent="props.peerId" />
      <!-- 群组：查看成员按钮 -->
      <button
        v-if="props.kind === 'group' && !props.embedded"
        class="btn btn-ghost btn-sm btn-square ml-auto"
        :title="t('chat.viewMembers')"
        @click="openMembersDrawer"
      >
        <Users :size="18" />
      </button>
    </div>

  <!-- 群成员抽屉 -->
  <div
    v-if="membersDrawerOpen"
    class="fixed inset-0 z-40 flex justify-end"
  >
    <!-- 背景遮罩 -->
    <div class="absolute inset-0 bg-black/30" @click="closeMembersDrawer" />

    <!-- 抽屉面板 -->
    <div class="relative z-50 w-72 h-full bg-base-100 shadow-xl flex flex-col">
      <!-- 抽屉标题 -->
      <div class="flex items-center justify-between px-4 py-3 border-b border-base-200">
        <span class="font-semibold text-sm">{{ t('window.memberCount', { count: groupMembers.length }) }}</span>
        <div class="flex items-center gap-1">
          <button class="btn btn-ghost btn-xs gap-1" @click="openAddMembers">
            <UserPlus :size="13" />
            {{ t('window.addMemberBtn') }}
          </button>
          <button class="btn btn-ghost btn-xs btn-square" @click="closeMembersDrawer"><X :size="14" /></button>
        </div>
      </div>

      <!-- 成员列表 -->
      <div v-if="membersLoading" class="flex justify-center py-8">
        <span class="loading loading-spinner loading-sm"></span>
      </div>
      <ul v-else class="overflow-y-auto py-2" style="flex: 1 1 0; min-height: 0;">
        <li
          v-for="m in groupMembers"
          :key="m.id"
          class="relative"
        >
          <button
            class="w-full flex items-center gap-3 px-4 py-2 transition-colors text-left"
            :class="m.canChat && m.id !== auth.user?.id ? 'hover:bg-base-200 cursor-pointer' : 'cursor-default'"
            @click="m.canChat && m.id !== auth.user?.id ? toggleMemberMenu(m.id, $event) : undefined"
          >
            <!-- 头像 + 在线点（与私诚列表一致） -->
            <div class="relative shrink-0">
              <div :class="m.avatar ? 'avatar' : 'avatar placeholder'">
                <div
                  :class="[
                    m.avatar ? '' : 'bg-neutral text-neutral-content',
                    tcStore.isOnline(m.id) ? '' : 'grayscale opacity-50',
                  ]"
                  class="rounded-full w-8"
                >
                  <img v-if="m.avatar" :src="m.avatar" :alt="m.name" class="rounded-full" />
                  <span v-else class="text-sm">{{ m.name[0] }}</span>
                </div>
              </div>
              <!-- 在线状态圆点 -->
              <span
                class="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-base-100"
                :class="tcStore.isOnline(m.id) ? 'bg-success' : 'bg-base-300'"
              />
            </div>
            <!-- 名字区域 -->
            <div class="flex-1 min-w-0 flex items-center gap-1.5">
              <!-- 名字 -->
              <span class="text-sm truncate shrink-0 max-w-[70px]">{{ m.name }}</span>
              <!-- 部门标签 -->
              <template v-if="m.depts?.length">
                <span
                  v-for="d in m.depts"
                  :key="d.id"
                  class="badge badge-xs badge-ghost text-[10px] max-w-[60px] truncate shrink-0"
                  :title="d.name"
                >{{ d.name }}</span>
              </template>
              <!-- 不可发起私聊提示 -->
              <span
                v-if="!m.canChat && m.id !== auth.user?.id"
                class="text-[10px] text-warning shrink-0"
                :title="t('window.cantChatHint')"
              ><AlertTriangle :size="10" /></span>
            </div>
            <!-- 自己标记 -->
            <span v-if="m.id === auth.user?.id" class="text-xs text-base-content/30 shrink-0">{{ t('window.me') }}</span>
          </button>

          <!-- context menu（仅 canChat 且非自己时显示） -->
          <div
            v-if="activeMemberMenu === m.id && m.canChat && m.id !== auth.user?.id"
            class="member-context-menu absolute right-2 z-50 bg-base-100 border border-base-200 rounded-lg shadow-lg py-1 min-w-[120px]"
            :style="memberMenuStyle"
          >
            <button
              class="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-base-200 transition-colors"
              @click="goDirectChat(m.id)"
            >
              <MessageSquare :size="13" /> {{ t('window.directChat') }}
            </button>
            <button
              v-if="groupCreatedBy === auth.user?.id"
              class="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-base-200 transition-colors text-error"
              @click="activeMemberMenu = null; handleRemoveMember(m.id, m.name)"
            >
              <UserMinus :size="13" /> {{ t('window.kickMember') }}
            </button>
          </div>
        </li>
      </ul>
    <!-- 抽屉底部操作区 -->
      <div class="border-t border-base-200 px-4 py-3 shrink-0 space-y-2">
        <div v-if="groupActionError" class="text-xs text-error">{{ groupActionError }}</div>
        <!-- 创建者：解散群 -->
        <button
          v-if="groupCreatedBy === auth.user?.id"
          class="btn btn-error btn-sm btn-outline w-full"
          :disabled="groupActionLoading"
          @click="handleDismissGroup"
        >
          <span v-if="groupActionLoading" class="loading loading-spinner loading-xs"></span>
          {{ t('window.dismissGroup') }}
        </button>
        <!-- 非创建者：退出群 -->
        <button
          v-else-if="groupCreatedBy !== null || groupMembers.length > 0"
          class="btn btn-warning btn-sm btn-outline w-full"
          :disabled="groupActionLoading"
          @click="handleRemoveMember(auth.user!.id, auth.user!.name)"
        >
          <span v-if="groupActionLoading" class="loading loading-spinner loading-xs"></span>
          {{ t('window.leaveGroup') }}
        </button>
      </div>
    </div>
  </div>

    <!-- 消息列表 -->
    <div class="relative flex-1 min-h-0">

    <div ref="msgList" class="chat-message-list h-full overflow-y-auto p-4 space-y-1" @scroll.passive="onMsgListScroll">
      <!-- 加载更多历史 -->
      <div ref="loadMoreTrigger" class="flex justify-center py-2">
        <button
          v-if="hasMoreHistory && !loadingMore"
          class="btn btn-xs btn-ghost text-base-content/50 border border-base-300"
          @click="loadMore"
        >{{ t('window.loadEarlier') }}</button>
        <span v-if="loadingMore" class="loading loading-spinner loading-xs text-base-content/40"></span>
        <span v-if="!hasMoreHistory && messages.length > 0" class="text-xs text-base-content/30">{{ t('window.noMoreHistory') }}</span>
      </div>
      <div v-if="!messages.length && !currentReasoning" class="text-center text-base-content/30 py-10 text-sm">{{ t('window.noMessages') }}</div>

      <!-- 未读分割线 -->
      <template v-for="(msg, idx) in visibleMessages" :key="msg.id">
        <div
          v-if="firstUnreadMsgId && displayMessageContains(msg, firstUnreadMsgId)"
          :data-unread-divider="true"
          class="flex items-center gap-2 py-1 select-none"
        >
          <div class="flex-1 h-px bg-warning/50"></div>
          <span class="text-xs text-warning font-medium px-2 whitespace-nowrap">{{ t('window.unreadDivider') }}</span>
          <div class="flex-1 h-px bg-warning/50"></div>
        </div>
        <div
          :data-msg-id="displayMessageDomId(msg)"
          :data-msg-idx="idx"
          :class="['chat', msg.from === myId ? 'chat-end' : 'chat-start']"
        >
        <!-- 头像 -->
        <div :class="['chat-image', isSystemMsg(msg) || !senderAvatar(msg.from) ? 'avatar placeholder' : 'avatar']">
          <div :class="[
            'rounded-full w-8 text-xs font-semibold',
            isSystemMsg(msg) ? 'bg-warning text-warning-content' : (!senderAvatar(msg.from) ? avatarColor(msg.from) : '')
          ]">
            <Bell v-if="isSystemMsg(msg)" :size="14" />
            <img v-else-if="senderAvatar(msg.from)" :src="senderAvatar(msg.from)!" :alt="senderName(msg.from)" class="rounded-full" />
            <span v-else>{{ senderInitial(msg.from) }}</span>
          </div>
        </div>
        <div class="chat-header text-xs opacity-50 mb-0.5">
          <span :class="{ 'text-warning font-semibold': isSystemMsg(msg) }">
            {{ senderName(msg.from) }}
          </span>
          <time class="ml-1">{{ formatTime(msg.created_at ?? msg.ts) }}</time>
          <!-- 已读/未读标记 -->
          <span
            v-if="msg.from !== myId"
            class="ml-1 text-[10px] leading-none select-none opacity-100"
            :class="isMessageRead(msg) ? 'text-base-content/40' : 'text-warning font-medium'"
          >
            {{ isMessageRead(msg) ? t('window.read') : t('window.unread') }}
          </span>
        </div>
        <!-- 气泡
             daisyUI .chat 是 grid，需要显式指定 grid-column 确保 group/bubble 占到正确的列：
             chat-start（对方）: col-start-2；chat-end（自己）: col-start-1 -->
        <div
          class="flex items-start gap-1 group/bubble min-w-[25%]"
          :class="msg.from === myId ? 'flex-row-reverse col-start-1' : 'flex-row col-start-2'"
        >
          <!-- paseo-permission meta：权限审批和结构化问题卡片。 -->
          <div v-if="isPermissionMessage(msg)" :class="[
            'chat-bubble !max-w-none min-w-[28rem] w-[42rem]',
            isSystemMsg(msg) ? 'bubble-system border border-warning/40' : (msg.from === myId ? 'chat-bubble-primary' : 'bubble-other'),
          ]">
            <PaseoPermissionCard
              :request="parsePermissionRequest(msg)!"
              :readonly="permissionDisplayStateFor(msg) !== undefined"
              :display-state="permissionDisplayStateFor(msg)"
              @submit="handlePermissionSubmit"
            />
          </div>
          <!-- temporary-task meta：将轻量任务消息展示为可进入任务小群的卡片。 -->
          <div v-else-if="isTemporaryTaskNoticeMessage(msg)" :class="[
            'chat-bubble !max-w-none min-w-0 w-[32rem] max-w-[calc(100vw-7rem)]',
            isSystemMsg(msg) ? 'bubble-system border border-warning/40' : (msg.from === myId ? 'chat-bubble-primary' : 'bubble-other'),
          ]">
            <TemporaryTaskNoticeCard :notice="parseTemporaryTaskNotice(msg)!" />
          </div>
          <!-- onboarding meta：内联引导卡片(最新一条可交互,其余只读回显)
               引导卡片交互控件较多(树形部门选择、多选项、摘要等),需要比普通气泡更宽的
               展示空间;这里用 !max-w-none / min-w 突破 daisyUI 默认的 90% 气泡宽度限制。 -->
          <div v-else-if="isOnboardingMessage(msg)" :class="[
            'chat-bubble !max-w-none min-w-[28rem] w-[42rem]',
            isSystemMsg(msg) ? 'bubble-system border border-warning/40' : (msg.from === myId ? 'chat-bubble-primary' : 'bubble-other'),
          ]">
            <OnboardingCard
              :guide="parseOnboardingGuide(msg)!"
              :readonly="msg.id !== latestInteractiveOnboardingMsgId"
              :answer="historicalAnswerFor(msg)"
              @submit="handleOnboardingSubmit"
            />
          </div>
          <!-- marker 非 content_delta：折叠卡片 -->
          <div v-else-if="isMarkerMessage(msg) && getMarkerEventType(msg) !== 'content_delta'" :class="[
            'chat-bubble',
            isSystemMsg(msg) ? 'bubble-system border border-warning/40' : (msg.from === myId ? 'chat-bubble-primary' : 'bubble-other'),
          ]">
            <StreamEventCard :event_type="getMarkerEventType(msg)" :data="getMarkerData(msg)" />
          </div>
          <!-- 普通消息 或 content_delta marker：文字气泡 -->
          <div v-else :class="[
            'chat-bubble',
            isSystemMsg(msg) ? 'bubble-system border border-warning/40' : (msg.from === myId ? 'chat-bubble-primary' : 'bubble-other'),
          ]">
            <MarkdownBody :content="displayContent(msg)" :attachments="msg.attachments" />
          </div>
          <!-- 复制按钮（仅普通消息）
               自己的消息：flex-row-reverse，按钮自然在气泡左侧
               对方的消息：flex-row，按钮自然在气泡右侧 -->
          <button
            v-if="(!isMarkerMessage(msg) && !isOnboardingMessage(msg) && !isPermissionMessage(msg) && !isTemporaryTaskNoticeMessage(msg)) || getMarkerEventType(msg) === 'content_delta'"
            class="opacity-0 group-hover/bubble:opacity-100 transition-opacity shrink-0 self-start btn btn-xs btn-ghost border border-base-300 bg-base-100 text-base-content/60 hover:text-base-content w-12 py-0.5 h-auto min-h-0"
            :title="copiedId === msg.id ? t('window.copied') : t('window.copyMarkdown')"
            @click="copyMarkdown(msg)"
          >
            <span v-if="copiedId === msg.id" class="text-success text-[10px]"><Check :size="10" /></span>
            <span v-else class="text-[10px]">⎘ MD</span>
          </button>
        </div>
      </div>
      </template>

      <!-- 锚点窗口之后的消息按需向下加载，避免首屏一次渲染全部未读。 -->
      <div v-if="hasNewerHistory || loadingNewer" class="flex justify-center py-2">
        <button
          v-if="hasNewerHistory && !loadingNewer"
          class="btn btn-xs btn-ghost text-base-content/50 border border-base-300"
          @click="loadNewer"
        >{{ t('window.loadNewer') }}</button>
        <span v-if="loadingNewer" class="loading loading-spinner loading-xs text-base-content/40"></span>
      </div>

      <!-- typing 状态 + 推理内容（仅在 typing 状态时展示，收到常规消息后一并消失） -->
      <div v-if="isWaitingCurrent" data-testid="msg-loading" class="chat chat-start">
        <div class="chat-image avatar placeholder">
          <div class="rounded-full w-8 text-xs font-semibold bg-neutral text-neutral-content">
            <span>{{ senderInitial(typingFromId) }}</span>
          </div>
        </div>
        <div class="chat-header text-xs opacity-50 mb-0.5">
          <span>{{ senderName(typingFromId) }}</span>
          <time v-if="currentReasoning" class="ml-1">{{ formatTime(currentReasoning.ts) }}</time>
        </div>
        <div class="chat-bubble bubble-other">
          <span class="flex items-baseline gap-1">
            <span class="text-xs opacity-60">{{ t('window.isTyping', { names: typingNames.join('、') }) }}</span>
            <span class="loading loading-dots loading-sm self-end"></span>
          </span>
          <!-- 推理内容在 typing 气泡内展示 -->
          <div v-if="currentReasoning" class="mt-2 pt-2 border-t border-base-content/10">
            <em class="text-sm text-base-content/80 whitespace-pre-wrap">{{ currentReasoning.content }}</em>
          </div>
        </div>
      </div>
    </div>

    <!-- 跳至底部悬浮按钮（有未读消息时显示） -->
    <Transition name="fade-up">
      <button
        v-if="userScrolledUp"
        class="absolute bottom-3 right-4 z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-full shadow-lg text-xs font-medium bg-warning text-warning-content hover:bg-warning/80 transition-all"
        @click="scrollToBottom"
      >
        <ArrowDown :size="13" />
        {{ t('window.scrollToBottom') }}
      </button>
    </Transition>
    </div>

    <!-- 发送框（系统会话时替换为只读提示） -->
    <div class="chat-composer border-t border-base-300 bg-base-100">
      <template v-if="isSystemPeer">
        <div class="px-4 py-3 text-sm text-base-content/40 text-center select-none">
          <Bell :size="13" class="inline mr-1 opacity-60" /> {{ t('window.systemNoReply') }}
        </div>
      </template>
      <template v-else>
        <!-- 拖拽调整高度的 handle -->
        <div
          class="h-1.5 cursor-row-resize hover:bg-primary/30 transition-colors"
          @mousedown="onResizeStart"
        ></div>
        <div class="p-3 pt-1">
        <div class="flex gap-2 items-end">
          <!-- 隐藏 file input -->
          <input
            ref="fileInputRef"
            type="file"
            multiple
            class="hidden"
            @change="onFileInputChange"
          />
          <!-- contenteditable 输入区，支持图片与文字混排 -->
          <div
            ref="inputRef"
            contenteditable="true"
            :style="{ height: inputHeight + 'px', maxHeight: '400px' }"
            class="chat-input textarea textarea-bordered flex-1 text-sm overflow-y-auto whitespace-pre-wrap"
            :data-placeholder="sendPlaceholder"
            :data-disabled="sending || undefined"
            @keydown="handleKeydown"
            @input="onContentInput"
            @paste.prevent="onPaste"
            @dragover.prevent
            @drop.prevent="onDrop"
          ></div>
          <div class="chat-composer-actions flex flex-col gap-1.5 self-end relative">
            <button
              ref="resetBtnRef"
              data-testid="btn-reset"
              class="btn btn-sm btn-ghost text-error border border-error/30 hover:bg-error/10 hover:border-error/60 px-3"
              :title="t('window.resetTitle')"
              :disabled="sending"
              @click="handleReset($event)"
            >{{ t('window.resetBtn') }}</button>
            <!-- 上传图片按钮（Reset 和 Send 之间） -->
            <button
              class="btn btn-sm btn-ghost border border-base-300 gap-1.5 px-3"
              :title="t('window.uploadImageTitle')"
              :disabled="sending || uploadingImage"
              @click="fileInputRef?.click()"
            >
              <Paperclip :size="15" />
              {{ t('window.uploadImageBtn') }}
            </button>
            <button
              class="btn btn-primary btn-sm px-4"
              :disabled="isInputEmpty || sending || uploadingImage"
              @click="handleSend"
            >{{ t('window.sendBtn') }}</button>
          </div>

          <!-- 群聊 Reset 成员选择浮层 -->
          <Teleport :to="props.embedded ? '[data-embed-chat]' : 'body'">
            <div
              v-if="resetPopoverOpen && props.kind === 'group'"
              class="reset-popover fixed z-[200] bg-base-100 border border-base-300 rounded-xl shadow-xl py-1.5 min-w-[160px]"
              :style="{ top: resetPopoverStyle.top, right: resetPopoverStyle.right, transform: 'translateY(-100%)' }"
            >
              <!-- 标题 -->
              <div class="px-3 py-1.5 text-xs text-base-content/40 font-medium border-b border-base-200 mb-1">
                {{ t('window.resetSelectMember') }}
              </div>
              <!-- 所有人 -->
              <button
                class="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-base-200 transition-colors text-warning font-medium"
                @click.stop="sendResetForMember(null)"
              >
                <Users :size="13" />
                {{ t('window.resetEveryone') }}
              </button>
              <!-- 成员列表（排除自己） -->
              <button
                v-for="m in groupMembers.filter(m => m.id !== auth.user?.id)"
                :key="m.id"
                class="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-base-200 transition-colors"
                @click.stop="sendResetForMember(m.name)"
              >
                <div class="shrink-0">
                  <div :class="m.avatar ? 'avatar' : 'avatar placeholder'">
                    <div class="rounded-full w-5 bg-neutral text-neutral-content">
                      <img v-if="m.avatar" :src="m.avatar" :alt="m.name" class="rounded-full" />
                      <span v-else class="text-[10px]">{{ m.name[0] }}</span>
                    </div>
                  </div>
                </div>
                <span class="truncate">{{ m.name }}</span>
              </button>
            </div>
          </Teleport>
        </div>
        </div>
      </template>
    </div>
  </div>

  <!-- 加人弹窗 -->
  <div :class="['modal', showAddMembers && 'modal-open']">
    <div class="modal-box w-96 max-w-full">
      <h3 class="font-bold text-lg mb-4">{{ t('window.addMembersTitle') }}</h3>
      <form @submit.prevent="handleAddMembers">
        <div class="form-control mb-4">
          <label class="label"><span class="label-text">{{ t('createGroup.membersLabel') }}</span></label>
          <div v-if="addMembersLoading" class="flex justify-center py-4">
            <span class="loading loading-spinner loading-sm"></span>
          </div>
          <MultiSelect
            v-else
            v-model="addMembersSelected"
            :options="(addMembersList as Record<string, unknown>[])"
            label-key="name"
            value-key="id"
            sub-label-key="id"
            :placeholder="t('window.addMembersPlaceholder')"
          />
        </div>
        <div v-if="addMembersError" class="alert alert-error py-2 text-sm mb-3">{{ addMembersError }}</div>
        <div class="modal-action mt-0">
          <button type="button" class="btn btn-ghost btn-sm" :disabled="groupActionLoading" @click="showAddMembers = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="groupActionLoading || addMembersLoading">
            <span v-if="groupActionLoading" class="loading loading-spinner loading-xs"></span>
            {{ t('window.confirmAddMembers') }}
          </button>
        </div>
      </form>
    </div>
    <div class="modal-backdrop" @click="showAddMembers = false"></div>
  </div>
</template>

<script setup lang="ts">
import DesktopPanel from './DesktopPanel.vue'
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useChatStore } from '@/stores/chat'
import { useWebSocket } from '@/composables/useWebSocket'
import { useClientSettings } from '@/composables/useClientSettings'
import MarkdownBody from '@/components/MarkdownBody.vue'
import StreamEventCard from '@/components/StreamEventCard.vue'
import OnboardingCard, { type OnboardingCardGuide, type OnboardingCardAnswer } from '@/components/OnboardingCard.vue'
import PaseoPermissionCard, {
  type PaseoPermissionDisplayState,
  type PaseoPermissionRequest,
} from '@/components/PaseoPermissionCard.vue'
import TemporaryTaskNoticeCard from '@/components/TemporaryTaskNoticeCard.vue'
import MultiSelect from '@/components/MultiSelect.vue'
import { Users, UserPlus, ArrowDown, BellOff, Bell, Bot, User, MessageSquare, UserMinus, AlertTriangle, X, Check, Paperclip } from 'lucide-vue-next'
import Tribute from 'tributejs'
import 'tributejs/dist/tribute.css'
import { api } from '@/composables/api'
import { useApiError } from '@/composables/useApiError'
import { useToast } from '@/composables/useToast'
import { teamchat } from '@/composables/useTeamchat'
import { useTeamchatStore } from '@/composables/useTeamchatStore'
import { findSabioMeta, stripSabioMeta } from '@sanguinius/sabio-client-sdk'
import type { MessageAttachment } from '@sanguinius/sabio-client-sdk'
import { parseTemporaryTaskNoticeMeta, type TemporaryTaskNoticeMeta } from '@/utils/temporaryTaskNotice'
import { useOnboardingSession, type OnboardingStep } from '@/composables/useOnboardingSession'
import type { Message, GroupMember, WsIncomingMsg, ReasoningItem, StreamEventTypeEnum } from '@/types'
import { useI18n } from 'vue-i18n'
import { parseStreamMarker } from '@/utils/streamMeta'

interface Props {
  kind: 'direct' | 'group'
  peerId: string
  /** 嵌入模式隐藏会话管理能力，仅保留聊天交互。 */
  embedded?: boolean
  /** 当前嵌入页面首次成功发送消息时追加的宿主应用上下文。 */
  firstMessageContext?: string
}

/** Web 展示层的流式聚合消息，原始 Sabio 消息仍完整保留在 SDK 缓存中。 */
interface DisplayMessage extends Message {
  mergedMessageIds?: string[]
  mergedDeltaContent?: string
}

const props = defineProps<Props>()

const { t } = useI18n()
const { apiErrorMessage } = useApiError()
const toast = useToast()
const router = useRouter()
const auth = useAuthStore()
const chat = useChatStore()
const tcStore = useTeamchatStore()
const { send, sendAndAck, waitConnected } = useWebSocket()

// ── OnBoarding 引导状态 ──────────────────────────────────────────────────
// 引导会话快照(step/status/state)由服务端提供,历史卡片按 state 回显。
// 详细的解析/派生逻辑放在 messages 声明之后(见下方的 OnBoarding 派生区块)。
const peerIdRef = computed(() => (props.kind === 'direct' ? props.peerId : null))
const { session: onboardingSession, refresh: refreshOnboardingSession } = useOnboardingSession(peerIdRef)

function handleOnboardingSubmit(text: string): void {
  sendChatAction({ type: 'send', kind: 'direct', to: props.peerId, content: text })
}

/** 将 permission 卡片生成的 Paseo 原生结构化响应发回当前会话。 */
function handlePermissionSubmit(content: string): void {
  sendChatAction({ type: 'send', kind: props.kind, to: props.peerId, content })
}

const SEND_ERROR_CODES = new Set([
  'MISSING_FIELDS',
  'INVALID_KIND',
  'USER_NOT_FOUND',
  'GROUP_NOT_FOUND',
  'NOT_VISIBLE',
  'RECIPIENT_OFFLINE',
  'NOT_GROUP_MEMBER',
  'CHANNEL_UNAVAILABLE',
  'ONBOARDING_IN_PROGRESS',
  'TEMPORARY_AGENT_GROUP_CONFLICT',
  'INTERNAL_ERROR',
])

/** 将 SDK 发送异常转换为聊天窗口可读提示。 */
function getSendErrorMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  const code = detail.match(/sendMessage error: ([A-Z_]+)/)?.[1]
  if (code && SEND_ERROR_CODES.has(code)) return t(`window.sendErrors.${code}`)
  if (detail.includes('ack timeout')) return t('window.sendErrors.TIMEOUT')
  return t('window.sendErrors.UNKNOWN')
}

/** 发送聊天内卡片动作，并统一展示服务端发送错误。 */
function sendChatAction(payload: Extract<WsIncomingMsg, { type: 'send' }>): void {
  void sendAndAck(payload)
    .then(msgId => {
      if (!msgId) toast.error(t('window.sendErrors.NOT_CONNECTED'))
    })
    .catch(error => toast.error(getSendErrorMessage(error)))
}

/** 收到含 onboarding meta 的消息 → 拉一次最新 session 快照(state 已被状态机推进)。 */
function onboardingMessageHandler(msg: { from: string; content: string }) {
  if (msg.from !== props.peerId) return
  if (!findSabioMeta(msg.content ?? '', 'onboarding', 1)) return
  void refreshOnboardingSession()
}

/** contenteditable 的文字内容（响应式，用于草稿/发送前检查） */
const input = ref<string>('')
const sending = ref<boolean>(false)
const msgList = ref<HTMLElement | null>(null)
const justSent = ref<boolean>(false)
const userScrolledUp = ref<boolean>(false)
/** 进入会话初始化过程中，屏蔽 messageCount watch 的自动滚底 */
let enteringSession = false
const loadingMore = ref<boolean>(false)
const loadingNewer = ref<boolean>(false)
const inputRef = ref<HTMLDivElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const copiedId = ref<string | null>(null)
/** 仅当前组件生命周期有效；发送失败时保留，供下次重试继续附加。 */
const firstMessageContextPending = ref<boolean>(Boolean(props.firstMessageContext?.trim()))
/** 首条上下文消息等待确认期间防止重复附加或越序发送。 */
const firstMessageContextSending = ref<boolean>(false)

// ── 图片上传 ──────────────────────────────────────────────

const uploadingImage = ref(false)

const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024
const MAX_ATTACHMENTS_PER_MESSAGE = 10
const INLINE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

/** 转义 Markdown 链接文本，避免文件名破坏附件语法。 */
function escapeMarkdownLabel(value: string): string {
  return value.replace(/[\\[\]()]/g, '\\$&').replace(/[\r\n]+/g, ' ')
}

/** 将附件节点按选择顺序放在输入区正文之前。 */
function insertAttachmentNode(node: HTMLElement): void {
  const el = inputRef.value
  if (!el) return
  const nodes = [...el.children].filter(child =>
    child.matches('img[data-file-kind], [data-attachment="true"]'),
  )
  const lastAttachment = nodes.at(-1)
  if (lastAttachment) lastAttachment.after(node)
  else el.insertBefore(node, el.firstChild)
}

/** 立即上传附件，并在 contenteditable 中维护上传状态节点。 */
async function uploadAndInsertAttachment(file: File): Promise<void> {
  if (file.size === 0) {
    alert(t('window.emptyAttachment'))
    return
  }
  if (file.size > MAX_ATTACHMENT_SIZE) {
    alert(t('window.attachmentTooLarge'))
    return
  }

  const isImage = INLINE_IMAGE_TYPES.has(file.type)
  const localUrl = isImage ? URL.createObjectURL(file) : ''
  let placeholder = document.createElement(isImage ? 'img' : 'span')
  if (placeholder instanceof HTMLImageElement) placeholder.src = localUrl
  else {
    placeholder.dataset.attachment = 'true'
    placeholder.contentEditable = 'false'
    placeholder.textContent = `📎 ${file.name}`
  }
  placeholder.dataset.fileName = file.name
  placeholder.dataset.fileKind = isImage ? 'image' : 'file'
  placeholder.dataset.uploading = 'true'
  placeholder.classList.add(isImage ? 'chat-input-image' : 'chat-input-attachment')
  placeholder.style.opacity = '0.5'

  insertAttachmentNode(placeholder)

  uploadingImage.value = true
  try {
    const uploaded = await teamchat.uploadMessageAttachment({
      file,
      fileName: file.name,
      kind: props.kind,
      to: props.peerId,
    })
    const serverUrl = uploaded.url
    if (uploaded.kind === 'file' && placeholder instanceof HTMLImageElement) {
      const attachmentCard = document.createElement('span')
      attachmentCard.dataset.attachment = 'true'
      attachmentCard.contentEditable = 'false'
      attachmentCard.textContent = `📎 ${uploaded.name}`
      attachmentCard.classList.add('chat-input-attachment')
      placeholder.replaceWith(attachmentCard)
      placeholder = attachmentCard
    } else if (uploaded.kind === 'image' && !(placeholder instanceof HTMLImageElement)) {
      const image = document.createElement('img')
      image.src = serverUrl
      image.classList.add('chat-input-image')
      placeholder.replaceWith(image)
      placeholder = image
    }
    if (placeholder instanceof HTMLImageElement) placeholder.src = serverUrl
    placeholder.dataset.attachmentId = uploaded.id
    placeholder.dataset.sourceRef = uploaded.sourceRef
    placeholder.dataset.serverUrl = serverUrl
    placeholder.dataset.fileName = uploaded.name
    placeholder.dataset.fileKind = uploaded.kind
    placeholder.dataset.mimeType = uploaded.mimeType
    placeholder.dataset.fileSize = String(uploaded.size)
    placeholder.style.opacity = '1'
    delete placeholder.dataset.uploading
  } catch (e) {
    placeholder.remove()
    alert(apiErrorMessage(e))
  } finally {
    if (localUrl) URL.revokeObjectURL(localUrl)
    updateInputRef()
    saveDraft()
  }
}

/** 按用户选择顺序逐个上传，并统一维护发送禁用状态。 */
async function uploadAttachments(files: File[]): Promise<void> {
  const existing = inputRef.value?.querySelectorAll('img[data-file-kind], [data-attachment="true"]').length ?? 0
  const available = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - existing)
  if (files.length > available) alert(t('window.tooManyAttachments', { count: MAX_ATTACHMENTS_PER_MESSAGE }))
  uploadingImage.value = true
  try {
    for (const file of files.slice(0, available)) await uploadAndInsertAttachment(file)
  } finally {
    uploadingImage.value = false
  }
}

function onFileInputChange(e: Event): void {
  const files = (e.target as HTMLInputElement).files
  if (!files) return
  inputRef.value?.focus()
  void uploadAttachments([...files])
  ;(e.target as HTMLInputElement).value = ''
}

function onPaste(e: ClipboardEvent): void {
  const items = e.clipboardData?.items
  if (!items) return

  const files: File[] = []
  for (const item of items) {
    if (item.kind === 'file') {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }

  if (files.length > 0) {
    void uploadAttachments(files)
  } else {
    // 纯文字粘贴：强制取 plain text，避免带入 HTML 标签
    // 使用 execCommand('insertText') 走浏览器原生路径，保留 undo stack，
    // 且与 tributejs 插入的 span 节点兼容
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (text) {
      // execCommand 已被标记为 deprecated，但在 contenteditable 场景下
      // 仍是唯一能同时支持 undo 和与第三方库 DOM 兼容的方案
      if (!document.execCommand('insertText', false, text)) {
        // fallback：execCommand 返回 false（极少数浏览器），退回手动插入
        const sel = window.getSelection()
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0)
          range.deleteContents()
          const textNode = document.createTextNode(text)
          range.insertNode(textNode)
          range.setStartAfter(textNode)
          range.setEndAfter(textNode)
          sel.removeAllRanges()
          sel.addRange(range)
        } else if (inputRef.value) {
          inputRef.value.innerText += text
        }
      }
      updateInputRef()
      saveDraft()
      // 同步 data-empty，否则 placeholder 不会在粘贴后消失
      if (inputRef.value) {
        inputRef.value.dataset.empty = isContentEditableEmpty() ? 'true' : 'false'
      }
    }
  }
}

function onDrop(e: DragEvent): void {
  const files = e.dataTransfer?.files
  if (!files) return
  inputRef.value?.focus()
  void uploadAttachments([...files])
}

/** 把 contenteditable 的内容序列化为 markdown 字符串 */
function serializeInput(): string {
  const el = inputRef.value
  if (!el) return ''
  const attachmentNodes = [...el.children].filter(child =>
    child.matches('img[data-file-kind], [data-attachment="true"]'),
  )
  const attachmentMarkdown = attachmentNodes.map(node => serializeNode(node)).filter(Boolean).join('\n')
  let body = ''
  for (const child of el.childNodes) {
    if (child instanceof Element && attachmentNodes.includes(child)) continue
    body += serializeNode(child)
  }
  const normalizedBody = body.trim()
  return attachmentMarkdown && normalizedBody
    ? `${attachmentMarkdown}\n\n${normalizedBody}`
    : attachmentMarkdown || normalizedBody
}

/** 收集已上传附件，供乐观消息展示及发送时绑定 attachmentIds。 */
function collectInputAttachments(): MessageAttachment[] {
  const el = inputRef.value
  if (!el) return []
  return [...el.children]
    .filter(child => child.matches('img[data-file-kind], [data-attachment="true"]'))
    .flatMap(node => {
      const element = node as HTMLElement
      const id = element.dataset.attachmentId
      const sourceRef = element.dataset.sourceRef
      const url = element.dataset.serverUrl
      const name = element.dataset.fileName
      const kind = element.dataset.fileKind
      const mimeType = element.dataset.mimeType
      const size = Number(element.dataset.fileSize)
      if (!id || !sourceRef || !url || !name || !mimeType || !Number.isFinite(size)) return []
      if (kind !== 'image' && kind !== 'file') return []
      return [{ id, sourceRef, url, name, kind, mimeType, size }]
    })
}

function serializeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? ''
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  const tag = el.tagName.toLowerCase()

  if (tag === 'img') {
    const sourceRef = el.dataset.sourceRef || el.dataset.serverUrl
    if (!sourceRef) return ''  // 还在上传中的占位图，跳过
    const filename = el.dataset.fileName || sourceRef.split('/').pop() || 'image'
    return `![${escapeMarkdownLabel(filename)}](${sourceRef})`
  }

  if (el.dataset.attachment === 'true') {
    const sourceRef = el.dataset.sourceRef || el.dataset.serverUrl
    const filename = el.dataset.fileName
    return sourceRef && filename ? `[📎 ${escapeMarkdownLabel(filename)}](${sourceRef})` : ''
  }

  let inner = ''
  for (const child of el.childNodes) {
    inner += serializeNode(child)
  }

  if (tag === 'br') return '\n'
  if (tag === 'div' || tag === 'p') return inner + '\n'
  return inner
}

/** 同步 contenteditable 文字内容到 input ref（用于草稿/发送前检查） */
function updateInputRef(): void {
  const el = inputRef.value
  if (!el) return
  // textContent 只取文字部分，img 节点不影响"是否为空"判断
  input.value = el.innerText.trim()
}

// ── 草稿持久化 ───────────────────────────────────────────

function draftKey(): string {
  return `tc_draft:${key.value}`
}

function loadDraft(): void {
  try {
    const draft = localStorage.getItem(draftKey()) ?? ''
    nextTick(() => {
      if (!inputRef.value) return
      inputRef.value.innerHTML = draft
      const hasContent = !!(inputRef.value.innerText.trim() || inputRef.value.querySelector('img, [data-attachment="true"]'))
      inputRef.value.dataset.empty = hasContent ? 'false' : 'true'
      input.value = inputRef.value.innerText.trim()
    })
  } catch { /* ignore */ }
}

function saveDraft(): void {
  try {
    const html = inputRef.value?.innerHTML ?? ''
    const hasContent = !!(inputRef.value?.innerText.trim() || inputRef.value?.querySelector('img, [data-attachment="true"]'))
    if (hasContent) {
      localStorage.setItem(draftKey(), html)
    } else {
      localStorage.removeItem(draftKey())
    }
  } catch { /* ignore */ }
}

function clearDraft(): void {
  try {
    localStorage.removeItem(draftKey())
  } catch { /* ignore */ }
}

/** contenteditable 内容是否视为空（空文本或只剩浏览器自动插入的 <br>） */
function isContentEditableEmpty(): boolean {
  const el = inputRef.value
  if (!el) return true
  // innerText 去掉所有空白换行后为空，即视为空
  // 兜底：innerHTML 只剩 <br> 或 <div><br></div> 等浏览器自动插入的结构
  const text = el.innerText.replace(/\n/g, '').trim()
  if (text !== '') return false
  // 确认没有图片节点
  if (el.querySelector('img[data-server-url], [data-attachment="true"][data-server-url]')) return false
  return true
}

/** contenteditable input 事件处理 */
function onContentInput(): void {
  updateInputRef()
  saveDraft()
  // 同步 data-empty，用于 placeholder CSS
  if (inputRef.value) {
    const empty = isContentEditableEmpty()
    inputRef.value.dataset.empty = empty ? 'true' : 'false'
    // 清掉残留的 <br>，否则光标会落在 placeholder 末尾
    if (empty) {
      inputRef.value.innerHTML = ''
    }
  }
}

/** 输入框是否为空（文字为空且没有已上传的图片节点） */
const isInputEmpty = computed<boolean>(() => {
  // input.value 跟踪文字部分，图片节点通过 DOM 查询判断
  const hasText = input.value.trim().length > 0
  const hasAttachment = (inputRef.value?.querySelectorAll('img[data-server-url], [data-attachment="true"][data-server-url]').length ?? 0) > 0
  return !hasText && !hasAttachment
})
// tributejs 没有官方类型，使用 instancetype 推断
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tribute: InstanceType<typeof Tribute> | null = null



async function copyMarkdown(msg: Message): Promise<void> {
  try {
    await navigator.clipboard.writeText(displayContent(msg))
    copiedId.value = msg.id
    setTimeout(() => { copiedId.value = null }, 2000)
  } catch {
    // fallback：使用旧版 execCommand
    const ta = document.createElement('textarea')
    ta.value = msg.content ?? ''
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    copiedId.value = msg.id
    setTimeout(() => { copiedId.value = null }, 2000)
  }
}

// ── 输入框高度拖拽 ────────────────────────────────────────

const INPUT_MIN_HEIGHT = 112  // px，约 3 行
const INPUT_MAX_HEIGHT = 400
const { settings: clientSettings } = useClientSettings()
const inputHeight = computed({
  get: () => clientSettings.value.inputHeight,
  set: (v: number) => { clientSettings.value = { ...clientSettings.value, inputHeight: v } },
})

function onResizeStart(e: MouseEvent): void {
  e.preventDefault()
  const startY = e.clientY
  const startH = inputHeight.value

  function onMouseMove(ev: MouseEvent): void {
    // 向上拖（deltaY 为负）→ 增高
    const delta = startY - ev.clientY
    inputHeight.value = Math.min(INPUT_MAX_HEIGHT, Math.max(INPUT_MIN_HEIGHT, startH + delta))
  }

  function onMouseUp(): void {
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
  }
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}

// ── 计算属性 ──────────────────────────────────────────────

const myId = computed<string | undefined>(() => auth.user?.id)
const key = computed<string>(() => `${props.kind}:${props.peerId}`)
const messages = computed<Message[]>(() => tcStore.messages(props.kind, props.peerId) as Message[])

/**
 * 将同发送者、同会话、同 runId 的相邻 content_delta 合并为一个展示卡片。
 * 控制事件、普通消息和 permission 状态消息都会保留边界，不跨消息类型聚合。
 */
const visibleMessages = computed<DisplayMessage[]>(() => {
  const displayMessages: DisplayMessage[] = []

  for (const msg of messages.value) {
    const marker = parseStreamMarker(msg.content ?? '')
    if (marker?.event_type !== 'content_delta') {
      displayMessages.push(msg)
      continue
    }

    const deltaMeta = findSabioMeta(msg.content ?? '', 'stream', 1)
    const deltaContent = deltaMeta ? stripSabioMeta(msg.content ?? '') : ''
    const previous = displayMessages.at(-1)
    const previousMarker = previous ? parseStreamMarker(previous.content ?? '') : null
    const canMerge = previous
      && previousMarker?.event_type === 'content_delta'
      && previousMarker.run_id === marker.run_id
      && previous.from === msg.from
      && previous.to === msg.to
      && previous.kind === msg.kind

    if (canMerge) {
      displayMessages[displayMessages.length - 1] = {
        ...previous,
        mergedMessageIds: [...(previous.mergedMessageIds ?? [previous.id]), msg.id],
        mergedDeltaContent: `${previous.mergedDeltaContent ?? displayContent(previous)}${deltaContent}`,
        attachments: [...(previous.attachments ?? []), ...(msg.attachments ?? [])],
      }
      continue
    }

    displayMessages.push({
      ...msg,
      mergedMessageIds: [msg.id],
      mergedDeltaContent: deltaContent,
    })
  }

  return displayMessages.filter(msg => !isPermissionStateMessage(msg))
})

// ── OnBoarding 派生(依赖 messages,故声明在 messages 之后) ─────────────────

/** 从消息内容中解析出 onboarding meta guide 载荷;非引导消息返回 null。 */
function parseOnboardingGuide(msg: Message): OnboardingCardGuide | null {
  const meta = findSabioMeta(msg.content ?? '', 'onboarding', 1)
  if (!meta?.fields?.d) return null
  try { return JSON.parse(meta.fields.d) as OnboardingCardGuide } catch { return null }
}

function isOnboardingMessage(msg: Message): boolean {
  return parseOnboardingGuide(msg) !== null
}

/** 解析临时成员轻量任务消息，供专用卡片展示和小群跳转。 */
function parseTemporaryTaskNotice(msg: Message): TemporaryTaskNoticeMeta | null {
  return parseTemporaryTaskNoticeMeta(msg.content ?? '')
}

/** 判断消息是否携带完整、可渲染的临时任务 metadata。 */
function isTemporaryTaskNoticeMessage(msg: Message): boolean {
  return parseTemporaryTaskNotice(msg) !== null
}

/** 解析 Paseo permission 请求卡片载荷。 */
function parsePermissionRequest(msg: Message): PaseoPermissionRequest | null {
  const meta = findSabioMeta(msg.content ?? '', 'paseo-permission', 1)
  if (!meta?.fields?.d || meta.fields.event === 'state_changed') return null
  try {
    const request = JSON.parse(meta.fields.d) as PaseoPermissionRequest
    return request && typeof request.id === 'string' && typeof request.kind === 'string' ? request : null
  } catch {
    return null
  }
}

/** 判断消息是否为可渲染的 permission 请求。 */
function isPermissionMessage(msg: Message): boolean {
  return parsePermissionRequest(msg) !== null
}

/** 判断消息是否为 permission 生命周期状态通知。 */
function isPermissionStateMessage(msg: Message): boolean {
  const meta = findSabioMeta(msg.content ?? '', 'paseo-permission', 1)
  return meta?.fields.event === 'state_changed' && Boolean(meta.fields.requestId)
}

/** 尝试从卡片提交消息中提取原生 Paseo response。 */
function parsePermissionResponse(msg: Message, requestId: string): Record<string, unknown> | undefined {
  try {
    const payload = JSON.parse(stripSabioMeta(msg.content ?? '').trim()) as Record<string, unknown>
    return payload.requestId === requestId && payload.response && typeof payload.response === 'object'
      ? payload.response as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

/** 判断消息是否为其它并发 permission 的结构化回复。 */
function isStructuredPermissionResponse(msg: Message): boolean {
  try {
    const payload = JSON.parse(stripSabioMeta(msg.content ?? '').trim()) as Record<string, unknown>
    return typeof payload.requestId === 'string' && Boolean(payload.response && typeof payload.response === 'object')
  } catch {
    return false
  }
}

/** 返回消息发送者类型，用于识别 permission 后续的普通用户文本回复。 */
function messageSenderKind(fromId: string): 'agent' | 'person' | 'system' | undefined {
  if (fromId === myId.value) return auth.user?.kind
  return findUserProfile(fromId)?.kind
}

/**
 * 合并权威 state_changed 与消息时序，派生卡片只读状态。
 * 普通文本回复会先通过本地消息立即关闭卡片，随后由 abandoned 通知兜底确认。
 */
function permissionDisplayStateFor(msg: Message): PaseoPermissionDisplayState | undefined {
  const request = parsePermissionRequest(msg)
  if (!request) return undefined
  const startIndex = messages.value.findIndex(item => item.id === msg.id)
  if (startIndex < 0) return undefined

  let submittedResponse: Record<string, unknown> | undefined
  for (let index = startIndex + 1; index < messages.value.length; index++) {
    const candidate = messages.value[index]
    const stateMeta = findSabioMeta(candidate.content ?? '', 'paseo-permission', 1)
    if (stateMeta?.fields.event === 'state_changed' && stateMeta.fields.requestId === request.id) {
      let response = submittedResponse
      if (stateMeta.fields.resolution) {
        try { response = JSON.parse(stateMeta.fields.resolution) as Record<string, unknown> } catch { /* 忽略非法状态载荷。 */ }
      }
      const state = stateMeta.fields.state === 'abandoned' ? 'abandoned' : 'resolved'
      return { state, response }
    }

    const structuredResponse = parsePermissionResponse(candidate, request.id)
    if (structuredResponse) {
      submittedResponse = structuredResponse
      return { state: 'submitted', response: structuredResponse }
    }
    if (messageSenderKind(candidate.from) === 'person' && !isStructuredPermissionResponse(candidate)) {
      return { state: 'abandoned' }
    }
  }
  return undefined
}

/**
 * 消息流中最后一条 onboarding meta 消息的 id。只有该消息渲染的卡片可交互;
 * 会话已 completed/skipped 时全部只读(返回 null)。
 */
const latestInteractiveOnboardingMsgId = computed<string | null>(() => {
  const s = onboardingSession.value
  if (!s || (s.status !== 'active' && s.status !== 'pending')) return null
  for (let i = messages.value.length - 1; i >= 0; i--) {
    if (isOnboardingMessage(messages.value[i])) return messages.value[i].id
  }
  return null
})

/**
 * 依据 guide.step 从 session.state 派生只读卡片的回显答案。
 * confirm 步骤的选中项直接在 guide.summary 中,不需要 state;此处返回 undefined。
 */
function historicalAnswerFor(msg: Message): OnboardingCardAnswer | undefined {
  const guide = parseOnboardingGuide(msg)
  if (!guide) return undefined
  const state = onboardingSession.value?.state
  if (!state) return undefined
  const step: OnboardingStep = guide.step
  switch (step) {
    case 'select_departments':
      return { selected_ids: state.departments.map(d => d.dept_id) }
    case 'select_visibility_mode':
      return { selected_ids: [state.visibility_mode ?? 'default'] }
    case 'set_role_desc':
      // 新流程:按部门分别填写,回显 texts;老会话只有共享 role_desc 时也一并作为兜底文本回显。
      return {
        texts: state.role_descs ?? undefined,
        text: state.role_desc,
      }
    case 'select_template':
      return { selected_ids: state.template_id ? [state.template_id] : [] }
    default:
      return undefined
  }
}
const hasMoreHistory = computed<boolean>(() => tcStore.hasMore(props.kind, props.peerId))
const hasNewerHistory = computed<boolean>(() => tcStore.hasNewer(props.kind, props.peerId))
const typingNames = computed<string[]>(() => tcStore.typingNames(props.kind, props.peerId))
const typingEntries = computed(() => tcStore.typingEntries(props.kind, props.peerId))
/** typing 气泡的头像/名字来源：优先用推理内容的 from，否则用 typing 事件的 fromId */
const typingFromId = computed<string>(() => currentReasoning.value?.from ?? typingEntries.value[0]?.fromId ?? '')
const isWaitingCurrent = computed<boolean>(() => typingNames.value.length > 0)

/** 当前会话的对端（用户或群组） */
const peer = computed(() =>
  props.kind === 'direct'
    ? tcStore.directSessions.value.find(u => u.id === props.peerId)
    : tcStore.groupSessions.value.find(g => g.id === props.peerId)
)
const title = computed<string>(() => peer.value?.name ?? props.peerId)
const titleInitial = computed<string>(() => title.value[0] ?? '?')
const subtitle = computed<string>(() =>
  props.kind === 'direct'
    ? (peer.value && 'kind' in peer.value
        ? peer.value.kind === 'system' ? t('chat.systemUser')
        : peer.value.kind === 'agent' ? t('chat.aiAgent')
        : t('chat.member')
       : t('chat.member'))
    : t('chat.group')
)

/** 当前会话对端是否是系统账号 */
const isSystemPeer = computed<boolean>(() =>
  props.kind === 'direct' && props.peerId === 'system'
)

/** 某条消息是否是系统消息 */
function isSystemMsg(msg: Message): boolean {
  return msg.from === 'system' || msg.fromKind === 'system'
}

/** 系统消息展示前剥掉 sabio 机器协议，控制/回执 meta 不应外显。 */
function displayContent(msg: Message): string {
  const mergedDeltaContent = (msg as DisplayMessage).mergedDeltaContent
  if (mergedDeltaContent !== undefined) return mergedDeltaContent
  if (isSystemMsg(msg)) {
    return stripSabioMeta(msg.content ?? '').trim()
  }
  // stream meta 消息：content_delta 展示正文，其它事件折叠展示。
  if (isMarkerMessage(msg)) {
    const marker = parseStreamMarker(msg.content)
    if (marker?.event_type === 'content_delta') {
      return stripSabioMeta(msg.content ?? '').trim()
    }
    return ''
  }
  // onboarding meta 消息：展示正文部分，隐藏机器协议
  if (findSabioMeta(msg.content ?? '', 'onboarding', 1)) {
    return stripSabioMeta(msg.content ?? '').trim()
  }
  const permissionReply = formatPermissionReply(msg)
  if (permissionReply) return permissionReply
  return msg.content ?? ''
}

/** 将卡片生成的结构化 Paseo response 转为用户可读消息。 */
function formatPermissionReply(msg: Message): string | null {
  try {
    const payload = JSON.parse(stripSabioMeta(msg.content ?? '').trim()) as Record<string, unknown>
    if (typeof payload.requestId !== 'string' || !payload.response || typeof payload.response !== 'object') return null
    const response = payload.response as Record<string, unknown>
    const updatedInput = response.updatedInput as Record<string, unknown> | undefined
    const answers = updatedInput?.answers as Record<string, unknown> | undefined
    if (answers) {
      const permission = messages.value
        .map(candidate => parsePermissionRequest(candidate))
        .find(request => request?.id === payload.requestId)
      const questions = permission?.input?.questions ?? []
      return ['已提交回答', ...Object.entries(answers).map(([header, answer]) => {
        const isSecret = questions.find(question => question.header === header)?.isSecret === true
        return `- ${header}：${isSecret ? '••••••••' : String(answer)}`
      })].join('\n')
    }
    if (response.behavior === 'allow') return '已允许该请求'
    if (response.behavior === 'deny') return '已拒绝该请求'
    return '已提交交互回复'
  } catch {
    return null
  }
}

// ── stream meta 解析工具（与 useWebSocket 中的解析逻辑保持一致）────

function isMarkerMessage(msg: Message): boolean {
  return findSabioMeta(msg.content ?? '', 'stream', 1) !== null
}

function getMarkerEventType(msg: Message): StreamEventTypeEnum | '' {
  const marker = parseStreamMarker(msg.content ?? '')
  return marker?.event_type ?? ''
}

function getMarkerData(msg: Message): Record<string, unknown> {
  const marker = parseStreamMarker(msg.content ?? '')
  return marker?.data ?? {}
}

/** 当前会话的推理内容（来自 send_stream_event） */
const currentReasoning = computed<ReasoningItem | null>(() => tcStore.reasoning(props.kind, props.peerId))

const avatarClass = computed<string>(() =>
  props.kind === 'group' ? 'bg-secondary text-secondary-content' : 'bg-neutral text-neutral-content'
)

/** 顶部标题头像（私聊取对端用户头像，群组无头像） */
const peerAvatar = computed<string | null>(() =>
  props.kind === 'direct'
    ? (tcStore.directSessions.value.find(u => u.id === props.peerId)?.avatar ?? null)
    : null
)

// 群聊消息需要展示所有成员的 profile，包括不在可见范围内的成员
// 优先从 groupMembers（已包含所有成员）查，找不到再 fallback 到 chat.users
function findUserProfile(fromId: string): { name: string; avatar: string | null; kind: 'agent' | 'person' | 'system' } | undefined {
  const fromGroup = props.kind === 'group'
    ? groupMembers.value.find(m => m.id === fromId)
    : undefined
  if (fromGroup) return fromGroup
  if (auth.user?.id === fromId) return auth.user
  return tcStore.directSessions.value.find(u => u.id === fromId)
}

function senderName(fromId: string): string {
  if (fromId === myId.value) return t('window.me')
  return findUserProfile(fromId)?.name ?? fromId
}

function senderInitial(fromId: string): string {
  const name = findUserProfile(fromId)?.name ?? fromId
  return name[0] ?? '?'
}

function senderAvatar(fromId: string): string | null {
  return findUserProfile(fromId)?.avatar ?? null
}

// 根据用户 id 生成固定颜色，避免每次渲染变色
const AVATAR_COLORS = [
  'bg-primary text-primary-content',
  'bg-secondary text-secondary-content',
  'bg-accent text-accent-content',
  'bg-info text-info-content',
  'bg-success text-success-content',
  'bg-warning text-warning-content',
]

function avatarColor(fromId: string): string {
  if (fromId === myId.value) return 'bg-primary text-primary-content'
  let hash = 0
  for (const c of fromId) hash = (hash * 31 + c.charCodeAt(0)) & 0xffff
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}

function formatTime(ts: number | undefined): string {
  if (!ts) return ''
  const d = new Date(ts > 1e10 ? ts : ts * 1000)
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// ── 滚动与加载更多 ────────────────────────────────────────

function onMsgListScroll(): void {
  if (!msgList.value) return
  const list = msgList.value
  const distFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight
  // 距底部超过 100px 才认为用户在翻历史
  userScrolledUp.value = distFromBottom > 100

  // 进入会话初始化过程中不触发自动加载（避免误触发翻页）
  if (enteringSession) return

  // 滚到距顶部 80px 内，且有更多历史，自动触发加载
  if (list.scrollTop < 80 && hasMoreHistory.value && !loadingMore.value) {
    loadMore()
  }

  // 接近当前窗口底部时继续加载较新消息，直到追上会话最新位置。
  if (distFromBottom < 80 && hasNewerHistory.value && !loadingNewer.value) {
    loadNewer()
  }

  // 扫描当前可视消息，消息卡片顶部进入容器底部 60px 以内则标记已读
  checkVisibleRead()
}

/** 加载首条未读锚点之后的较新消息。 */
async function loadNewer(): Promise<void> {
  if (loadingNewer.value || !hasNewerHistory.value) return
  loadingNewer.value = true
  try {
    await teamchat.sessions.fetchNewerMessages(props.kind, props.peerId)
  } finally {
    loadingNewer.value = false
  }
}

async function loadMore(): Promise<void> {
  if (loadingMore.value || !hasMoreHistory.value) return
  if (!msgList.value) return

  loadingMore.value = true
  // 记住加载前的 scrollHeight，加载后恢复相对位置
  const prevScrollHeight = msgList.value.scrollHeight
  const prevScrollTop = msgList.value.scrollTop

  try {
    await teamchat.sessions.fetchMoreMessages(props.kind, props.peerId)
    await nextTick()
    if (msgList.value) {
      msgList.value.scrollTop = msgList.value.scrollHeight - prevScrollHeight + prevScrollTop
    }
  } finally {
    loadingMore.value = false
  }
}

// ── 发送消息 ──────────────────────────────────────────────

// ── 群成员抽屉 ────────────────────────────────────────────────

const membersDrawerOpen = ref(false)
const membersLoading    = ref(false)
const groupMembers      = ref<GroupMember[]>([])
const groupCreatedBy    = ref<string | null>(null)
const activeMemberMenu  = ref<string | null>(null)
const memberMenuStyle   = ref<{ top: string }>({ top: '0px' })

// 加人弹窗
const showAddMembers    = ref(false)
const addMembersList    = ref<{ id: string; name: string; kind: string }[]>([])  // 可选列表
const addMembersSelected = ref<{ id: string; name: string; kind: string }[]>([])
const addMembersLoading = ref(false)
const addMembersError   = ref('')

// 群操作加载状态
const groupActionLoading = ref(false)
const groupActionError   = ref('')

async function fetchMembers(): Promise<void> {
  membersLoading.value = true
  try {
    const res = await api.get<{ created_by: string | null; members: GroupMember[] }>(`/groups/${props.peerId}/members`)
    groupMembers.value  = res.members
    groupCreatedBy.value = res.created_by
  } catch { /* ignore */ } finally {
    membersLoading.value = false
  }
}

async function openMembersDrawer(): Promise<void> {
  membersDrawerOpen.value  = true
  activeMemberMenu.value   = null
  groupActionError.value   = ''
  await fetchMembers()
}

function closeMembersDrawer(): void {
  membersDrawerOpen.value = false
  activeMemberMenu.value  = null
}

function toggleMemberMenu(memberId: string, e: MouseEvent): void {
  e.stopPropagation()
  if (activeMemberMenu.value === memberId) {
    activeMemberMenu.value = null
    return
  }
  const btn = e.currentTarget as HTMLElement
  memberMenuStyle.value = { top: `${btn.offsetTop + btn.offsetHeight}px` }
  activeMemberMenu.value = memberId
  const close = (ev: MouseEvent) => {
    if (!(ev.target as HTMLElement).closest('.member-context-menu')) {
      activeMemberMenu.value = null
      document.removeEventListener('click', close)
    }
  }
  setTimeout(() => document.addEventListener('click', close), 0)
}

function goDirectChat(memberId: string): void {
  closeMembersDrawer()
  router.push(`/chat/direct/${memberId}`)
}

// ── 加人 ──────────────────────────────────────────────────
async function openAddMembers(): Promise<void> {
  addMembersSelected.value = []
  addMembersError.value    = ''
  showAddMembers.value     = true
  // 懒加载可见用户，排除已在群里的和自己
  addMembersLoading.value  = true
  try {
    const allUsers = await api.get<{ id: string; name: string; kind: string }[]>('/users')
    const existIds = new Set(groupMembers.value.map(m => m.id))
    addMembersList.value = allUsers.filter(u => !existIds.has(u.id) && u.kind !== 'system')
  } catch { /* ignore */ } finally {
    addMembersLoading.value = false
  }
}

async function handleAddMembers(): Promise<void> {
  addMembersError.value = ''
  if (addMembersSelected.value.length === 0) {
    addMembersError.value = t('window.selectAtLeastOne')
    return
  }
  groupActionLoading.value = true
  try {
    await api.post(`/groups/${props.peerId}/members`, { memberIds: addMembersSelected.value.map(u => u.id) })
    showAddMembers.value = false
    await fetchMembers()
  } catch (e) {
    addMembersError.value = apiErrorMessage(e)
  } finally {
    groupActionLoading.value = false
  }
}

// ── 踢人 / 退群 / 解散 ────────────────────────────────────
async function handleRemoveMember(userId: string, userName: string): Promise<void> {
  const isSelf = userId === auth.user?.id
  const confirmMsg = isSelf ? t('window.confirmLeave') : t('window.confirmKick', { name: userName })
  if (!confirm(confirmMsg)) return
  groupActionLoading.value = true
  groupActionError.value   = ''
  try {
    await api.delete(`/groups/${props.peerId}/members/${userId}`)
    if (isSelf) {
      // 退出后跳走，刷新群组列表
      closeMembersDrawer()
      await teamchat.sessions.fetchGroups()
      router.push('/chat')
    } else {
      await fetchMembers()
    }
  } catch (e) {
    groupActionError.value = apiErrorMessage(e)
  } finally {
    groupActionLoading.value = false
  }
}

async function handleDismissGroup(): Promise<void> {
  if (!confirm(t('window.confirmDismiss'))) return
  groupActionLoading.value = true
  groupActionError.value   = ''
  try {
    await api.delete(`/groups/${props.peerId}`)
    closeMembersDrawer()
    await teamchat.sessions.fetchGroups()
    router.push('/chat')
  } catch (e) {
    groupActionError.value = apiErrorMessage(e)
  } finally {
    groupActionLoading.value = false
  }
}

const sendPlaceholder = computed(() =>
  clientSettings.value.sendShortcut === 'ctrl+enter'
    ? t('window.sendPlaceholderCtrl')
    : t('window.sendPlaceholderEnter')
)

function handleKeydown(e: KeyboardEvent): void {
  const shortcut = clientSettings.value.sendShortcut
  const isEnterOnly    = e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey
  const isCtrlEnter    = e.key === 'Enter' && (e.ctrlKey || e.metaKey)
  const shouldSend     = shortcut === 'ctrl+enter' ? isCtrlEnter : isEnterOnly

  if (shouldSend) {
    // 如果 tribute mention 菜单正在显示，Enter 交给 tribute 处理，不发送消息
    if (tribute && tribute.isActive) return
    e.preventDefault()
    handleSend()
  }
}

async function handleSend(): Promise<void> {
  // 如果已经在上传中，不允许重复发送
  if (uploadingImage.value || firstMessageContextSending.value) return

  const inputContent = serializeInput().trim()
  if (!inputContent) return
  const attachments = collectInputAttachments()
  const attachmentIds = attachments.map(attachment => attachment.id)

  const messageContext = props.firstMessageContext?.trim()
  const usesFirstMessageContext = Boolean(firstMessageContextPending.value && messageContext)
  const content = usesFirstMessageContext
    ? `${messageContext}\n\n${inputContent}`
    : inputContent

  sending.value = true
  try {
    const ok = await waitConnected(5000)
    if (!ok) {
      // WS 未就绪，不清空输入框，让用户知道没发出去
      console.warn('[ChatWindow] WS not connected, message not sent')
      return
    }
    justSent.value = true
    userScrolledUp.value = false  // 发消息时重置，确保滚底

    // 临时 id：用于乐观插入，等 ack 回来后替换为真实 id
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const userId = auth.user?.id ?? ''
    const userName = auth.user?.name ?? userId

    // 乐观插入：立即显示自己的消息，不等服务器回显
    teamchat.sessions.optimisticPush(tempId, {
      id: tempId,
      kind: props.kind,
      from: userId,
      fromName: userName,
      to: props.peerId,
      content,
      attachments,
      ts: Date.now(),
    })

    // 清空 contenteditable 输入框
    if (inputRef.value) {
      inputRef.value.innerHTML = ''
      inputRef.value.dataset.empty = 'true'
    }
    input.value = ''
    clearDraft()
    sending.value = false  // 乐观插入后立即解锁，不阻塞用户继续输入
    nextTick(() => inputRef.value?.focus())

    // 用户发送新消息时，清除当前会话的推理缓存
    tcStore.clearReasoning(props.kind, props.peerId)

    // 后台静默等 ack，用真实 msgId 替换临时 id（不阻塞 UI）
    const wsMsg: WsIncomingMsg = {
      type: 'send',
      kind: props.kind,
      to: props.peerId,
      content,
      attachmentIds,
    }
    if (usesFirstMessageContext) firstMessageContextSending.value = true
    void sendAndAck(wsMsg)
      .then(realId => {
        if (realId) {
          if (usesFirstMessageContext) firstMessageContextPending.value = false
          teamchat.sessions.replaceTempMsg(tempId, realId)
          return
        }
        toast.error(t('window.sendErrors.NOT_CONNECTED'))
      })
      .catch(error => {
        toast.error(getSendErrorMessage(error))
      })
      .finally(() => {
        if (usesFirstMessageContext) firstMessageContextSending.value = false
      })
  } finally {
    // sending 已在乐观插入后提前置 false，这里只兜底（waitConnected 失败等提前 return 的路径）
    sending.value = false
  }
}

// ── 群聊 Reset 成员选择浮层 ───────────────────────────────
const resetPopoverOpen = ref(false)
const resetBtnRef = ref<HTMLElement | null>(null)
const resetPopoverStyle = ref<{ top: string; right: string }>({ top: '0px', right: '0px' })

function openResetPopover(e: MouseEvent): void {
  const btn = e.currentTarget as HTMLElement
  const rect = btn.getBoundingClientRect()
  // 浮层显示在按钮上方，右对齐
  resetPopoverStyle.value = {
    top: `${rect.top + window.scrollY - 8}px`,
    right: `${window.innerWidth - rect.right}px`,
  }
  if (resetPopoverOpen.value) {
    // 已经打开，再次点击按钮就关闭（toggle）
    resetPopoverOpen.value = false
    return
  }
  resetPopoverOpen.value = true
  // 点击外部关闭：用 capture 阶段，且在下一帧注册，避免当前点击事件冒泡触发
  setTimeout(() => {
    document.addEventListener('click', closeResetPopoverOnOutside, { capture: true, once: true })
  }, 0)
}

function closeResetPopover(): void {
  resetPopoverOpen.value = false
}

function closeResetPopoverOnOutside(e: MouseEvent): void {
  const target = e.target as HTMLElement
  if (!target.closest('.reset-popover')) {
    resetPopoverOpen.value = false
  } else {
    // 点在浮层内部，重新挂监听（因为 once 已消耗）
    setTimeout(() => {
      document.addEventListener('click', closeResetPopoverOnOutside, { capture: true, once: true })
    }, 0)
  }
}

async function sendResetForMember(memberName: string | null): Promise<void> {
  closeResetPopover()
  const ok = await waitConnected(5000)
  if (!ok) return
  if (memberName === null) {
    // "所有人"：对每个群成员（排除自己）逐一发 @成员名 /reset
    const targets = groupMembers.value.filter(m => m.id !== auth.user?.id)
    for (const m of targets) {
      const msg: WsIncomingMsg = { type: 'send', kind: 'group', to: props.peerId, content: `@${m.name} /reset` }
      send(msg)
    }
  } else {
    // 指定成员
    const msg: WsIncomingMsg = { type: 'send', kind: 'group', to: props.peerId, content: `@${memberName} /reset` }
    send(msg)
  }
}

async function handleReset(e: MouseEvent): Promise<void> {
  if (sending.value) return
  if (props.kind === 'direct') {
    // 私聊：直接给对方发 /reset
    const ok = await waitConnected(5000)
    if (!ok) return
    const msg: WsIncomingMsg = { type: 'send', kind: 'direct', to: props.peerId, content: '/reset' }
    send(msg)
  } else if (props.kind === 'group') {
    // 群聊：确保成员已加载，再弹出选择浮层
    if (groupMembers.value.length === 0) {
      await fetchMembers()
    }
    openResetPopover(e)
  }
}

// ── Tribute @mention ──────────────────────────────────────

async function initTribute(members?: GroupMember[]): Promise<void> {
  if (tribute) {
    try { tribute.detach(inputRef.value!) } catch { /* 忽略 detach 报错 */ }
    tribute = null
  }
  if (props.kind !== 'group' || !inputRef.value) return

  // 有传入成员列表（成员变动后重建）直接用，否则请求接口（首次加载）
  if (!members) {
    try {
      const res = await api.get<{ created_by: string | null; members: GroupMember[] }>(`/groups/${props.peerId}/members`)
      members = res.members
    } catch { /* 获取群成员失败时不挂载 tribute */ }
  }

  const everyoneLabel = t('chat.direct') === 'Direct' ? 'Everyone' : '所有人'
  const values = [
    { key: everyoneLabel, value: everyoneLabel },
    ...(members ?? []).map(m => ({ key: m.name, value: m.name }))
  ]

  tribute = new Tribute({
    menuContainer: props.embedded ? document.querySelector<HTMLElement>('[data-embed-chat]') ?? document.body : document.body,
    values,
    selectTemplate: (item: { original: { value: string } }) => `@${item.original.value}`,
    menuItemTemplate: (item: { original: { key: string } }) => `<span>${item.original.key}</span>`,
    noMatchTemplate: () => '',
  })
  tribute.attach(inputRef.value)
}

// 群成员变动后重新初始化 tribute，保持 @mention 候选列表与成员同步
watch(groupMembers, (newMembers) => {
  if (props.kind === 'group') initTribute(newMembers)
}, { deep: true })

// ── 已读/未读状态追踪 ─────────────────────────────────────────────────────────

/** 当前会话首条未读消息 id（响应式） */
const firstUnreadMsgId = computed<string | null>(() => tcStore.firstUnreadMsgId(props.kind, props.peerId))

/** 判断聚合卡片是否包含指定的原始 Sabio 消息。 */
function displayMessageContains(msg: DisplayMessage, msgId: string): boolean {
  return (msg.mergedMessageIds ?? [msg.id]).includes(msgId)
}

/** 聚合卡片优先使用首条未读消息 ID，保证初次进入会话时仍可准确定位。 */
function displayMessageDomId(msg: DisplayMessage): string {
  const unreadId = firstUnreadMsgId.value
  if (unreadId && displayMessageContains(msg, unreadId)) return unreadId
  return msg.mergedMessageIds?.at(-1) ?? msg.id
}

/** 获取聚合卡片承载的最后一条原始消息，用于已读时间计算。 */
function latestOriginalMessage(msg: DisplayMessage): Message {
  const latestId = msg.mergedMessageIds?.at(-1)
  return latestId ? (messages.value.find(item => item.id === latestId) ?? msg) : msg
}

/** 判断一条消息是否已读（响应式：依赖 lastReadAtMap） */
function isMessageRead(msg: DisplayMessage): boolean {
  return tcStore.isMessageRead(props.kind, props.peerId, latestOriginalMessage(msg))
}

// ── 滚动扫描已读：消息卡片顶部进入容器底部 60px 以内则 markRead ──────────

/** 已读消息 id 集合，避免重复触发 */
const readMsgIds = new Set<string>()

/** 切换会话时重置，下同一个函数名 */
function setupObserver(): void {
  readMsgIds.clear()
}

/** 扫描当前可视消息，将应该标记已读的消息触发 markRead
 *  条件：消息卡片顶部进入容器，且到容器底部的距离 >= 60px
 */
function checkVisibleRead(): void {
  if (!msgList.value || !myId.value) return
  const listRect = msgList.value.getBoundingClientRect()
  const threshold = listRect.bottom - 60  // 距容器底部 60px 以内的界线
  let maxTs = -1

  msgList.value.querySelectorAll('[data-msg-id]').forEach(el => {
    const htmlEl = el as HTMLElement
    const msgId = htmlEl.dataset.msgId ?? ''
    if (!msgId || readMsgIds.has(msgId)) return
    const displayMsg = visibleMessages.value.find(message => displayMessageContains(message, msgId))
    const msg = displayMsg ? latestOriginalMessage(displayMsg) : messages.value.find(message => message.id === msgId)
    if (!msg || msg.from === myId.value) return
    const rect = htmlEl.getBoundingClientRect()
    // 消息顶部进入容器，且在界线以内（距底部 >= 60px）
    if (rect.top < threshold) {
      const ts = msg.ts ?? msg.created_at ?? 0
      if (ts > maxTs) maxTs = ts
      readMsgIds.add(msgId)
    }
  })

  if (maxTs > 0) {
    teamchat.sessions.markRead(props.kind, props.peerId, maxTs)
  }
}

/** 切换会话时不需要特别操作，保留函数名不变 */
function observeMessages(): void {
  // scroll 扫描方案无需单独注册，滚动时自动触发
  // 进入会话时先扫描一次，确保已在视口内的消息被处理
  checkVisibleRead()
}

/**
 * 滚动到指定消息位置（元素已在 DOM 中）
 * offsetFromTop: 目标元素到容器顶部的距离，默认 60px
 */
async function scrollToMsg(msgId: string, offsetFromTop = 60): Promise<void> {
  if (!msgList.value) return
  await nextTick()
  const el = msgList.value.querySelector(`[data-msg-id="${msgId}"]`) as HTMLElement | null
  if (el) {
    const listRect = msgList.value.getBoundingClientRect()
    const elRect   = el.getBoundingClientRect()
    msgList.value.scrollTop = msgList.value.scrollTop + elRect.top - listRect.top - offsetFromTop
  }
}

/**
 * 消息列表渲染完毕后的初始滚动：
 * - 有未读（firstUnreadMsgId 有値）→ 跳到首条未读位置
 * - 无未读 → 滚底
 */
async function scrollAfterLoad(): Promise<void> {
  await nextTick()  // 等 DOM 渲染完毕
  if (!msgList.value) return
  const msgId = firstUnreadMsgId.value
  if (msgId) {
    await scrollToMsg(msgId)
  } else {
    msgList.value.scrollTop = msgList.value.scrollHeight
  }
}

/** 滚到底部（供悬浮按钮调用） */
function scrollToBottom(): void {
  if (msgList.value) {
    userScrolledUp.value = false
    msgList.value.scrollTop = msgList.value.scrollHeight
  }
}

// 新消息到来时，按需跟底
const messageCount = computed<number>(() => messages.value.length)

// 对方开始输入时，自动滚到底部
watch(isWaitingCurrent, async (val) => {
  if (!val || !msgList.value) return
  await nextTick()
  if (!userScrolledUp.value) {
    msgList.value.scrollTop = msgList.value.scrollHeight
  }
})

watch(messageCount, async () => {
  await nextTick()
  if (!msgList.value) return
  // 进入会话初始化过程中不自动滚底（scrollAfterLoad 负责初始定位）
  if (enteringSession) return
  // 自己发消息 or 用户没有主动往上翻时，跟底
  if (justSent.value || !userScrolledUp.value) {
    msgList.value.scrollTop = msgList.value.scrollHeight
    justSent.value = false
  }
  // 新消息到来时扫描一次可见已读
  observeMessages()
})

// 推理内容变化时，自动滚到底部
watch(() => currentReasoning.value?.content.length ?? 0, async () => {
  await nextTick()
  if (!msgList.value) return
  if (!userScrolledUp.value) {
    msgList.value.scrollTop = msgList.value.scrollHeight
  }
})

onUnmounted(() => {
  teamchat.off('message', onboardingMessageHandler)
  if (tribute) {
    try { tribute.detach(inputRef.value!) } catch { /* 忽略 */ }
    tribute = null
  }
  // 离开时取消 activeKey
  if (chat.activeKey === key.value) chat.setActiveKey(null)
})

// 切换会话时：加载历史 → 渲染完毕 → 初始滚动
watch(() => [props.peerId, props.kind] as const, async () => {
  userScrolledUp.value = false
  enteringSession = true  // 锁定：初始化过程中屏蔽 messageCount watch 的自动滚底
  // 切换会话时清空输入框
  if (inputRef.value) {
    inputRef.value.innerHTML = ''
    inputRef.value.dataset.empty = 'true'
  }
  input.value = ''
  try {
    loadDraft()
    chat.setActiveKey(key.value)

    // 等待 syncReadStatus 完成，确保能正确读到服务端 unreadCount
    await tcStore.waitSynced()

    // 统一带 include_unread 加载消息：
    // - 有未读时，服务端返回包含首条未读在内的一页，确保可以定位
    // - 全部已读时，服务端正常返回最新一页，无副作用
    const lastReadAt = teamchat.sessions.getLastReadAt(props.kind, props.peerId)
    if (props.kind === 'direct') {
      await teamchat.sessions.fetchMessages('direct', props.peerId, { includeUnread: true, lastReadAt })
    } else {
      await teamchat.sessions.fetchMessages('group', props.peerId, { includeUnread: true, lastReadAt })
      api.get<{ created_by: string | null; members: GroupMember[] }>(`/groups/${props.peerId}/members`)
        .then(res => { groupMembers.value = res.members; groupCreatedBy.value = res.created_by })
        .catch(() => {})
    }

    // 消息加载完毕，等 DOM 渲染后执行初始滚动
    // firstUnreadMsgId 有値 → 跳首条未读；无値 → 滚底
    await scrollAfterLoad()
    // 滚动就位后扫描一次可见已读
    setupObserver()
    observeMessages()
  } finally {
    enteringSession = false
  }

  await initTribute()
}, { immediate: true })

onMounted(() => {
  chat.setActiveKey(key.value)
  teamchat.on('message', onboardingMessageHandler)
})
</script>

<style>
/* contenteditable 输入框样式 */
.chat-input {
  display: block;
  cursor: text;
  outline: none;
  resize: none;
  line-height: 1.5;
}

/* placeholder：内容为空时显示，兼容浏览器自动插入 <br> 的情况 */
.chat-input:empty::before,
.chat-input[data-empty="true"]::before {
  content: attr(data-placeholder);
  color: oklch(var(--bc) / 0.4);
  pointer-events: none;
  user-select: none;
}

/* disabled 状态 */
.chat-input[data-disabled] {
  opacity: 0.5;
  pointer-events: none;
}

/* 输入框内嵌图片样式 */
.chat-input img {
  max-height: 120px;
  border-radius: 6px;
  vertical-align: middle;
  margin: 2px 4px;
}

/* 输入框内普通附件使用不可编辑卡片，文件名始终按纯文本写入。 */
.chat-input-attachment {
  display: inline-flex;
  max-width: 100%;
  margin: 2px 4px;
  padding: 4px 8px;
  border: 1px solid oklch(var(--b3));
  border-radius: 6px;
  background: oklch(var(--b2));
  vertical-align: middle;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* tributejs mention 列表 - 适配亮色/暗色模式 */
.tribute-container ul {
  background: oklch(var(--b1));
  border: 1px solid oklch(var(--b3));
  border-radius: 0.5rem;
  box-shadow: 0 4px 16px rgba(0,0,0,0.18);
  padding: 4px 0;
  margin-top: 4px;
}
.tribute-container li {
  color: oklch(var(--bc));
  padding: 6px 12px;
  font-size: 0.875rem;
}
.tribute-container li.highlight,
.tribute-container li:hover {
  background: oklch(var(--b2));
  color: oklch(var(--bc));
}
.tribute-container li span,
.tribute-container .menu-highlighted {
  font-weight: 600;
  color: oklch(var(--p));
}

/* mention 闪烁动效：橙色背景闪 4 次 */
/* 跳至未读按鈕出入动效 */
.fade-up-enter-active,
.fade-up-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.fade-up-enter-from,
.fade-up-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
