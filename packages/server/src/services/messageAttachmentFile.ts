/** 消息附件文件的通用限制和命名规范。 */
import { basename, extname } from 'path'

export const MAX_MESSAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
  'text/csv': '.csv',
}

const INLINE_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const INLINE_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp'])

export interface NormalizedMessageAttachmentFile {
  displayName: string
  extension: string
  kind: 'image' | 'file'
  mimeType: string
}

/** 统一清理展示文件名，并生成安全的存储扩展名和附件类型。 */
export function normalizeMessageAttachmentFile(fileName: string, mimeType?: string): NormalizedMessageAttachmentFile {
  const displayName = basename(fileName).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 512) || 'attachment'
  const normalizedMimeType = mimeType?.trim().toLowerCase() || 'application/octet-stream'
  const originalExtension = extname(displayName).toLowerCase()
  const extension = /^\.[a-z0-9]{1,16}$/.test(originalExtension)
    ? originalExtension
    : MIME_EXTENSIONS[normalizedMimeType] ?? '.bin'
  const kind = INLINE_IMAGE_MIME_TYPES.has(normalizedMimeType) && INLINE_IMAGE_EXTENSIONS.has(extension)
    ? 'image'
    : 'file'

  return { displayName, extension, kind, mimeType: normalizedMimeType }
}
