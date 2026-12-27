import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const frontend = process.env.FRONTEND_URL || 'http://127.0.0.1:5178'
const avatar = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="green"/></svg>')
const self = { id: 'e2e_user', name: '测试用户', kind: 'person', avatar }
const peer = { id: 'main', name: '七仔', kind: 'agent', avatar }
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL })

try {
  for (const kind of ['direct', 'group']) {
    for (const withAvatar of [true, false]) {
      const page = await browser.newPage()
      const currentUser = { ...self, avatar: withAvatar ? avatar : null }
      const contact = { ...peer, avatar: withAvatar ? avatar : null }
      await page.addInitScript(user => {
        localStorage.setItem('tc_token', 'mock-profile-token')
        localStorage.setItem('tc_user', JSON.stringify(user))
      }, currentUser)
      await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname
        let body = {}
        if (path === '/api/auth/me') body = currentUser
        else if (path === '/api/users') body = [contact]
        else if (path === '/api/groups') body = [{ id: 'e2e-test', name: 'E2E测试群' }]
        else if (path.endsWith('/members')) body = { members: [currentUser, contact], created_by: self.id }
        else if (path.startsWith('/api/messages/')) body = {
          data: [self, peer].map((user, index) => ({
            id: `profile-${user.id}`, from: user.id, to: kind === 'direct' ? (user.id === self.id ? peer.id : self.id) : 'e2e-test',
            kind, content: '成员资料回归测试', ts: Date.now() + index,
          })),
          hasMore: false,
        }
        await route.fulfill({ json: body })
      })
      await page.routeWebSocket('**/ws/**', socket => {
        socket.onMessage(message => {
          if (JSON.parse(String(message)).type === 'ping') socket.send(JSON.stringify({ type: 'pong' }))
        })
      })
      await page.goto(`${frontend}/chat/${kind}/${kind === 'direct' ? peer.id : 'e2e-test'}`)
      await page.locator('.chat-input').waitFor()
      await page.waitForFunction(() => document.querySelector('.chat-window-title')?.textContent?.includes('七仔') || document.querySelector('.chat-window-title')?.textContent?.includes('E2E测试群'))
      for (const user of [currentUser, contact]) {
        const message = page.locator(`[data-msg-id="profile-${user.id}"]`)
        await message.waitFor()
        assert.equal((await message.locator('.chat-header > span').first().innerText()).trim(), user.id === self.id ? '我' : peer.name)
        const image = message.locator('.chat-image img')
        const initial = message.locator('.chat-image span')
        if (withAvatar) {
          await image.waitFor()
          assert.equal(await image.getAttribute('src'), avatar, `${kind}: ${user.id} avatar`)
          assert.equal(await image.evaluate(element => element.complete && element.naturalWidth > 0), true)
          assert.equal(await initial.count(), 0, `${kind}: avatar must not also show initials`)
        } else {
          assert.equal(await image.count(), 0)
          assert.equal(await initial.innerText(), user.name[0], `${kind}: ${user.id} name initial`)
        }
      }
      if (kind === 'direct') {
        assert.equal(await page.locator('.chat-window-header img').count(), withAvatar ? 1 : 0)
      }
      console.log(`PASS ${kind} profiles ${withAvatar ? 'with avatars' : 'with name initials'}`)
      await page.close()
    }
  }
} finally {
  await browser.close()
}
