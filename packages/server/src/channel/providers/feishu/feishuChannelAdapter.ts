/**
 * FeishuChannelAdapter — 飞书代理层（入站 + 出站）
 *
 * 职责：
 *   入站（飞书 → sabio）
 *     飞书 SDK 事件 → 回环过滤 → 去重 → IdentityMapper 反查
 *     → 规范化为统一消息模型 → 落库（带 channel='feishu' / channel_msg_id）
 *     → 复用 sabio WS 推送链路（ws/index.ts）
 *
 *   出站（sabio → 飞书）
 *     实现 ChannelAdapter 接口，供 ChannelRouter 调用。
 *     isAvailable()：检查目标是否有 external_id + bot 实例在线
 *     send()：IdentityMapper 替换 from/to/mention/groupId → 调飞书 API
 *
 * 注意：
 *   - 不经过 ChannelRouter（入站方向）
 *   - 出站优先使用富文本 Markdown（msg_type='post'），异常时兜底纯文本（msg_type='text'）
 *   - 出站落库由调用方（消息处理 handler）在调用 send() 成功后负责
 */

import { Client, EventDispatcher, type EventHandles } from '@larksuiteoapi/node-sdk'
import { nanoid } from 'nanoid'
import { spawn } from 'node:child_process'
import {
  deleteFeishuGroupBinding,
  findActiveFeishuRecipientKind,
  findActiveFeishuSenderKind,
  findFeishuMessageRoute,
  listActiveFeishuExplicitMentionUserKinds,
  listActiveFeishuGroupMentionUserKinds,
  listFeishuAgentConnectionBindings,
  listFeishuExplicitMentionBindings,
  listFeishuGroupMemberMentionBindings,
  listFeishuGroupMentionMemberRows,
  listRecentFeishuPermissionCardCandidates,
  updateFeishuGroupBindingName,
} from '../../../db/repository.js'
import { FeishuWSManager } from './feishuWsManager.js'
import { FeishuGroupMemberSync } from './feishuGroupMemberSync.js'
import { registerFeishuMember } from './feishuExternalIdentity.js'
import { IdentityMapper } from '../../core/identityMapper.js'
import type { ChannelAdapter, ChannelSendRequest, RouteRequest } from '../../core/types.js'
import type { MessageAttachmentView } from '../../../services/messageAttachment.js'
import { MAX_MESSAGE_ATTACHMENT_BYTES } from '../../../services/messageAttachment.js'
import type { SendMessageResult } from '../../../services/message.js'
import { getServiceContainer } from '../../../di/serviceContainer.js'
import {
  buildOnboardingCard,
  FEISHU_ONBOARDING_CARD_PROTOCOL,
  feishuCardActionToReply,
  parseOnboardingMeta,
} from './ui/feishuOnboardingCard.js'
import {
  dispatchFeishuCardActionInBackground,
  parseFeishuOnboardingCardActionDispatch,
} from './ui/feishuCardActionDispatch.js'
import {
  buildPermissionCard,
  buildReadonlyPermissionCard,
  FEISHU_PERMISSION_CARD_PROTOCOL,
  feishuPermissionActionToReply,
  parsePermissionMeta,
  type PaseoPermissionPayload,
} from './ui/feishuPermissionCard.js'
import { getPublicBaseUrl } from '../../../utils/publicBaseUrl.js'
import { FEISHU_META_LINK_PATH } from './feishuMetaTransport.js'
import {
  appendSabioMeta,
  buildSabioMeta,
  findSabioMeta,
  parseSabioMeta,
  stripSabioMeta,
  type SabioMessageMeta,
} from '@sanguinius/sabio-client-sdk'
import {
  batchFeishuBotAppIds,
  executeFeishuGroupCreation,
  planFeishuGroupBotInvites,
} from './feishuGroupCreation.js'

type FeishuCardActionParseResult =
  | ReturnType<typeof feishuPermissionActionToReply>
  | ReturnType<typeof feishuCardActionToReply>

/** 连续 content_delta 在飞书侧复用同一条消息时的聚合状态。 */
interface FeishuStreamDeltaState {
  runId: string
  channelMsgId: string
  /** Agent 产生的原始累计正文，只与后续原始 delta 拼接。 */
  content: string
  /** 已上传到飞书的历史图片引用，编辑整条消息时复用 image_key。 */
  imageKeys: Map<string, string>
  /** 已作为飞书 file 消息发送的历史文件引用，编辑正文时继续移除本地链接。 */
  fileReferences: Set<string>
}

/** 根据 callback value 的 protocol 将事件分发到唯一的领域卡片解析器。 */
function parseFeishuCardAction(actionValue: Record<string, unknown>): FeishuCardActionParseResult {
  const value = actionValue.value as Record<string, unknown> | undefined
  const protocol = typeof value?.protocol === 'string' ? value.protocol : undefined
  if (protocol === FEISHU_PERMISSION_CARD_PROTOCOL) {
    return feishuPermissionActionToReply(actionValue)
  }
  if (protocol === FEISHU_ONBOARDING_CARD_PROTOCOL || protocol === undefined) {
    // protocol 缺失仅兼容部署前已经发出的 onboarding 卡片。
    return feishuCardActionToReply(actionValue)
  }
  return null
}

/** 带超时的 Promise 包装 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`[FeishuChannelAdapter] 超时 ${ms}ms: ${label}`)), ms)
    ),
  ])
}

const FEISHU_SPEECH_MAX_DURATION_MS = 60_000
const FEISHU_SPEECH_PCM_MAX_BYTES = 2_000_000
const FEISHU_SPEECH_RECOGNIZE_TIMEOUT_MS = 30_000

/** 将飞书 OPUS 语音转换为语音识别接口要求的单声道 16k PCM。 */
function convertFeishuOpusToPcm(opus: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vn',
      '-ac', '1',
      '-ar', '16000',
      '-acodec', 'pcm_s16le',
      '-f', 's16le',
      'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'] })
    const outputChunks: Buffer[] = []
    const errorChunks: Buffer[] = []
    let outputSize = 0
    let settled = false

    const timeout = setTimeout(() => {
      ffmpeg.kill('SIGKILL')
      fail(new Error('ffmpeg conversion timed out'))
    }, FEISHU_SPEECH_RECOGNIZE_TIMEOUT_MS)

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      reject(error)
    }

    ffmpeg.once('error', fail)
    ffmpeg.stdout.on('data', (chunk: Buffer) => {
      outputSize += chunk.length
      if (outputSize > FEISHU_SPEECH_PCM_MAX_BYTES) {
        ffmpeg.kill('SIGKILL')
        fail(new Error(`Converted PCM exceeds ${FEISHU_SPEECH_PCM_MAX_BYTES} byte limit`))
        return
      }
      outputChunks.push(chunk)
    })
    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      errorChunks.push(chunk)
    })
    ffmpeg.once('close', (code) => {
      if (settled) return
      if (code !== 0) {
        const detail = Buffer.concat(errorChunks).toString('utf8').trim()
        fail(new Error(`ffmpeg conversion failed with code ${code}${detail ? `: ${detail}` : ''}`))
        return
      }
      if (outputSize === 0) {
        fail(new Error('ffmpeg conversion returned empty PCM'))
        return
      }
      settled = true
      clearTimeout(timeout)
      resolve(Buffer.concat(outputChunks, outputSize))
    })
    ffmpeg.stdin.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') fail(error)
    })
    ffmpeg.stdin.end(opus)
  })
}

type SabioSenderMeta = {
  v: 1
  senderId: string
  msgId: string
}

type InboundContentResult = {
  content: string
  senderMeta: SabioSenderMeta | null
  resources: FeishuInboundResource[]
}

/** 编辑消息后模拟入站时使用的可信 Sabio 路由，避免依赖不存在的飞书接收事件字段。 */
type SyntheticInboundRoute = Pick<RouteRequest, 'fromId' | 'toId' | 'kind'>

type FeishuPostElement = {
  tag?: string
  text?: string
  name?: string
  user_name?: string
  user_id?: string
  href?: string
  image_key?: string
  file_key?: string
  file_name?: string
}

/** 飞书接收消息事件及其 mention，直接复用 SDK 事件声明。 */
type FeishuInboundEvent = Parameters<NonNullable<EventHandles['im.message.receive_v1']>>[0]
type FeishuInboundMention = NonNullable<FeishuInboundEvent['message']['mentions']>[number]

type FeishuInboundTextContent = {
  text?: string
}

type FeishuInboundResourceContent = {
  image_key?: string
  file_key?: string
  file_name?: string
  duration?: number
}

type FeishuInboundResource = {
  placeholder: string
  /** 资源实际所属的飞书消息 ID；合并转发和引用消息中的资源不属于最外层事件。 */
  sourceMessageId: string
  resourceKey: string
  /** 飞书消息语义类型；audio 下载时必须映射为 message resource 的 file 类型。 */
  resourceType: 'image' | 'file' | 'audio'
  fileName?: string
  durationMs?: number
}

/** content_v2 是实际事件中的兼容字段，当前 SDK 事件声明尚未覆盖。 */
type FeishuInboundMessage = FeishuInboundEvent['message'] & {
  content_v2?: string
}

/** 从 SDK Client 方法签名推导获取消息接口返回项，避免复制生成类型。 */
type FeishuMessageGetResponse = Awaited<ReturnType<Client['im']['v1']['message']['get']>>
type FeishuApiMessageItem = NonNullable<NonNullable<FeishuMessageGetResponse['data']>['items']>[number]
type FeishuApiMention = NonNullable<FeishuApiMessageItem['mentions']>[number]

type FeishuInboundPostContent = {
  title?: string
  content?: FeishuPostElement[][]
  content_v2?: FeishuPostElement[][]
}

type FeishuPostContentPayload = FeishuInboundPostContent | FeishuPostElement[][]

const FEISHU_META_LINK_TEXT = '\u2060'

/** 合并转发展开的最大消息数，避免单个事件占满模型上下文。 */
const FEISHU_FORWARD_MAX_ITEMS = 50

/** 合并转发允许的最大嵌套层级。 */
const FEISHU_FORWARD_MAX_DEPTH = 5

/** 回复或合并转发增强后的最大正文长度。 */
const FEISHU_CONTEXT_MAX_CHARS = 20_000

/** 单条入站消息最多转存的资源数，与现有消息附件上限保持一致。 */
const FEISHU_CONTEXT_MAX_RESOURCES = 20

/** 获取引用或合并转发详情的超时时间。 */
const FEISHU_MESSAGE_GET_TIMEOUT_MS = 5_000

/** 转义飞书上下文标签属性，避免外部名称或 ID 破坏结构边界。 */
function escapeFeishuContextAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** 缩进多行消息正文，保持转发树层级稳定可读。 */
function indentFeishuContext(value: string, spaces = 4): string {
  const prefix = ' '.repeat(spaces)
  return value.split('\n').map(line => `${prefix}${line}`).join('\n')
}

/** 将飞书毫秒时间戳格式化为稳定的 ISO 时间；非法值返回 unknown。 */
function formatFeishuContextTime(value: string | undefined): string {
  const timestamp = Number(value)
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'unknown'
  return new Date(timestamp).toISOString()
}

/** 飞书“get”表情对应的 emoji_type，类型值区分大小写。 */
const FEISHU_GET_REACTION_EMOJI_TYPE = 'Get'

/** 飞书渠道保留的 stream 动态字段上限，预留 URL 编码和 HTTPS 包装的膨胀空间。 */
const FEISHU_STREAM_META_FIELD_MAX_LENGTH = 4_000

/** 可能携带大段模型或工具数据、但不参与 stream 事件路由的字段。 */
const FEISHU_STREAM_META_LARGE_FIELDS = new Set([
  'tool_args',
  'tool_result',
  'error',
])

type FeishuMarkdownMetaResult = {
  content: string
  metaUrls: string[]
}

/** 限制飞书状态提示中的动态字段长度，避免工具参数或错误详情撑满消息卡片。 */
function truncateStreamField(value: string | undefined, maxLength = 120): string {
  if (!value) return ''
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value
}

/** 按 Unicode 字符截断飞书 stream meta 字段，避免在代理对边界切断 emoji。 */
function truncateFeishuStreamMetaField(value: string): string {
  return `${Array.from(value).slice(0, FEISHU_STREAM_META_FIELD_MAX_LENGTH).join('')}…`
}

/**
 * 压缩飞书消息中不直接展示的 stream 动态字段，避免 Sabio meta 经 URL 和 HTTPS 包装后超过飞书消息上限。
 * 事件路由所需字段保持原样，并追加截断标记，方便回流消费者识别数据并非完整工具结果。
 */
function compactFeishuStreamMeta(meta: SabioMessageMeta): string {
  const fields = { ...meta.fields }
  const truncatedFields: string[] = []

  for (const fieldName of FEISHU_STREAM_META_LARGE_FIELDS) {
    const fieldValue = fields[fieldName]
    if (!fieldValue || fieldValue.length <= FEISHU_STREAM_META_FIELD_MAX_LENGTH) continue

    fields[fieldName] = truncateFeishuStreamMetaField(fieldValue)
    truncatedFields.push(fieldName)
  }

  if (truncatedFields.length === 0) return meta.raw

  fields.feishu_truncated = 'true'
  fields.feishu_truncated_fields = truncatedFields.join(',')
  console.info('[FeishuChannelAdapter] stream meta dynamic fields truncated for Feishu delivery', {
    eventType: fields.event ?? null,
    runId: fields.runId ?? null,
    truncatedFields,
  })

  return buildSabioMeta({
    namespace: meta.namespace,
    version: meta.version,
    fields,
  })
}

/** 解析 run_completed 中的 usage JSON。 */
function parseContextWindowUsage(usage: string | undefined): {
  usedTokens: number
  usagePercent: number | null
} | null {
  if (!usage) return null

  try {
    const parsedUsage = JSON.parse(usage) as unknown
    if (!parsedUsage || typeof parsedUsage !== 'object' || Array.isArray(parsedUsage)) return null

    const usageRecord = parsedUsage as Record<string, unknown>
    const usedTokens = Number(usageRecord.contextWindowUsedTokens)
    if (!Number.isFinite(usedTokens) || usedTokens < 0) return null

    const maxTokens = Number(usageRecord.contextWindowMaxTokens)
    const usagePercent = Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.round(Math.min(100, Math.max(0, usedTokens / maxTokens * 100)))
      : null
    return { usedTokens: Math.round(usedTokens), usagePercent }
  } catch {
    return null
  }
}

/** 将 stream 控制事件转换为飞书用户可读的状态提示，协议 meta 仍通过隐藏链接承载。 */
function buildFeishuStreamEventText(meta: SabioMessageMeta): string {
  const eventType = meta.fields.event ?? ''
  const toolName = truncateStreamField(meta.fields.tool_name)
  const error = truncateStreamField(meta.fields.error)

  switch (eventType) {
    case 'run_started':
      return '⏳ Agent 开始处理消息'
    case 'tool_call_started':
      return toolName ? `🔧 Agent 正在调用工具：${toolName}` : '🔧 Agent 正在调用工具'
    case 'tool_call_completed':
      return toolName ? `✅ Agent 已完成工具调用：${toolName}` : '✅ Agent 已完成工具调用'
    case 'reasoning_delta':
      return '💭 Agent 正在思考'
    case 'run_error':
      return error ? `❌ Agent 处理失败：${error}` : '❌ Agent 处理失败'
    case 'run_completed':
      const contextWindowUsage = parseContextWindowUsage(meta.fields.usage)
      if (contextWindowUsage?.usagePercent !== null && contextWindowUsage?.usagePercent !== undefined) {
        return `✅ Agent 本轮处理已完成 · 上下文占用 ${contextWindowUsage.usagePercent}%`
      }
      return contextWindowUsage
        ? `✅ Agent 本轮处理已完成 · 已使用上下文 ${contextWindowUsage.usedTokens.toLocaleString('en-US')} tokens`
        : '✅ Agent 本轮处理已完成'
    default:
      return eventType ? `ℹ️ Agent 状态更新：${eventType}` : 'ℹ️ Agent 状态已更新'
  }
}

function isFeishuSenderMeta(meta: SabioMessageMeta): boolean {
  return meta.namespace === 'channel'
    && meta.version === 1
    && meta.fields.channel === 'feishu'
    && meta.fields.type === 'sender'
}

function buildFeishuSenderMeta(senderId: string, msgId: string): string {
  return buildSabioMeta({
    namespace: 'channel',
    fields: {
      channel:  'feishu',
      type:     'sender',
      senderId,
      msgId,
    },
  })
}

function stripFeishuSenderMeta(content: string): string {
  const metas = parseSabioMeta(content)
    .filter(isFeishuSenderMeta)
    .sort((a, b) => b.start - a.start)

  let cleanContent = content
  for (const meta of metas) {
    if (meta.start < 0 || meta.end < 0) continue
    cleanContent = `${cleanContent.slice(0, meta.start)}${cleanContent.slice(meta.end)}`
  }

  return cleanContent
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
}

function extractFeishuSenderMeta(content: string): SabioSenderMeta | null {
  const meta = parseSabioMeta(content).find(isFeishuSenderMeta)
  if (!meta) return null

  const senderId = meta.fields.senderId
  const msgId = meta.fields.msgId
  if (!senderId || !msgId) return null

  return { v: 1, senderId, msgId }
}

/** 返回飞书 Meta 承载使用的 HTTPS base URL。 */
function getFeishuMetaTransportBaseUrl(): URL {
  const transportBaseUrl = new URL(getPublicBaseUrl())
  transportBaseUrl.protocol = 'https:'
  if (transportBaseUrl.port === '80') transportBaseUrl.port = ''
  return transportBaseUrl
}

/** 将内部 sabio:// meta 包装为飞书允许的同源 HTTPS 链接。 */
function buildFeishuMetaHref(metaUrl: string): string {
  const transportUrl = new URL(FEISHU_META_LINK_PATH, getFeishuMetaTransportBaseUrl())
  // 飞书会校验链接内容中的 URL scheme，因此使用 Base64URL 承载内部 Meta，
  // 避免 href 中出现 sabio:// 或其百分号编码形式。
  transportUrl.searchParams.set('data', Buffer.from(metaUrl, 'utf8').toString('base64url'))
  return transportUrl.toString()
}

/** 从飞书 HTTPS 包装链接还原内部 meta URL，并兼容历史 sabio:// 链接。 */
function extractSabioMetaUrlFromFeishuHref(value: string | undefined): string | null {
  if (!value) return null
  if (value.startsWith('sabio://')) return value

  try {
    const parsed = new URL(value)
    const transportBaseUrl = getFeishuMetaTransportBaseUrl()
    if (parsed.origin !== transportBaseUrl.origin) return null
    if (parsed.pathname !== FEISHU_META_LINK_PATH) return null

    const encodedMeta = parsed.searchParams.get('data')
    if (encodedMeta) {
      const metaUrl = Buffer.from(encodedMeta, 'base64url').toString('utf8')
      return metaUrl.startsWith('sabio://') ? metaUrl : null
    }

    // 兼容 prod-v4.1.26 已发送的 url=<percent-encoded-sabio-meta> 格式。
    const legacyMetaUrl = parsed.searchParams.get('url')
    return legacyMetaUrl?.startsWith('sabio://') ? legacyMetaUrl : null
  } catch {
    return null
  }
}

/** 将内部 meta 包装为 md 元素内的零宽 Markdown 链接，避免独立 a 元素产生布局占位。 */
function buildFeishuMetaMarkdownLink(metaUrl: string): string {
  return `[${FEISHU_META_LINK_TEXT}](${buildFeishuMetaHref(metaUrl)})`
}

/**
 * 从飞书保留的 md 源文本中提取零宽 meta 链接。
 * 普通 Markdown 链接保持原样，仅消费由当前适配器生成且能还原为 sabio:// 的链接。
 */
function extractFeishuMetaFromMarkdown(content: string): FeishuMarkdownMetaResult {
  const metaUrls: string[] = []
  const pattern = new RegExp(`\\[${FEISHU_META_LINK_TEXT}\\]\\(([^)\\r\\n]+)\\)`, 'g')
  const visibleContent = content.replace(pattern, (rawLink, href: string) => {
    const metaUrl = extractSabioMetaUrlFromFeishuHref(href)
    if (!metaUrl) return rawLink
    metaUrls.push(metaUrl)
    return ''
  })

  return { content: visibleContent, metaUrls }
}

function extractFeishuSenderMetaFromUrl(value: string | undefined): SabioSenderMeta | null {
  const metaUrl = extractSabioMetaUrlFromFeishuHref(value)
  if (!metaUrl) return null

  try {
    const parsed = new URL(metaUrl)
    if (parsed.protocol !== 'sabio:') return null
    if (parsed.hostname !== 'channel') return null
    if (parsed.pathname !== '/v1') return null
    if (parsed.searchParams.get('channel') !== 'feishu') return null
    if (parsed.searchParams.get('type') !== 'sender') return null

    const senderId = parsed.searchParams.get('senderId')
    const msgId = parsed.searchParams.get('msgId')
    if (!senderId || !msgId) return null

    return { v: 1, senderId, msgId }
  } catch {
    return null
  }
}

function isSabioMetaLink(el: FeishuPostElement): boolean {
  return el.tag === 'a' && Boolean(extractSabioMetaUrlFromFeishuHref(el.href))
}

function appendFeishuSenderMeta(content: string, senderId: string, msgId: string): string {
  return appendSabioMeta(stripFeishuSenderMeta(content), buildFeishuSenderMeta(senderId, msgId))
}

function extractFeishuSenderMetaFromContent(content: string): {
  content: string
  meta: SabioSenderMeta | null
} {
  return {
    content: stripFeishuSenderMeta(content).trim(),
    meta:    extractFeishuSenderMeta(content),
  }
}

function feishuMentionKeyPattern(key: string): RegExp {
  const raw = key.startsWith('@') ? key : `@${key}`
  return new RegExp(raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')
}

function parseFeishuPostContentPayload(value: unknown): FeishuPostContentPayload | null {
  if (!value) return null
  try {
    let parsed: unknown
    if (typeof value === 'string') {
      if (!value.trim()) return null
      parsed = JSON.parse(value) as unknown
    } else {
      parsed = value
    }
    if (!parsed || typeof parsed !== 'object') return null
    if (Array.isArray(parsed) || 'content' in parsed || 'content_v2' in parsed) {
      return parsed as FeishuPostContentPayload
    }
    // message.get 在部分消息上返回带语言层的 post；优先中文，再回退首个合法语言块。
    const localized = parsed as Record<string, unknown>
    for (const locale of ['zh_cn', 'en_us', 'ja_jp', ...Object.keys(localized)]) {
      const candidate = localized[locale]
      if (candidate && typeof candidate === 'object') return candidate as FeishuPostContentPayload
    }
  } catch {
    return null
  }
  return null
}

function getFeishuPostRows(payload: FeishuPostContentPayload | null): FeishuPostElement[][] {
  if (!payload) return []
  if (Array.isArray(payload)) return payload
  return payload.content_v2 ?? payload.content ?? []
}

/** 生成仅在飞书入站归一化阶段使用的资源占位符，下载完成后会替换为 Sabio 附件链接。 */
function buildFeishuInboundResourcePlaceholder(index: number): string {
  return `\uE000sabio-feishu-resource-${index}\uE001`
}

/** 转义附件名中的 Markdown 链接标签特殊字符，并移除换行。 */
function escapeMarkdownLinkLabel(value: string): string {
  return value.replace(/[\\[\]()]/g, '\\$&').replace(/[\r\n]+/g, ' ')
}

/** 从飞书文件下载响应头中读取字符串 header，兼容 string/string[] 两种形式。 */
function getFeishuResponseHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const value = (headers as Record<string, unknown>)[name]
    ?? (headers as Record<string, unknown>)[name.toLowerCase()]
  if (typeof value === 'string') return value
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  return undefined
}

function buildFeishuPostContent(content: string): FeishuInboundPostContent {
  const body = stripSabioMeta(content)
  const metas = parseSabioMeta(content)
  const metaLinks = metas.map(meta => buildFeishuMetaMarkdownLink(meta.url)).join('')

  return {
    title: '',
    // 只发送一个 md 元素；独立 a 元素即使位于同一 row，飞书客户端仍可能为其保留额外行高。
    content: [[{ tag: 'md', text: `${body}${metaLinks}` }]],
  }
}

/** 将普通字符串转成正则安全片段，避免 userId 中的特殊字符被当作正则语法。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** sabio mention ID 允许的字符；前后边界也按这组字符判断，避免 @u1 命中 @u123。 */
const SABIO_MENTION_BOUNDARY_CHARS = 'A-Za-z0-9_-'

/**
 * 构造 sabio mention 正则。
 * 第一个捕获组是 mention 前的分隔符或行首占位，调用 replace 时需要用 $1 保留它。
 */
function sabioMentionPattern(targetPattern: string, flags = 'g'): RegExp {
  return new RegExp(`(^|[^${SABIO_MENTION_BOUNDARY_CHARS}])@${targetPattern}(?![${SABIO_MENTION_BOUNDARY_CHARS}])`, flags)
}

/** 匹配一个确定的 mention 目标，target 会先转义，适合 userId / all 这类字面量。 */
function sabioMentionLiteralPattern(target: string, flags = 'g'): RegExp {
  return sabioMentionPattern(escapeRegExp(target), flags)
}

/** 替换一个确定的 sabio mention，并保留 mention 前面的空格、标点或行首边界。 */
function replaceSabioMention(content: string, target: string, replacement: string, flags = 'g'): string {
  return content.replace(sabioMentionLiteralPattern(target, flags), `$1${replacement}`)
}

/** 从正文中提取所有形如 @userId 的候选 ID；是否真实用户由后续 users 表查询判断。 */
function extractSabioMentionIds(content: string): string[] {
  const ids = new Set<string>()
  const mentionPattern = sabioMentionPattern(`([${SABIO_MENTION_BOUNDARY_CHARS}]+)`)

  for (const match of content.matchAll(mentionPattern)) {
    ids.add(match[2])
  }

  return [...ids]
}

// 与 web 端 MarkdownBody.vue 保持一致：URL 最后一段带扩展名时视为文件链接。
function isFileUrl(href: string): boolean {
  try {
    const path = href.split('?')[0].split('#')[0]
    const lastSegment = path.split('/').pop() ?? ''
    return lastSegment.includes('.') && !lastSegment.startsWith('.')
  } catch {
    return false
  }
}

function canBuildPreviewHref(href: string): boolean {
  return isFileUrl(href) && (href.startsWith('/') || /^https?:\/\//i.test(href))
}

function buildPreviewHref(href: string): string {
  const queryKey = href.startsWith('/') ? 'path' : 'url'
  const previewHref = `${getPublicBaseUrl()}/preview?${queryKey}=${encodeURIComponent(href)}`
  console.info('[FeishuChannelAdapter] buildPreviewHref', { href, previewHref })
  return previewHref
}

function normalizeExternalMarkdownFileLinks(
  content: string,
): string {
  return content.replace(
    /(!?)\[([^\]\n]+)\]\((<[^>\n]+>|[^\s)\n]+)(\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g,
    (raw: string, imageMarker: string, text: string, rawHref: string, titlePart = '') => {
      if (imageMarker) return raw

      const hasAngleBrackets = rawHref.startsWith('<') && rawHref.endsWith('>')
      const href = hasAngleBrackets ? rawHref.slice(1, -1) : rawHref
      if (!canBuildPreviewHref(href)) return raw

      const previewHref = buildPreviewHref(href)
      return `[${text}](${previewHref}${titlePart})`
    },
  )
}

type FeishuUploadedFile = {
  attachment: MessageAttachmentView
  fileKey: string
  /** OPUS 附件使用 audio 消息展示为飞书原生语音，其余附件保持 file 消息。 */
  messageType: 'file' | 'audio'
}

type FeishuUploadedImage = {
  attachment: MessageAttachmentView
  imageKey: string
}

type FeishuOutboundAttachmentResult = {
  content: string
  fallbackContent: string
  imageKeys: Map<string, string>
  fileReferences: Set<string>
  images: FeishuUploadedImage[]
  standaloneImages: FeishuUploadedImage[]
  files: FeishuUploadedFile[]
}

/** 根据扩展名选择飞书上传文件接口要求的 file_type，未知格式统一按 stream 上传。 */
function resolveFeishuFileType(fileName: string): 'opus' | 'mp4' | 'pdf' | 'doc' | 'xls' | 'ppt' | 'stream' {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  if (extension === 'opus' || extension === 'mp4' || extension === 'pdf') return extension
  if (extension === 'doc' || extension === 'docx') return 'doc'
  if (extension === 'xls' || extension === 'xlsx') return 'xls'
  if (extension === 'ppt' || extension === 'pptx') return 'ppt'
  return 'stream'
}

/** 将正文中的已上传附件引用替换为飞书原生资源语法。 */
function replaceFeishuAttachmentReferences(
  content: string,
  uploadedImages: ReadonlyMap<string, string>,
  uploadedFiles: ReadonlySet<string>,
  fallbackImages: ReadonlySet<string> = new Set(),
): string {
  return content.replace(
    /(!?)\[([^\]\n]+)\]\((<[^>\n]+>|[^\s)\n]+)(\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g,
    (raw: string, imageMarker: string, text: string, rawHref: string) => {
      const href = rawHref.startsWith('<') && rawHref.endsWith('>') ? rawHref.slice(1, -1) : rawHref
      const imageKey = uploadedImages.get(href)
      if (imageKey) return `![${text}](${imageKey})`
      if (fallbackImages.has(href)) return `[图片：${text}]`
      if (uploadedFiles.has(href)) return text
      return raw
    },
  )
}

export class FeishuChannelAdapter implements ChannelAdapter {
  readonly channel = 'feishu' as const

  private readonly mapper  = new IdentityMapper('feishu')
  private readonly groupMemberSync = new FeishuGroupMemberSync(this.mapper)
  /** 主应用客户端统一承担语音识别，避免每个 Bot 应用重复申请 ASR 权限。 */
  private readonly mainAppClient: Client | null
  /** key 为发送者与会话，普通消息或控制事件会截断对应流。 */
  private readonly streamDeltaStates = new Map<string, FeishuStreamDeltaState>()
  /** 正在后台处理的 onboarding 卡片步骤，避免 ACK 返回前后的重复点击并发推进状态机。 */
  private readonly onboardingCardActionsInFlight = new Set<string>()
  private readonly cardActionsInFlight = new Set<string>()
  readonly botManager = new FeishuWSManager()

  // ── 单例 ──────────────────────────────────────────────────────────────────
  private static _instance: FeishuChannelAdapter | null = null

  private constructor() {
    const appId = process.env.SABIO_FEISHU_APP_ID?.trim()
    const appSecret = process.env.SABIO_FEISHU_APP_SECRET?.trim()
    this.mainAppClient = appId && appSecret ? new Client({ appId, appSecret }) : null
  }

  static getInstance(): FeishuChannelAdapter {
    if (!FeishuChannelAdapter._instance) {
      FeishuChannelAdapter._instance = new FeishuChannelAdapter()
    }
    return FeishuChannelAdapter._instance
  }

  // ── 初始化：加载所有已配置飞书渠道的 agent，建立长连接 ────────────────────

  /**
   * 从 channel_bindings 表加载所有 agent 的飞书配置，批量启动 bot 长连接。
   * 在 sabio server 启动时调用一次。
   */
  async init(): Promise<void> {
    const rows = await listFeishuAgentConnectionBindings()

    for (const row of rows) {
      const appSecret = (row.config as { appSecret?: string })?.appSecret
      if (!appSecret) {
        console.warn(`[FeishuChannelAdapter] agentId=${row.owner_id} 无 appSecret，跳过`)
        continue
      }
      await this.registerBot(row.owner_id, row.external_id, appSecret)
    }

    await this.refreshTemporaryBotEntry()

    console.info(`[FeishuChannelAdapter] 初始化完成，共注册 ${rows.length} 个 bot`)
  }

  /**
   * 注册单个 bot（供运行时动态新增 agent 时调用）。
   *
   * @param agentId   sabio agent userId
   * @param appId     飞书 appId（external_id）
   * @param appSecret 飞书 appSecret（明文）
   */
  async registerBot(agentId: string, appId: string, appSecret: string): Promise<void> {
    // 创建 EventDispatcher，注册入站消息处理器 + 群事件处理器
    // httpClient 由 botManager.register() 内部统一创建并缓存，这里通过 getEntry() 懒取，避免重复构造
    const dispatcher = new EventDispatcher({}).register({
      'im.message.receive_v1': async (data) =>
        this.handleInboundMessage(agentId, (await this.botManager.getEntry(agentId))!.httpClient, data),
      // 飞书交互卡片回调 (Card 2.0 用 card.action.trigger,老版 card.action.v1 已废弃):
      // 翻译成 Sabio 文本消息后回落到 sendMessage 主入口,与 Web 用户手动回复走同一条通道。
      // 领域层不感知卡片协议;这里的翻译规则与 Web 端手输文本完全一致。
      //
      // 关键:handler 必须在 3 秒内返回响应体,响应体作为 ACK payload 通过 WS 回发给飞书。
      // 返回 `{}` 表示 "已收到,不更新卡片";返回 `{ card: {type:'raw', data: <新卡>} }` 会用
      // 新卡替换原卡。普通表单先换为不可交互的处理中卡，再异步更新最终状态。
      // 若超时或不返回,客户端会显示请求错误。
      // 参考: open.feishu.cn/document/uAjLw4CM/.../feishu-cards/handle-card-callbacks
      'card.action.trigger': async (data: Record<string, unknown>) => {
        const onboardingAction = parseFeishuOnboardingCardActionDispatch(agentId, data)
        if (onboardingAction) {
          if (!this.onboardingCardActionsInFlight.has(onboardingAction.actionKey)) {
            this.onboardingCardActionsInFlight.add(onboardingAction.actionKey)
            void (async () => {
              const entry = await this.botManager.getEntry(agentId)
              if (!entry) throw new Error(`Feishu bot is not registered: ${agentId}`)
              await this.handleInboundCardAction(agentId, entry.httpClient, data)
            })().catch(error => {
              console.warn('[FeishuChannelAdapter] onboarding card action background processing failed', {
                agentId,
                sessionId: onboardingAction.sessionId,
                step: onboardingAction.step,
                action: onboardingAction.actionName,
                error,
              })
            }).finally(() => {
              this.onboardingCardActionsInFlight.delete(onboardingAction.actionKey)
            })
          } else {
            console.info('[FeishuChannelAdapter] duplicate onboarding card action ignored', {
              agentId,
              sessionId: onboardingAction.sessionId,
              step: onboardingAction.step,
              action: onboardingAction.actionName,
            })
          }

          return onboardingAction.parsed.ackCard
            ? { card: { type: 'raw', data: onboardingAction.parsed.ackCard } }
            : {}
        }

        return this.dispatchInboundCardAction(agentId, data)
      },
      // 群事件：bot 被拉入群 → 建立/关联 sabio 群
      'im.chat.member.bot.added_v1': async (data) =>
        this.handleBotAddedToChat(agentId, (await this.botManager.getEntry(agentId))!.httpClient, data),
      // 群信息变更（名称等）
      'im.chat.updated_v1': (data) =>
        this.handleChatUpdated(data),
      // 群解散
      'im.chat.disbanded_v1': (data) =>
        this.handleChatDisbanded(data),
      // 成员加入群
      'im.chat.member.user.added_v1': (data) =>
        this.handleChatMemberAdded(data),
      // 成员退出群
      'im.chat.member.user.deleted_v1': (data) =>
        this.handleChatMemberDeleted(data),
      // bot 被移出群
      'im.chat.member.bot.deleted_v1': (data) =>
        this.handleBotRemovedFromChat(agentId, data),
    })

    await this.botManager.register(agentId, appId, appSecret, dispatcher)
  }

  async registerTemporaryBotEntry(appId: string, appSecret: string): Promise<void> {
    // 共享临时 bot 是系统级入口，不对应单个 sabio agentId。
    // 因此入站消息必须走专用 handler，再通过 temporary_agent_groups 还原真实临时成员。
    const dispatcher = new EventDispatcher({}).register({
      'im.message.receive_v1': async (data) => {
        // httpClient 由 FeishuWSManager 中的 temporary entry 统一创建和持有，避免重复构造 Client。
        const entry = this.botManager.getTemporaryEntry()
        if (!entry) return
        await this.handleTemporaryInboundMessage(entry.httpClient, data)
      },
      // 群信息变更（名称等）
      'im.chat.updated_v1': (data) =>
        this.handleChatUpdated(data),
      // 群解散
      'im.chat.disbanded_v1': (data) =>
        this.handleChatDisbanded(data),
      // 成员加入群
      'im.chat.member.user.added_v1': (data) =>
        this.handleChatMemberAdded(data),
      // 成员退出群
      'im.chat.member.user.deleted_v1': (data) =>
        this.handleChatMemberDeleted(data),
      // 共享临时 bot 被移出群：按 temporary_agent_groups 映射移除真实临时成员
      'im.chat.member.bot.deleted_v1': (data) =>
        this.handleTemporaryBotRemovedFromChat(data),
    })
    await this.botManager.registerTemporaryBotEntry(
      appId,
      appSecret,
      dispatcher,
    )
  }

  async refreshTemporaryBotEntry(): Promise<void> {
    // system_configs 中 temporary_agent.feishu 更新后调用。
    // 先销毁旧共享 bot 长连接，再按当前完整配置决定是否重新注册。
    const temporaryAgentFeishu = getServiceContainer().resolve('temporaryAgentFeishu')
    const temporaryAgentFeishuConfig = await temporaryAgentFeishu.getTemporaryAgentFeishuConfig()
    this.botManager.unregisterTemporaryBotEntry()
    if (!temporaryAgentFeishuConfig) return
    await this.registerTemporaryBotEntry(
      temporaryAgentFeishuConfig.appId,
      temporaryAgentFeishuConfig.appSecret,
    )
  }

  // ── ChannelAdapter 接口：出站可用性判断 ───────────────────────────────────

  async isAvailable(req: RouteRequest): Promise<boolean> {
    // ── 1. 发送方（agent）不能是 system ──────────────────────────────────────
    const senderRow = await findActiveFeishuSenderKind(req.fromId)
    if (!senderRow) {
      throw new Error(`[FeishuChannelAdapter] 发送方 userId=${req.fromId} 不存在`)
    }
    if (senderRow.kind === 'system') {
      throw new Error(`[FeishuChannelAdapter] 发送方 userId=${req.fromId} 是 system 账号，禁止发送飞书消息`)
    }

    // ── 2. bot 必须在线 ───────────────────────────────────────────────────────
    if (!await this.botManager.isOnline(req.fromId)) {
      console.info('[FeishuChannelAdapter] isAvailable=false: sender bot offline', {
        msgId: req.msgId,
        fromId: req.fromId,
        toId: req.toId,
        kind: req.kind,
      })
      return false
    }

    // ── 3 & 4. 目标 + mentions ID 映射（复用 resolveIds）────────────────────
    // resolveIds 返回 null 表示映射缺失（不可用），throw 表示配置错误（应报警）
    const resolved = await this.resolveIds(req)
    if (!resolved) {
      console.info('[FeishuChannelAdapter] isAvailable=false: id mapping incomplete', {
        msgId: req.msgId,
        fromId: req.fromId,
        toId: req.toId,
        kind: req.kind,
      })
    }
    return resolved !== null
  }

  // ── ChannelAdapter 接口：出站投递 ─────────────────────────────────────────

  async send(req: ChannelSendRequest): Promise<{
    channelMsgId: string
    replayInboundAfterPersist?: () => Promise<void>
  }> {
    // ── Stream meta 类消息解析 ───────────────────────────────────────────────
    // agno-agent 通过 send_message 传递流式分片，格式：
    //   正文里的增量文本。
    //
    //   ![](sabio://stream/v1?event=content_delta&runId=...)
    // content_delta 展示实际正文；其余控制事件展示可读状态提示。
    // stream meta 作为隐藏链接随飞书消息传递，供入站回流后恢复 WFE 协议。
    const streamStateKey = `${req.fromId}:${req.kind}:${req.toId}`
    const streamMeta = findSabioMeta(req.content, 'stream', 1)
    let streamDeltaState: FeishuStreamDeltaState | null = null
    let streamDeltaInboundContent: string | null = null
    if (streamMeta) {
      const eventType = streamMeta.fields.event ?? ''
      const runId = streamMeta.fields.runId ?? ''
      const delta = stripSabioMeta(req.content)
      const transportMeta = compactFeishuStreamMeta(streamMeta)

      if (eventType === 'content_delta' && runId) {
        streamDeltaInboundContent = appendSabioMeta(delta, transportMeta)
        const previousState = this.streamDeltaStates.get(streamStateKey)
        if (previousState?.runId === runId) {
          streamDeltaState = {
            runId,
            channelMsgId: previousState.channelMsgId,
            content: `${previousState.content}${delta}`,
            imageKeys: new Map(previousState.imageKeys),
            fileReferences: new Set(previousState.fileReferences),
          }
        }
      } else {
        this.streamDeltaStates.delete(streamStateKey)
      }

      const visibleContent = eventType === 'content_delta'
        ? (streamDeltaState?.content ?? delta)
        : buildFeishuStreamEventText(streamMeta)

      // 保留路由字段；超大动态字段仅在飞书传输副本中压缩，随后转换为隐藏链接。
      req = { ...req, content: appendSabioMeta(visibleContent, transportMeta) }
    } else {
      this.streamDeltaStates.delete(streamStateKey)
    }

    const onboardingMeta = findSabioMeta(req.content, 'onboarding', 1)
    const permissionMeta = findSabioMeta(req.content, 'paseo-permission', 1)
    const temporaryTaskNoticeService = getServiceContainer().resolve('temporaryTaskNotice')
    const temporaryTaskNotice = temporaryTaskNoticeService.parseTemporaryTaskNoticeMeta(req.content)
    const permissionRequest = permissionMeta?.fields.event === 'state_changed'
      ? null
      : parsePermissionMeta(permissionMeta?.fields.d)

    // 从 botManager 取已缓存的 httpClient，bot 未注册或离线均拒绝
    const entry = await this.botManager.getEntry(req.fromId)
    if (!entry) {
      throw new Error(`[FeishuChannelAdapter] agentId=${req.fromId} 未注册，无法发送消息`)
    }
    const feishuClient = entry.httpClient

    // 复用 resolveIds 拿到已解析的目标 ID（isAvailable 已校验过，这里不应 null）
    const resolved = await this.resolveIds(req)
    if (!resolved) {
      throw new Error(`[FeishuChannelAdapter] resolveIds 失败，msgId=${req.msgId}`)
    }
    const { receiveId, receiveIdType, mentionMap, hasAtAll } = resolved

    // 轻量任务消息先发送文字说明，再紧随原生群分享卡片；映射不完整时保留普通富文本降级能力。
    if (temporaryTaskNotice && req.kind === 'group') {
      const temporaryAgentFeishu = getServiceContainer().resolve('temporaryAgentFeishu')
      const mappedTemporaryAgentId = await temporaryAgentFeishu.resolveTemporaryAgentForGroup(temporaryTaskNotice.taskGroupId)
      const taskGroupChatId = mappedTemporaryAgentId === temporaryTaskNotice.temporaryAgentId
        ? await this.mapper.groupIdToExternal(temporaryTaskNotice.taskGroupId)
        : null
      if (taskGroupChatId) {
        const renderedNotice = appendFeishuSenderMeta(
          normalizeExternalMarkdownFileLinks(
            this.renderMentions(req.content, mentionMap, hasAtAll),
          ),
          req.fromId,
          req.msgId,
        )
        const noticeResponse = await this.sendFeishuPostMessage(feishuClient, {
          receiveId,
          receiveIdType,
          content: renderedNotice,
          uuid: req.msgId,
        })
        const channelMsgId = noticeResponse.data?.message_id ?? ''
        const syntheticEvent = {
          sender: { sender_id: {}, sender_type: 'app' },
          message: {
            message_id: channelMsgId,
            create_time: String(Date.now()),
            chat_id: receiveId,
            chat_type: 'group',
            message_type: 'post',
            content: JSON.stringify(buildFeishuPostContent(renderedNotice)),
            content_v2: JSON.stringify(buildFeishuPostContent(renderedNotice)),
          },
        } as FeishuInboundEvent
        const syntheticRoute: SyntheticInboundRoute = {
          fromId: req.fromId,
          toId: req.toId,
          kind: req.kind,
        }

        try {
          await this.sendFeishuSharedChatCard(feishuClient, {
            receiveId,
            receiveIdType,
            taskGroupChatId,
            uuid: `${req.msgId}:task-group`,
          })
        } catch (error) {
          // 文字已经成功送达，群卡片失败不能再向上抛出，否则主动路由会降级并重复发送正文。
          console.warn('[FeishuChannelAdapter] temporary task group card send failed; keep delivered notice text', {
            msgId: req.msgId,
            taskGroupId: temporaryTaskNotice.taskGroupId,
            error: error instanceof Error ? error.message : String(error),
          })
        }

        return {
          channelMsgId,
          // 复用标准飞书入站链路完成正文还原、去重和 Sabio WS fanout。
          replayInboundAfterPersist: () => this.handleInboundMessage(
            req.fromId,
            null,
            syntheticEvent,
            syntheticRoute,
          ),
        }
      }
      console.warn('[FeishuChannelAdapter] temporary task notice missing valid task-group mapping; fallback to rich text', {
        msgId: req.msgId,
        taskGroupId: temporaryTaskNotice.taskGroupId,
        temporaryAgentId: temporaryTaskNotice.temporaryAgentId,
      })
    }

    // Paseo permission 状态消息不生成新消息，而是更新原飞书卡片为只读快照。
    if (permissionMeta?.fields.event === 'state_changed' && permissionMeta.fields.requestId) {
      await this.updatePermissionCardState(feishuClient, req, permissionMeta)
      return { channelMsgId: '' }
    }

    // Paseo permission 请求与 onboarding 一样在渠道边界翻译成交互卡片。
    if (permissionRequest) {
      const card = buildPermissionCard(permissionRequest)
      const resp = await this.sendFeishuInteractiveCard(feishuClient, {
        receiveId,
        receiveIdType,
        card: card as unknown as Record<string, unknown>,
        uuid: req.msgId,
      })
      return { channelMsgId: resp.data?.message_id ?? '' }
    }

    // Onboarding 引导消息：领域层产出的是普通 Sabio 消息（正文 + onboarding meta），
    // 飞书渠道在此把它翻译为交互卡片。协议翻译仅在此边界发生。
    if (onboardingMeta) {
      const guide = parseOnboardingMeta(onboardingMeta.fields.d)
      if (guide) {
        const cardText = stripSabioMeta(req.content).trim()
        const card = buildOnboardingCard(cardText, guide)
        const resp = await this.sendFeishuInteractiveCard(feishuClient, {
          receiveId,
          receiveIdType,
          card: card as unknown as Record<string, unknown>,
          uuid: req.msgId,
        })
        return { channelMsgId: resp.data?.message_id ?? '' }
      }
    }

    // 先将 Sabio 附件上传为飞书原生资源；图片转换为 post 内的 image_key，文件稍后独立发送。
    const outboundAttachments = await this.prepareFeishuOutboundAttachments(
      feishuClient,
      req.content,
      req.attachments ?? [],
      streamDeltaState
        ? { imageKeys: streamDeltaState.imageKeys, fileReferences: streamDeltaState.fileReferences }
        : undefined,
    )

    // 将 content 里的 @{sabioId} 替换为飞书 <at> 标签，并追加 sabio sender meta。
    const renderedContent = appendFeishuSenderMeta(
      normalizeExternalMarkdownFileLinks(
        this.renderMentions(outboundAttachments.content, mentionMap, hasAtAll),
      ),
      req.fromId,
      req.msgId,
    )

    let deliveryResult: {
      channelMsgId: string
      replayInboundAfterPersist?: () => Promise<void>
    }
    let standaloneImages = outboundAttachments.standaloneImages
    try {
      if (streamDeltaState) {
        // 原始正文和飞书资源映射分别累计，避免将 image_key 格式正文与后续原始 delta 混合。
        streamDeltaState.imageKeys = outboundAttachments.imageKeys
        streamDeltaState.fileReferences = outboundAttachments.fileReferences
        await this.updateFeishuPostMessage(feishuClient, {
          channelMsgId: streamDeltaState.channelMsgId,
          content: renderedContent,
          msgId: req.msgId,
        })
        this.streamDeltaStates.set(streamStateKey, streamDeltaState)
        if (!streamDeltaInboundContent) {
          throw new Error(`[FeishuChannelAdapter] stream delta 模拟入站内容缺失: msgId=${req.msgId}`)
        }
        const syntheticContent = appendFeishuSenderMeta(streamDeltaInboundContent, req.fromId, req.msgId)
        const syntheticEvent = {
          sender: { sender_id: {}, sender_type: 'app' },
          message: {
            message_id: streamDeltaState.channelMsgId,
            create_time: String(Date.now()),
            chat_id: receiveId,
            chat_type: req.kind === 'group' ? 'group' : 'p2p',
            message_type: 'post',
            content: JSON.stringify(buildFeishuPostContent(syntheticContent)),
            content_v2: JSON.stringify(buildFeishuPostContent(syntheticContent)),
          },
        } as FeishuInboundEvent
        const syntheticRoute: SyntheticInboundRoute = {
          fromId: req.fromId,
          toId: req.toId,
          kind: req.kind,
        }
        deliveryResult = {
          channelMsgId: streamDeltaState.channelMsgId,
          replayInboundAfterPersist: () => this.handleInboundMessage(req.fromId, null, syntheticEvent, syntheticRoute),
        }
      } else {
        const resp = await this.sendFeishuPostMessage(feishuClient, {
          receiveId,
          receiveIdType,
          content: renderedContent,
          uuid: req.msgId,
        })
        const channelMsgId = resp.data?.message_id ?? ''
        if (streamMeta?.fields.event === 'content_delta' && streamMeta.fields.runId && channelMsgId) {
          this.streamDeltaStates.set(streamStateKey, {
            runId: streamMeta.fields.runId,
            channelMsgId,
            content: stripSabioMeta(req.content),
            imageKeys: outboundAttachments.imageKeys,
            fileReferences: outboundAttachments.fileReferences,
          })
        }
        deliveryResult = { channelMsgId }
      }
    } catch (postErr) {
      console.warn(`[FeishuChannelAdapter] 富文本 Markdown 发送失败，兜底 text 发送 msgId=${req.msgId}: ${postErr instanceof Error ? postErr.message : String(postErr)}`)
      if (streamMeta) {
        throw new Error(
          `[FeishuChannelAdapter] stream 消息富文本发送失败，禁止降级为会丢失 meta 的纯文本: ${postErr instanceof Error ? postErr.message : String(postErr)}`
        )
      }
      try {
        const fallbackContent = stripSabioMeta(
          this.renderMentions(outboundAttachments.fallbackContent, mentionMap, hasAtAll),
        )
        if (!fallbackContent) {
          deliveryResult = { channelMsgId: '' }
        } else {
          const resp = await this.sendFeishuTextMessage(feishuClient, {
            receiveId,
            receiveIdType,
            content: fallbackContent,
            uuid: req.msgId,
          })
          deliveryResult = { channelMsgId: resp.data?.message_id ?? '' }
        }
        // text 无法内嵌 image_key，原计划嵌入 post 的图片也改为独立 image 消息发送。
        standaloneImages = outboundAttachments.images
      } catch (textErr) {
        throw new Error(
          `[FeishuChannelAdapter] 飞书发消息失败，富文本和 text 兜底均失败: rich=${postErr instanceof Error ? postErr.message : String(postErr)}; text=${textErr instanceof Error ? textErr.message : String(textErr)}`
        )
      }
    }

    // 正文投递完成后再发送独立文件消息；失败直接上抛，禁止触发正文降级而造成重复消息。
    await this.sendFeishuStandaloneAttachments(feishuClient, {
      receiveId,
      receiveIdType,
      images: standaloneImages,
      files: outboundAttachments.files,
      msgId: req.msgId,
    })
    return deliveryResult
  }

  /**
   * 将当前 Sabio 消息关联的附件上传到飞书。
   * 图片使用 image_key 替换正文 Markdown 引用；文件和 OPUS 语音保留待发送列表，由独立消息投递。
   */
  private async prepareFeishuOutboundAttachments(
    feishuClient: Client,
    content: string,
    attachments: MessageAttachmentView[],
    previousResources?: {
      imageKeys: ReadonlyMap<string, string>
      fileReferences: ReadonlySet<string>
    },
  ): Promise<FeishuOutboundAttachmentResult> {
    const uploadedImages = new Map(previousResources?.imageKeys)
    const imageUploads: FeishuUploadedImage[] = []
    const uploadedImageReferences = new Set(uploadedImages.keys())
    const uploadedFiles: FeishuUploadedFile[] = []
    const uploadedFileReferences = new Set(previousResources?.fileReferences)

    for (const attachment of attachments) {
      const messageAttachment = getServiceContainer().resolve('messageAttachment')
      const file = await messageAttachment.readStoredMessageAttachment(attachment.id)
      if (attachment.kind === 'image') {
        const response = await withTimeout(
          feishuClient.im.v1.image.create({
            data: { image_type: 'message', image: file },
          }),
          30_000,
          `upload image attachmentId=${attachment.id}`,
        )
        if (!response?.image_key) {
          throw new Error(`[FeishuChannelAdapter] 飞书图片上传未返回 image_key: attachmentId=${attachment.id}`)
        }
        uploadedImages.set(attachment.sourceRef, response.image_key)
        uploadedImages.set(attachment.url, response.image_key)
        uploadedImageReferences.add(attachment.sourceRef)
        uploadedImageReferences.add(attachment.url)
        imageUploads.push({ attachment, imageKey: response.image_key })
        continue
      }

      const fileType = resolveFeishuFileType(attachment.name)
      const response = await withTimeout(
        feishuClient.im.v1.file.create({
          data: {
            file_type: fileType,
            file_name: attachment.name,
            file,
          },
        }),
        30_000,
        `upload file attachmentId=${attachment.id}`,
      )
      if (!response?.file_key) {
        throw new Error(`[FeishuChannelAdapter] 飞书文件上传未返回 file_key: attachmentId=${attachment.id}`)
      }
      uploadedFiles.push({
        attachment,
        fileKey: response.file_key,
        messageType: fileType === 'opus' ? 'audio' : 'file',
      })
      uploadedFileReferences.add(attachment.sourceRef)
      uploadedFileReferences.add(attachment.url)
    }

    const replacedContent = replaceFeishuAttachmentReferences(content, uploadedImages, uploadedFileReferences)
    return {
      content: replacedContent,
      fallbackContent: replaceFeishuAttachmentReferences(
        content,
        new Map(),
        uploadedFileReferences,
        uploadedImageReferences,
      ),
      imageKeys: uploadedImages,
      fileReferences: uploadedFileReferences,
      images: imageUploads,
      standaloneImages: imageUploads.filter(uploaded => !replacedContent.includes(`(${uploaded.imageKey})`)),
      files: uploadedFiles,
    }
  }

  /** 无法嵌入正文的图片、普通文件和 OPUS 语音，上传后按飞书原生消息逐个投递。 */
  private async sendFeishuStandaloneAttachments(
    feishuClient: Client,
    params: {
      receiveId: string
      receiveIdType: 'union_id' | 'chat_id'
      images: FeishuUploadedImage[]
      files: FeishuUploadedFile[]
      msgId: string
    },
  ): Promise<void> {
    for (const [index, uploaded] of params.images.entries()) {
      try {
        const response = await withTimeout(
          feishuClient.im.v1.message.create({
            data: {
              receive_id: params.receiveId,
              msg_type: 'image',
              content: JSON.stringify({ image_key: uploaded.imageKey }),
              uuid: `${params.msgId}:image:${index}`,
            },
            params: { receive_id_type: params.receiveIdType },
          }),
          10_000,
          `send image msgId=${params.msgId} attachmentId=${uploaded.attachment.id}`,
        )
        if (response.code !== 0) throw new Error(`${response.msg} (code=${response.code})`)
      } catch (error) {
        console.warn('[FeishuChannelAdapter] 飞书图片消息发送失败，保留已发送正文', {
          msgId: params.msgId,
          attachmentId: uploaded.attachment.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    for (const [index, uploaded] of params.files.entries()) {
      try {
        const response = await withTimeout(
          feishuClient.im.v1.message.create({
            data: {
              receive_id: params.receiveId,
              msg_type: uploaded.messageType,
              content: JSON.stringify({ file_key: uploaded.fileKey }),
              uuid: `${params.msgId}:${uploaded.messageType}:${index}`,
            },
            params: { receive_id_type: params.receiveIdType },
          }),
          10_000,
          `send ${uploaded.messageType} msgId=${params.msgId} attachmentId=${uploaded.attachment.id}`,
        )
        if (response.code !== 0) {
          throw new Error(`${response.msg} (code=${response.code})`)
        }
      } catch (error) {
        // 正文已成功发送，不能再向上抛出触发其它渠道降级，否则用户会收到重复正文。
        console.warn('[FeishuChannelAdapter] 飞书文件或语音消息发送失败，保留已发送正文', {
          msgId: params.msgId,
          attachmentId: uploaded.attachment.id,
          messageType: uploaded.messageType,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  /** 使用飞书编辑消息接口更新已发送的 post 富文本。 */
  private async updateFeishuPostMessage(
    feishuClient: Client,
    params: { channelMsgId: string; content: string; msgId: string },
  ): Promise<void> {
    const requestContent = JSON.stringify({ zh_cn: buildFeishuPostContent(params.content) })
    const response = await withTimeout(
      feishuClient.im.v1.message.update({
        data: { msg_type: 'post', content: requestContent },
        path: { message_id: params.channelMsgId },
      }),
      10_000,
      `update stream msgId=${params.msgId}`,
    )
    if (response.code !== 0) {
      throw new Error(`[FeishuChannelAdapter] stream 消息更新失败: ${response.msg} (code=${response.code})`)
    }
  }

  private async sendFeishuPostMessage(
    feishuClient: Client,
    params: {
      receiveId: string
      receiveIdType: 'union_id' | 'chat_id'
      content: string
      uuid: string
    },
  ): Promise<{ code?: number; msg?: string; data?: { message_id?: string } }> {
    const requestContent = JSON.stringify({
      zh_cn: buildFeishuPostContent(params.content),
    })
    console.info('[FeishuChannelAdapter] 飞书消息发送请求内容', {
      msgId:         params.uuid,
      msgType:       'post',
      receiveIdType: params.receiveIdType,
      content:       requestContent,
    })

    const resp = await withTimeout(
      feishuClient.im.v1.message.create({
        data: {
          receive_id: params.receiveId,
          msg_type:   'post',
          content:    requestContent,
          uuid:       params.uuid,
        },
        params: { receive_id_type: params.receiveIdType },
      }),
      10_000,
      `send rich msgId=${params.uuid}`
    )

    if (resp.code !== 0) {
      throw new Error(`${resp.msg} (code=${resp.code})`)
    }
    return resp
  }

  private async sendFeishuTextMessage(
    feishuClient: Client,
    params: {
      receiveId: string
      receiveIdType: 'union_id' | 'chat_id' | 'open_id'
      content: string
      uuid: string
    },
  ): Promise<{ code?: number; msg?: string; data?: { message_id?: string } }> {
    const requestContent = JSON.stringify({ text: params.content })
    console.info('[FeishuChannelAdapter] 飞书消息发送请求内容', {
      msgId:         params.uuid,
      msgType:       'text',
      receiveIdType: params.receiveIdType,
      content:       requestContent,
    })

    const resp = await withTimeout(
      feishuClient.im.v1.message.create({
        data: {
          receive_id: params.receiveId,
          msg_type:   'text',
          content:    requestContent,
          uuid:       params.uuid,
        },
        params: { receive_id_type: params.receiveIdType },
      }),
      10_000,
      `send text msgId=${params.uuid}`
    )

    if (resp.code !== 0) {
      throw new Error(`${resp.msg} (code=${resp.code})`)
    }
    return resp
  }

  /** 将已绑定的飞书任务小群作为原生群分享卡片发送到当前会话。 */
  private async sendFeishuSharedChatCard(
    feishuClient: Client,
    params: {
      receiveId: string
      receiveIdType: 'union_id' | 'chat_id'
      taskGroupChatId: string
      uuid: string
    },
  ): Promise<{ code?: number; msg?: string; data?: { message_id?: string } }> {
    const response = await withTimeout(
      feishuClient.im.v1.message.create({
        data: {
          receive_id: params.receiveId,
          msg_type: 'share_chat',
          content: JSON.stringify({ chat_id: params.taskGroupChatId }),
          uuid: params.uuid,
        },
        params: { receive_id_type: params.receiveIdType },
      }),
      10_000,
      `send temporary task group card msgId=${params.uuid}`,
    )
    if (response.code !== 0) {
      throw new Error(`${response.msg} (code=${response.code})`)
    }
    return response
  }

  /** 发送由领域卡片 renderer 生成的飞书交互卡片。 */
  private async sendFeishuInteractiveCard(
    feishuClient: Client,
    params: {
      receiveId: string
      receiveIdType: 'union_id' | 'chat_id'
      card: Record<string, unknown>
      uuid: string
    },
  ): Promise<{ code?: number; msg?: string; data?: { message_id?: string } }> {
    const resp = await withTimeout(
      feishuClient.im.v1.message.create({
        data: {
          receive_id: params.receiveId,
          msg_type: 'interactive',
          content: JSON.stringify(params.card),
          uuid: params.uuid,
        },
        params: { receive_id_type: params.receiveIdType },
      }),
      10_000,
      `send interactive card uuid=${params.uuid}`,
    )

    if (resp.code !== 0) {
      throw new Error(`${resp.msg} (code=${resp.code})`)
    }
    return resp
  }

  /**
   * 根据 requestId 查找当前会话之前发送的 permission 卡片，并更新为只读状态。
   * 卡片交互提交成功后异步替换；本方法同时覆盖普通文本回复和多端状态同步。
   */
  private async updatePermissionCardState(
    feishuClient: Client,
    req: RouteRequest,
    stateMeta: SabioMessageMeta,
  ): Promise<void> {
    const requestId = stateMeta.fields.requestId
    const candidates = await listRecentFeishuPermissionCardCandidates(
      req.kind,
      req.fromId,
      req.toId,
      requestId,
    )

    let permission: PaseoPermissionPayload | null = null
    let channelMsgId: string | null = null
    for (const candidate of candidates) {
      const meta = findSabioMeta(candidate.content, 'paseo-permission', 1)
      if (meta?.fields.requestId !== requestId || meta.fields.event === 'state_changed') continue
      permission = parsePermissionMeta(meta.fields.d)
      channelMsgId = candidate.channelMsgId
      if (permission && channelMsgId) break
    }

    if (!permission || !channelMsgId) {
      console.warn('[FeishuChannelAdapter] permission 原卡片未找到，无法更新只读状态', {
        requestId,
        fromId: req.fromId,
        toId: req.toId,
        kind: req.kind,
      })
      return
    }

    let resolution: Record<string, unknown> | undefined
    if (stateMeta.fields.resolution) {
      try {
        resolution = JSON.parse(stateMeta.fields.resolution) as Record<string, unknown>
      } catch {
        console.warn('[FeishuChannelAdapter] permission resolution 不是合法 JSON', { requestId })
      }
    }
    const card = buildReadonlyPermissionCard(permission, stateMeta.fields.state ?? 'resolved', resolution)
    const response = await withTimeout(
      feishuClient.im.v1.message.patch({
        data: { content: JSON.stringify(card) },
        path: { message_id: channelMsgId },
      }),
      10_000,
      `update permission card requestId=${requestId}`,
    )
    if (response.code !== 0) {
      throw new Error(`[FeishuChannelAdapter] permission 卡片更新失败: ${response.msg} (code=${response.code})`)
    }
  }

  private extractOutboundMentionCandidates(content: string): {
    hasAtAll: boolean
    userIds: string[]
  } {
    const mentionIds = extractSabioMentionIds(content)
    const hasAtAll = content.includes('@所有人') || mentionIds.some(id => id.toLowerCase() === 'all')
    const userIds = mentionIds.filter(id => id.toLowerCase() !== 'all')

    return { hasAtAll, userIds }
  }

  // ── 出站 ID 映射（isAvailable 与 send 共用）──────────────────────────────

  /**
   * 将 RouteRequest 里的 sabio ID 批量映射为飞书 external ID。
   *
   * 返回 null  → 有映射缺失，渠道不可用（isAvailable 应返回 false）
   * throw      → 配置错误（system 账号、私聊 @all 等），应报警
   *
   * @returns `{ receiveId, receiveIdType, mentionMap, hasAtAll }` 或 null
   *
   * mentionMap: sabioId → { externalId, name }，供 send() 渲染飞书 <at> 标签
   * hasAtAll:   是否含 @all / @所有人，供 send() 直接输出 <at user_id="all">所有人</at>
   */
  private async resolveIds(req: RouteRequest): Promise<{
    receiveId:     string
    receiveIdType: 'union_id' | 'chat_id'
    mentionMap:    Map<string, { externalId: string; name: string }>
    hasAtAll:      boolean
  } | null> {
    // ── 目标（toId）映射 ──────────────────────────────────────────────────────
    let receiveId:     string
    let receiveIdType: 'union_id' | 'chat_id'

    if (req.kind === 'direct') {
      // 目标 person：不能是 system，且必须有 unionId
      const toRow = await findActiveFeishuRecipientKind(req.toId)
      if (!toRow) {
        throw new Error(`[FeishuChannelAdapter] 目标 userId=${req.toId} 不存在`)
      }
      if (toRow.kind === 'system') {
        throw new Error(`[FeishuChannelAdapter] 目标 userId=${req.toId} 是 system 账号，禁止发送飞书消息`)
      }
      const unionId = await this.mapper.personIdToExternal(req.toId)
      if (!unionId) {
        console.info('[FeishuChannelAdapter] resolveIds missing target person binding', {
          msgId: req.msgId,
          fromId: req.fromId,
          toId: req.toId,
        })
        return null
      }
      receiveId     = unionId
      receiveIdType = 'union_id'
    } else {
      // 目标群：必须有 chatId
      const chatId = await this.mapper.groupIdToExternal(req.toId)
      if (!chatId) {
        console.info('[FeishuChannelAdapter] resolveIds missing target group binding', {
          msgId: req.msgId,
          fromId: req.fromId,
          toId: req.toId,
        })
        return null
      }
      receiveId     = chatId
      receiveIdType = 'chat_id'
    }

    // ── mentions 映射 ─────────────────────────────────────────────────────────
    // mentionMap: sabioId → { externalId, name }，供 send() 渲染 <at> 标签
    const mentionMap = new Map<string, { externalId: string; name: string }>()
    const { hasAtAll, userIds: mentionCandidates } = this.extractOutboundMentionCandidates(req.content)

    if (hasAtAll) {
      // @所有人：查群全量成员，每个都必须有 external_id + channel name
      if (req.kind !== 'group') {
        throw new Error(`[FeishuChannelAdapter] 私聊不支持 @all`)
      }
      const memberIds = (await listFeishuGroupMentionMemberRows(req.toId)).map(m => m.userId)

      if (memberIds.length > 0) {
        // 只查 kind 用于分类校验，name 从 channel_bindings.config 取飞书渠道名
        const memberRows = await listActiveFeishuGroupMentionUserKinds(memberIds)

        const kindMap = new Map(memberRows.map(r => [r.id, r.kind]))

        for (const uid of memberIds) {
          const kind = kindMap.get(uid)
          if (!kind) {
            console.info('[FeishuChannelAdapter] resolveIds @all member missing user row', {
              msgId: req.msgId,
              groupId: req.toId,
              memberId: uid,
            })
            return null
          }
          if (kind === 'system') {
            throw new Error(`[FeishuChannelAdapter] 群成员 userId=${uid} 是 system 账号，@all 校验失败`)
          }
        }

        // 从 channel_bindings 批量查飞书渠道名（config.name）
        const bindingRows = await listFeishuGroupMemberMentionBindings(memberIds)
        const bindingMap = new Map(bindingRows.map(r => [r.owner_id, { externalId: r.external_id, name: (r.config as { name?: string })?.name ?? r.owner_id }]))

        for (const uid of memberIds) {
          let binding = bindingMap.get(uid)
          if (!binding) {
            const entry = await this.botManager.getEntry(uid)
            binding = entry ? { externalId: entry.appId, name: uid } : undefined
          }
          // 无 channel_bindings 记录，且不能映射到共享 bot，映射缺失
          if (!binding) {
            console.info('[FeishuChannelAdapter] resolveIds @all member missing feishu binding', {
              msgId: req.msgId,
              groupId: req.toId,
              memberId: uid,
            })
            return null
          }
          mentionMap.set(uid, { externalId: binding.externalId, name: binding.name })
        }
      }
    }

    // 明确指定的提及人（非 @all）。先和 users 表求交集，避免普通文本 @xxx 误伤渠道路由。
    if (mentionCandidates.length > 0) {
      // 只查 kind 用于分类校验，name 从 channel_bindings.config 取飞书渠道名
      const userRows = await listActiveFeishuExplicitMentionUserKinds(mentionCandidates)

      const specificIds = userRows.map(r => r.id)
      const kindMap = new Map(userRows.map(r => [r.id, r.kind]))

      for (const userId of specificIds) {
        const kind = kindMap.get(userId)
        // 理论上不会发生，保留防御
        if (!kind) {
          console.info('[FeishuChannelAdapter] resolveIds mention user missing user row', {
            msgId: req.msgId,
            mentionUserId: userId,
          })
          return null
        }
        if (kind === 'system') {
          throw new Error(`[FeishuChannelAdapter] 提及的 userId=${userId} 是 system 账号，禁止 @system 成员`)
        }
      }

      if (specificIds.length > 0) {
        // 从 channel_bindings 批量查飞书渠道名（config.name）
        const bindingRows = await listFeishuExplicitMentionBindings(specificIds)
        const bindingMap = new Map(bindingRows.map(r => [r.owner_id, { externalId: r.external_id, name: (r.config as { name?: string })?.name ?? r.owner_id }]))

        for (const uid of specificIds) {
          let binding = bindingMap.get(uid)
          if (!binding) {
            const entry = await this.botManager.getEntry(uid)
            binding = entry ? { externalId: entry.appId, name: uid } : undefined
          }
          // 无 channel_bindings 记录，且不能映射到共享 bot，映射缺失
          if (!binding) {
            console.info('[FeishuChannelAdapter] resolveIds mention user missing feishu binding', {
              msgId: req.msgId,
              mentionUserId: uid,
            })
            return null
          }
          mentionMap.set(uid, { externalId: binding.externalId, name: binding.name })
        }
      }
    }

    return { receiveId, receiveIdType, mentionMap, hasAtAll }
  }

  /**
   * 将 sabio content 里的 @{sabioId} 替换为飞书 <at> 标签。
   *
   * - @all / @所有人 → <at user_id="all">所有人</at>
   * - @{sabioId}    → <at user_id="{externalId}">{name}</at>
   * - 无 mention 时原样返回
   */
  private renderMentions(
    content: string,
    mentionMap: Map<string, { externalId: string; name: string }>,
    hasAtAll: boolean,
  ): string {
    let result = content

    // @all / @所有人 → 飞书 @all 标签
    if (hasAtAll) {
      result = result
        .replace(/@所有人/g, '<at user_id="all">所有人</at>')
      result = replaceSabioMention(result, 'all', '<at user_id="all">所有人</at>', 'gi')
    }

    // @{sabioId} → <at user_id="{externalId}">{name}</at>
    for (const [sabioId, { externalId, name }] of mentionMap) {
      result = replaceSabioMention(result, sabioId, `<at user_id="${externalId}">${name}</at>`)
    }

    return result
  }

  /**
   * 入站消息 mentions 逆映射：飞书 @提及 → sabio @{userId}
   *
   * 飞书 content（文本消息）里 @提及 的格式是 `@_user_1`（key 字段），
   * 对应 mentions 数组里每一项的 key。
   *
   * 逆变换规则：
   * - mentioned_type === 'all' 或无 union_id 且无 open_id → @all
   * - 有 union_id（person）→ 查 channel_bindings → sabio userId → @{sabioId}
   * - mentioned_type === 'bot' → 用 mentions[].id.union_id 反查 sabio agentId → @{sabioId}
   * - 查不到则保留原 key 占位符（容错）
   */
  private async resolveInboundMentions(
    content: string,
    mentions: FeishuInboundMention[],
    options: { triggerable?: boolean } = {},
  ): Promise<string> {
    if (!mentions || mentions.length === 0) return content

    console.debug('[FeishuChannelAdapter] resolveInboundMentions start', {
      content,
      mentions: mentions.map((mention, index) => ({
        index,
        key: mention.key,
        name: mention.name,
        mentionedType: mention.mentioned_type,
        unionId: mention.id.union_id,
        userId: mention.id.user_id,
        openId: mention.id.open_id,
      })),
    })

    // 分组：@all / person / bot
    const personMentions: Array<{ keys: string[]; unionId: string }> = []
    const botMentions:    Array<{ keys: string[]; unionId?: string; name: string }> = []
    const allMentionKeys: string[][] = []

    for (const m of mentions) {
      const keys = this.inboundMentionPatterns(m.key, m.name)
      if (m.mentioned_type === 'all') {
        allMentionKeys.push(keys)
      } else if (m.mentioned_type === 'bot') {
        botMentions.push({ keys, unionId: m.id.union_id, name: m.name })
      } else if (m.id.union_id) {
        personMentions.push({ keys, unionId: m.id.union_id })
      } else if (!m.id.open_id) {
        allMentionKeys.push(keys)
      } else {
        // 保留原 key 占位符，避免把无法识别的单人/机器人 mention 误转成 @all。
      }
    }

    console.debug('[FeishuChannelAdapter] resolveInboundMentions classified', {
      personMentions,
      botMentions,
      allMentionKeys,
    })

    // 批量查 person：unionId → sabio userId
    const personExternalIds = personMentions.map(p => p.unionId)
    const personMap = await this.mapper.batchExternalToPersonId(personExternalIds)

    // 批量查 bot：mentions[].id.union_id 跨接收应用稳定，不能使用事件顶层 app_id。
    // 未配置 unionId 的 bot mention 保持原样，禁止按名称或当前接收 bot 猜测身份。
    const botUnionIds = [...new Set(botMentions.map(b => b.unionId).filter((id): id is string => !!id))]
    const botUnionMap = await this.mapper.batchBotUnionIdToAgentId(botUnionIds)

    console.debug('[FeishuChannelAdapter] resolveInboundMentions batch mappings', {
      personExternalIds,
      personMap: Object.fromEntries(personMap),
      botUnionIdCount: botUnionIds.length,
      resolvedBotAgentIds: [...botUnionMap.values()],
    })

    // 构造 key → sabioId 替换表
    const keyToSabioId = new Map<string, string>()

    for (const { keys, unionId } of personMentions) {
      const sabioId = personMap.get(unionId)
      if (sabioId) {
        for (const key of keys) {
          const previousSabioId = keyToSabioId.get(key)
          if (previousSabioId && previousSabioId !== sabioId) {
            console.debug('[FeishuChannelAdapter] resolveInboundMentions key collision', {
              key,
              previousSabioId,
              nextSabioId: sabioId,
              mentionType: 'person',
              externalId: unionId,
            })
          }
          keyToSabioId.set(key, sabioId)
        }
      }
    }
    for (const { keys, unionId, name } of botMentions) {
      const resolvedId = unionId ? botUnionMap.get(unionId) : undefined
      if (!resolvedId) {
        console.warn('[FeishuChannelAdapter] resolveInboundMentions.unresolvedBotUnionId', {
          keys,
          hasBotUnionId: Boolean(unionId),
          mentionName: name,
        })
        continue
      }

      for (const key of keys) {
        const previousSabioId = keyToSabioId.get(key)
        if (previousSabioId && previousSabioId !== resolvedId) {
          console.debug('[FeishuChannelAdapter] resolveInboundMentions key collision', {
            key,
            previousSabioId,
            nextSabioId: resolvedId,
            mentionType: 'bot',
          })
        }
        keyToSabioId.set(key, resolvedId)
      }
    }

    // 当前消息保留 @ 语义用于触发 Agent；历史上下文只展示映射后的 Sabio 身份。
    const triggerable = options.triggerable ?? true
    let result = content

    for (const keys of allMentionKeys) {
      for (const key of keys) result = result.replace(feishuMentionKeyPattern(key), triggerable ? '@all' : 'all')
    }
    for (const [key, sabioId] of keyToSabioId) {
      result = result.replace(feishuMentionKeyPattern(key), triggerable ? `@${sabioId}` : sabioId)
    }

    console.debug('[FeishuChannelAdapter] resolveInboundMentions completed', {
      content,
      result,
      allMentionKeys,
      keyToSabioId: Object.fromEntries(keyToSabioId),
    })

    return result
  }

  /**
   * 生成飞书 mention 在入站内容里可能出现的占位符。
   *
   * 调用场景：
   * - resolveInboundMentions 将飞书 @ 转回 sabio @ 时。
   *
   * 注意：
   * - text 消息通常使用 mentions[].key，例如 `@_user_1`；
   * - post 富文本 at 元素有时只保留展示名，例如 `@张三`，因此需要同时兼容 name。
   */
  private inboundMentionPatterns(key: string, name?: string): string[] {
    const keys = [key]
    if (name && name !== key) keys.push(name.startsWith('@') ? name : `@${name}`)
    return [...new Set(keys)]
  }

  /**
   * 将飞书入站消息内容归一化为 sabio 内部纯文本。
   *
   * 调用场景：
   * - handleInboundMessage 收到飞书消息事件后，进入 sender 映射和 sendMessage 落库前。
   *
   * 注意：
   * - 出站现在优先发送 msg_type='post' 的富文本 Markdown，因此入站必须同时兼容 text/post；
   * - 返回内容继续保留飞书 mention key，后续统一交给 resolveInboundMentions 逆映射；
   * - sender meta 可能藏在 text 或 post 的 md/text 元素里，必须在归一化阶段提取。
   */
  private normalizeInboundContent(message: FeishuInboundMessage): InboundContentResult | null {
    try {
      // 群分享卡片仅用于引导用户进入任务小群，不应作为聊天正文写回 Sabio。
      if (message.message_type === 'share_chat') return null

      if (message.message_type === 'text') {
        const parsed = JSON.parse(message.content ?? '{}') as FeishuInboundTextContent
        const extracted = extractFeishuSenderMetaFromContent(parsed.text?.trim() ?? '')
        return { content: extracted.content, senderMeta: extracted.meta, resources: [] }
      }

      if (message.message_type === 'image' || message.message_type === 'file' || message.message_type === 'audio') {
        const parsed = JSON.parse(message.content ?? '{}') as FeishuInboundResourceContent
        const resourceKey = message.message_type === 'image' ? parsed.image_key : parsed.file_key
        if (!resourceKey) return null
        const placeholder = buildFeishuInboundResourcePlaceholder(0)
        return {
          content: placeholder,
          senderMeta: null,
          resources: [{
            placeholder,
            sourceMessageId: message.message_id,
            resourceKey,
            resourceType: message.message_type,
            fileName: parsed.file_name,
            durationMs: parsed.duration,
          }],
        }
      }

      if (message.message_type === 'post') {
        const parsed = parseFeishuPostContentPayload(message.content_v2)
          ?? parseFeishuPostContentPayload(message.content)
          ?? { content: [] }
        return this.extractInboundPostContent(parsed, message.message_id, message.mentions)
      }
    } catch {
      console.warn('[FeishuChannelAdapter] message.content 解析失败，丢弃')
      return null
    }

    console.debug(`[FeishuChannelAdapter] 忽略不支持的消息类型: type=${message.message_type}`)
    return null
  }

  /** 将获取消息接口的 mention 结构转换为现有入站解析器使用的事件结构。 */
  private apiMentionsToInbound(mentions: FeishuApiMention[] = []): FeishuInboundMention[] {
    return mentions.map(mention => ({
      key: mention.key,
      id: mention.id_type === 'union_id'
        ? { union_id: mention.id }
        : mention.id_type === 'user_id'
          ? { user_id: mention.id }
          : { open_id: mention.id },
      name: mention.name,
    }))
  }

  /** 将获取消息接口的 item 转成基础内容解析器可消费的消息结构。 */
  private apiItemToInboundMessage(item: FeishuApiMessageItem): FeishuInboundMessage | null {
    if (!item.message_id || !item.msg_type) return null
    return {
      message_id: item.message_id,
      root_id: item.root_id,
      parent_id: item.parent_id,
      create_time: item.create_time ?? '0',
      chat_id: item.chat_id ?? '',
      thread_id: item.thread_id,
      chat_type: 'group',
      message_type: item.msg_type,
      content: item.body?.content ?? '',
      mentions: this.apiMentionsToInbound(item.mentions),
    }
  }

  /** 获取指定飞书消息及其合并转发后代，统一施加超时并校验响应。 */
  private async fetchFeishuMessageItems(feishuClient: Client, messageId: string): Promise<FeishuApiMessageItem[]> {
    const response = await withTimeout(
      feishuClient.im.v1.message.get({
        path: { message_id: messageId },
        params: { user_id_type: 'union_id' },
      }),
      FEISHU_MESSAGE_GET_TIMEOUT_MS,
      `get message ${messageId}`,
    )
    if (response.code && response.code !== 0) {
      throw new Error(`Feishu message.get failed: code=${response.code}, msg=${response.msg ?? ''}`)
    }
    return (response.data?.items ?? []) as FeishuApiMessageItem[]
  }

  /** 重编号资源占位符，避免当前消息、引用消息和多个转发子消息之间发生碰撞。 */
  private rebaseInboundResources(
    normalized: InboundContentResult,
    counter: { value: number },
  ): InboundContentResult {
    let content = normalized.content
    const resources = normalized.resources.map(resource => {
      const placeholder = buildFeishuInboundResourcePlaceholder(counter.value++)
      content = content.replace(resource.placeholder, placeholder)
      return { ...resource, placeholder }
    })
    return { ...normalized, content, resources }
  }

  /** 格式化一条历史消息的发送者、时间和正文。 */
  private formatHistoricalMessage(item: FeishuApiMessageItem, content: string): string {
    const senderName = escapeFeishuContextAttribute(
      (item.sender?.sender_name || item.sender?.id || 'unknown').replace(/[\r\n]+/g, ' '),
    )
    const timestamp = formatFeishuContextTime(item.create_time)
    return `[${timestamp}] ${senderName}:\n${indentFeishuContext(content || '[空消息]')}`
  }

  /** 解析普通历史消息，并保留其附件供后续统一下载。 */
  private async normalizeHistoricalItem(
    item: FeishuApiMessageItem,
    counter: { value: number },
  ): Promise<InboundContentResult> {
    if (item.deleted) {
      return { content: '[消息已撤回]', senderMeta: null, resources: [] }
    }
    const message = this.apiItemToInboundMessage(item)
    if (!message) {
      return { content: '[消息内容不可用]', senderMeta: null, resources: [] }
    }
    const normalized = this.normalizeInboundContent(message)
    if (!normalized) {
      return {
        content: `[暂不支持的消息类型: ${message.message_type}]`,
        senderMeta: null,
        resources: [],
      }
    }
    // 引用和合并转发是历史快照，禁止其中的 teamchat/stream/channel 等内部 Meta
    // 参与外层消息协议识别；正文与附件占位符仍然保留。
    const historical = { ...normalized, content: stripSabioMeta(normalized.content) }
    const rebased = this.rebaseInboundResources(historical, counter)
    return {
      ...rebased,
      content: await this.resolveInboundMentions(rebased.content, message.mentions ?? [], { triggerable: false }),
      senderMeta: null,
    }
  }

  /** 将飞书合并转发的扁平 item 列表按 upper_message_id 重建并格式化。 */
  private async renderMergedForward(
    rootMessageId: string,
    items: FeishuApiMessageItem[],
    counter: { value: number },
  ): Promise<InboundContentResult> {
    const capped = items.slice(0, FEISHU_FORWARD_MAX_ITEMS)
    const truncated = items.length > FEISHU_FORWARD_MAX_ITEMS
    const knownIds = new Set(capped.flatMap(item => item.message_id ? [item.message_id] : []))
    const itemsById = new Map(capped.flatMap(item => item.message_id ? [[item.message_id, item] as const] : []))
    const childrenByParent = new Map<string, FeishuApiMessageItem[]>()

    /** 校验节点的父链最终能回到当前合并转发根，孤儿和环会降级为顶层节点。 */
    const reachesRoot = (item: FeishuApiMessageItem): boolean => {
      const visitedParents = new Set<string>()
      let parentId = item.upper_message_id
      while (parentId) {
        if (parentId === rootMessageId) return true
        if (visitedParents.has(parentId)) return false
        visitedParents.add(parentId)
        parentId = itemsById.get(parentId)?.upper_message_id
      }
      return false
    }

    for (const item of capped) {
      if (!item.message_id || item.message_id === rootMessageId) continue
      const parentId = item.upper_message_id && knownIds.has(item.upper_message_id) && reachesRoot(item)
        ? item.upper_message_id
        : rootMessageId
      const siblings = childrenByParent.get(parentId) ?? []
      siblings.push(item)
      childrenByParent.set(parentId, siblings)
    }
    for (const siblings of childrenByParent.values()) {
      siblings.sort((left, right) => Number(left.create_time ?? 0) - Number(right.create_time ?? 0))
    }

    const resources: FeishuInboundResource[] = []
    const visited = new Set<string>()
    const renderChildren = async (parentId: string, depth: number): Promise<string> => {
      if (depth >= FEISHU_FORWARD_MAX_DEPTH) return '[嵌套层级已省略]'
      const children = childrenByParent.get(parentId) ?? []
      const blocks: string[] = []
      for (const item of children) {
        const itemId = item.message_id
        if (!itemId) continue
        if (visited.has(itemId)) {
          blocks.push('[检测到循环引用，已截断]')
          continue
        }
        visited.add(itemId)

        let normalized: InboundContentResult
        if (item.msg_type === 'merge_forward') {
          const nested = await renderChildren(itemId, depth + 1)
          normalized = {
            content: `<feishu_forwarded_messages>\n${nested}\n</feishu_forwarded_messages>`,
            senderMeta: null,
            resources: [],
          }
        } else {
          normalized = await this.normalizeHistoricalItem(item, counter)
        }
        resources.push(...normalized.resources)
        blocks.push(this.formatHistoricalMessage(item, normalized.content))
      }
      return blocks.join('\n') || '[合并转发中没有可读取的消息]'
    }

    const body = await renderChildren(rootMessageId, 0)
    const suffix = truncated ? '\n[其余消息已省略]' : ''
    return {
      content: `<feishu_forwarded_messages>\n${body}${suffix}\n</feishu_forwarded_messages>`,
      senderMeta: null,
      resources,
    }
  }

  /** 拉取并解析合并转发；失败时返回可投递占位，禁止静默丢弃整个事件。 */
  private async resolveMergedForward(
    feishuClient: Client | null,
    messageId: string,
    counter: { value: number },
  ): Promise<InboundContentResult> {
    if (!feishuClient) {
      return { content: '<feishu_forwarded_messages>[内容读取失败]</feishu_forwarded_messages>', senderMeta: null, resources: [] }
    }
    try {
      const items = await this.fetchFeishuMessageItems(feishuClient, messageId)
      return await this.renderMergedForward(messageId, items, counter)
    } catch (error) {
      console.warn('[FeishuChannelAdapter] 合并转发消息读取失败', {
        messageId,
        error: error instanceof Error ? error.message : String(error),
      })
      return { content: '<feishu_forwarded_messages>[内容读取失败]</feishu_forwarded_messages>', senderMeta: null, resources: [] }
    }
  }

  /** 获取并格式化当前消息直接回复的目标消息。 */
  private async resolveReplyContext(
    feishuClient: Client | null,
    message: FeishuInboundMessage,
    counter: { value: number },
  ): Promise<InboundContentResult | null> {
    if (!message.parent_id) return null
    if (!feishuClient) {
      return { content: '[引用消息读取失败]', senderMeta: null, resources: [] }
    }
    try {
      const items = await this.fetchFeishuMessageItems(feishuClient, message.parent_id)
      const target = items.find(item => item.message_id === message.parent_id) ?? items[0]
      if (!target) throw new Error('Feishu message.get returned no items')
      if (target.chat_id && target.chat_id !== message.chat_id) {
        throw new Error('Referenced message belongs to a different chat')
      }
      const normalized = target.msg_type === 'merge_forward'
        ? await this.renderMergedForward(message.parent_id, items, counter)
        : await this.normalizeHistoricalItem(target, counter)
      return {
        ...normalized,
        content: this.formatHistoricalMessage(target, normalized.content),
      }
    } catch (error) {
      console.warn('[FeishuChannelAdapter] 回复引用消息读取失败', {
        messageId: message.message_id,
        parentId: message.parent_id,
        error: error instanceof Error ? error.message : String(error),
      })
      return { content: '[引用消息读取失败]', senderMeta: null, resources: [] }
    }
  }

  /** 解析当前入站消息，并按需拼接指定回复或合并转发上下文。 */
  private async resolveInboundContent(
    feishuClient: Client | null,
    message: FeishuInboundMessage,
  ): Promise<InboundContentResult | null> {
    const counter = { value: 0 }
    const current = message.message_type === 'merge_forward'
      ? await this.resolveMergedForward(feishuClient, message.message_id, counter)
      : this.normalizeInboundContent(message)
    if (!current) return null
    const rebasedCurrent = message.message_type === 'merge_forward'
      ? current
      : this.rebaseInboundResources(current, counter)
    if (message.message_type !== 'merge_forward' && message.mentions && message.mentions.length > 0) {
      rebasedCurrent.content = await this.resolveInboundMentions(rebasedCurrent.content, message.mentions)
    }
    const reply = await this.resolveReplyContext(feishuClient, message, counter)
    let content = rebasedCurrent.content
    // 当前用户显式发送的附件优先于引用快照中的附件占用数量配额。
    let resources = [...rebasedCurrent.resources, ...(reply?.resources ?? [])]

    if (reply) {
      const rootId = message.root_id ? ` root_id="${escapeFeishuContextAttribute(message.root_id)}"` : ''
      const openingTag = `<feishu_reply_context message_id="${escapeFeishuContextAttribute(message.parent_id!)}"${rootId}>`
      const reservedLength = openingTag.length + '</feishu_reply_context>'.length + content.length + 4
      const replyLimit = Math.max(0, FEISHU_CONTEXT_MAX_CHARS - reservedLength)
      const replyContent = reply.content.length > replyLimit
        ? `${reply.content.slice(0, replyLimit)}\n[引用内容已截断]`
        : reply.content
      content = [
        openingTag,
        replyContent,
        '</feishu_reply_context>',
        '',
        content,
      ].join('\n')
    }

    if (resources.length > FEISHU_CONTEXT_MAX_RESOURCES) {
      for (const resource of resources.slice(FEISHU_CONTEXT_MAX_RESOURCES)) {
        content = content.replace(resource.placeholder, '[附件已省略]')
      }
      resources = resources.slice(0, FEISHU_CONTEXT_MAX_RESOURCES)
    }
    if (content.length > FEISHU_CONTEXT_MAX_CHARS) {
      content = `${content.slice(0, FEISHU_CONTEXT_MAX_CHARS)}\n[上下文已截断]`
      resources = resources.filter(resource => content.includes(resource.placeholder))
    }
    return { content, senderMeta: rebasedCurrent.senderMeta, resources }
  }

  /**
   * 从飞书 post 富文本结构中抽取 Sabio 正文和渠道私有 meta。
   *
   * 调用场景：
   * - normalizeInboundContent 处理 message_type='post' 时。
   *
   * 注意：
   * - 飞书接收事件优先读 content_v2，因为 md 标签只会在 content_v2 中完整保留；
   * - 飞书 post 内容是二维数组，外层表示段落，内层表示文本/链接/at/md 等元素；
   * - md 元素先提取零宽 Markdown meta 链接，再把剩余 text 作为 Sabio 正文；
   * - 同源 HTTPS 包装或历史 sabio:// href 的 a 元素是内部 meta，只解析不进入正文；
   * - at 元素优先保留 name，后续若 message.mentions 有 key，会再替换成 sabio @id。
   */
  private extractInboundPostContent(
    post: FeishuPostContentPayload,
    sourceMessageId: string,
    mentions: FeishuInboundMention[] = [],
  ): InboundContentResult {
    const rows = getFeishuPostRows(post)
    let senderMeta: SabioSenderMeta | null = null
    const preservedMetaTokens: string[] = []
    const resources: FeishuInboundResource[] = []
    // post 的 at 元素不总是包含 mentions[].key；openId 仅用于关联同一事件内的结构元素，
    // 关联后仍由 mentions[].id.union_id 完成可信身份映射。
    const mentionKeyByElementUserId = new Map(
      mentions.flatMap(mention => mention.id.open_id
        ? [[mention.id.open_id, mention.key] as const]
        : []),
    )

    /** 统一消费 md 源文本或历史 a 元素中携带的内部 meta。 */
    const collectMetaUrl = (metaUrl: string): void => {
      const currentSenderMeta = extractFeishuSenderMetaFromUrl(metaUrl)
      if (currentSenderMeta) {
        senderMeta = senderMeta ?? currentSenderMeta
      } else {
        preservedMetaTokens.push(`![](${metaUrl})`)
      }
    }

    const rawText = rows
      .map(row => row.map(el => {
        if (isSabioMetaLink(el)) {
          const metaUrl = extractSabioMetaUrlFromFeishuHref(el.href)
          if (metaUrl) collectMetaUrl(metaUrl)
          return ''
        }
        if (el.tag === 'md') {
          const extractedMarkdown = extractFeishuMetaFromMarkdown(el.text ?? '')
          for (const metaUrl of extractedMarkdown.metaUrls) collectMetaUrl(metaUrl)
          return extractedMarkdown.content
        }
        const resourceType = el.tag === 'img' && el.image_key
          ? 'image'
          : el.tag === 'media' && el.file_key
            ? 'file'
            : null
        const resourceKey = resourceType === 'image' ? el.image_key : resourceType === 'file' ? el.file_key : undefined
        if (resourceType && resourceKey) {
          const placeholder = buildFeishuInboundResourcePlaceholder(resources.length)
          resources.push({
            placeholder,
            sourceMessageId,
            resourceKey,
            resourceType,
            fileName: el.file_name,
          })
          return placeholder
        }
        return this.extractPostElementText(el, mentionKeyByElementUserId)
      }).join(''))
      .join('\n')

    const extracted = extractFeishuSenderMetaFromContent(rawText.trim())
    const preservedMetaContent = preservedMetaTokens.join('\n')
    const streamMeta = findSabioMeta(preservedMetaContent, 'stream', 1)
    const visibleContent = streamMeta && streamMeta.fields.event !== 'content_delta'
      ? ''
      : extracted.content

    return {
      // stream 控制消息在飞书展示可读提示，但回流给 agent/WFE 时只恢复原始协议 meta。
      content:    appendSabioMeta(visibleContent, preservedMetaTokens),
      senderMeta: senderMeta ?? extracted.meta,
      resources,
    }
  }

  /**
   * 将飞书语音转写为文本，供不支持音频输入的下游模型直接消费。
   * 飞书文件识别接口只接受 60 秒以内的单声道 16k PCM。
   */
  private async recognizeInboundAudio(
    resource: FeishuInboundResource,
    opus: Buffer,
  ): Promise<string> {
    if (!this.mainAppClient) {
      throw new Error('SABIO_FEISHU_APP_ID or SABIO_FEISHU_APP_SECRET is not configured')
    }
    if (typeof resource.durationMs === 'number' && resource.durationMs > FEISHU_SPEECH_MAX_DURATION_MS) {
      throw new Error(`Audio duration exceeds ${FEISHU_SPEECH_MAX_DURATION_MS}ms recognition limit`)
    }

    const pcm = await convertFeishuOpusToPcm(opus)
    const response = await withTimeout(
      this.mainAppClient.speech_to_text.v1.speech.fileRecognize({
        data: {
          speech: { speech: pcm.toString('base64') },
          config: {
            file_id: nanoid(16).replace(/-/g, '_'),
            format: 'pcm',
            engine_type: '16k_auto',
          },
        },
      }),
      FEISHU_SPEECH_RECOGNIZE_TIMEOUT_MS,
      'speech_to_text.fileRecognize',
    )
    if (response.code !== 0) {
      throw new Error(`Feishu speech recognition failed: ${response.msg || `code=${response.code}`}`)
    }
    const recognitionText = response.data?.recognition_text?.trim()
    if (!recognitionText) throw new Error('Feishu speech recognition returned empty text')
    return recognitionText
  }

  /**
   * 下载飞书入站消息中的图片或文件，并转存为待绑定的 Sabio 消息附件。
   * 单个资源失败只替换为可读提示，不影响同一条消息里的正文和其他附件继续入站。
   */
  private async materializeInboundAttachments(
    feishuClient: Client | null,
    messageId: string,
    normalized: InboundContentResult,
    context: { uploaderId: string; kind: 'direct' | 'group'; to: string },
  ): Promise<{ content: string; attachmentIds: string[] }> {
    let content = normalized.content
    const attachmentIds: string[] = []

    for (const resource of normalized.resources) {
      const audioDurationLabel = resource.resourceType === 'audio'
        && typeof resource.durationMs === 'number'
        && Number.isFinite(resource.durationMs)
        && resource.durationMs > 0
        ? ` ${Math.ceil(resource.durationMs / 1000)}秒`
        : ''
      const fallbackName = resource.resourceType === 'image'
        ? `feishu-image-${resource.resourceKey}`
        : resource.resourceType === 'audio'
          ? `feishu-audio-${resource.resourceKey}.opus`
          : resource.fileName || `feishu-file-${resource.resourceKey}`
      try {
        if (!feishuClient) throw new Error('Feishu client is unavailable for synthetic inbound message')
        const response = await feishuClient.im.v1.messageResource.get({
          path: { message_id: resource.sourceMessageId, file_key: resource.resourceKey },
          // 飞书 message resource API 将文件、音频和视频统一归类为 file。
          params: { type: resource.resourceType === 'image' ? 'image' : 'file' },
        })
        const chunks: Buffer[] = []
        let size = 0
        const stream = response.getReadableStream()
        for await (const chunk of stream) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
          size += buffer.length
          if (size > MAX_MESSAGE_ATTACHMENT_BYTES) {
            stream.destroy()
            throw new Error(`Attachment exceeds ${MAX_MESSAGE_ATTACHMENT_BYTES} byte limit`)
          }
          chunks.push(buffer)
        }

        const fileContent = Buffer.concat(chunks, size)
        let audioRecognitionText: string | null = null
        if (resource.resourceType === 'audio') {
          try {
            audioRecognitionText = await this.recognizeInboundAudio(resource, fileContent)
          } catch (error) {
            // 转写能力依赖应用权限、付费版本和 ffmpeg；失败时保留原语音附件继续入站。
            console.warn('[FeishuChannelAdapter] 飞书入站语音转写失败，回退为语音附件', {
              messageId,
              sourceMessageId: resource.sourceMessageId,
              resourceKey: resource.resourceKey,
              error: error instanceof Error ? error.message : String(error),
            })
          }
        }

        if (audioRecognitionText) {
          // 转写成功后按普通文本继续入站，不保存或绑定原始语音附件。
          content = content.replace(resource.placeholder, audioRecognitionText)
          continue
        }

        const mimeType = getFeishuResponseHeader(response.headers, 'content-type')?.split(';', 1)[0]?.trim()
          || 'application/octet-stream'
        const messageAttachment = getServiceContainer().resolve('messageAttachment')
        const attachment = await messageAttachment.storeInboundMessageAttachment({
          channel: 'feishu',
          channelMessageId: resource.sourceMessageId,
          resourceKey: `${resource.resourceType}:${resource.resourceKey}`,
          uploaderId: context.uploaderId,
          kind: context.kind,
          to: context.to,
          fileName: fallbackName,
          fileKind: resource.resourceType === 'image' ? 'image' : 'file',
          mimeType,
          content: fileContent,
        })
        attachmentIds.push(attachment.id)
        const label = escapeMarkdownLinkLabel(attachment.name)
        const markdown = resource.resourceType === 'image'
          ? `![${label}](${attachment.url})`
          : resource.resourceType === 'audio'
            ? `[🎤 语音${audioDurationLabel}](${attachment.url})`
            : `[📎 ${label}](${attachment.url})`
        content = content.replace(resource.placeholder, markdown)
      } catch (error) {
        console.warn('[FeishuChannelAdapter] 飞书入站附件下载或转存失败', {
          messageId,
          sourceMessageId: resource.sourceMessageId,
          resourceKey: resource.resourceKey,
          resourceType: resource.resourceType,
          error: error instanceof Error ? error.message : String(error),
        })
        const label = escapeMarkdownLinkLabel(fallbackName)
        const fallback = resource.resourceType === 'image'
          ? `[飞书图片附件下载失败：${label}]`
          : resource.resourceType === 'audio'
            ? '[🎤 飞书语音下载失败]'
            : `[📎 ${label}（下载失败）]`
        content = content.replace(resource.placeholder, fallback)
      }
    }

    return { content, attachmentIds }
  }

  /**
   * 从单个飞书 post 元素中抽取文本。
   *
   * 调用场景：
   * - extractPostPlainText 遍历富文本元素时。
   *
   * 注意：
   * - 对未知 tag 采取宽容策略，优先读 text/name/href，避免新元素导致整条消息丢失；
   * - image 等无文本元素会返回空字符串。
   */
  private extractPostElementText(
    el: FeishuPostElement,
    mentionKeyByElementUserId: ReadonlyMap<string, string> = new Map(),
  ): string {
    switch (el.tag) {
      case 'text':
      case 'md':
        return el.text ?? ''
      case 'a':
        if (isSabioMetaLink(el)) return ''
        return el.text ?? el.href ?? ''
      case 'at':
        if (el.user_id) {
          const mentionKey = mentionKeyByElementUserId.get(el.user_id)
          if (mentionKey) return mentionKey.startsWith('@') ? mentionKey : `@${mentionKey}`
        }
        return el.name || el.user_name ? `@${el.name ?? el.user_name}` : (el.text ?? '')
      default:
        return el.text ?? el.name ?? el.href ?? ''
    }
  }

  // ── 入站消息处理 ──────────────────────────────────────────────────────────

  private dispatchInboundCardAction(agentId: string, data: Record<string, unknown>) {
    const action = data.action as Record<string, unknown> | undefined
    if (!action || !parseFeishuCardAction(action)) return {}

    const context = data.context as Record<string, unknown> | undefined
    const messageId = context?.open_message_id ?? data.open_message_id
    const operator = data.operator as Record<string, unknown> | undefined
    const openId = operator?.open_id
    if (typeof messageId !== 'string' || !messageId || typeof openId !== 'string' || !openId) {
      return { toast: { type: 'error', content: '无法识别表单或操作用户，请重新打开后提交' } }
    }

    const value = action.value as Record<string, unknown> | undefined
    const requestId = typeof value?.requestId === 'string' ? value.requestId : messageId
    const startedAt = Date.now()
    const logContext = { agentId, messageId, requestId }
    let feishuClient: Client | null = null

    return dispatchFeishuCardActionInBackground({
      actionKey: JSON.stringify([agentId, messageId, requestId]),
      inFlight: this.cardActionsInFlight,
      process: async () => {
        console.info('[FeishuChannelAdapter] card action started', logContext)
        const entry = await this.botManager.getEntry(agentId)
        if (!entry) throw new Error(`Feishu bot is not registered: ${agentId}`)
        feishuClient = entry.httpClient
        return this.handleInboundCardAction(agentId, feishuClient, data)
      },
      updateCard: async card => {
        const response = await withTimeout(
          feishuClient!.im.v1.message.patch({
            path: { message_id: messageId },
            data: { content: JSON.stringify(card) },
          }),
          10_000,
          'update submitted interaction card',
        )
        if (response.code !== 0) {
          throw new Error(`Feishu card update failed: ${response.msg} (code=${response.code})`)
        }
        console.info('[FeishuChannelAdapter] card action status updated', {
          ...logContext,
          elapsedMs: Date.now() - startedAt,
        })
      },
      notifyFailure: async accepted => {
        const entry = await this.botManager.getEntry(agentId)
        if (!entry) throw new Error(`Feishu bot is not registered: ${agentId}`)
        await this.sendFeishuTextMessage(entry.httpClient, {
          receiveId: openId,
          receiveIdType: 'open_id',
          content: accepted
            ? '表单提交已接收，但卡片状态更新失败，请勿重复提交。'
            : '表单提交处理失败或结果未确认，请检查会话中的处理结果后再重试。',
          uuid: `card_err_${nanoid(16)}`,
        })
      },
      logFailure: (stage, error) => {
        console.warn('[FeishuChannelAdapter] card action background processing failed', {
          ...logContext,
          stage,
          elapsedMs: Date.now() - startedAt,
          error: error instanceof Error
            ? { name: error.name, message: error.message, stack: error.stack }
            : { name: 'UnknownError' },
        })
      },
    })
  }

  /**
   * 处理飞书交互卡片回调 (card.action.trigger,Card 2.0 事件)。
   *
   * 卡片操作在协议边界翻译为等价的 Sabio 文本回复，复用 sendMessage 的入站分支
   * 完成落库、WS 推送以及 Onboarding/Paseo permission 的领域处理。
   * 领域层不感知飞书协议;这里的翻译规则与 Web 端手输文本完全一致。
   *
   * v2 raw event 关键字段:
   *   - context.open_message_id / open_chat_id — 卡片所属消息与会话
   *   - operator.open_id — 操作用户
   *   - action.value — 按钮 behavior 的 value (包含 step/action/session_id 元数据)
   *   - action.form_value — form_submit 时同 form 内所有控件的 { name: value }
   *   - action.option — 非 form 内的 select 变更事件才有
   *   - token — 用于去重和延时更新;每次点击唯一
   */
  private async handleInboundCardAction(
    agentId: string,
    feishuClient: Client,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const actionValue = data.action as Record<string, unknown> | undefined
    const operator = data.operator as Record<string, unknown> | undefined
    const operatorOpenId = operator?.open_id as string | undefined
    const operatorUnionId = operator?.union_id as string | undefined
    if (!actionValue || !operatorOpenId) return null

    // 按显式协议字段选择唯一解析器，禁止解析失败后跨协议降级。
    const value = actionValue.value as Record<string, unknown> | undefined
    const protocol = typeof value?.protocol === 'string' ? value.protocol : undefined
    const parsed = parseFeishuCardAction(actionValue)
    if (!parsed) return null

    // 身份解析优先 union_id (IdentityMapper 里存的键与 handleInboundMessage 一致),
    // open_id 兜底 (老用户或临时事件里可能只有 open_id)。两者都查不到才丢弃。
    let sabioFromId: string | null = null
    if (operatorUnionId) {
      sabioFromId = await this.mapper.externalToPersonId(operatorUnionId)
    }
    if (!sabioFromId) {
      sabioFromId = await this.mapper.externalToPersonId(operatorOpenId)
    }
    if (!sabioFromId) {
      throw new Error('Feishu card action operator has no Sabio identity mapping')
    }

    const route = await this.resolveCardActionRoute(agentId, data)
    if (!route) throw new Error('Feishu card action message route was not found')

    // channelMsgId 用于外部渠道的入站去重:飞书对同一次卡片点击会分配唯一 token;
    // 组合 open_id + step + action + token 即可稳定去重同一次操作的重复回调。
    const token = (data.token as string | undefined)
      ?? `${operatorOpenId}:${Date.now()}`
    const interactionId = protocol === FEISHU_PERMISSION_CARD_PROTOCOL
      ? (typeof value?.requestId === 'string' && value.requestId ? value.requestId : 'unknown')
      : (typeof value?.step === 'string' && value.step ? value.step : 'unknown')
    const actionName = typeof value?.action === 'string' && value.action ? value.action : 'unknown'
    const channelMsgId = `card:${interactionId}:${actionName}:${token}`

    const messageService = getServiceContainer().resolve('messageService')
    const result = await messageService.sendMessage({
      fromId:         sabioFromId,
      kind:           route.kind,
      to:             route.to,
      content:        parsed.replyText,
      inboundChannel: 'feishu',
      channelMsgId,
    })

    if (!result.ok) {
      console.warn(`[FeishuChannelAdapter] card action sendMessage 失败: ${result.message}, channelMsgId=${channelMsgId}`)
      await this.replyInboundSendError(feishuClient, sabioFromId, result, operatorUnionId)
      return null
    }

    // 只有 sendMessage 成功入站后才用只读快照替换原卡,失败时保持原卡以便用户可重试。
    return parsed.ackCard as unknown as Record<string, unknown> | null
  }

  /**
   * 根据卡片所属飞书消息解析 Sabio 回复路由。
   * 优先使用原消息记录区分私聊/群聊，缺失时再通过 open_chat_id 的群绑定兜底。
   */
  private async resolveCardActionRoute(
    agentId: string,
    data: Record<string, unknown>,
  ): Promise<{ kind: 'direct' | 'group'; to: string } | null> {
    const context = data.context as Record<string, unknown> | undefined
    const openMessageId = typeof context?.open_message_id === 'string'
      ? context.open_message_id
      : typeof data.open_message_id === 'string' ? data.open_message_id : undefined
    const openChatId = typeof context?.open_chat_id === 'string'
      ? context.open_chat_id
      : typeof data.open_chat_id === 'string' ? data.open_chat_id : undefined

    if (openMessageId) {
      const originalMessage = await findFeishuMessageRoute(openMessageId, agentId)
      if (originalMessage) {
        return originalMessage.kind === 'group'
          ? { kind: 'group', to: originalMessage.toId }
          : { kind: 'direct', to: agentId }
      }
    }

    if (openChatId) {
      const groupId = await this.mapper.externalToGroupId(openChatId)
      if (groupId) return { kind: 'group', to: groupId }
    }

    // Card 2.0 正常回调应携带 open_message_id；存在该字段却无法关联时不能误投到私聊。
    if (openMessageId) {
      console.warn('[FeishuChannelAdapter] card action 无法关联原消息或群聊绑定，丢弃回调', {
        agentId,
        openMessageId,
        openChatId: openChatId ?? null,
      })
      return null
    }

    // 兼容不携带消息上下文的旧版私聊 onboarding 卡片回调。
    return { kind: 'direct', to: agentId }
  }

  /**
   * 处理飞书消息事件。
   * 由 EventDispatcher 在飞书 SDK 回调时触发，对应 im.message.receive_v1。
   *
   * @param agentId 接收事件的飞书 bot 对应的 Sabio agent ID。
   * @param feishuClient 接收事件的飞书 bot HTTP 客户端，用于发送错误提示和表情回复；
   * 模拟入站没有对应的接收 bot，必须传 null。
   * @param data 飞书 im.message.receive_v1 原始事件数据。
   * @param syntheticRoute 编辑流式消息后模拟入站时使用的可信 Sabio 路由。传入后直接采用其中的
   * fromId、toId 和 kind，跳过依赖飞书事件接收方的回环过滤与路由推导，并禁止发送表情回复；
   * 普通飞书回调不得传入该参数。
   */
  private async handleInboundMessage(
    agentId: string,
    feishuClient: Client | null,
    data: FeishuInboundEvent,
    syntheticRoute?: SyntheticInboundRoute,
  ): Promise<void> {
    const { sender, message } = data
    console.debug('[FeishuChannelAdapter] 收到飞书消息事件:', JSON.stringify(data))

    // ── 1. 归一化当前消息，并按需展开回复或合并转发上下文 ──
    const normalized = await this.resolveInboundContent(feishuClient, message)
    if (!normalized) {
      return
    }

    // ── 2. 提取字段 ──
    const feishuMsgId = message.message_id
    const chatId      = message.chat_id
    const chatType    = message.chat_type   // 'p2p' | 'group'
    const unionId     = sender.sender_id?.union_id

    let { content, senderMeta } = normalized
    if (!content && normalized.resources.length === 0) return

    const msgKind = syntheticRoute?.kind ?? (chatType === 'p2p' ? 'direct' : 'group')
    const sabioToId = syntheticRoute?.toId ?? (msgKind === 'direct' ? agentId : await this.mapper.externalToGroupId(chatId))
    if (!sabioToId) return

    let sabioFromId = syntheticRoute?.fromId
      ?? await this.resolveInboundSenderId(unionId, senderMeta)

    if (!sabioFromId && unionId && sender.sender_type === 'user') {
      sabioFromId = await registerFeishuMember(unionId, sender.tenant_key)
    }

    if (!sabioFromId) {
      if (unionId && feishuClient) {
        await this.replyExternalUserError(feishuClient, unionId).catch(err => {
          console.warn('[FeishuChannelAdapter] 回复外部用户错误提示失败', err)
        })
      }
      return
    }

    // ── 4. 回环过滤：发送方是本 bot 自身，丢弃（bot 主动发出的消息飞书会回推事件）──
    if (!syntheticRoute && sabioFromId === agentId) {
      return
    }

    if (!syntheticRoute && msgKind === 'group') {
      const group = getServiceContainer().resolve('group')
      if (!await group.isGroupMember(sabioToId, sabioFromId)) {
        await group.addGroupMembers(sabioToId, [sabioFromId], undefined, undefined, {
          channel: 'feishu',
          externalId: chatId,
        })
      }
    }

    const materialized = await this.materializeInboundAttachments(feishuClient, feishuMsgId, { ...normalized, content }, {
      uploaderId: sabioFromId,
      kind: msgKind,
      to: sabioToId,
    })
    content = materialized.content

    // ── 5. 复用 sendMessage：落库 + 摘要触发 + WS 推送（inboundChannel 旁路）──
    // sendMessage 内部通过 inboundChannel + channelMsgId 识别入站场景，
    // 跳过渠道路由和权限校验，并通过 channel_event_key 唯一约束原子去重。
    const messageService = getServiceContainer().resolve('messageService')
    const result = await messageService.sendMessage({
      fromId:         sabioFromId,
      kind:           msgKind,
      to:             sabioToId,
      content,
      attachmentIds:  materialized.attachmentIds,
      inboundChannel: 'feishu',
      channelMsgId:   feishuMsgId,
      inboundMessageId: senderMeta?.msgId,
    })

    if (!result.ok) {
      console.warn(`[FeishuChannelAdapter] sendMessage 入站失败: ${result.message}, channel_msg_id=${feishuMsgId}`)
      await this.replyInboundSendError(feishuClient, sabioFromId, result, unionId)
      return
    }

    const shouldReplyGetReaction = !syntheticRoute && (chatType === 'p2p'
      || await this.isAgentMentioned(agentId, message.mentions)
    )
    if (shouldReplyGetReaction && feishuClient) {
      this.replyGetReaction(feishuClient, feishuMsgId, agentId)
    }
  }

  private async handleTemporaryInboundMessage(
    feishuClient: Client,
    data: FeishuInboundEvent,
  ): Promise<void> {
    const { sender, message } = data
    console.debug('[FeishuChannelAdapter] 收到临时成员共享飞书 bot 消息事件:', JSON.stringify(data))

    // 共享临时 bot 的入站消息只支持群聊。
    // 私聊无法知道应该路由给哪个任务小群/临时成员，因此直接丢弃。
    const normalized = await this.resolveInboundContent(feishuClient, message)
    if (!normalized) return

    const feishuMsgId = message.message_id
    const chatId      = message.chat_id
    const chatType    = message.chat_type
    const unionId     = sender.sender_id?.union_id

    if (chatType === 'p2p') {
      console.warn('[FeishuChannelAdapter] temporary agent Feishu bot received p2p message; cannot resolve task group')
      return
    }

    let { content, senderMeta } = normalized
    if (!content && normalized.resources.length === 0) return

    // 飞书 chatId 必须先映射到 Sabio groupId，再通过 temporary_agent_groups
    // 确认该群对应的真实临时 agent。
    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) {
      console.debug(`[FeishuChannelAdapter] temporary bot chatId=${chatId} 无对应 sabio group，丢弃`)
      return
    }

    const temporaryAgentFeishu = getServiceContainer().resolve('temporaryAgentFeishu')
    const temporaryAgentId = await temporaryAgentFeishu.resolveTemporaryAgentForGroup(sabioGroupId)
    if (!temporaryAgentId) {
      console.warn('[FeishuChannelAdapter] temporary agent Feishu group has no temporary_agent_groups mapping', {
        chatId,
        sabioGroupId,
      })
      return
    }

    const sabioFromId = await this.resolveInboundSenderId(unionId, senderMeta)
    if (!sabioFromId) {
      console.debug(`[FeishuChannelAdapter] temporary bot sender 无 sabio 映射，unionId=${unionId ?? ''}，丢弃`)
      return
    }
    // 回环过滤：真实临时成员通过共享 bot 发出的消息，飞书回推后不再落回 Sabio。
    if (sabioFromId === temporaryAgentId) return

    const materialized = await this.materializeInboundAttachments(feishuClient, feishuMsgId, { ...normalized, content }, {
      uploaderId: sabioFromId,
      kind: 'group',
      to: sabioGroupId,
    })
    content = materialized.content

    // 临时 bot 入站统一落到该任务小群，不支持 direct。
    const messageService = getServiceContainer().resolve('messageService')
    const result = await messageService.sendMessage({
      fromId:         sabioFromId,
      kind:           'group',
      to:             sabioGroupId,
      content,
      attachmentIds:  materialized.attachmentIds,
      inboundChannel: 'feishu',
      channelMsgId:   feishuMsgId,
    })

    if (!result.ok) {
      console.warn(`[FeishuChannelAdapter] temporary bot sendMessage 入站失败: ${result.message}, channel_msg_id=${feishuMsgId}`)
      await this.replyInboundSendError(feishuClient, sabioFromId, result, unionId)
      return
    }

    this.replyGetReaction(feishuClient, feishuMsgId, temporaryAgentId)
  }

  /**
   * 判断群消息是否明确 mention 当前 agent 对应的飞书 bot。
   * 仅使用已验证的 bot unionId 精确匹配，避免同名 bot 或普通用户导致误回复。
   */
  private async isAgentMentioned(
    agentId: string,
    mentions: FeishuInboundMention[] | undefined,
  ): Promise<boolean> {
    const botUnionIds = [...new Set(
      (mentions ?? [])
        .filter(mention => mention.mentioned_type === 'bot')
        .map(mention => mention.id.union_id)
        .filter((unionId): unionId is string => Boolean(unionId)),
    )]
    if (botUnionIds.length === 0) return false

    try {
      const mentionedAgents = await this.mapper.batchBotUnionIdToAgentId(botUnionIds)
      return [...mentionedAgents.values()].includes(agentId)
    } catch (err) {
      console.warn(`[FeishuChannelAdapter] agentId=${agentId} 检查群聊 mention 失败:`, err)
      return false
    }
  }

  /**
   * 在成功进入 Sabio 的飞书消息上添加“get”表情。
   * 表情回复异步执行，避免飞书 API 波动阻塞消息事件的 ACK 与后续处理。
   */
  private replyGetReaction(feishuClient: Client, messageId: string, agentId: string): void {
    void withTimeout(
      feishuClient.im.v1.messageReaction.create({
        data: {
          reaction_type: {
            emoji_type: FEISHU_GET_REACTION_EMOJI_TYPE,
          },
        },
        path: {
          message_id: messageId,
        },
      }),
      10_000,
      `reply get reaction messageId=${messageId}`,
    ).then(resp => {
      if (resp.code !== 0) {
        throw new Error(`${resp.msg} (code=${resp.code})`)
      }
      console.info(`[FeishuChannelAdapter] agentId=${agentId} 已回复 get 表情，messageId=${messageId}`)
    }).catch(err => {
      console.warn(`[FeishuChannelAdapter] agentId=${agentId} 回复 get 表情失败，messageId=${messageId}:`, err)
    })
  }

  private async resolveInboundSenderId(
    unionId: string | undefined,
    senderMeta: SabioSenderMeta | null,
  ): Promise<string | null> {
    if (senderMeta) {
      if (await this.botManager.getEntry(senderMeta.senderId)) {
        return senderMeta.senderId
      }
      console.warn(`[FeishuChannelAdapter] sender meta 指向未注册 bot senderId=${senderMeta.senderId}，忽略 meta`)
    }

    if (unionId) {
      return this.mapper.externalToPersonId(unionId)
    }

    console.warn('[FeishuChannelAdapter] sender 无 sabio sender meta 且无 union_id，丢弃')
    return null
  }

  /** 向未注册的外部飞书用户回复错误提示。 */
  private async replyExternalUserError(feishuClient: Client, unionId: string): Promise<void> {
    await this.sendFeishuTextMessage(feishuClient, {
      receiveId:     unionId,
      receiveIdType: 'union_id',
      content:       '您的飞书账号尚未绑定 Sabio，请先完成账号绑定。',
      uuid:          `ext_err_${nanoid(16)}`,
    })
    console.info(`[FeishuChannelAdapter] 已向外部用户回复错误提示，unionId=${unionId}`)
  }

  /** 将 Sabio 入站发送错误通过当前飞书 bot 私聊回复给原发送者。 */
  private async replyInboundSendError(
    feishuClient: Client | null,
    fromId: string,
    result: Extract<SendMessageResult, { ok: false }>,
    senderUnionId?: string,
  ): Promise<void> {
    if (!feishuClient) return

    try {
      // 入站事件的 union_id 同时适用于 person 和 agent；旧事件缺失时仅能回退 person 绑定。
      const unionId = senderUnionId ?? await this.mapper.personIdToExternal(fromId)
      if (!unionId) {
        console.warn('[FeishuChannelAdapter] 无法回复 sendMessage 入站错误：发送者无飞书 union_id', {
          fromId,
          error: result.error,
        })
        return
      }

      await this.sendFeishuTextMessage(feishuClient, {
        receiveId:     unionId,
        receiveIdType: 'union_id',
        content:       `消息发送失败：${result.message}（${result.error}）`,
        uuid:          `inbound_err_${nanoid(16)}`,
      })
      console.info('[FeishuChannelAdapter] 已回复 sendMessage 入站错误', { fromId, error: result.error })
    } catch (err) {
      // 错误提示发送失败不能覆盖原始入站失败，记录日志后结束当前链路。
      console.warn('[FeishuChannelAdapter] 回复 sendMessage 入站错误失败', {
        fromId,
        error: result.error,
        cause: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // ── 群事件处理（被动：飞书 → sabio 同步）─────────────────────────────────

  /**
   * bot 被拉入飞书群 → 创建对应 sabio 群 + 写入 channel_bindings
   * 同步时拉取飞书群成员中已在 sabio 注册的 person，并补齐已在群内的我方 bot
   */
  private async handleBotAddedToChat(
    agentId: string,
    feishuClient: Client,
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.member.bot.added_v1']>>[0],
  ): Promise<void> {
    const chatId   = data.chat_id ?? ''
    const chatName = data.name ?? chatId
    if (!chatId) return

    // 拉取飞书群成员列表，筛选已在 sabio 注册的 person，并补齐已在群内的我方 bot
    const sabioMemberIds = await this.fetchFeishuChatMembers(feishuClient, chatId)
    // 加入 agentId 本身（bot 也是成员）
    const allMemberIds = [...new Set([agentId, ...sabioMemberIds])]

    // 已经有 sabio 群绑定时，不建新群，只补齐本地缺失成员
    const existing = await this.mapper.externalToGroupId(chatId)
    if (existing) {
      const group = getServiceContainer().resolve('group')
      const existingMembers = new Set((await group.getGroupMembers(existing)).map(m => m.id))
      const missingMemberIds = allMemberIds.filter(id => !existingMembers.has(id))
      if (missingMemberIds.length > 0) {
        await group.addGroupMembers(existing, missingMemberIds, chatName, undefined, {
          channel: 'feishu',
          externalId: chatId,
        })
      }
      console.debug(`[FeishuChannelAdapter] chatId=${chatId} 已绑定 sabio group=${existing}，已同步成员`)
      return
    }

    // 创建 sabio 群
    const group = getServiceContainer().resolve('group')
    const { groupId } = await group.createGroup({
      name:      chatName,
      createdBy: agentId,
      memberIds: allMemberIds,
      inboundEvent: {
        channel: 'feishu',
        externalId: chatId,
      },
    })
    if (!groupId) return

    console.info(`[FeishuChannelAdapter] 飞书群 chatId=${chatId} → sabio groupId=${groupId} 建群完成`)
  }

  /**
   * 飞书群信息变更（名称等）→ 同步更新 sabio 关联群
   */
  private async handleChatUpdated(
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.updated_v1']>>[0],
  ): Promise<void> {
    const chatId = data.chat_id ?? ''
    if (!chatId || !data.after_change?.name) return

    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) return

    const group = getServiceContainer().resolve('group')
    await group.updateGroupName(sabioGroupId, data.after_change.name, undefined, {
      channel: 'feishu',
      externalId: chatId,
    })
    // 同步更新 channel_bindings.config
    await updateFeishuGroupBindingName(sabioGroupId, data.after_change.name)
    console.info(`[FeishuChannelAdapter] chatId=${chatId} 群名更新为 ${data.after_change.name}`)
  }

  /**
   * 飞书群解散 → 软删除 sabio 关联群
   */
  private async handleChatDisbanded(
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.disbanded_v1']>>[0],
  ): Promise<void> {
    const chatId = data.chat_id ?? ''
    if (!chatId) return
    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) return

    const group = getServiceContainer().resolve('group')
    await group.softDeleteGroups([sabioGroupId], undefined, {
      channel: 'feishu',
      externalId: chatId,
    })
    await this.deleteGroupBinding(sabioGroupId, chatId)
    console.info(`[FeishuChannelAdapter] chatId=${chatId} 群解散，sabio groupId=${sabioGroupId} 已软删除`)
  }

  /**
   * 飞书群成员加入 → 同步到 sabio 关联群
   * 已绑定的真人直接同步，其余成员按本人租户尝试注册。
   */
  private async handleChatMemberAdded(
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.member.user.added_v1']>>[0],
  ): Promise<void> {
    const chatId = data.chat_id ?? ''
    if (!chatId) return
    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) return

    const tenants = new Map<string, string | undefined>()
    for (const member of data.users ?? []) {
      const unionId = member.user_id?.union_id
      if (unionId) tenants.set(unionId, member.tenant_key)
    }
    await this.groupMemberSync.syncMembers(chatId, sabioGroupId, [...tenants.keys()], tenants)
  }

  /**
   * 飞书群成员退出 → 从 sabio 关联群移除
   */
  private async handleChatMemberDeleted(
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.member.user.deleted_v1']>>[0],
  ): Promise<void> {
    const chatId = data.chat_id ?? ''
    if (!chatId) return
    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) return

    const removedUnionIds = (data.users ?? [])
      .map((u) => u.user_id?.union_id)
      .filter(Boolean) as string[]
    // 批量反查：unionId[] → sabio userId[]（未注册者不出现在 Map 中，天然过滤）
    const sabioIds = [...(await this.mapper.batchExternalToPersonId(removedUnionIds)).values()]

    if (sabioIds.length === 0) return
    const group = getServiceContainer().resolve('group')
    await group.removeGroupMembers(sabioGroupId, sabioIds, undefined, {
      channel: 'feishu',
      externalId: chatId,
    })
    console.info(`[FeishuChannelAdapter] chatId=${chatId} 移除成员 ${sabioIds.join(',')} 从 sabio group`)
  }

  /**
   * bot 被移出飞书群 → 将 agentId 从 sabio 群成员里移除（群本身保留）
   */
  private async handleBotRemovedFromChat(
    agentId: string,
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.member.bot.deleted_v1']>>[0],
  ): Promise<void> {
    const chatId = data.chat_id ?? ''
    if (!chatId) return

    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) return

    const group = getServiceContainer().resolve('group')
    await group.removeGroupMembers(sabioGroupId, [agentId], undefined, {
      channel: 'feishu',
      externalId: chatId,
    })
    console.info(`[FeishuChannelAdapter] bot agentId=${agentId} 被移出飞书群 chatId=${chatId}，已从 sabio group=${sabioGroupId} 移除`)
  }

  private async handleTemporaryBotRemovedFromChat(
    data: Parameters<NonNullable<import('@larksuiteoapi/node-sdk').EventHandles['im.chat.member.bot.deleted_v1']>>[0],
  ): Promise<void> {
    const chatId = data.chat_id ?? ''
    if (!chatId) return

    // 共享 bot 被移出群时，按 temporary_agent_groups 找到真实临时成员并从 Sabio 群移除。
    // 群本身和映射记录不在这里删除，保持与普通 bot removed 事件一致。
    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (!sabioGroupId) return

    const temporaryAgentFeishu = getServiceContainer().resolve('temporaryAgentFeishu')
    const temporaryAgentId = await temporaryAgentFeishu.resolveTemporaryAgentForGroup(sabioGroupId)
    if (!temporaryAgentId) return

    const group = getServiceContainer().resolve('group')
    await group.removeGroupMembers(sabioGroupId, [temporaryAgentId], undefined, {
      channel: 'feishu',
      externalId: chatId,
    })
    console.info(`[FeishuChannelAdapter] temporary bot 被移出飞书群 chatId=${chatId}，已从 sabio group=${sabioGroupId} 移除 temporaryAgentId=${temporaryAgentId}`)
  }

  // ── 主动群操作（agent → 飞书）────────────────────────────────────────────

  // ── ChannelAdapter 群操作接口实现 ─────────────────────────────────────────

  /**
   * 在飞书侧创建群，返回 chatId。
   * sabio 侧群组和 channel_bindings 由上层服务在飞书成功后负责写入。
   */
  async createGroup(params: {
    agentId:      string
    name:         string
    memberIds:    string[]  // sabio userId 列表，内部转换为飞书成员 id
  }): Promise<string> {
    const { agentId, name, memberIds } = params
    const entry = await this.botManager.getEntry(agentId)
    if (!entry) throw new Error(`[FeishuChannelAdapter] agentId=${agentId} 未注册`)
    const feishuClient = entry.httpClient

    const { personUnionIds, botAppIds } = await this.resolveGroupMemberExternalIds(memberIds)
    const botInvitePlan = planFeishuGroupBotInvites(entry.appId, botAppIds)

    try {
      const chatId = await executeFeishuGroupCreation({
        plan: botInvitePlan,
        createGroup: async initialBotAppIds => {
          const resp = await feishuClient.im.v1.chat.create({
            data: {
              name,
              user_id_list: personUnionIds,
              bot_id_list: initialBotAppIds,
            },
            params: { user_id_type: 'union_id' },
          })
          const createdChatId = resp.data?.chat_id
          if (resp.code !== 0 || !createdChatId) {
            throw new Error(`[FeishuChannelAdapter] 飞书建群失败: ${resp.msg} (code=${resp.code})`)
          }
          return createdChatId
        },
        addBotBatch: async (createdChatId, invitedBotAppIds) => {
          await this.addBotMemberBatch(feishuClient, createdChatId, invitedBotAppIds)
        },
        rollbackGroup: async createdChatId => {
          const resp = await feishuClient.im.v1.chat.delete({ path: { chat_id: createdChatId } })
          if (resp.code !== 0) {
            throw new Error(`[FeishuChannelAdapter] 飞书建群回滚失败: ${resp.msg} (code=${resp.code})`)
          }
        },
      })
      console.info('[FeishuChannelAdapter] 主动建群成功', {
        chatId,
        personCount: personUnionIds.length,
        botCount: botInvitePlan.totalBotCount,
        additionalBotBatchCount: botInvitePlan.additionalBotAppIdBatches.length,
      })
      return chatId
    } catch (error) {
      console.warn('[FeishuChannelAdapter] 主动建群失败', {
        agentId,
        name,
        personCount: personUnionIds.length,
        resolvedBotCount: botAppIds.length,
        invitedBotCount: botInvitePlan.totalBotCount - 1,
        additionalBotBatchCount: botInvitePlan.additionalBotAppIdBatches.length,
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  /**
   * 解散飞书群。
   * sabio 侧软删除由上层服务负责。
   */
  async dissolveGroup(params: { agentId: string; sabioGroupId: string }): Promise<void> {
    const { agentId, sabioGroupId } = params
    const chatId = await this.mapper.groupIdToExternal(sabioGroupId)
    if (!chatId) throw new Error(`[FeishuChannelAdapter] sabioGroupId=${sabioGroupId} 无 chatId 绑定`)

    const entry = await this.botManager.getEntry(agentId)
    if (!entry) throw new Error(`[FeishuChannelAdapter] agentId=${agentId} 未注册`)
    const feishuClient = entry.httpClient

    const resp = await feishuClient.im.v1.chat.delete({ path: { chat_id: chatId } })
    if (resp.code !== 0) {
      throw new Error(`[FeishuChannelAdapter] 飞书解散群失败: ${resp.msg} (code=${resp.code})`)
    }
    await this.deleteGroupBinding(sabioGroupId, chatId)
    console.info(`[FeishuChannelAdapter] 解散飞书群 chatId=${chatId}`)
  }

  /**
   * 更新飞书群名称。
   * sabio 侧群名更新由上层服务负责。
   */
  async updateGroup(params: { agentId: string; sabioGroupId: string; name: string }): Promise<void> {
    const { agentId, sabioGroupId, name } = params
    const chatId = await this.mapper.groupIdToExternal(sabioGroupId)
    if (!chatId) throw new Error(`[FeishuChannelAdapter] sabioGroupId=${sabioGroupId} 无 chatId 绑定`)

    const entry = await this.botManager.getEntry(agentId)
    if (!entry) throw new Error(`[FeishuChannelAdapter] agentId=${agentId} 未注册`)
    const feishuClient = entry.httpClient

    const resp = await feishuClient.im.v1.chat.update({
      path: { chat_id: chatId },
      data: { name },
    })
    if (resp.code !== 0) {
      throw new Error(`[FeishuChannelAdapter] 飞书改群名失败: ${resp.msg} (code=${resp.code})`)
    }
    console.info(`[FeishuChannelAdapter] 飞书群 chatId=${chatId} 改名为 ${name}`)
  }

  /**
   * 向飞书群拉入成员（sabio userId 列表，内部转换为飞书成员 id）。
   * sabio 侧成员写入由上层服务负责。
   */
  async addMembers(params: {
    agentId:      string
    sabioGroupId: string
    memberIds:    string[]
  }): Promise<void> {
    const { agentId, sabioGroupId, memberIds } = params
    const chatId = await this.mapper.groupIdToExternal(sabioGroupId)
    if (!chatId) throw new Error(`[FeishuChannelAdapter] sabioGroupId=${sabioGroupId} 无 chatId 绑定`)

    const entry = await this.botManager.getEntry(agentId)
    if (!entry) throw new Error(`[FeishuChannelAdapter] agentId=${agentId} 未注册`)
    const feishuClient = entry.httpClient

    const { personUnionIds, botAppIds } = await this.resolveGroupMemberExternalIds(memberIds)

    if (personUnionIds.length > 0) {
      const resp = await feishuClient.im.v1.chatMembers.create({
        path:   { chat_id: chatId },
        data:   { id_list: personUnionIds },
        params: { member_id_type: 'union_id' },
      })
      if (resp.code !== 0) {
        throw new Error(`[FeishuChannelAdapter] 飞书拉人失败: ${resp.msg} (code=${resp.code})`)
      }
      console.info(`[FeishuChannelAdapter] chatId=${chatId} 拉入用户 ${personUnionIds.join(',')}`)
    }

    for (const botAppIdBatch of batchFeishuBotAppIds(botAppIds)) {
      await this.addBotMemberBatch(feishuClient, chatId, botAppIdBatch)
    }
  }

  /** 按飞书单次上限向群内添加一批机器人。 */
  private async addBotMemberBatch(feishuClient: Client, chatId: string, botAppIds: string[]): Promise<void> {
    const resp = await feishuClient.im.v1.chatMembers.create({
      path:   { chat_id: chatId },
      data:   { id_list: botAppIds },
      params: { member_id_type: 'app_id' },
    })
    if (resp.code !== 0) {
      throw new Error(`[FeishuChannelAdapter] 飞书拉 bot 失败: ${resp.msg} (code=${resp.code})`)
    }
    console.info(`[FeishuChannelAdapter] chatId=${chatId} 拉入 bot ${botAppIds.join(',')}`)
  }

  /**
   * 从飞书群踢出成员（sabio userId 列表，内部转换为飞书成员 id）。
   * sabio 侧成员删除由上层服务负责。
   */
  async removeMembers(params: {
    agentId:      string
    sabioGroupId: string
    memberIds:    string[]
  }): Promise<void> {
    const { agentId, sabioGroupId, memberIds } = params
    const chatId = await this.mapper.groupIdToExternal(sabioGroupId)
    if (!chatId) throw new Error(`[FeishuChannelAdapter] sabioGroupId=${sabioGroupId} 无 chatId 绑定`)

    const entry = await this.botManager.getEntry(agentId)
    if (!entry) throw new Error(`[FeishuChannelAdapter] agentId=${agentId} 未注册`)
    const feishuClient = entry.httpClient

    const { personUnionIds, botAppIds } = await this.resolveGroupMemberExternalIds(memberIds)

    if (personUnionIds.length > 0) {
      const resp = await feishuClient.im.v1.chatMembers.delete({
        path:   { chat_id: chatId },
        data:   { id_list: personUnionIds },
        params: { member_id_type: 'union_id' },
      })
      if (resp.code !== 0) {
        throw new Error(`[FeishuChannelAdapter] 飞书踢人失败: ${resp.msg} (code=${resp.code})`)
      }
      console.info(`[FeishuChannelAdapter] chatId=${chatId} 踢出用户 ${personUnionIds.join(',')}`)
    }

    if (botAppIds.length > 0) {
      const resp = await feishuClient.im.v1.chatMembers.delete({
        path:   { chat_id: chatId },
        data:   { id_list: botAppIds },
        params: { member_id_type: 'app_id' },
      })
      if (resp.code !== 0) {
        throw new Error(`[FeishuChannelAdapter] 飞书踢 bot 失败: ${resp.msg} (code=${resp.code})`)
      }
      console.info(`[FeishuChannelAdapter] chatId=${chatId} 踢出 bot ${botAppIds.join(',')}`)
    }
  }

  // ── 内部工具 ──────────────────────────────────────────────────────────────

  private async deleteGroupBinding(sabioGroupId: string, chatId: string): Promise<void> {
    await deleteFeishuGroupBinding(sabioGroupId, chatId)
    console.info(`[FeishuChannelAdapter] 已删除飞书群绑定 sabioGroupId=${sabioGroupId} chatId=${chatId}`)
  }

  /**
   * 群成员 ID 映射：
   * - person → union_id
   * - 普通 agent → 独立飞书 app_id
   * - 活跃临时 agent → 系统共享临时成员 app_id
   *
   * 未绑定飞书渠道的普通成员不出现在结果中，保持原有“天然过滤”行为。
   */
  private async resolveGroupMemberExternalIds(memberIds: string[]): Promise<{
    personUnionIds: string[]
    botAppIds:      string[]
  }> {
    const uniqueMemberIds = [...new Set(memberIds)]
    const [personMap, agentMap] = await Promise.all([
      this.mapper.batchPersonIdToExternal(uniqueMemberIds),
      this.mapper.batchAgentIdToExternal(uniqueMemberIds),
    ])
    const fallbackBotAppIds = await Promise.all(
      uniqueMemberIds
        .filter(memberId => !agentMap.has(memberId))
        .map(async memberId => (await this.botManager.getEntry(memberId))?.appId),
    )

    return {
      personUnionIds: [...new Set(personMap.values())],
      botAppIds:      [...new Set([
        ...[...agentMap.values()].map(v => v.appId),
        ...fallbackBotAppIds.filter((appId): appId is string => !!appId),
      ])],
    }
  }

  /**
   * 拉取飞书群成员列表，筛选已在 sabio 注册的 person 和我方 bot，返回其 sabio userId 列表。
   */
  private async fetchFeishuChatMembers(feishuClient: Client, chatId: string): Promise<string[]> {
    try {
      const resp = await feishuClient.im.v1.chatMembers.get({
        path:   { chat_id: chatId },
        params: { member_id_type: 'union_id', page_size: 100 },
      })
      const items = resp.data?.items ?? []
      const unionIds = items
        .map(item => item.member_id)
        .filter(Boolean) as string[]
      // chatMembers.get 不返回机器人成员；person 通过 unionId 反查，bot 优先用 sabio 本地群关系判断。
      const [personIds, botAgentIds] = await Promise.all([
        this.mapper.batchExternalToPersonId(unionIds).then(m => [...m.values()]),
        this.fetchFeishuChatBotMembers(chatId),
      ])
      return [...new Set([...personIds, ...botAgentIds])]
    } catch (err) {
      console.warn(`[FeishuChannelAdapter] 拉取群成员失败 chatId=${chatId}:`, err)
      return []
    }
  }

  /**
   * 飞书群成员列表接口会过滤 bot。
   * 已绑定群的 bot 成员以 sabio group_members 为准，由 bot added/deleted 事件和主动群操作维护。
   * 新群尚未有 sabio group 绑定时，退回逐个 isInChat 探测，保证首次关联时不漏已有 bot。
   */
  private async fetchFeishuChatBotMembers(chatId: string): Promise<string[]> {
    const sabioGroupId = await this.mapper.externalToGroupId(chatId)
    if (sabioGroupId) {
      const group = getServiceContainer().resolve('group')
      const members = await group.getGroupMembers(sabioGroupId)
      return members
        .filter(member => member.kind === 'agent')
        .map(member => member.id)
    }

    const checks = this.botManager.registeredAgentIds().map(async (agentId) => {
      const entry = await this.botManager.getEntry(agentId)
      if (!entry) return null
      try {
        const resp = await entry.httpClient.im.v1.chatMembers.isInChat({
          path: { chat_id: chatId },
        })
        return resp.code === 0 && resp.data?.is_in_chat ? agentId : null
      } catch (err) {
        console.warn(`[FeishuChannelAdapter] 检查 bot 是否在群内失败 agentId=${agentId} chatId=${chatId}:`, err)
        return null
      }
    })

    const results = await Promise.all(checks)
    return results.filter((agentId): agentId is string => Boolean(agentId))
  }
}

/** 全局单例 */
export const feishuAdapter = FeishuChannelAdapter.getInstance()
