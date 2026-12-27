/** OIDC 配置解析和短时 Cookie 安全边界测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { getOidcCookieKeyMaterial, loadOidcProviders } from '../src/config/oidc.js'
import { getSafeOidcRedirect } from '../src/routes/oidcAuth.js'
import { createOidcCookieService, type OidcTransaction } from '../src/services/oidcCookie.js'

const SECRET = 'test-secret-with-at-least-32-characters'

test('OIDC Provider 配置支持多个 Provider 并生成默认按钮文字', () => {
  const providers = loadOidcProviders(JSON.stringify([
    {
      id: 'example',
      name: '示例',
      issuer: 'https://login.example.org',
      clientId: 'sabio',
      clientSecret: 'secret',
      tokenEndpointAuthMethod: 'client_secret_basic',
      scopes: ['openid', 'profile'],
    },
    {
      id: 'public_provider',
      name: 'Public Provider',
      buttonText: '企业账号登录',
      issuer: 'https://accounts.example.com',
      clientId: 'public-client',
      tokenEndpointAuthMethod: 'none',
      scopes: ['openid'],
    },
  ]))

  assert.equal(providers.length, 2)
  assert.equal(providers[0].buttonText, '使用示例登录')
  assert.equal(providers[1].buttonText, '企业账号登录')
})

test('OIDC Provider 缺少 openid scope 时拒绝启动', () => {
  assert.throws(() => loadOidcProviders(JSON.stringify([{
    id: 'invalid',
    name: 'Invalid',
    issuer: 'https://accounts.example.com',
    clientId: 'client',
    tokenEndpointAuthMethod: 'none',
    scopes: ['profile'],
  }])), /必须包含 openid/)
})

test('OIDC Provider 拒绝重复 ID、缺少密钥和不安全 issuer', () => {
  const provider = {
    id: 'provider',
    name: 'Provider',
    issuer: 'https://accounts.example.com',
    clientId: 'client',
    clientSecret: 'secret',
  }
  assert.throws(() => loadOidcProviders(JSON.stringify([provider, provider])), /Provider id 重复/)
  assert.throws(() => loadOidcProviders(JSON.stringify([{ ...provider, clientSecret: undefined }])), /必须配置 clientSecret/)
  assert.throws(() => loadOidcProviders(JSON.stringify([{ ...provider, issuer: 'http://accounts.example.com' }])), /必须使用 HTTPS/)
})

test('OIDC Cookie 密钥材料复用强 JWT Secret', () => {
  assert.equal(getOidcCookieKeyMaterial(SECRET), SECRET)
  assert.throws(() => getOidcCookieKeyMaterial('short-secret'), /SABIO_JWT_SECRET 至少需要 32 个字符/)
  assert.throws(() => getOidcCookieKeyMaterial(''), /SABIO_JWT_SECRET 至少需要 32 个字符/)
})

const TRANSACTION: OidcTransaction = {
  providerId: 'example',
  state: 'state-1',
  nonce: 'nonce-1',
  codeVerifier: 'verifier-1',
  target: 'chat',
  redirect: '/chat',
}

test('OIDC Cookie 服务可解密且不能跨用途使用', () => {
  const service = createOidcCookieService(SECRET)
  const encrypted = service.createTransaction(TRANSACTION)
  assert.equal(encrypted.maxAgeSeconds, 300)
  assert.deepEqual(service.readTransaction(encrypted.value), TRANSACTION)
  assert.throws(() => service.readSession(encrypted.value), /purpose/)
})

test('OIDC Cookie 服务拒绝篡改和过期内容', () => {
  let currentTime = 1_000
  const service = createOidcCookieService(SECRET, () => currentTime)
  const encrypted = service.createTransaction(TRANSACTION).value
  const tampered = `${encrypted.slice(0, -1)}${encrypted.endsWith('a') ? 'b' : 'a'}`
  assert.throws(() => service.readTransaction(tampered))

  currentTime += 5 * 60 * 1000 + 1
  assert.throws(() => service.readTransaction(encrypted), /expired/)
})

test('OIDC redirect 只接受目标应用区域内的站内路径', () => {
  assert.equal(getSafeOidcRedirect('/chat/room?id=1', 'chat'), '/chat/room?id=1')
  assert.equal(getSafeOidcRedirect('/admin/users', 'admin'), '/admin/users')
  assert.equal(getSafeOidcRedirect('/admin', 'chat'), '/chat')
  assert.equal(getSafeOidcRedirect('/chat', 'admin'), '/admin')
  assert.equal(getSafeOidcRedirect('/chatty', 'chat'), '/chat')
  assert.equal(getSafeOidcRedirect('/administrator', 'admin'), '/admin')
  assert.equal(getSafeOidcRedirect('//evil.example/chat', 'chat'), '/chat')
  assert.equal(getSafeOidcRedirect('https://evil.example/admin', 'admin'), '/admin')
})
