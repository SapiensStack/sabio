import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const frontend = process.env.FRONTEND_URL || 'http://127.0.0.1:5178'
const self = { id: 'embed-ui-person', name: '测试用户', kind: 'person' }
const peer = { id: 'embed-ui-agent', name: '聊天助手', kind: 'agent' }
const question = {
  id: 'embed-ui-question', kind: 'question', title: '需要补充的信息',
  input: { questions: [{ header: '反馈详情', question: '请补充信息', options: [], placeholder: '填写补充内容' }] },
}
const messages = [
  { id: 'other-message', from: peer.id, to: self.id, kind: 'direct', content: '回复内容 **Markdown**\n\n```js\nconst value = 42\n```', ts: Date.now() },
  { id: 'own-message', from: self.id, to: peer.id, kind: 'direct', content: '这是一条用户反馈', ts: Date.now() },
  { id: 'question-message', from: peer.id, to: self.id, kind: 'direct', content: `![](sabio://paseo-permission/v1?d=${encodeURIComponent(JSON.stringify(question))})`, ts: Date.now() },
]
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL })

async function createPage() {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    localStorage.setItem('sabio:client-settings', JSON.stringify({ theme: 'dracula' }))
  })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    let body = {}
    if (path === '/api/auth/me') body = self
    else if (path === '/api/users') body = [peer]
    else if (path === '/api/groups' && route.request().method() === 'POST') body = { id: 'embed-ui-group', name: '测试群' }
    else if (path === '/api/groups') body = [{ id: 'embed-ui-group', name: '测试群' }]
    else if (path.endsWith('/members')) body = { members: [self, peer], created_by: self.id }
    else if (path.startsWith('/api/messages/')) body = { data: messages, hasMore: false }
    await route.fulfill({ json: body })
  })
  await page.routeWebSocket('**/ws/**', socket => {
    socket.onMessage(message => {
      const data = JSON.parse(String(message))
      if (data.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }))
    })
  })
  await page.route(`${frontend}/embed-ui-host`, route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><div id="host">宿主页面</div><iframe style="display:block;border:0;width:100%;height:650px"></iframe></body></html>',
  }))
  await page.goto(`${frontend}/embed-ui-host`)
  return page
}

async function openEmbed(page, { theme, kind = 'direct', authorize = true } = {}) {
  await page.evaluate(({ theme, kind, authorize, peerId }) => {
    window.addEventListener('message', event => {
      if (event.data.type !== 'sabio:auth-request' || !authorize) return
      event.source.postMessage({
        type: 'sabio:auth-response', requestId: event.data.requestId,
        auth: { type: 'person', token: 'mock-ui-token' },
        chat: { kind, peerId }, options: { theme },
      }, window.location.origin)
    })
    document.querySelector('iframe').src = `/embed/chat?parentOrigin=${encodeURIComponent(location.origin)}`
  }, { theme, kind, authorize, peerId: peer.id })
  const frame = page.frameLocator('iframe')
  await frame.locator(authorize ? '.chat-input' : '.embed-status').waitFor()
  return frame
}

async function style(locator) {
  return locator.evaluate(async element => {
    await Promise.all(element.getAnimations().map(animation => animation.finished))
    const computed = getComputedStyle(element)
    return { background: computed.backgroundColor, color: computed.color, height: computed.height, fontSize: computed.fontSize, lineHeight: computed.lineHeight, radius: computed.borderRadius }
  })
}

try {
  for (const [theme, expectedButton, expectedText] of [
    [undefined, 'rgb(0, 132, 131)', 'rgb(255, 255, 255)'],
    ['dracula', 'rgb(0, 255, 238)', 'rgb(0, 53, 49)'],
  ]) {
    const page = await createPage()
    const frame = await openEmbed(page, { theme })
    await frame.locator('.chat-input').fill('待发送的反馈')
    const button = frame.locator('.chat-composer .btn-primary:not(:disabled)')
    await button.waitFor()
    assert.deepEqual(await style(button), {
      background: expectedButton, color: expectedText, height: '24px', fontSize: '14px', lineHeight: '20px', radius: '4px',
    })
    await button.hover()
    assert.equal((await style(button)).background, theme ? 'rgb(110, 255, 245)' : 'rgb(0, 124, 123)')
    await page.mouse.move(0, 0)
    assert.equal(await frame.locator('html').getAttribute('data-theme'), 'dracula')
    assert.equal(await frame.locator('.embed-chat').getAttribute('data-theme'), theme || 'light')
    await frame.locator('.bubble-other').first().waitFor()
    await frame.locator('input.input').waitFor()
    assert.equal((await style(frame.locator('input.input'))).height, '24px')
    assert.equal((await style(frame.locator('.bubble-other').first())).background, theme ? 'rgb(12, 23, 31)' : 'rgb(255, 255, 255)')
    for (const width of [360, 480, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      assert.equal(await frame.locator('body').evaluate(element => element.scrollWidth <= innerWidth), true, `overflow at ${width}`)
      assert.equal(await frame.locator('.chat-input').innerText(), '待发送的反馈')
      if (width === 360 && process.env.SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/sabio-embed-narrow-${theme || 'light'}.png` })
    }
    await button.focus()
    assert.equal(await button.evaluate(element => getComputedStyle(element).outlineStyle), 'solid')
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/sabio-embed-${theme || 'light'}.png` })
    if (!theme) {
      await frame.locator('body').evaluate(async () => {
        const { useAuthStore } = await import('/src/stores/auth.ts')
        useAuthStore().token = 'mock-ui-token'
        const router = document.querySelector('#app').__vue_app__.config.globalProperties.$router
        await router.push('/chat/direct/embed-ui-agent')
      })
      await frame.locator('[data-embed-chat]').waitFor({ state: 'detached' })
      await frame.locator('.chat-input').waitFor()
      assert.equal(await frame.locator('[data-embed-chat]').count(), 0)
      assert.equal((await style(frame.locator('.chat-composer .btn-primary'))).height, '32px')
      assert.equal(await frame.locator('body').evaluate(element => getComputedStyle(element).getPropertyValue('--embed-brand').trim()), '')
    }
    await page.close()
  }

  const groupPage = await createPage()
  const groupFrame = await openEmbed(groupPage, { kind: 'group' })
  await groupFrame.locator('body').evaluate(async () => {
    const { useToast } = await import('/src/composables/useToast.ts')
    useToast().error('模拟发送失败')
  })
  await groupFrame.locator('.embed-chat .alert-error').waitFor()
  assert.equal(await groupFrame.locator('.alert-error').count(), 1)
  assert.equal((await style(groupFrame.locator('.alert-error'))).background, 'rgb(255, 255, 255)')
  await groupFrame.locator('[data-testid="btn-reset"]').click()
  await groupFrame.locator('.embed-chat .reset-popover').waitFor()
  assert.equal((await style(groupFrame.locator('.reset-popover'))).background, 'rgb(255, 255, 255)')
  await groupFrame.locator('.chat-input').fill('')
  await groupFrame.locator('.chat-input').press('@')
  await groupFrame.locator('.embed-chat .tribute-container:visible').first().waitFor()
  await groupPage.close()

  const statusPage = await createPage()
  const statusFrame = await openEmbed(statusPage, { authorize: false })
  assert.equal((await style(statusFrame.locator('.embed-status'))).background, 'rgb(245, 248, 249)')
  await statusPage.goto(`${frontend}/embed/chat`)
  await statusPage.getByText('聊天加载失败').waitFor()
  assert.equal((await style(statusPage.getByRole('button', { name: '重新授权' }))).height, '24px')
  await statusPage.goto(`${frontend}/login`)
  assert.equal(await statusPage.locator('[data-embed-chat]').count(), 0)
  assert.equal(await statusPage.locator('html').getAttribute('data-theme'), 'dracula')
  assert.equal(await statusPage.locator('body').evaluate(element => getComputedStyle(element).getPropertyValue('--embed-brand').trim()), '')
  await statusPage.close()
  console.log('PASS: embed light/dark computed styles, 5 viewport widths, draft/focus, group popovers, loading/error and normal-route isolation (mock API/WS).')
} finally {
  await browser.close()
}
