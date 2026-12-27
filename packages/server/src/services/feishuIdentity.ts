/**
 * 飞书用户身份解析服务。
 *
 * 负责通过飞书 unionId 查找/创建 sabio person 账号，
 * 并维护 channel_bindings 中 feishu ↔ sabio 的映射关系。
 *
 * 从 routes/feishuAuth.ts 迁移而来，使 channel 层和其他服务也能复用身份解析逻辑。
 */
import { nanoid } from 'nanoid'
import { eq, and } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { users, channelBindings } from '../db/schema.js'
import type { FeishuTenantTokenService } from './feishuTenantToken.js'

/** 飞书身份服务依赖。 */
export interface FeishuIdentityServiceDependencies {
  database: Db
  feishuTenantToken: Pick<FeishuTenantTokenService, 'getFeishuTenantAccessToken'>
}

// ── 类型定义 ──────────────────────────────────────────────────

export interface SabioFeishuUser {
  id: string
  name: string
  kind: string
  avatar: string | null
}

export type FeishuResolvedUser = {
  unionId: string
  name?: string
  avatar?: string
  email?: string
  mobile?: string
}

/** 将既有 Sabio person 用户绑定到飞书身份所需的数据。 */
export interface BindSabioUserToFeishuInput {
  userId: string
  unionId: string
  name: string
  email?: string
  /** 由调用方定义的渠道绑定扩展信息，服务不解释其中的业务字段。 */
  bindingConfig?: Readonly<Record<string, unknown>>
}

// ── 飞书主应用配置 ────────────────────────────────────────────

const FEISHU_APP_ID = process.env.SABIO_FEISHU_APP_ID ?? ''
const FEISHU_APP_SECRET = process.env.SABIO_FEISHU_APP_SECRET ?? ''

export function createFeishuIdentityService(dependencies: FeishuIdentityServiceDependencies) {
  const db = dependencies.database

  async function findSabioUserIdByFeishuUnionId(unionId: string): Promise<string | null> {
    const [binding] = await db.select({ owner_id: channelBindings.owner_id })
      .from(channelBindings)
      .where(and(
        eq(channelBindings.channel, 'feishu'),
        eq(channelBindings.owner_type, 'person'),
        eq(channelBindings.external_id, unionId),
      ))
      .limit(1)
    return binding?.owner_id ?? null
  }

  /** 飞书集成是否已配置（appId + appSecret 均非空） */
  function isFeishuConfigured(): boolean {
    return !!(FEISHU_APP_ID && FEISHU_APP_SECRET)
  }

  /** 为指定 Sabio person 幂等写入飞书绑定，供所有身份解析入口复用。 */
  async function upsertFeishuBindingForUser(input: BindSabioUserToFeishuInput, db: Pick<Db, 'select' | 'insert' | 'update'>): Promise<void> {
    const userId = input.userId.trim()
    const unionId = input.unionId.trim()
    if (!userId) throw new Error('Sabio user ID is required for Feishu binding')
    if (!unionId) throw new Error('Feishu union ID is required for binding')

    /** 查询 owner 与 external 两个唯一键可能命中的绑定。 */
    async function loadBindings() {
      const [ownerBinding, externalBinding] = await Promise.all([
        db.select({
          id: channelBindings.id,
          owner_id: channelBindings.owner_id,
          external_id: channelBindings.external_id,
          config: channelBindings.config,
        }).from(channelBindings).where(and(
          eq(channelBindings.channel, 'feishu'),
          eq(channelBindings.owner_type, 'person'),
          eq(channelBindings.owner_id, userId),
        )).limit(1).then(rows => rows[0]),
        db.select({
          id: channelBindings.id,
          owner_id: channelBindings.owner_id,
          external_id: channelBindings.external_id,
          config: channelBindings.config,
        }).from(channelBindings).where(and(
          eq(channelBindings.channel, 'feishu'),
          eq(channelBindings.owner_type, 'person'),
          eq(channelBindings.external_id, unionId),
        )).limit(1).then(rows => rows[0]),
      ])
      return { ownerBinding, externalBinding }
    }

    /** 校验双向唯一映射，并返回可以幂等更新的现有绑定。 */
    function resolveExistingBinding(bindings: Awaited<ReturnType<typeof loadBindings>>) {
      if (bindings.ownerBinding && bindings.ownerBinding.external_id !== unionId) {
        throw new Error(`Sabio user already has another Feishu binding: ${userId}`)
      }
      if (bindings.externalBinding && bindings.externalBinding.owner_id !== userId) {
        throw new Error(`Feishu union ID already belongs to another Sabio user: ${unionId}`)
      }
      return bindings.ownerBinding ?? bindings.externalBinding
    }

    /** 保留存量附属信息，并合并调用方提供的渠道扩展配置。 */
    async function updateBinding(binding: NonNullable<Awaited<ReturnType<typeof loadBindings>>['ownerBinding']>): Promise<void> {
      await db.update(channelBindings).set({
        config: {
          ...(binding.config ?? {}),
          ...(input.bindingConfig ?? {}),
          name: input.name,
          ...(input.email ? { email: input.email } : {}),
        },
        updated_at: Date.now(),
      }).where(eq(channelBindings.id, binding.id))
    }

    const existingBinding = resolveExistingBinding(await loadBindings())
    if (existingBinding) {
      await updateBinding(existingBinding)
      return
    }

    const now = Date.now()
    try {
      await db.insert(channelBindings).values({
        id: `cb_${nanoid(16)}`,
        owner_type: 'person',
        owner_id: userId,
        channel: 'feishu',
        external_id: unionId,
        config: {
          ...(input.bindingConfig ?? {}),
          name: input.name,
          ...(input.email ? { email: input.email } : {}),
        },
        created_at: now,
        updated_at: now,
      })
    } catch (error) {
      // 并发请求可能先写入同一唯一键；复查后仅接受完全相同的目标映射。
      const concurrentBinding = resolveExistingBinding(await loadBindings())
      if (!concurrentBinding) throw error
      await updateBinding(concurrentBinding)
    }
  }

  /**
   * 将既有 Sabio person 用户绑定到飞书 unionId。
   *
   * 相同绑定会合并配置并更新时间；任一侧已经绑定到其他身份时拒绝覆盖，避免账号串绑。
   */
  async function bindSabioUserToFeishuIdentity(input: BindSabioUserToFeishuInput): Promise<void> {
    await upsertFeishuBindingForUser(input, db)
  }

  // ── 飞书 API 调用 ─────────────────────────────────────────────

  interface FeishuDirectoryUserResp {
    code: number
    msg: string
    data?: {
      user?: {
        union_id?: string
        status?: {
          is_activated?: boolean
          is_frozen?: boolean
          is_resigned?: boolean
          is_exited?: boolean
          is_unjoin?: boolean
        }
        name?: string
        en_name?: string
        email?: string
        enterprise_email?: string
        mobile?: string
        avatar?: {
          avatar_72?: string
          avatar_240?: string
          avatar_640?: string
          avatar_origin?: string
        }
        avatar_url?: string
        avatar_thumb?: string
        avatar_middle?: string
        avatar_big?: string
      }
    }
  }

  /** 使用飞书主应用凭据获取由通用服务缓存的租户访问凭证。 */
  async function getTenantAccessToken(): Promise<string> {
    return dependencies.feishuTenantToken.getFeishuTenantAccessToken({
      appId: FEISHU_APP_ID,
      appSecret: FEISHU_APP_SECRET,
    })
  }

  let mainTenantKey: Promise<string> | undefined

  async function queryMainTenantKey(): Promise<string> {
    const tenantAccessToken = await getTenantAccessToken()
    const resp = await fetch('https://open.feishu.cn/open-apis/tenant/v2/tenant/query', {
      headers: { Authorization: `Bearer ${tenantAccessToken}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!resp.ok) throw new Error(`Feishu tenant HTTP ${resp.status}`)
    const json = await resp.json() as { code: number; data?: { tenant?: { tenant_key?: string } } }
    if (json.code !== 0) throw new Error(`Feishu tenant error ${json.code}`)
    const key = json.data?.tenant?.tenant_key
    if (typeof key !== 'string' || !key.trim()) throw new Error('Feishu tenant key unavailable')
    return key.trim()
  }

  function getMainTenantKey(): Promise<string> {
    mainTenantKey ??= queryMainTenantKey().catch(error => {
      mainTenantKey = undefined
      throw error
    })
    return mainTenantKey
  }

  function pickFeishuAvatar(user: NonNullable<NonNullable<FeishuDirectoryUserResp['data']>['user']>): string {
    return user.avatar?.avatar_240
      || user.avatar?.avatar_640
      || user.avatar?.avatar_origin
      || user.avatar?.avatar_72
      || user.avatar_middle
      || user.avatar_url
      || user.avatar_big
      || user.avatar_thumb
      || ''
  }

  async function fetchFeishuDirectoryUserByUnionId(
    unionId: string,
  ): Promise<Omit<FeishuResolvedUser, 'unionId'> | null> {
    const tenantAccessToken = await getTenantAccessToken()
    const resp = await fetch(`https://open.feishu.cn/open-apis/contact/v3/users/${encodeURIComponent(unionId)}?user_id_type=union_id`, {
      headers: { Authorization: `Bearer ${tenantAccessToken}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!resp.ok) throw new Error(`Feishu directory HTTP ${resp.status}`)
    const json = await resp.json() as FeishuDirectoryUserResp
    if (json.code !== 0) throw new Error(`Feishu directory error ${json.code}`)

    const user = json.data?.user
    if (!user || user.union_id !== unionId || user.status?.is_activated !== true
      || user.status.is_frozen || user.status.is_resigned || user.status.is_exited || user.status.is_unjoin) return null
    return {
      name: user.name || user.en_name || undefined,
      avatar: pickFeishuAvatar(user) || undefined,
      email: user.email || user.enterprise_email || undefined,
      mobile: user.mobile || undefined,
    }
  }

  // ── 核心：用户解析与创建 ──────────────────────────────────────

  /**
   * 通过飞书 unionId 查找或创建 sabio person 账号。
   *
   * 若 channel_bindings 中已有映射则更新名称/头像/配置；
   * 否则创建新的 sabio person + channel_binding。
   */
  async function resolveSabioUserByFeishuUnionId(input: {
    unionId: string
    name: string
    avatar?: string
    email?: string
    bindingConfig?: Readonly<Record<string, unknown>>
  }): Promise<SabioFeishuUser> {
    const { unionId, name, avatar, email, bindingConfig } = input
    const existingBinding = (await db
      .select({ owner_id: channelBindings.owner_id })
      .from(channelBindings)
      .where(
        and(
          eq(channelBindings.channel, 'feishu'),
          eq(channelBindings.owner_type, 'person'),
          eq(channelBindings.external_id, unionId),
        )
      )
      .limit(1)
    )[0]

    const sabioUserId = existingBinding?.owner_id ?? `feishu_${nanoid(12)}`
    await db.transaction(async transaction => {
      if (existingBinding) {
        await transaction.update(users)
          .set({ name, avatar: avatar || undefined })
          .where(eq(users.id, sabioUserId))
      } else {
        await transaction.insert(users).values({
          id: sabioUserId,
          name,
          avatar: avatar || undefined,
          kind: 'person',
        })
      }
      await upsertFeishuBindingForUser({ userId: sabioUserId, unionId, name, email, bindingConfig }, transaction)
    })

    const user = (await db
      .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
      .from(users)
      .where(eq(users.id, sabioUserId))
    )[0]

    if (!user) {
      throw new Error('用户数据异常')
    }

    return { id: user.id, name: user.name, kind: user.kind, avatar: user.avatar }
  }

  return {
    findSabioUserIdByFeishuUnionId,
    isFeishuConfigured,
    getTenantAccessToken,
    getMainTenantKey,
    fetchFeishuDirectoryUserByUnionId,
    bindSabioUserToFeishuIdentity,
    resolveSabioUserByFeishuUnionId,
  }
}

/** 飞书身份服务类型。 */
export type FeishuIdentityService = ReturnType<typeof createFeishuIdentityService>
