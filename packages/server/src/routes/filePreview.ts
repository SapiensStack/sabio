/**
 * 文件预览 URL 解析接口
 *
 * GET /api/file-preview/resolve?url=<encoded_url>
 *
 * 职责：
 *  - 本地绝对路径 → 判断是否归属于某个存储空间 → 转换为域名可访问的 URL
 *  - http/https 协议 URL → 直接返回原 URL
 *  - 其它情况（相对路径等）→ 返回 error
 */
import type { FastifyInstance } from 'fastify'
import { STORAGE_KEYS, WFE_KEYS } from './configs.js'
import { getPublicBaseUrl } from '../utils/publicBaseUrl.js'
import type { AppCradle } from '../di/container.js'

interface ResolveQuery {
  url?: string
}

/** 存储空间 key → 对应的静态路由前缀 */
const STORAGE_KEY_TO_URL_PREFIX: Record<string, string> = {
  [STORAGE_KEYS.avatar]:      '/uploads/avatars/',
  [STORAGE_KEYS.attachments]: '/uploads/attachments/',
  [STORAGE_KEYS.skills]:      '/uploads/skills/',
  [WFE_KEYS.tasksDir]:        '/uploads/tasks/',
}

export default async function filePreviewRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'upload'> },
): Promise<void> {
  const { getAttachmentsDir, getAvatarDir, getSkillsDir, getTasksDir } = options.dependencies.upload
  /** 存储空间 key → 对应的绝对目录 getter。 */
  const storageKeyToDirGetter: Record<string, () => Promise<string>> = {
    [STORAGE_KEYS.avatar]:      getAvatarDir,
    [STORAGE_KEYS.attachments]: getAttachmentsDir,
    [STORAGE_KEYS.skills]:      getSkillsDir,
    [WFE_KEYS.tasksDir]:        getTasksDir,
  }
  const auth = { onRequest: [fastify.authenticate] }

  /**
   * GET /api/file-preview/resolve?url=...
   *
   * 返回：
   *   { ok: true, previewUrl: string }
   *   { ok: false, error: string, error_code: string }
   */
  fastify.get<{ Querystring: ResolveQuery }>(
    '/file-preview/resolve',
    auth,
    async (req, reply) => {
      const raw = req.query.url
      if (!raw || raw.trim() === '') {
        return reply.code(400).send({ ok: false, error: 'url is required', error_code: 'URL_REQUIRED' })
      }
      const url = raw.trim()

      // ── 情况 1：http / https 协议 → 直接预览 ────────────────
      if (/^https?:\/\//i.test(url)) {
        return { ok: true, previewUrl: url }
      }

      // ── 情况 2：本地绝对路径 ─────────────────────────────────
      if (url.startsWith('/')) {
        for (const [storageKey, getStorageDir] of Object.entries(storageKeyToDirGetter)) {
          const storageAbsDir = await getStorageDir() // e.g. /mnt/agent/share/skills
          // 规范化：确保以 / 结尾再比较前缀
          const prefix = storageAbsDir.endsWith('/') ? storageAbsDir : storageAbsDir + '/'

          if (url.startsWith(prefix) || url === storageAbsDir) {
            // 计算相对于存储空间根目录的相对路径
            const relativePath = url.slice(prefix.length)
            const urlPrefix = STORAGE_KEY_TO_URL_PREFIX[storageKey]
            const previewUrl = `${getPublicBaseUrl()}${urlPrefix}${relativePath}`
            return { ok: true, previewUrl }
          }
        }

        // 绝对路径但不在任何存储空间下
        return reply.code(422).send({
          ok: false,
          error: 'This local path is not under any configured storage space and cannot be previewed.',
          error_code: 'PATH_NOT_IN_STORAGE',
        })
      }

      // ── 情况 3：其它（相对路径等）→ 报错 ────────────────────
      return reply.code(422).send({
        ok: false,
        error: 'Cannot resolve this URL for preview. Only absolute local paths and http(s) URLs are supported.',
        error_code: 'UNSUPPORTED_URL_FORMAT',
      })
    }
  )
}
