const ATTACHMENT_PATH_PREFIXES = [
  '/uploads/attachments/',
  '/uploads/avatars/',
  '/uploads/skills/',
  '/uploads/tasks/',
]
const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const IMAGE_EXTENSION_MIME_TYPES: Record<string, string> = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}
const ATTACHMENT_EXTENSION_MIME_TYPES: Record<string, string> = {
  ...IMAGE_EXTENSION_MIME_TYPES,
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.opus': 'audio/opus',
  '.pdf': 'application/pdf',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
}

export const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const DEFAULT_MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024
export const DEFAULT_ATTACHMENT_TIMEOUT_MS = 15_000

/** Sabio 附件下载或校验失败。 */
export class AttachmentLoadError extends Error {
  readonly url: string
  readonly reason: string
  readonly unsupportedType: boolean

  constructor(url: string, reason: string, unsupportedType = false) {
    super(`attachment load failed url=${JSON.stringify(url)}: ${reason}`)
    this.name = 'AttachmentLoadError'
    this.url = url
    this.reason = reason
    this.unsupportedType = unsupportedType
  }
}

/** 已下载并通过基础校验的通用附件。 */
export interface DownloadedAttachment {
  sourceUrl: string
  fileName: string
  content: Uint8Array
  mimeType: string
  size: number
}

/** 已下载并通过基础校验的图片附件。 */
export interface DownloadedImage {
  sourceUrl: string
  content: Uint8Array
  mimeType: string
}

/** 消息正文中的 Sabio 文件或语音附件引用。 */
export interface SabioFileAttachmentReference {
  fileName: string
  url: string
}

/** Agent 回复正文中的绝对本地路径或 file:// 附件引用。 */
export interface LocalMessageAttachmentReference {
  sourceRef: string
  filePath: string
}

/** 判断 HTTP(S) URL 是否使用 Sabio 聊天附件路径。 */
export function isSabioAttachmentUrl(url: string): boolean {
  try {
    const candidate = url.trim().replace(/^<|>$/g, '')
    const parsed = new URL(candidate)
    const authorityEnd = candidate.indexOf('://') + 3
    const pathStart = candidate.indexOf('/', authorityEnd)
    const rawPathWithSuffix = pathStart >= 0 ? candidate.slice(pathStart) : '/'
    const rawPath = rawPathWithSuffix.split(/[?#]/, 1)[0]
    const decodedPath = decodeURIComponent(rawPath)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      ATTACHMENT_PATH_PREFIXES.some(prefix => decodedPath.startsWith(prefix)) &&
      !decodedPath.split('/').includes('..')
    )
  } catch {
    return false
  }
}

/** 提取 code span 之外的文件和语音附件，按 URL 去重并保持顺序。 */
export function extractSabioFileAttachmentReferences(content: string): SabioFileAttachmentReference[] {
  const codeSpans = [...content.matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g)]
    .map(match => [match.index, match.index + match[0].length] as const)
  const references: SabioFileAttachmentReference[] = []
  const seen = new Set<string>()
  const pattern = /\[(📎|🎤)\s+((?:\\.|[^\]])+)\]\(([^)]+)\)/g
  for (const match of content.matchAll(pattern)) {
    const start = match.index
    const end = start + match[0].length
    if (codeSpans.some(([codeStart, codeEnd]) => codeStart <= start && end <= codeEnd)) continue
    const url = match[3].trim().replace(/^<|>$/g, '')
    if (!isSabioAttachmentUrl(url) || seen.has(url)) continue
    let fileName = match[2].replace(/\\([\\\[\]()])/g, '$1').replace(/[\r\n]+/g, ' ')
    if (match[1] === '🎤') {
      const pathSegments = decodeURIComponent(new URL(url).pathname).split('/')
      fileName = pathSegments[pathSegments.length - 1]?.trim() ?? ''
      if (!fileName) continue
    }
    seen.add(url)
    references.push({ fileName, url })
  }
  return references
}

/** 纯解析 code span 外的绝对路径、file:// 和 sandbox:/ Markdown 本地附件引用。 */
export function extractLocalMessageAttachmentReferences(content: string): LocalMessageAttachmentReference[] {
  const codeSpans = [...content.matchAll(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g)]
    .map(match => [match.index, match.index + match[0].length] as const)
  const references: LocalMessageAttachmentReference[] = []
  const seen = new Set<string>()
  const pattern = /!?\[[^\]\n]*\]\((<[^>\n]+>|[^\s)\n]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g

  for (const match of content.matchAll(pattern)) {
    const start = match.index
    const end = start + match[0].length
    if (codeSpans.some(([codeStart, codeEnd]) => codeStart <= start && end <= codeEnd)) continue

    const sourceRef = match[1].trim().replace(/^<|>$/g, '')
    let filePath: string | null = null
    if (sourceRef.startsWith('file://') || sourceRef.startsWith('sandbox:/')) {
      try {
        const parsed = new URL(sourceRef)
        // OpenAI/Agent 工具常以 sandbox:/mnt/data/... 返回本地生成文件，其 pathname 可直接读取。
        filePath = decodeURIComponent(parsed.pathname)
      } catch {
        continue
      }
    } else if (sourceRef.startsWith('/')) {
      filePath = decodeURIComponent(sourceRef)
    }
    if (!filePath || seen.has(sourceRef)) continue
    seen.add(sourceRef)
    references.push({ sourceRef, filePath })
  }
  return references
}

/** 根据文件名推断 MIME，未知类型使用二进制类型。 */
export function inferAttachmentMimeType(fileName: string): string {
  const extensionIndex = fileName.lastIndexOf('.')
  const extension = extensionIndex >= 0 ? fileName.slice(extensionIndex).toLowerCase() : ''
  return ATTACHMENT_EXTENSION_MIME_TYPES[extension] ?? 'application/octet-stream'
}

/** 判断 MIME 是否属于 SDK 支持的图片类型。 */
export function isSupportedImageMimeType(mimeType: string): boolean {
  return IMAGE_MIME_TYPES.has(mimeType.toLowerCase())
}
