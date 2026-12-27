import { readFile } from 'node:fs/promises'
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

/** Node.js 共享目录附件下载选项。 */
export interface DownloadSabioNodeOptions {
  apiToken: string
  maxBytes?: number
  timeoutMs?: number
  fetchFactory?: FetchFactory
  readFileFactory?: (path: string) => Promise<Uint8Array>
}

export type DownloadSabioAttachmentOptions = DownloadSabioNodeOptions
export type DownloadSabioImageOptions = DownloadSabioNodeOptions

/** 构造 Sabio 共享附件绝对路径解析接口地址。 */
function resolveAttachmentPathUrl(url: string, serverUrl: string): string {
  try {
    const server = new URL(serverUrl)
    if (server.protocol !== 'http:' && server.protocol !== 'https:') throw new Error('unsupported protocol')
    const endpoint = new URL('/api/attachments/resolve-local-path', server.origin)
    endpoint.searchParams.set('url', url)
    return endpoint.toString()
  } catch {
    throw new AttachmentLoadError(url, 'Sabio Server URL 不是有效的 HTTP(S) 地址')
  }
}

/** 获取 Node.js 默认 fetch，并保持运行时延迟查找能力。 */
function defaultFetch(...args: Parameters<FetchFactory>): ReturnType<FetchFactory> {
  return globalThis.fetch(...args)
}

/** 通过 Sabio Server 解析共享目录路径并读取通用附件。 */
export async function downloadSabioAttachment(
  url: string,
  fileName: string,
  serverUrl: string,
  options: DownloadSabioAttachmentOptions,
): Promise<DownloadedAttachment> {
  if (!isSabioAttachmentUrl(url)) throw new AttachmentLoadError(url, 'URL 不是 Sabio 聊天附件地址')

  const maxBytes = options.maxBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_ATTACHMENT_TIMEOUT_MS)
  try {
    const response = await (options.fetchFactory ?? defaultFetch)(resolveAttachmentPathUrl(url, serverUrl), {
      method: 'GET', headers: { 'x-api-token': options.apiToken }, signal: controller.signal,
    })
    if (!response.ok) throw new AttachmentLoadError(url, `HTTP ${response.status}`)
    const payload = await response.json() as { path?: unknown }
    if (typeof payload.path !== 'string' || payload.path === '') {
      throw new AttachmentLoadError(url, 'Sabio Server 未返回有效附件路径')
    }
    const content = await (options.readFileFactory ?? readFile)(payload.path)
    if (content.byteLength > maxBytes) throw new AttachmentLoadError(url, `附件大小超过 ${maxBytes} 字节限制`)
    if (content.byteLength === 0) throw new AttachmentLoadError(url, '附件内容为空')
    const normalizedName = fileName.trim() || payload.path.split(/[\\/]/).pop() || 'attachment.bin'
    return {
      sourceUrl: url,
      fileName: normalizedName,
      content,
      mimeType: inferAttachmentMimeType(payload.path),
      size: content.byteLength,
    }
  } catch (error) {
    if (error instanceof AttachmentLoadError) throw error
    throw new AttachmentLoadError(url, error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timeout)
  }
}

/** 通过 Sabio Server 解析共享目录路径并直接读取单张图片。 */
export async function downloadSabioImage(
  url: string,
  serverUrl: string,
  options: DownloadSabioImageOptions,
): Promise<DownloadedImage> {
  const file = await downloadSabioAttachment(url, '', serverUrl, {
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
