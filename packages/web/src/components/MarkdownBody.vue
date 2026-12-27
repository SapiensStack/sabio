<template>
  <div class="markdown-body text-sm" v-html="rendered"></div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Marked } from 'marked'
import { markedHighlight } from 'marked-highlight'
import hljs from 'highlight.js'
import DOMPurify from 'dompurify'
import { markedEmoji } from 'marked-emoji'
import type { MessageAttachment } from '@sanguinius/sabio-client-sdk'

// 常用 emoji 映射（GitHub 风格 :name: → unicode）
const EMOJIS: Record<string, string> = {
  smile: '😊', laughing: '😆', joy: '😂', rofl: '🤣', sob: '😭',
  heart: '❤️', thumbsup: '👍', thumbsdown: '👎', clap: '👏',
  fire: '🔥', star: '⭐', rocket: '🚀', tada: '🎉', sparkles: '✨',
  eyes: '👀', thinking: '🤔', check: '✅', x: '❌', warning: '⚠️',
  bulb: '💡', zap: '⚡', bug: '🐛', wrench: '🔧', package: '📦',
  memo: '📝', book: '📖', link: '🔗', lock: '🔒', key: '🔑',
  white_check_mark: '✅', heavy_check_mark: '✔️', no_entry: '⛔',
  information_source: '💁', question: '❓', exclamation: '❗',
  wave: '👋', ok_hand: '👌', pray: '🙏', muscle: '💪',
  dog: '🐶', cat: '🐱', panda_face: '🐼', robot: '🤖',
  computer: '💻', phone: '📱', email: '📧', calendar: '📅',
  chart_with_upwards_trend: '📈', chart_with_downwards_trend: '📉',
}

const marked = new Marked(
  markedHighlight({
    langPrefix: 'hljs language-',
    highlight(code: string, lang: string): string {
      const language = hljs.getLanguage(lang) ? lang : 'plaintext'
      return hljs.highlight(code, { language }).value
    },
  }),
  markedEmoji({ emojis: EMOJIS })
)

marked.setOptions({
  breaks: true,   // 单个换行变 <br>
  gfm: true,      // GitHub Flavored Markdown
})

// 判断 href 是否指向一个具体文件（URL 最后一段带有扩展名）
function isFileUrl(href: string): boolean {
  try {
    // 取路径部分（去掉 query / hash）
    const path = href.split('?')[0].split('#')[0]
    const lastSegment = path.split('/').pop() ?? ''
    // 最后一段包含 "." 且不以 "." 开头（排除 ".hidden" 这类纯点文件）
    return lastSegment.includes('.') && !lastSegment.startsWith('.')
  } catch {
    return false
  }
}

/** 判断是否为受支持的 Sabio 聊天附件 URL。 */
function isSabioAttachmentUrl(href: string): boolean {
  try {
    const parsed = new URL(href, window.location.origin)
    return ['http:', 'https:'].includes(parsed.protocol)
      && parsed.pathname.startsWith('/uploads/attachments/')
      && !decodeURIComponent(parsed.pathname).split('/').includes('..')
  } catch {
    return false
  }
}

/** 将附件文件名安全写入渲染器生成的 HTML 文本和属性。 */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character)
}

// 链接统一在新窗口打开；文件链接替换为预览页
const renderer = new marked.Renderer()
renderer.link = ({ href, title, text }: { href: string; title?: string | null; text: string }) => {
  const attachment = resolvedAttachment(href)
  const resolvedHref = attachment?.url ?? href
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
  if (attachment?.kind === 'file') {
    const escapedFileName = escapeHtml(attachment.name || text || 'attachment')
    return `<a class="attachment-card" href="${escapeHtml(resolvedHref)}" download="${escapedFileName}" rel="noopener noreferrer"><span class="attachment-icon">📎</span><span class="attachment-name">${escapedFileName}</span><span class="attachment-action">↓</span></a>`
  }
  if (text.startsWith('📎 ') && isSabioAttachmentUrl(resolvedHref)) {
    const fileName = text.slice(3).trim() || 'attachment'
    const escapedFileName = escapeHtml(fileName)
    return `<a class="attachment-card" href="${escapeHtml(resolvedHref)}" download="${escapedFileName}" rel="noopener noreferrer"><span class="attachment-icon">📎</span><span class="attachment-name">${escapedFileName}</span><span class="attachment-action">↓</span></a>`
  }
  if (isFileUrl(resolvedHref)) {
    const previewHref = `/preview?url=${encodeURIComponent(resolvedHref)}`
    return `<a href="${previewHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`
  }
  return `<a href="${escapeHtml(resolvedHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`
}
renderer.image = ({ href, title, text }: { href: string; title?: string | null; text: string }) => {
  const attachment = resolvedAttachment(href)
  const resolvedHref = attachment?.url ?? href
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
  return `<img src="${escapeHtml(resolvedHref)}" alt="${escapeHtml(text)}"${titleAttr}>`
}
marked.use({ renderer })

interface Props {
  content?: string
  attachments?: MessageAttachment[]
}

const props = withDefaults(defineProps<Props>(), { content: '', attachments: () => [] })

/** 使用回复原文中的 href 精确匹配上传后的附件地址。 */
function resolvedAttachment(href: string): MessageAttachment | undefined {
  return props.attachments.find(attachment => attachment.sourceRef === href)
}

const rendered = computed<string>(() => {
  if (!props.content) return ''
  const raw = marked.parse(props.content) as string
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: [
      'p', 'br', 'strong', 'em', 'del', 's', 'code', 'pre', 'blockquote',
      'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
      'hr', 'input', 'span', 'div',
    ],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'type', 'checked', 'target', 'rel', 'download'],
  })
})
</script>

<style scoped>
.markdown-body {
  word-break: break-word;
}
:deep(p) {
  margin: 0 0 0.25em;
  color: inherit;
}
:deep(p:last-child) {
  margin-bottom: 0;
}
:deep(a) {
  color: inherit;
  text-decoration: underline;
  opacity: 0.85;
}
:deep(.attachment-card) {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  max-width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-radius: 0.5rem;
  text-decoration: none;
  background: rgba(127, 127, 127, 0.1);
}
:deep(.attachment-name) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:deep(.attachment-action) {
  opacity: 0.65;
}
:deep(code:not(.hljs)) {
  background: rgba(0, 0, 0, 0.15);
  border-radius: 3px;
  padding: 0 3px;
  color: inherit;
  font-size: 0.875em;
}
:deep(pre) {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 6px;
  padding: 8px;
  margin: 4px 0;
  overflow-x: auto;
}
:deep(pre code) {
  background: none;
  padding: 0;
  font-size: 0.85em;
}
:deep(blockquote) {
  border-left: 3px solid rgba(255, 255, 255, 0.3);
  margin: 4px 0;
  padding-left: 10px;
  opacity: 0.75;
}
:deep(ul) {
  margin: 4px 0;
  padding-left: 1.4em;
  list-style: disc;
}
:deep(ol) {
  margin: 4px 0;
  padding-left: 1.4em;
  list-style: decimal;
}
:deep(li) {
  margin: 1px 0;
}
:deep(table) {
  border-collapse: collapse;
  font-size: 0.875em;
  margin: 4px 0;
}
:deep(th), :deep(td) {
  border: 1px solid rgba(255, 255, 255, 0.2);
  padding: 3px 8px;
}
:deep(hr) {
  border: none;
  border-top: 1px solid rgba(255, 255, 255, 0.2);
  margin: 6px 0;
}
</style>
