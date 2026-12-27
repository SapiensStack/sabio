/**
 * 文件上传服务 — 统一管理 Sabio 平台的文件上传与存储
 *
 * 职责：
 *  - 从 systemConfigs 读取 storage 配置（base_path + 子目录）
 *  - 提供 admin 上传工具（头像等后台管理上传）
 *  - 提供 chat 上传工具（聊天附件等成员上传）
 *  - 统一路径校验、文件类型校验、目录自动创建
 */

import { eq } from 'drizzle-orm'
import { join, extname, dirname } from 'path'
import { existsSync, mkdirSync, createWriteStream, unlink } from 'fs'
import { stat } from 'fs/promises'
import { pipeline } from 'stream/promises'
import type { MultipartFile } from '@fastify/multipart'
import type { Db } from '../db/index.js'
import { systemConfigs } from '../db/schema.js'
import { STORAGE_KEYS, STORAGE_DEFAULTS, WFE_KEYS } from '../routes/configs.js'

/** 上传与存储服务依赖。 */
export interface UploadServiceDependencies {
  database: Db
}

/** 头像允许的文件扩展名。 */
export const AVATAR_ALLOWED_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp']

/** 聊天附件允许的文件扩展名。 */
export const ATTACHMENT_ALLOWED_EXTS = [
  '.jpg', '.jpeg', '.png', '.gif', '.webp',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.md', '.json', '.csv',
  '.zip', '.rar', '.7z',
]

/** 创建上传与存储服务。 */
export function createUploadService(dependencies: UploadServiceDependencies) {
  const db = dependencies.database

  /** 内存缓存 + TTL（避免每次上传都查库） */
  let _cache: Map<string, string> | null = null
  let _cacheAt = 0
  const CACHE_TTL_MS = 30_000

  /** 从 DB 加载 storage 配置（带缓存） */
  async function _loadStorageConfig(): Promise<Map<string, string>> {
    const now = Date.now()
    if (_cache && _cacheAt + CACHE_TTL_MS > now) return _cache

    const allRows = await db.select({ key: systemConfigs.key, value: systemConfigs.value }).from(systemConfigs)
    const map = new Map<string, string>()
    for (const r of allRows) map.set(r.key, r.value)
    _cache = map
    _cacheAt = now
    return map
  }

  function _get(cfg: Map<string, string>, key: string): string {
    return cfg.get(key) ?? STORAGE_DEFAULTS[key] ?? ''
  }

  /** 获取绝对目录路径 */
  async function resolveDir(dirKey: string): Promise<string> {
    const cfg = await _loadStorageConfig()
    const base = _get(cfg, STORAGE_KEYS.basePath).trim().replace(/\/+$/, '')
    const sub = _get(cfg, dirKey).trim().replace(/^\/+/, '')
    return join(base, sub)
  }

  /** 获取 avatar 存储目录 */
  async function getAvatarDir(): Promise<string> {
    return resolveDir(STORAGE_KEYS.avatar)
  }

  /** 获取附件存储目录 */
  async function getAttachmentsDir(): Promise<string> {
    return resolveDir(STORAGE_KEYS.attachments)
  }

  /** 获取技能文件存储目录 */
  async function getSkillsDir(): Promise<string> {
    return resolveDir(STORAGE_KEYS.skills)
  }

  /** 获取任务文件存储目录 */
  async function getTasksDir(): Promise<string> {
    const cfg = await _loadStorageConfig()
    return _get(cfg, WFE_KEYS.tasksDir).trim().replace(/\/+$/, '')
  }

  /** 统一的扩展名校验 */
  function checkExt(filename: string, allowed: string[]): string | null {
    const ext = extname(filename).toLowerCase()
    return allowed.includes(ext) ? null : `Unsupported file type. Allowed: ${allowed.join('/')}`
  }

  /** 将 MultipartFile 保存到目标路径 */
  async function saveMultipartFile(
    data: MultipartFile,
    destPath: string,
  ): Promise<{ truncated: boolean; size: number }> {
    const dir = dirname(destPath)
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    } catch (e: any) {
      if (e?.code === 'EACCES' || e?.code === 'EPERM') {
        throw Object.assign(new Error(`No write permission: cannot create directory: ${dir}`), { code: 'EACCES' })
      }
      throw new Error(`Failed to create directory: ${e?.message ?? e}`)
    }

    try {
      await pipeline(data.file, createWriteStream(destPath))
    } catch (e: any) {
      if (e?.code === 'EACCES' || e?.code === 'EPERM') {
        throw Object.assign(new Error(`No write permission: cannot save file: ${destPath}`), { code: 'EACCES' })
      }
      throw new Error(`File write failed: ${e?.message ?? e}`)
    }

    const truncated = (data.file as NodeJS.ReadableStream & { truncated?: boolean }).truncated ?? false
    const fileStat = await stat(destPath)

    return { truncated, size: fileStat.size }
  }

  /** 删除旧文件（静默忽略错误） */
  function safeUnlink(filePath: string): void {
    if (filePath && existsSync(filePath)) {
      unlink(filePath, () => { })
    }
  }

  /** 清除缓存（配置变更后调用） */
  function clearStorageCache(): void {
    _cache = null
    _cacheAt = 0
  }

  return {
    getAvatarDir,
    getAttachmentsDir,
    getSkillsDir,
    getTasksDir,
    checkExt,
    saveMultipartFile,
    safeUnlink,
    clearStorageCache,
  }
}

/** 上传与存储服务公开 API。 */
export type UploadService = ReturnType<typeof createUploadService>
