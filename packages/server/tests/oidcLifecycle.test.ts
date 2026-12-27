/** OIDC 生命周期扩展与示例 Provider Hook 测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { FastifyBaseLogger } from 'fastify'
import type { AppCradle } from '../src/di/types.js'
import type {
  ExternalPluginContext,
  OidcLifecycleContext,
  OidcLifecycleHookContribution,
  OidcRegistrationContext,
  OidcRegistrationUserResolution,
} from '../src/plugin/core/types.js'
import { createOidcLifecycleService } from '../src/plugin/core/oidcLifecycle.js'

/** 创建不输出日志的最小生命周期上下文。 */
function createContext(providerId = 'example'): OidcLifecycleContext {
  return {
    provider: { id: providerId, issuer: 'https://login.example.org' },
    user: {
      id: 'oidc-user',
      name: 'OIDC User',
      kind: 'person',
      avatar: null,
      default_company_id: null,
    },
    claims: { sub: 'subject-1', name: 'OIDC User' },
    tokens: { accessToken: 'access-token' },
    log: { warn() {} } as unknown as FastifyBaseLogger,
  }
}

/** 从完整生命周期上下文中提取注册用户解析阶段可见的字段。 */
function createRegistrationContext(providerId = 'example'): OidcRegistrationContext {
  const { user: _user, registrationData: _registrationData, ...context } = createContext(providerId)
  return context
}

test('OIDC 生命周期执行器使用注入依赖并快照贡献列表', async () => {
  let resolvedMarker = ''
  const contributions: OidcLifecycleHookContribution[] = [{
    id: 'dependency-probe',
    failureMode: 'fail-login',
    onLoginSuccess(_context, dependencies) {
      resolvedMarker = (dependencies as unknown as { marker: string }).marker
    },
  }]
  const lifecycle = createOidcLifecycleService(
    contributions,
    { marker: 'container-dependency' } as unknown as AppCradle,
  )
  contributions.push({
    id: 'late-contribution',
    failureMode: 'fail-login',
    onLoginSuccess() {
      resolvedMarker = 'late-contribution-ran'
    },
  })

  await lifecycle.runLoginSuccess(createContext())

  assert.equal(resolvedMarker, 'container-dependency')
})

test('OIDC 生命周期 Hook 按注册顺序和 Provider 执行', async () => {
  const calls: string[] = []
  const lifecycle = createOidcLifecycleService([
    {
      id: 'all-providers',
      failureMode: 'fail-login',
      onRegisterSuccess: () => calls.push('register:all'),
      onLoginSuccess: () => calls.push('login:all'),
    },
    {
      id: 'example-only',
      providerId: 'example',
      failureMode: 'fail-login',
      onRegisterSuccess: () => calls.push('register:example'),
      onLoginSuccess: () => calls.push('login:example'),
    },
    {
      id: 'other-only',
      providerId: 'other',
      failureMode: 'fail-login',
      onRegisterSuccess: () => calls.push('register:other'),
    },
  ], {} as AppCradle)

  await lifecycle.runRegisterSuccess(createContext())
  await lifecycle.runLoginSuccess(createContext())

  assert.deepEqual(calls, [
    'register:all',
    'register:example',
    'login:all',
    'login:example',
  ])
})

test('OIDC 生命周期 Hook 显式应用失败策略', async () => {
  const warnings: unknown[] = []
  const context = {
    ...createContext(),
    log: { warn: (details: unknown) => warnings.push(details) } as unknown as FastifyBaseLogger,
  }
  const calls: string[] = []
  const nonBlockingLifecycle = createOidcLifecycleService([
    {
      id: 'non-blocking',
      failureMode: 'log-and-continue',
      onLoginSuccess: () => { throw new Error('non-blocking failure') },
    },
    {
      id: 'after-failure',
      failureMode: 'fail-login',
      onLoginSuccess: () => calls.push('continued'),
    },
  ], {} as AppCradle)

  await nonBlockingLifecycle.runLoginSuccess(context)
  assert.deepEqual(calls, ['continued'])
  assert.equal(warnings.length, 1)

  const blockingLifecycle = createOidcLifecycleService([{
    id: 'blocking',
    failureMode: 'fail-login',
    onLoginSuccess: () => { throw new Error('blocking failure') },
  }], {} as AppCradle)
  await assert.rejects(
    blockingLifecycle.runLoginSuccess(context),
    /blocking failure/,
  )
})

test('OIDC 注册用户解析 Hook 返回存量用户和后续生命周期数据', async () => {
  const lifecycle = createOidcLifecycleService([
    {
      id: 'resolver',
      providerId: 'example',
      failureMode: 'fail-login',
      resolveRegistrationUser: () => ({ userId: 'existing-user', data: { marker: true } }),
    },
    {
      id: 'other-provider',
      providerId: 'other',
      failureMode: 'fail-login',
      resolveRegistrationUser: () => ({ userId: 'wrong-user' }),
    },
  ], {} as AppCradle)

  assert.deepEqual(await lifecycle.resolveRegistrationUser(createRegistrationContext()), {
    userId: 'existing-user',
    data: { marker: true },
  })
})

test('OIDC 注册用户解析 Hook 拒绝多个解析器同时认领', async () => {
  const lifecycle = createOidcLifecycleService([
    {
      id: 'first',
      failureMode: 'fail-login',
      resolveRegistrationUser: () => ({ userId: 'first-user' }),
    },
    {
      id: 'second',
      failureMode: 'fail-login',
      resolveRegistrationUser: () => ({ userId: 'second-user' }),
    },
  ], {} as AppCradle)

  await assert.rejects(
    lifecycle.resolveRegistrationUser(createRegistrationContext()),
    /multiple OIDC registration user resolvers/,
  )
})
