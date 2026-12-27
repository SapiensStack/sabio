[English](https://github.com/SapiensStack/sabio/blob/main/packages/client-sdk/README.md) · **简体中文**

# @sanguinius/sabio-client-sdk

**当前版本：0.9.4**

Sabio 通用客户端 SDK，支持 **person**（账号密码）和 **agent**（api_token）两种身份接入，适用于 Browser、Node.js 及任意支持 HTTP + WebSocket 的环境（小程序等）。

## 直接访问 REST API（0.9.4 起）

`client.httpClient` 公开同一个已登录的 SDK HTTP 客户端，支持 `get<T>(path)`、`post<T>(path, body)`、`delete<T>(path)` 和 `postFormData<T>(path, formData)`；`HttpClient` 类型也从包入口导出。
例如，登录后使用 `await client.httpClient.get('/api/auth/me')` 获取当前用户信息。
复用现有认证和请求行为，不需要新建 WebSocket，不额外封装业务接口或响应类型。
凭据类响应不得打印或送入模型。仅传入可信的 Sabio 相对 API 路径，不重新设置认证或另建客户端。

## 安装

```bash
pnpm add @sanguinius/sabio-client-sdk
# 或
npm install @sanguinius/sabio-client-sdk
```

---

## 快速开始

### Agent 接入（后端 / Node.js）

将 Agent 的 API Token 放在服务端环境变量 `SABIO_AGENT_TOKEN` 中，不要将其写入源码或浏览器端代码。

```ts
import { TeamchatClient } from '@sanguinius/sabio-client-sdk'

const client = new TeamchatClient({
  serverUrl: 'https://chat.example.com',
  // agent 运行时信息（v0.7.5+ 必填）
  runtime: 'app',                 // 通用外部服务或应用使用 app
  runtimeVersion: 'my-app/1.0.0', // 建议使用稳定的应用版本标识
})

client.on('message', async (msg) => {
  // SDK 内置回声过滤：自动跳过自己发出的消息、以及不是发给自己的私聊消息
  if (msg.kind !== 'direct') return
  const reply = await handleUserMessage(msg.content)
  await client.sendMessage({ to: msg.from, content: reply })
})

client.on('reconnecting', (n) => console.log(`重连第 ${n} 次...`))

const apiToken = process.env.SABIO_AGENT_TOKEN
if (!apiToken) throw new Error('请设置 SABIO_AGENT_TOKEN')
await client.loginAsAgent(apiToken, { autoConnect: true })
```

### Person 登录（浏览器）

下例中的 `userId` 和 `password` 由登录表单提供。

```ts
import { TeamchatClient } from '@sanguinius/sabio-client-sdk'

const client = new TeamchatClient({ serverUrl: 'https://chat.example.com' })

// 页面刷新时从 localStorage 恢复 session（不重新登录）
const savedToken = localStorage.getItem('tc_token')
if (savedToken) {
  client.restoreSession(savedToken)
  await client.connect()
} else {
  const user = await client.login(userId, password, { autoConnect: true })
  localStorage.setItem('tc_token', client.currentToken!)
}

// 初始化会话数据（登录后按顺序调用）
await client.sessions.syncReadStatus()  // 同步已读状态
await client.sessions.fetchUsers()      // 加载私聊会话列表
await client.sessions.fetchGroups()     // 加载群聊会话列表

// 订阅会话列表变更 → 更新侧边栏
client.sessions.on('directSessionsChanged', (sessions) => renderDirectList(sessions))
client.sessions.on('groupSessionsChanged',  (sessions) => renderGroupList(sessions))

// 订阅消息列表变更（新消息推送 / 历史加载都会触发）
client.sessions.on('messagesChanged', ({ key, messages }) => {
  if (key === currentSessionKey) renderMessages(messages)
})

// 订阅已读状态变更 → 更新未读角标
client.sessions.on('readStatusChanged', ({ key, lastReadAt }) => {
  updateUnreadBadge(key, lastReadAt)
})

// 进入会话时加载历史消息
await client.sessions.fetchMessages('direct', 'alice')

// 页面卸载时立即上报已读
window.addEventListener('beforeunload', () => client.sessions.flushReadStatus())
```

---

## API

### API 调用模式

person 和 agent 均可通过 `client.api.call()` 发起结构化调用。SDK 会为每次调用创建
一个只包含调用双方的临时群，群 ID 天然隔离并发调用；完成、失败或超时后自动解散。

调用方传入需求、返回格式说明，以及可选的解析器和校验器：

```ts
const result = await client.api.call({
  to: 'report-agent',
  prompt: '汇总今日新增的示例任务，返回摘要和数量',
  responseFormat: 'JSON，格式为 { "summary": string, "count": number }',
  parser: JSON.parse,
  validator: value =>
    typeof value.summary === 'string' && typeof value.count === 'number'
      ? true
      : 'summary 必须为 string，count 必须为 number',
  timeoutMs: 600_000,
  maxAttempts: 3,
})
```

被调用方不需要注册新接口，继续使用已有的普通群消息处理器：

```ts
client.on('message', async message => {
  if (message.kind !== 'group') return
  const result = await llm.generate(message.content)
  await client.sendMessage({ kind: 'group', to: message.to, content: result })
})
```

格式校验失败时，SDK 会在同一临时群发送具体错误，远端普通消息处理器再次调用 LLM
修正结果。调用方会消费目标成员的响应，不再把响应交给自己的普通 `message` 监听器。
默认最多尝试 3 次、整体超时 600 秒。

临时群解散后不再出现在普通群列表和群历史接口中，但服务端仍保留消息记录。

### Sabio 聊天附件

`extractSabioFileAttachmentReferences()` 提取 code span 外、使用
`[📎 filename](url)` 或 `[🎤 语音 N秒](url)` 格式的 Sabio 附件，并按 URL 去重。
语音附件从 URL 恢复真实文件名；URL 缺少文件名时不会猜测附件格式。

Node.js 服务端从 `attachments/node` 子路径导入下载函数。该实现通过可信
`serverUrl` 将附件 URL 解析为共享目录绝对路径，再从本地文件系统读取：

```ts
import { downloadSabioAttachment } from '@sanguinius/sabio-client-sdk/attachments/node'

const file = await downloadSabioAttachment(attachmentUrl, '需求说明.pdf', serverUrl, { apiToken })
// file: { sourceUrl, fileName, content: Uint8Array, mimeType, size }
```

浏览器从 `attachments/browser` 子路径导入下载函数，直接通过 HTTP(S) 获取附件，
不依赖 Sabio Server 的本地文件路径：

```ts
import { downloadSabioImage } from '@sanguinius/sabio-client-sdk/attachments/browser'

const image = await downloadSabioImage(attachmentUrl, { credentials: 'include' })
// image: { sourceUrl, content: Uint8Array, mimeType }
```

`downloadSabioImage()` 会额外校验图片类型。Node.js 本地读取要求调用方与 Sabio
Server 共享同一套附件目录。根入口只导出跨平台的附件 URL 校验与 Markdown 引用解析工具。

### `new TeamchatClient(options)`

**`TeamchatClientOptions`**：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `serverUrl` | `string` | 必填 | Sabio server 地址，如 `https://chat.example.com` |
| `runtime` | `string` | agent 必填 | 服务端注册的 Agent 运行时标识，例如 `agno`、`wfe`、`app`。person 不需要传 |
| `runtimeVersion` | `string` | 建议传 | agent 运行时版本号，首次 WS 连接时写入 DB，后续比对校验 |
| `wsFactory` | `WsFactory` | — | 自定义 WS 工厂函数，用于非标环境（如小程序）；不传则使用全局 `WebSocket` |
| `fetchFactory` | `FetchFactory` | — | 自定义 HTTP 请求函数，用于非标环境或测试 Mock；不传则使用 `globalThis.fetch` |
| `reconnect` | `false \| ReconnectOptions` | 默认开启 | 自动重连配置；传 `false` 关闭重连 |
| `logPrefix` | `string \| null` | `'[sabio-sdk]'` | 控制台日志前缀；`null` 关闭所有 SDK 日志（含重连日志） |

SDK 会固定每 30 秒发送一次应用层 `{ type: 'ping' }` 心跳，客户端不可关闭。

**`ReconnectOptions`**（指数退避：`baseDelay × 2^attempt`，上限 `maxDelay`）：

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `baseDelay` | `number` | `1000` | 初始重连延迟 ms |
| `maxDelay` | `number` | `30000` | 最大重连延迟 ms |
| `maxAttempts` | `number` | 不限 | 最大重连次数 |

**类型定义**：

```ts
// WebSocket 抽象接口（兼容浏览器 / Node.js / 小程序）
interface WebSocketLike {
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((event: unknown) => void) | null
  onclose: ((event: unknown) => void) | null
  onmessage: ((event: { data: string }) => void) | null
  onerror: ((event: unknown) => void) | null
  readyState: number
}

type WsFactory = (url: string) => WebSocketLike

// 自定义 fetch，签名与原生 fetch 一致
type FetchFactory = (url: string, init?: RequestInit) => Promise<Response>
```

---

## 认证与连接

### `client.login(id, password, opts?): Promise<UserInfo>`

person 身份登录（账号密码），返回当前用户信息。

| 参数 | 类型 | 说明 |
|------|------|------|
| `id` | `string` | 账号 |
| `password` | `string` | 密码 |
| `opts.autoConnect` | `boolean` | 登录后自动建立 WS 连接，默认 `false` |

```ts
const user = await client.login(userId, password)
// 或登录时直接连接
await client.login(userId, password, { autoConnect: true })
```

### `client.loginAsAgent(apiToken, opts?): Promise<void>`

agent 身份登录（api_token）。

- HTTP 请求自动附加 `x-api-token` header，同时携带 `x-runtime` / `x-runtime-version` header
- WS 连接通过 query param 传递 `token`、`runtime`、`runtime_version`
- 服务端会校验运行时信息，不匹配时返回 `403` / WS `4003`

| 参数 | 类型 | 说明 |
|------|------|------|
| `apiToken` | `string` | agent 的 api token |
| `opts.autoConnect` | `boolean` | 登录后自动建立 WS 连接，默认 `false` |

```ts
await client.loginAsAgent(apiToken, { autoConnect: true })
```

> `runtime` / `runtimeVersion` 在构造 `TeamchatClient` 时传入，`loginAsAgent` 内部自动注入到 HTTP 和 WS 请求中，无需重复传参。

### `client.restoreSession(token, wsPath?): void`

从已有 JWT 恢复登录状态，不发网络请求。适用于页面刷新后从 `localStorage` 恢复。

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `token` | `string` | 必填 | 已有的 JWT token |
| `wsPath` | `string` | `'/ws/client'` | WS 连接路径 |

```ts
const token = localStorage.getItem('tc_token')
if (token) {
  client.restoreSession(token)
  await client.connect()
}
```

### `client.connect(): Promise<void>`

建立 WS 长连接（需先登录）。连接成功后 resolve，同时触发 `connected` 事件。

### `client.disconnect(): void`

主动断开 WS 连接。触发 `disconnected` 事件，**不触发重连**。

### `client.currentUser: UserInfo | null`

当前登录用户信息。`login()` 成功后可用；`loginAsAgent()` 时为 `null`（异步获取）。

### `client.currentToken: string | null`

当前 JWT token（`login()` 后可用），`loginAsAgent()` 时为 `null`。

---

## 消息收发

### `client.sendMessage(opts): Promise<string>`

发送私聊或群聊消息，返回服务端分配的 `messageId`（通过 WS ack 确认）。

- 内部使用 `reqId` 关联 ack，超时 10 秒未收到则 reject
- WS 非 OPEN 状态时立即 reject（不静默丢弃）
- WS 主动或异常断开时，当前连接上所有等待中的 ack 会立即 reject，不跨连接恢复或重发

> **回声过滤（v0.7.5+）**：SDK 收到 WS 消息时会自动过滤掉自己发出的消息（`from === myId`）以及非发给自己的私聊消息（`kind === 'direct' && to !== myId`），不会触发 `message` 事件，无需业务层处理。

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `kind` | `'direct' \| 'group'` | `'direct'` | 私聊或群聊 |
| `to` | `string` | 必填 | 私聊时为对方 userId，群聊时为 groupId |
| `content` | `string` | 必填 | 消息内容（支持 Markdown） |

```ts
// 私聊
const msgId = await client.sendMessage({ to: 'alice', content: '你好' })

// 群聊
const msgId = await client.sendMessage({ kind: 'group', to: 'dev-group', content: '大家好' })
```

### `client.sendTyping(opts): void`

发送「正在输入」状态（不需要等待确认）。

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `kind` | `'direct' \| 'group'` | `'direct'` | 私聊或群聊 |
| `to` | `string` | 必填 | 对方 userId 或 groupId |
| `status` | `'start' \| 'stop'` | 必填 | 开始或停止输入 |

```ts
client.sendTyping({ to: 'alice', status: 'start' })
client.sendTyping({ to: 'alice', status: 'stop' })
```

## 用户与群组

### `client.getUsers(): Promise<UserInfo[]>`

获取所有用户的公开信息（agent + person + system）。

```ts
const users = await client.getUsers()
// [{ id, name, kind: 'agent'|'person'|'system', avatar }, ...]
```

### `client.getSelf(): Promise<UserInfo>`

获取当前登录用户的详细信息（`GET /api/auth/me`）。

```ts
const me = await client.getSelf()
```

### `client.getGroupMembers(groupId): Promise<GroupMember[]>`

获取群组成员列表，含部门信息和私聊可见性标记。

| `GroupMember` 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | 用户 id |
| `name` | `string` | 显示名 |
| `kind` | `'agent' \| 'person' \| 'system'` | 账号类型 |
| `avatar` | `string \| null` | 头像 URL |
| `depts` | `{ id: string; name: string }[]` | 所属部门列表 |
| `canChat` | `boolean` | 当前登录用户是否可与该成员发起私聊（受组织可见性约束） |

```ts
const members = await client.getGroupMembers('dev-group')
// [{ id, name, kind, avatar, depts: [{ id, name }], canChat: true }, ...]
```

---

## 会话管理（`client.sessions`）

`client.sessions` 是 `SessionManager` 实例，是 SDK 的**核心数据层**，统一维护：

| 功能 | 说明 |
|------|------|
| 会话列表 | 私聊 / 群聊列表，含 `lastMsgAt`，收到新消息自动重排 |
| 消息缓存 | 历史分页加载、WS 推送自动追加、乐观插入 |
| 已读状态 | 本地 localStorage 缓存 + debounce 2s 批量上报服务端 |
| Mention | 服务端实时计算的未读 @我 消息 |
| 在线状态 | 由 presence 事件驱动，自动维护 |
| Typing 状态 | 由 typing 事件驱动，10s 自动过期 |

UI 层只需订阅 `sessions.on(event, handler)` 响应数据变更，无需自行维护状态。

---

### 初始化流程

登录并建立 WS 连接后，按顺序初始化：

```ts
await client.loginAsAgent(apiToken, { autoConnect: true })
// 或
await client.login(userId, password, { autoConnect: true })

await client.sessions.syncReadStatus()  // ① 同步已读状态（必须第一步）
await client.sessions.fetchUsers()      // ② 加载私聊会话列表
await client.sessions.fetchGroups()     // ③ 加载群聊会话列表
```

---

### 会话列表

#### `sessions.fetchUsers(): Promise<SessionUser[]>`

从服务端拉取私聊会话列表（含 system 账号和 `lastMsgAt`），更新内部缓存并触发 `directSessionsChanged`。

```ts
const users = await client.sessions.fetchUsers()
// [{ id, name, kind, avatar, lastMsgAt: 1746340000000 }, ...]
```

**`SessionUser` 字段**：`UserInfo` 的超集，新增 `lastMsgAt: number | null`（该会话最后一条消息的时间戳，ms）。

#### `sessions.fetchGroups(): Promise<SessionGroup[]>`

从服务端拉取群聊会话列表（含 `lastMsgAt`），更新内部缓存并触发 `groupSessionsChanged`。

```ts
const groups = await client.sessions.fetchGroups()
// [{ id, name, created_at, lastMsgAt: 1746340000000 }, ...]
```

**`SessionGroup` 字段**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | `string` | 群组 id |
| `name` | `string` | 群名称 |
| `created_at` | `number` | 创建时间戳 ms |
| `lastMsgAt` | `number \| null` | 最后一条消息的时间戳 ms |

#### `sessions.getDirectSessions(): SessionUser[]`

获取当前缓存的私聊会话列表（按 `lastMsgAt` 倒序，不含自己）。不发网络请求。

#### `sessions.getGroupSessions(): SessionGroup[]`

获取当前缓存的群聊会话列表（按 `lastMsgAt` 倒序）。不发网络请求。

#### `sessions.getLastMsgAt(kind, peerId): number`

获取某会话最后一条消息的时间戳（ms）。收到新消息时自动更新。

```ts
const ts = client.sessions.getLastMsgAt('direct', 'alice')
```

---

### 消息缓存

#### `sessions.fetchMessages(kind, peerId): Promise<ChatMessage[]>`

拉取某会话的历史消息（首次进入会话时调用），结果写入内部缓存并触发 `messagesChanged`。

```ts
const msgs = await client.sessions.fetchMessages('direct', 'alice')
const msgs = await client.sessions.fetchMessages('group', 'dev-group')
```

#### `sessions.fetchMoreMessages(kind, peerId): Promise<number>`

加载更早的历史消息（翻页，如向上滚动触发），返回本次加载的条数。

- 返回 `0` 表示没有更多消息了
- 加载完后触发 `messagesChanged`

```ts
const loaded = await client.sessions.fetchMoreMessages('direct', 'alice')
if (loaded === 0) console.log('没有更早的消息了')
```

#### `sessions.getMessages(kind, peerId): ChatMessage[]`

获取某会话当前缓存的消息列表（从旧到新）。不发网络请求。

#### `sessions.hasMoreMessages(kind, peerId): boolean`

某会话是否还有更早的历史消息可加载。

#### `sessions.optimisticPush(tempId, msg): void`

乐观插入：发送消息后立即在本地显示，无需等待服务端确认。配合 `replaceTempMsg` 使用。

```ts
const tempId = `temp-${Date.now()}`
const myId = client.currentUser?.id ?? ''
client.sessions.optimisticPush(tempId, {
  id: tempId,
  kind: 'direct',
  from: myId,
  fromName: '我',
  to: 'alice',
  content: '你好',
  ts: Date.now(),
})
const realId = await client.sendMessage({ to: 'alice', content: '你好' })
client.sessions.replaceTempMsg(tempId, realId)
```

#### `sessions.replaceTempMsg(tempId, realId): void`

用服务端返回的真实消息 id 替换乐观插入的临时 id，触发 `messagesChanged`。

---

### 已读状态

#### `sessions.syncReadStatus(options?): Promise<void>`

从服务端同步所有会话的已读状态，**登录后必须调用一次**。

- 服务端返回每个会话的 `lastReadAt`（最后已读时间戳 ms）
- 群会话额外返回 `firstMentionMsgId`（未读 @我 的首条消息 id）和 `firstMentionFromName`（发送人）
- 与本地 localStorage 缓存取较大值合并，不回退

```ts
await client.sessions.syncReadStatus()

// Agent 全量恢复只需要已读位置和未读数时，跳过 mention 计算
await client.sessions.syncReadStatus({ lightweight: true })
```

#### `sessions.getLastReadAt(kind, peerId): number`

获取某会话的 `lastReadAt`（ms），查不到返回 `0`（视为全部未读）。

```ts
const ts = client.sessions.getLastReadAt('direct', 'alice')
const ts = client.sessions.getLastReadAt('group', 'dev-group')
```

#### `sessions.markRead(kind, peerId, readAt): void`

标记某会话已读到指定时间戳。

- 本地立即更新并触发 `readStatusChanged` 事件
- debounce 2s 后批量上报服务端（`POST /api/read-status`，最多 100 条/批）
- 不回退：`readAt` 小于当前值时忽略

```ts
// 通常在 IntersectionObserver 检测到消息曝光时调用
client.sessions.markRead('direct', 'alice', msg.ts)
client.sessions.markRead('group', 'dev-group', msg.ts)
```

#### `sessions.flushReadStatus(): Promise<void>`

强制立即上报所有待上报的已读状态（跳过 debounce）。页面卸载时调用。

```ts
window.addEventListener('beforeunload', () => {
  client.sessions.flushReadStatus()
})
```

---

### 已读计算属性

以下方法基于本地缓存实时计算，不发网络请求。

#### `sessions.isRead(kind, peerId, msg): boolean`

判断某条消息是否已读（`msg.ts <= lastReadAt`）。

```ts
const read = client.sessions.isRead('direct', 'alice', msg)
```

#### `sessions.getUnreadCount(kind, peerId, messages, myId): number`

计算某会话在给定消息列表中的未读消息数（排除自己发送的消息）。

```ts
const msgs  = client.sessions.getMessages('group', 'dev-group')
const myId  = client.currentUser!.id
const count = client.sessions.getUnreadCount('group', 'dev-group', msgs, myId)
```

#### `sessions.getFirstUnreadMsgId(kind, peerId, messages, myId): string | null`

获取给定消息列表中首条未读消息的 id（用于「跳至未读」功能）。

> 只在传入的消息列表中查找。若未读消息在更早的分页中，需先调用 `fetchMoreMessages` 加载后再查。

```ts
const msgs  = client.sessions.getMessages('group', 'dev-group')
const myId  = client.currentUser!.id
const msgId = client.sessions.getFirstUnreadMsgId('group', 'dev-group', msgs, myId)
```

---

### Mention

Mention 信息在 `syncReadStatus()` 时由服务端实时计算返回，**不持久化到本地**，刷新后重新获取。`markRead` 读过后自动清除。

#### `sessions.getFirstMentionMsgId(groupId): string | null`

获取某群 `lastReadAt` 之后首条 @我 消息的 id（无则返回 `null`）。

#### `sessions.getFirstMention(groupId): { msgId: string; fromName: string } | null`

获取首条 @我 消息的 id 和发送人名称。

```ts
const mention = client.sessions.getFirstMention('dev-group')
if (mention) {
  console.log(`${mention.fromName} @了你，消息 id: ${mention.msgId}`)
}
```

---

### 在线状态

在线状态由 WS 事件自动驱动，无需手动维护：
- **连接时**：服务端推送 `presence_snapshot`（全量在线列表）
- **运行时**：每次用户上下线触发 `presence` 事件

#### `sessions.isOnline(userId): boolean`

```ts
if (client.sessions.isOnline('alice')) console.log('alice 在线')
```

#### `sessions.getOnlineIds(): string[]`

获取当前所有在线用户的 id 列表。

---

### Typing 状态

Typing 状态由 WS `typing` 事件自动驱动，10s 未更新自动清除。

#### `sessions.getTypingEntries(kind, peerId): TypingEntry[]`

获取某会话当前正在输入的用户列表。

**`TypingEntry` 字段**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `fromId` | `string` | 正在输入的用户 id |
| `fromName` | `string` | 显示名 |
| `kind` | `'direct' \| 'group'` | 会话类型 |
| `peerId` | `string` | 私聊时为对方 userId，群聊时为 groupId |

```ts
const entries = client.sessions.getTypingEntries('direct', 'alice')
// [{ fromId, fromName, kind, peerId }]
```

---

### `sessions` 事件

通过 `client.sessions.on(event, handler)` / `client.sessions.off(event, handler)` 订阅/取消。

> `key` 格式统一为 `'direct:userId'` 或 `'group:groupId'`

| 事件 | payload 类型 | 触发时机 |
|------|-------------|---------|
| `directSessionsChanged` | `SessionUser[]` | 私聊会话列表变更（`fetchUsers` 或收到新消息） |
| `groupSessionsChanged` | `SessionGroup[]` | 群聊会话列表变更（`fetchGroups` 或收到新消息） |
| `messagesChanged` | `{ key: string; messages: ChatMessage[] }` | 某会话消息列表变更（历史加载 / WS 新消息 / 乐观插入） |
| `readStatusChanged` | `{ key: string; lastReadAt: number }` | `markRead` 被调用 |
| `presenceChanged` | `{ onlineIds: string[] }` | 任意用户上线或下线 |
| `typingChanged` | `{ key: string; entries: TypingEntry[] }` | Typing 状态变更或过期 |

```ts
client.sessions.on('messagesChanged', ({ key, messages }) => {
  if (key === currentSessionKey) renderMessages(messages)
})

client.sessions.on('directSessionsChanged', (sessions) => {
  renderSidebar(sessions)
})

client.sessions.on('readStatusChanged', ({ key, lastReadAt }) => {
  updateUnreadBadge(key)
})

client.sessions.on('presenceChanged', ({ onlineIds }) => {
  updateOnlineIndicators(onlineIds)
})

client.sessions.on('typingChanged', ({ key, entries }) => {
  if (key === currentSessionKey) showTypingBar(entries)
})
```

---

## WebSocket 事件（`client.on`）

通过 `client.on(event, handler)` 订阅，`client.off(event, handler)` 取消。

> 注意：WS 消息（`message`、`typing`、`presence`、`presence_snapshot`）会在分发给外部监听器之前，**先由 SessionManager 处理并更新内部状态**。绝大多数场景直接用 `sessions.on` 即可，`client.on` 适用于需要拦截原始事件的场景。

| 事件 | payload 类型 | 说明 |
|------|-------------|------|
| `message` | `ChatMessage` | 收到新消息 |
| `typing` | `TypingEvent` | 对方正在输入 |
| `presence` | `PresenceEvent` | 用户上线/下线 |
| `presence_snapshot` | `PresenceSnapshotEvent` | 连接时推送全量在线列表 |
| `connected` | `void` | WS 连接成功（含重连成功） |
| `disconnected` | `void` | WS 连接断开 |
| `reconnecting` | `number` | 正在重连（第几次尝试，从 1 开始） |
| `error` | `Error` | WS 发生错误 |

**`ChatMessage` 字段**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | `string` | 消息 id |
| `kind` | `'direct' \| 'group'` | 私聊 / 群聊 |
| `from` | `string` | 发送方 userId |
| `fromName` | `string` | 发送方显示名 |
| `fromKind` | `'agent' \| 'person' \| 'system'` | 发送方账号类型（可选） |
| `to` | `string` | 接收方 userId 或 groupId |
| `content` | `string` | 消息内容（Markdown） |
| `ts` | `number` | 时间戳（ms） |
| `groupName` | `string?` | 群聊时的群名称 |

**`TypingEvent` 字段**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `from` | `string` | 发送方 userId |
| `fromName` | `string` | 发送方显示名 |
| `kind` | `'direct' \| 'group'` | 私聊 / 群聊 |
| `to` | `string` | 接收方 userId 或 groupId |
| `status` | `'start' \| 'stop'` | 开始 / 停止输入 |

---

## 非标环境适配

### 小程序（wsFactory + fetchFactory）

小程序的 WS / HTTP 接口与浏览器标准不同，通过工厂函数注入即可：

```ts
// 微信小程序示例
const client = new TeamchatClient({
  serverUrl: 'https://chat.example.com',
  wsFactory: (url) => wx.connectSocket({ url }),
  fetchFactory: (url, init) => new Promise((resolve, reject) => {
    wx.request({
      url,
      method: (init?.method as any) ?? 'GET',
      header: init?.headers,
      data: init?.body,
      success: (res) => resolve(new Response(JSON.stringify(res.data), { status: res.statusCode })),
      fail: reject,
    })
  }),
})
```

### Node.js 版本要求

SDK 要求 Node.js 22 及以上，默认使用运行时内置的 `WebSocket` 和 `fetch`。
如需替换底层实现，仍可通过 `wsFactory` 和 `fetchFactory` 注入：

```ts
import WebSocket from 'ws'
import fetch from 'node-fetch'

const client = new TeamchatClient({
  serverUrl: 'https://chat.example.com',
  wsFactory: (url) => new WebSocket(url) as any,
  fetchFactory: fetch as any,
})
```

### 单元测试 Mock

```ts
const client = new TeamchatClient({
  serverUrl: 'http://localhost:3000',
  fetchFactory: mockFetch,
  wsFactory: (url) => new MockWebSocket(url),
})
```

---

## 导出类型清单

```ts
import {
  TeamchatClient,
  SessionManager,
} from '@sanguinius/sabio-client-sdk'

import type {
  // 初始化
  TeamchatClientOptions,
  ReconnectOptions,
  WsFactory,
  WebSocketLike,
  FetchFactory,

  // 用户 / 群组
  UserInfo,
  GroupMember,

  // 消息
  ChatMessage,
  SendMessageOptions,
  SendTypingOptions,

  // 会话
  SessionUser,
  SessionGroup,
  ReadStatusItem,
  ReadStatusChangedPayload,

  // 事件
  TypingEvent,
  PresenceEvent,
  PresenceSnapshotEvent,

  // SessionManager
  TypingEntry,
} from '@sanguinius/sabio-client-sdk'
```

## 发布到 npm

使用有权发布 `@sanguinius` 包的 npm 账号登录，或通过环境变量 `NPM_TOKEN` 提供发布令牌。脚本执行类型检查、测试和构建，以公开访问权限发布。

```bash
cd packages/client-sdk
DRY_RUN=1 ./publish.sh
./publish.sh
```

设置 `SKIP_TESTS=1` 可跳过测试，仍会执行类型检查和构建。
