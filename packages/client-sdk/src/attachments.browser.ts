import {
  AttachmentLoadError,
  DEFAULT_ATTACHMENT_TIMEOUT_MS,
  DEFAULT_MAX_ATTACHMENT_BYTES,
  DEFAULT_MAX_IMAGE_BYTES,
  inferAttachmentMimeType,
  isSabioAttachmentUrl,
  isSupportedImageMimeType,
} from './attachments.js'
import type { DownloadedAttachment, DownloadedImage } from './attachments.js'
import type { FetchFactory } from './types.js'

/** 浏览器 HTTP 附件下载选项。 */
export interface DownloadSabioBrowserOptions {
  maxBytes?: number
  timeoutMs?: number
  fetchFactory?: FetchFactory
  headers?: HeadersInit
  credentials?: RequestCredentials
}

/** 从 Content-Disposition 提取 UTF-8 或普通文件名。 */
function getResponseFileName(response: Response): string | null {
  const disposition = response.headers.get('content-disposition')
  if (!disposition) return null
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) {
    try { return decodeURIComponent(encoded) } catch { return encoded }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null
}

/** 直接通过 HTTP(S) 下载 Sabio 附件，不依赖服务端本地文件路径。 */
export async function downloadSabioAttachment(
  url: string,
  fileName = '',
  options: DownloadSabioBrowserOptions = {},
): Promise<DownloadedAttachment> {
  if (!isSabioAttachmentUrl(url)) throw new AttachmentLoadError(url, 'URL 不是 Sabio 聊天附件地址')

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_ATTACHMENT_TIMEOUT_MS)
  try {
    const response = await (options.fetchFactory ?? globalThis.fetch)(url, {
      method: 'GET',
      headers: options.headers,
      credentials: options.credentials,
      signal: controller.signal,
    })
    if (!response.ok) throw new AttachmentLoadError(url, `HTTP ${response.status}`)

    const declaredSize = Number(response.headers.get('content-length'))
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES
    if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
      throw new AttachmentLoadError(url, `附件大小超过 ${maxBytes} 字节限制`)
    }
    const content = new Uint8Array(await response.arrayBuffer())
    if (content.byteLength > maxBytes) throw new AttachmentLoadError(url, `附件大小超过 ${maxBytes} 字节限制`)
    if (content.byteLength === 0) throw new AttachmentLoadError(url, '附件内容为空')

    const pathname = new URL(url).pathname
    const fallbackName = decodeURIComponent(pathname.split('/').pop() || 'attachment.bin')
    const normalizedName = fileName.trim() || getResponseFileName(response) || fallbackName
    const responseMimeType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    return {
      sourceUrl: url,
      fileName: normalizedName,
      content,
      mimeType: responseMimeType || inferAttachmentMimeType(normalizedName),
      size: content.byteLength,
    }
  } catch (error) {
    if (error instanceof AttachmentLoadError) throw error
    throw new AttachmentLoadError(url, error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timeout)
  }
}

/** 直接通过 HTTP(S) 下载图片并校验响应 MIME。 */
export async function downloadSabioImage(
  url: string,
  options: DownloadSabioBrowserOptions = {},
): Promise<DownloadedImage> {
  const file = await downloadSabioAttachment(url, '', {
    ...options,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES,
  })
  if (!isSupportedImageMimeType(file.mimeType)) {
    throw new AttachmentLoadError(url, `附件 Content-Type 不受支持: ${file.mimeType || 'missing'}`, true)
  }
  return { sourceUrl: file.sourceUrl, content: file.content, mimeType: file.mimeType }
}

export {
  AttachmentLoadError,
  DEFAULT_ATTACHMENT_TIMEOUT_MS,
  DEFAULT_MAX_ATTACHMENT_BYTES,
  DEFAULT_MAX_IMAGE_BYTES,
} from './attachments.js'
export type { DownloadedAttachment, DownloadedImage } from './attachments.js'
