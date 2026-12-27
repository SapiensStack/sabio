/** 标准 OIDC 身份与 Sabio person 用户之间的映射服务。 */
import { createHash } from 'crypto'
import { and, eq } from 'drizzle-orm'
import type { AppCradle } from '../di/types.js'
import { channelBindings, companies, users } from '../db/schema.js'

export interface OidcIdentityClaims {
  sub: string
  name?: string
  preferred_username?: string
  email?: string
  picture?: string
  [claim: string]: unknown
}

export interface SabioOidcUser {
  id: string
  name: string
  kind: 'person'
  avatar: string | null
  default_company_id: string | null
}

/** OIDC 身份解析结果，用于区分首次注册与已有用户登录。 */
export interface OidcIdentityResolution {
  user: SabioOidcUser
  registered: boolean
}

/** OIDC 身份首次注册时解析存量 Sabio 用户的回调。 */
export interface OidcIdentityRegistrationOptions {
  resolveRegistrationUser?: () => Promise<string | null>
}

/** OIDC 身份映射服务依赖。 */
interface OidcIdentityDependencies {
  database: AppCradle['database']
}

/** 创建 OIDC 身份映射服务。 */
export function createOidcIdentityService(dependencies: OidcIdentityDependencies) {
  const { database } = dependencies

  /** Provider 与 Issuer 共同参与哈希，避免不同身份源的相同 sub 串号。 */
  function identityHash(providerId: string, issuer: string, subject: string): string {
    return createHash('sha256').update(`${providerId}\0${issuer}\0${subject}`, 'utf8').digest('hex')
  }

  /** 返回用户及其默认公司。 */
  async function loadUser(userId: string): Promise<SabioOidcUser> {
    const user = (await database
      .select({ id: users.id, name: users.name, kind: users.kind, avatar: users.avatar })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.kind, 'person')))
      .limit(1))[0]
    if (!user || user.kind !== 'person') throw new Error('OIDC user data invalid')

    const defaultCompany = (await database
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.owner_id, user.id), eq(companies.is_default, 1)))
      .limit(1))[0]
    return { ...user, kind: 'person', default_company_id: defaultCompany?.id ?? null }
  }

  /** 按 OIDC 主体查找或创建 Sabio person，并允许 Provider 在首次注册时复用存量用户。 */
  async function resolveOidcUser(
    providerId: string,
    issuer: string,
    claims: OidcIdentityClaims,
    options: OidcIdentityRegistrationOptions = {},
  ): Promise<OidcIdentityResolution> {
    if (!claims.sub?.trim()) throw new Error('OIDC subject missing')

    const channel = `oidc_${providerId}`
    const hash = identityHash(providerId, issuer, claims.sub.trim())
    const existing = (await database
      .select({ ownerId: channelBindings.owner_id })
      .from(channelBindings)
      .where(and(
        eq(channelBindings.channel, channel),
        eq(channelBindings.owner_type, 'person'),
        eq(channelBindings.external_id, hash),
      ))
      .limit(1))[0]

    const displayName = [claims.name, claims.preferred_username, claims.email, claims.sub]
      .find(value => typeof value === 'string' && !!value.trim())!.trim()
    const avatar = typeof claims.picture === 'string' && claims.picture.trim()
      ? claims.picture.trim()
      : null

    if (existing) {
      await database.update(users).set({ name: displayName, avatar }).where(eq(users.id, existing.ownerId))
      return { user: await loadUser(existing.ownerId), registered: false }
    }

    const resolvedUserId = await options.resolveRegistrationUser?.() ?? null
    if (resolvedUserId) await loadUser(resolvedUserId)

    const defaultUserId = `oidc_${hash.slice(0, 40)}`
    const userId = resolvedUserId ?? defaultUserId
    const now = Date.now()
    await database.transaction(async transaction => {
      if (!resolvedUserId) {
        await transaction.insert(users).values({
          id: userId,
          name: displayName,
          avatar,
          kind: 'person',
        }).onDuplicateKeyUpdate({ set: { name: displayName, avatar } })
      }
      await transaction.insert(channelBindings).values({
        id: `oidc_${hash.slice(0, 48)}`,
        owner_type: 'person',
        owner_id: userId,
        channel,
        external_id: hash,
        config: {
          providerId,
          issuer,
          subject: claims.sub,
          name: displayName,
          ...(claims.email ? { email: claims.email } : {}),
        },
        created_at: now,
        updated_at: now,
      }).onDuplicateKeyUpdate({ set: {
        config: {
          providerId,
          issuer,
          subject: claims.sub,
          name: displayName,
          ...(claims.email ? { email: claims.email } : {}),
        },
        updated_at: now,
      } })
    })

    // 并发注册时唯一键可能已由另一请求写入，以数据库中的最终 owner 为准。
    const registeredBinding = (await database
      .select({ ownerId: channelBindings.owner_id })
      .from(channelBindings)
      .where(and(
        eq(channelBindings.channel, channel),
        eq(channelBindings.owner_type, 'person'),
        eq(channelBindings.external_id, hash),
      ))
      .limit(1))[0]
    if (!registeredBinding) throw new Error('OIDC identity binding missing after registration')

    await database.update(users).set({ name: displayName, avatar }).where(eq(users.id, registeredBinding.ownerId))
    return { user: await loadUser(registeredBinding.ownerId), registered: true }
  }

  return { resolveOidcUser }
}

/** OIDC 身份映射服务公开类型。 */
export type OidcIdentityService = ReturnType<typeof createOidcIdentityService>
