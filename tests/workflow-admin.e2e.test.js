import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const wfe = process.env.WFE_FRONTEND_URL || 'http://127.0.0.1:5174'
const sabio = process.env.FRONTEND_URL || 'http://127.0.0.1:5178'
const browser = await chromium.launch({ headless: true })
const steps = [
  { id: 'start', name: '开始', type: 'start', description: '' },
  { id: 'task', name: '执行任务', type: 'task', description: '', owner: 'agent', reminder: {}, dependsOn: ['start'] },
  { id: 'end', name: '完成', type: 'end', description: '', status: 'success', dependsOn: ['task'] },
]
const instance = { instance_id: 'inst-test', workflow_id: 'wf-test', workflow_name: '迁移测试流程', status: 'running', created_by: 'admin', created_at: 1700000000000, updated_at: 1700000000000 }
const definition = { workflowId: 'wf-test', name: instance.workflow_name, description: '', createdBy: 'admin', requirementFrom: 'admin', steps }
let requests = []
let empty = false
let failure = false
let historyFailure = false
let actionFailure = false
let configured = true
const page = await browser.newPage()
page.setDefaultTimeout(8000)
await page.context().route('**/api/workflow/**', async route => {
  const request = route.request()
  const url = new URL(request.url())
  requests.push({ url, method: request.method(), headers: request.headers(), body: request.postDataJSON() })
  if (failure) return route.fulfill({ status: 403, json: { error: '禁止访问' } })
  if (actionFailure && request.method() === 'POST') return route.fulfill({ status: 403, json: { error: '无权操作此实例' } })
  let body = {}
  if (url.pathname.endsWith('/instances')) body = { list: empty ? [] : [instance], total: empty ? 0 : 21, page: Number(url.searchParams.get('page')), pageSize: 20 }
  else if (url.pathname.endsWith('/history')) {
    if (historyFailure) return route.fulfill({ status: 500, json: { error: '历史加载失败' } })
    body = { history: [{ step_id: 'task', execute_seq: 2, status: 'completed', output: { result: '历史执行结果' }, inject_input: { source: '回跳输入' }, created_at: 1700000000000 }] }
  } else if (url.pathname.endsWith('/pause')) instance.status = 'paused'
  else if (url.pathname.endsWith('/resume')) instance.status = 'running'
  else if (url.pathname.endsWith('/terminate')) instance.status = 'failed'
  else if (url.pathname.includes('/templates/')) body = { templateId: 'template-test', template: definition }
  else body = { instance, definition, stepStates: [{ step_id: 'task', status: 'running', execute_seq: 2 }], edgeStates: [] }
  await route.fulfill({ json: body })
})

try {
  await page.goto(`${wfe}/web/instances`)
  await page.getByRole('heading', { name: '工作流执行' }).waitFor()
  await page.getByText(instance.workflow_name, { exact: true }).waitFor()
  assert.equal(await page.locator('header').evaluate(header => header.getBoundingClientRect().height), 48)
  assert.equal(await page.locator('main').evaluate(main => main.classList.contains('max-w-7xl')), true)
  assert.equal(await page.locator('table').evaluate(table => table.closest('.card') !== null), true)
  const [detailWindow] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('link', { name: '详情', exact: true }).click(),
  ])
  await detailWindow.locator('svg g[data-step-id="task"]').waitFor()
  assert.equal(new URL(detailWindow.url()).pathname, '/web/instances/inst-test')
  assert.equal(new URL(page.url()).pathname, '/web/instances')
  assert.equal(await detailWindow.evaluate(() => window.opener), null)
  assert.equal(await detailWindow.locator('header').evaluate(header => header.getBoundingClientRect().height), 48)
  const initialTheme = await detailWindow.locator('html').getAttribute('data-theme')
  const toggleTitle = initialTheme === 'dark' ? '切换为亮色模式' : '切换为暗色模式'
  const themeToggle = detailWindow.getByTitle(toggleTitle, { exact: true })
  assert.equal((await themeToggle.innerText()).trim(), initialTheme === 'dark' ? '☀️' : '🌙')
  await themeToggle.click()
  assert.equal(await detailWindow.locator('html').getAttribute('data-theme'), initialTheme === 'dark' ? 'light' : 'dark')
  await detailWindow.getByTitle(initialTheme === 'dark' ? '切换为暗色模式' : '切换为亮色模式', { exact: true }).click()
  await detailWindow.close()
  assert.equal(await page.getByRole('button', { name: '暂停', exact: true }).count(), 0)
  await page.getByLabel('Workflow ID').fill('wf-test')
  await Promise.all([
    page.waitForResponse(response => response.url().includes('workflowId=wf-test')),
    page.getByRole('button', { name: '查询', exact: true }).click(),
  ])
  assert.equal(requests.at(-1).url.searchParams.get('workflowId'), 'wf-test')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).searchParams.get('page') === '2'),
    page.getByRole('button', { name: '下一页' }).click(),
  ])
  assert.equal(requests.at(-1).url.searchParams.get('page'), '2')
  empty = true
  await page.getByRole('button', { name: '重置', exact: true }).click()
  await page.getByText('暂无工作流实例').waitFor()
  empty = false
  await page.goto(`${wfe}/web/instances/inst-test`)
  await page.locator('svg g[data-step-id="task"]').click()
  await page.getByText('历史执行结果', { exact: false }).waitFor()
  await page.getByText('回跳输入', { exact: false }).waitFor()
  const transforms = await page.locator('svg g[data-step-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')))
  assert.equal(transforms.length, 3)
  await page.goto(`${wfe}/web/templates/template-test`)
  await page.locator('svg g[data-step-id="task"]').waitFor()
  const templateTransforms = await page.locator('svg g[data-step-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')))
  assert.deepEqual(transforms, templateTransforms)
  await page.goto(`${wfe}/web/instances/inst-test`)
  historyFailure = true
  await page.locator('svg g[data-step-id="start"]').click()
  await page.getByText('历史加载失败', { exact: false }).waitFor()
  failure = true
  await page.goto(`${wfe}/web/instances`)
  await page.getByText('禁止访问', { exact: false }).waitFor()
  failure = false

  await page.addInitScript(origin => {
    if (window.location.origin !== origin) return
    const isPerson = localStorage.getItem('workflow-e2e-person') === '1'
    localStorage.setItem('tc_admin_token', 'test-admin-token')
    localStorage.setItem('tc_admin', JSON.stringify(isPerson ? { id: 'e2e_user', name: 'E2E测试用户', kind: 'person' } : { id: 'admin', name: '管理员' }))
    if (isPerson) localStorage.setItem('sabio:client-settings', JSON.stringify({ theme: 'dracula' }))
  }, new URL(sabio).origin)
  await page.route(`${sabio}/api/**`, route => {
    const path = new URL(route.request().url()).pathname
    let body = { id: 'admin', name: '管理员', kind: 'admin' }
    if (path === '/api/admin/configs') body = configured ? [{ key: 'wfe.public_url', value: wfe }] : []
    else if (path === '/api/admin/users') body = [
      { id: 'main', name: '七仔', kind: 'agent', company_id: 'company' },
      { id: 'global', name: '全局成员', kind: 'agent', company_id: null },
    ]
    return route.fulfill({ json: body })
  })
  await page.goto(`${sabio}/admin/workflows/inst-test`)
  const frame = page.frameLocator('iframe')
  await frame.locator('svg').getByText('执行任务', { exact: true }).waitFor()
  if (process.env.WORKFLOW_DETAIL_SCREENSHOT) await page.screenshot({ path: process.env.WORKFLOW_DETAIL_SCREENSHOT, fullPage: true })
  assert.equal(await page.locator('iframe').evaluate(iframe => iframe.getAttribute('src').includes('token')), false)
  assert.equal(await page.frames().find(candidate => candidate.url().startsWith(wfe)).evaluate(() => Object.values(localStorage).some(value => value.includes('test-admin-token'))), false)
  actionFailure = true
  await frame.getByRole('button', { name: '暂停', exact: true }).click()
  await frame.getByText('无权操作此实例').waitFor()
  actionFailure = false
  await frame.getByRole('button', { name: '暂停', exact: true }).click()
  await frame.getByRole('button', { name: '继续', exact: true }).waitFor()
  assert.equal(requests.findLast(request => request.url.pathname.endsWith('/pause')).headers.authorization, 'Bearer test-admin-token')
  await frame.getByRole('button', { name: '继续', exact: true }).click()
  await frame.getByRole('button', { name: '暂停', exact: true }).waitFor()
  await frame.getByRole('link', { name: '工作流执行', exact: true }).click()
  await frame.getByText(instance.workflow_name, { exact: true }).waitFor()
  await frame.getByRole('button', { name: '终止', exact: true }).click()
  await frame.getByLabel('终止原因').fill('迁移回归验证')
  await frame.getByRole('button', { name: '确认终止', exact: true }).click()
  await frame.getByText('失败', { exact: true }).last().waitFor()
  assert.deepEqual(requests.findLast(request => request.url.pathname.endsWith('/terminate')).body, { instanceId: 'inst-test', reason: '迁移回归验证' })
  assert.equal(await page.locator('iframe').getAttribute('src').then(src => src.includes('token')), false)
  await page.goto(`${sabio}/admin/workflows`)
  await page.frameLocator('iframe').getByRole('heading', { name: '工作流执行' }).waitFor()
  assert.equal(await page.frameLocator('iframe').locator('header').count(), 0)
  assert.equal(await page.frameLocator('iframe').getByRole('heading', { name: '工作流执行' }).evaluate(heading => heading.getBoundingClientRect().left), 24)
  const [embeddedDetailWindow] = await Promise.all([
    page.context().waitForEvent('page'),
    page.frameLocator('iframe').getByRole('link', { name: '详情', exact: true }).click(),
  ])
  await embeddedDetailWindow.locator('svg g[data-step-id="task"]').waitFor()
  assert.equal(new URL(embeddedDetailWindow.url()).pathname, '/web/instances/inst-test')
  assert.equal(new URL(page.url()).pathname, '/admin/workflows')
  await embeddedDetailWindow.close()
  assert.ok((await page.locator('iframe').boundingBox()).height > 500)
  if (process.env.WORKFLOW_SCREENSHOT) await page.screenshot({ path: process.env.WORKFLOW_SCREENSHOT, fullPage: true })
  configured = false
  await page.reload()
  await page.getByText('未配置 WFE 公开地址', { exact: false }).waitFor()
  configured = true
  await page.evaluate(() => localStorage.setItem('workflow-e2e-person', '1'))
  await page.reload()
  const personFrame = page.frameLocator('iframe')
  await personFrame.getByRole('combobox', { name: '创建人' }).waitFor()
  await personFrame.getByRole('option', { name: '七仔（main）', exact: true }).waitFor({ state: 'attached' })
  assert.equal(await personFrame.getByRole('option', { name: '全局成员', exact: false }).count(), 0)
  assert.equal(await personFrame.getByRole('button', { name: '终止', exact: true }).count(), 0)
  assert.equal(await personFrame.locator('html').getAttribute('data-theme'), 'dark')
  console.log('PASS: WFE 列表、筛选分页、空/权限态、详情历史、模板布局一致性、旧入口嵌入、操作失败与实例操作、缺失配置、公司成员筛选和暗色主题')
} finally {
  await browser.close()
}
