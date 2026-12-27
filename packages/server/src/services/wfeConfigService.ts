/**
 * WFE 配置服务
 *
 * - 持久化 wfe.url（wfe 启动时上报，sabio 反向代理时读取）
 * - 下发 taskLibraryPath（wfe.dir.tasks）
 */
import { eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { systemConfigs } from '../db/schema.js'
import { WFE_KEYS } from '../routes/configs.js'
import type { UploadService } from './upload.js'

/** WFE 配置服务依赖。 */
export interface WfeConfigServiceDependencies {
  database: Db
  upload: Pick<UploadService, 'getTasksDir'>
}

export function createWfeConfigService(dependencies: WfeConfigServiceDependencies) {
  const db = dependencies.database
  /** 将 wfe 上报的 url 写入 system_configs */
  async function saveWfeUrl(url: string): Promise<void> {
    const val = url.trim().replace(/\/$/, '')
    await db.insert(systemConfigs)
      .values({ key: WFE_KEYS.url, value: val, updated_at: Date.now() })
      .onDuplicateKeyUpdate({ set: { value: val, updated_at: Date.now() } })
  }

  /** 将 wfe 上报的公开 URL 写入 system_configs，供前端 iframe 加载 */
  async function saveWfePublicUrl(url: string): Promise<void> {
    const val = url.trim().replace(/\/$/, '')
    await db.insert(systemConfigs)
      .values({ key: WFE_KEYS.publicUrl, value: val, updated_at: Date.now() })
      .onDuplicateKeyUpdate({ set: { value: val, updated_at: Date.now() } })
  }

  /** 读取已存储的 wfe.url，不存在返回 null */
  async function getWfeUrl(): Promise<string | null> {
    const row = await db.select({ value: systemConfigs.value })
      .from(systemConfigs)
      .where(eq(systemConfigs.key, WFE_KEYS.url))
      .limit(1)
    return row[0]?.value?.trim() || null
  }

  /** 从 system_configs 拼出 taskLibraryPath（base_path + tasks 子目录）。 */
  const getTaskLibraryPath = async (): Promise<string> => dependencies.upload.getTasksDir()

  return {
    saveWfeUrl,
    saveWfePublicUrl,
    getWfeUrl,
    getTaskLibraryPath,
  }
}

/** WFE 配置服务类型。 */
export type WfeConfigService = ReturnType<typeof createWfeConfigService>
