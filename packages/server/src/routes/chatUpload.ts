/**
 * 聊天平台文件上传接口（成员上传）
 *
 * 后续所有聊天页面调用的文件上传接口都聚合在此。
 *
 *  - POST /chat-upload/attachment  — 上传聊天附件（图片或文件）
 *
 * 认证：通用认证（JWT / API Token）
 */
import { randomUUID } from 'crypto'
import { join, relative, resolve, sep } from 'path'
import type { FastifyInstance } from 'fastify'
import { nanoid } from 'nanoid'
import db from '../db/index.js'
import { messageAttachments } from '../db/schema.js'
import { getPublicBaseUrl } from '../utils/publicBaseUrl.js'
import type { AppCradle } from '../di/container.js'

interface ResolveAttachmentPathQuery {
  url?: string
}

export default async function chatUploadRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'messageAttachment' | 'messageAttachmentFile' | 'upload'> },
): Promise<void> {
  const { getMessageAttachmentSessionSubdir } = options.dependencies.messageAttachment
  const { normalizeMessageAttachmentFile } = options.dependencies.messageAttachmentFile
  const { getAttachmentsDir, getAvatarDir, getSkillsDir, getTasksDir, safeUnlink, saveMultipartFile } = options.dependencies.upload
  const attachmentUrlPrefixes: Array<[string, () => Promise<string>]> = [
    ['/uploads/attachments/', getAttachmentsDir],
    ['/uploads/avatars/', getAvatarDir],
    ['/uploads/skills/', getSkillsDir],
    ['/uploads/tasks/', getTasksDir],
  ]

  /** 将聊天附件 URL 映射为共享附件目录中的绝对路径。 */
  async function resolveAttachmentPath(rawUrl: string): Promise<string | null> {
    try {
      const url = new URL(rawUrl)
      const pathname = decodeURIComponent(url.pathname)
      if (!['http:', 'https:'].includes(url.protocol)) return null

      const matched = attachmentUrlPrefixes.find(([prefix]) => pathname.startsWith(prefix))
      if (!matched) return null
      const [prefix, getStorageDir] = matched
      const storageDir = resolve(await getStorageDir())
      const attachmentPath = resolve(storageDir, pathname.slice(prefix.length))
      const relativePath = relative(storageDir, attachmentPath)
      if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`)) return null
      return attachmentPath
    } catch {
      return null
    }
  }
  /** 返回聊天附件在共享目录中的绝对路径，供 Agent SDK 直接读取。 */
  fastify.get<{ Querystring: ResolveAttachmentPathQuery }>(
    '/attachments/resolve-local-path',
    { onRequest: [fastify.authenticateIdentity] },
    async (req, reply) => {
      const rawUrl = req.query.url?.trim()
      if (!rawUrl) {
        return reply.code(400).send({ error: 'url is required', error_code: 'URL_REQUIRED' })
      }

      const path = await resolveAttachmentPath(rawUrl)
      if (!path) {
        return reply.code(422).send({
          error: 'URL is not a valid chat attachment URL',
          error_code: 'INVALID_ATTACHMENT_URL',
        })
      }
      return { path }
    },
  )

  // ── POST /chat-upload/attachment ────────────────────────
  fastify.post(
    '/chat-upload/attachment',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      let data
      try {
        data = await req.file()
      } catch (error) {
        const uploadError = error as { code?: string }
        if (uploadError.code === 'FST_REQ_FILE_TOO_LARGE') {
          return reply.code(413).send({ error: 'File exceeds configured size limit', error_code: 'CHAT_UPLOAD_TOO_LARGE' })
        }
        throw error
      }
      if (!data) {
        return reply.code(400).send({ error: 'No file provided', error_code: 'FILE_NOT_PROVIDED' })
      }

      // 读取 session 字段（前端 FormData 附带）
      const kind  = (data.fields['kind']  as any)?.value ?? 'direct'
      const from  = (data.fields['from']  as any)?.value ?? ''
      const to    = (data.fields['to']    as any)?.value ?? ''
      const requestedSourceRef = String((data.fields['source_ref'] as any)?.value ?? '').trim()

      // 文件名、扩展名、MIME 和附件类型与外部渠道入站附件使用同一套规范。
      const normalizedFile = normalizeMessageAttachmentFile(data.filename, data.mimetype)

      // 生成唯一文件名
      const filename = `${randomUUID()}${normalizedFile.extension}`

      // 按 session 建子目录存储
      const subdir   = getMessageAttachmentSessionSubdir(kind, from, to)
      const baseDir  = await getAttachmentsDir()
      const destPath = join(baseDir, subdir, filename)
      let result: Awaited<ReturnType<typeof saveMultipartFile>>
      try {
        result = await saveMultipartFile(data, destPath)
      } catch (error) {
        const uploadError = error as NodeJS.ErrnoException
        if (uploadError.code === 'EACCES' || uploadError.code === 'EPERM') {
          return reply.code(403).send({
            error: 'No write permission for attachment storage',
            error_code: 'FILE_PERMISSION_DENIED',
          })
        }
        throw error
      }

      // 文件大小校验（通过 @fastify/multipart limits.fileSize 截断，用 truncated 判断）
      if (result.truncated) {
        safeUnlink(destPath)
        return reply.code(413).send({ error: 'File exceeds configured size limit', error_code: 'CHAT_UPLOAD_TOO_LARGE' })
      }
      if (result.size === 0) {
        safeUnlink(destPath)
        return reply.code(400).send({ error: 'Empty files are not allowed', error_code: 'CHAT_UPLOAD_EMPTY_FILE' })
      }

      // TODO: 未来会使用 JuiceFS 将对象存储挂载到 getAttachmentsDir() 下，
      //       届时此处返回的 url 需要改为对象存储桶的公网 URL，而非当前 sabio 服务自身的地址。
      const relativePath = `/uploads/attachments/${subdir}/${filename}`
      const url = `${getPublicBaseUrl()}${relativePath}`
      if (!from || !to || (kind !== 'direct' && kind !== 'group')) {
        safeUnlink(destPath)
        return reply.code(400).send({
          error: 'from, to and a valid kind are required for message attachments',
          error_code: 'INVALID_ATTACHMENT_CONTEXT',
        })
      }
      if (from !== req.user.sub) {
        safeUnlink(destPath)
        return reply.code(403).send({ error: 'Attachment uploader mismatch', error_code: 'UPLOADER_MISMATCH' })
      }

      // Agent 上传时保留回复正文中的本地路径；网页上传没有本地引用，直接以云端 URL 作为正文引用。
      const sourceRef = requestedSourceRef || url
      const attachmentId = nanoid()
      try {
        await db.insert(messageAttachments).values({
          id: attachmentId,
          uploader_id: from,
          conversation_kind: kind,
          conversation_to: to,
          source_ref: sourceRef,
          storage_url: url,
          storage_path: destPath,
          file_name: normalizedFile.displayName,
          file_kind: normalizedFile.kind,
          mime_type: normalizedFile.mimeType,
          size: result.size,
        })
      } catch (error) {
        safeUnlink(destPath)
        throw error
      }
      return reply.send({
        id: attachmentId,
        sourceRef,
        url,
        name: normalizedFile.displayName,
        kind: normalizedFile.kind,
        mimeType: normalizedFile.mimeType,
        size: result.size,
      })
    }
  )
}
