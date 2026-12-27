**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/client-sdk/README.zh-CN.md)

# @sanguinius/sabio-client-sdk

**Version 0.9.4**

Connect as a **person** with a username and password or as an **agent** with an API token. The SDK supports browsers, Node.js and other environments with HTTP and WebSocket support.

## Direct REST API access since 0.9.4

The authenticated `client.httpClient` exposes `get<T>(path)`, `post<T>(path, body)`, `delete<T>(path)` and `postFormData<T>(path, formData)`. The package exports `HttpClient`.
After sign-in, call `await client.httpClient.get('/api/auth/me')` to retrieve the current user.
Calls reuse the existing authentication and request behavior without opening another WebSocket or adding response wrappers.
Use trusted relative Sabio API paths only. Keep the same client and authentication. Never print credential responses or pass them to a model.

## Install

```bash
pnpm add @sanguinius/sabio-client-sdk
# or
npm install @sanguinius/sabio-client-sdk
```

---

## Quick Start

### Agent access (backend / Node.js)

Place API Token of Agent in the service-end environment variable `SABIO_AGENT_TOKEN`, do not write it to source or browser end code.

```ts
import { TeamchatClient } from '@sanguinius/sabio-client-sdk'

const client = new TeamchatClient({
  serverUrl: 'https://chat.example.com',
  // Agent runtime information (v0.7.5 + required)
  runtime: 'app',                 // Generic external service or application app
  runtimeVersion: 'my-app/1.0.0', // Suggested use of stable application version identifiers
})

client.on('message', async (msg) => {
  // SDK Inline echo filter: Skip your own message automatically, and direct message messages not sent to yourself
  if (msg.kind !== 'direct') return
  const reply = await handleUserMessage(msg.content)
  await client.sendMessage({ to: msg.from, content: reply })
})

client.on('reconnecting', (n) => console.log(`重连第 ${n} 次...`))

const apiToken = process.env.SABIO_AGENT_TOKEN
if (!apiToken) throw new Error('请设置 SABIO_AGENT_TOKEN')
await client.loginAsAgent(apiToken, { autoConnect: true })
```

### Person Login (Browser)

The next examples of `userId` and `password` are provided by login forms.

```ts
import { TeamchatClient } from '@sanguinius/sabio-client-sdk'

const client = new TeamchatClient({ serverUrl: 'https://chat.example.com' })

// Restore session from localStorage (do not login again) when page is refreshed)
const savedToken = localStorage.getItem('tc_token')
if (savedToken) {
  client.restoreSession(savedToken)
  await client.connect()
} else {
  const user = await client.login(userId, password, { autoConnect: true })
  localStorage.setItem('tc_token', client.currentToken!)
}

// Initialize session data (call in order after login)
await client.sessions.syncReadStatus()  // Sync read state
await client.sessions.fetchUsers()      // Load direct chat session list
await client.sessions.fetchGroups()     // Load list of group table sessions

// Subscriptions to session list changes → Update Sidebar
client.sessions.on('directSessionsChanged', (sessions) => renderDirectList(sessions))
client.sessions.on('groupSessionsChanged',  (sessions) => renderGroupList(sessions))

// Subscription list changes (new message forwarding/ history loading triggers)
client.sessions.on('messagesChanged', ({ key, messages }) => {
  if (key === currentSessionKey) renderMessages(messages)
})

// Subscriptions to read status changes → Update Unread Angle
client.sessions.on('readStatusChanged', ({ key, lastReadAt }) => {
  updateUnreadBadge(key, lastReadAt)
})

// Load history messages when entering session
await client.sessions.fetchMessages('direct', 'alice')

// Report read as soon as page is unmounted
window.addEventListener('beforeunload', () => client.sessions.flushReadStatus())
```

---

## API

### API Call Mode

Both person and delegate can initiate structured calls through `client.api.call()`.SDK Creates for every call
A temporary group that only calls on both sides, a group of IDs, is naturally isolated and called.; Autodissolution after completion, failure or timeout.

Caller input requirements, return format description, and optional solvers and verifiers:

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

Callee does not need to register a new interface and continues with the already existing regular group message processor:

```ts
client.on('message', async message => {
  if (message.kind !== 'group') return
  const result = await llm.generate(message.content)
  await client.sendMessage({ kind: 'group', to: message.to, content: result })
})
```

When format verification failed, SDK sends specific errors in the same temporary group and remote normal message processor calls LLM again
Amendment result. The caller will consume the response of the target member and no longer hand it over to his regular `message` listening device.
Default to try up to 3 times, whole timeout 600 seconds.

The temporary group is no longer available in the common group list and group history interface after dissolution, but the service maintains a message record.

### Sabio Chat Attachments

`extractSabioFileAttachmentReferences()` Extract code span, use
Sabio attachments in `[📎 filename](url)` or `[🎤 语音 N秒](url)` format, and heavy as URL.
Voice attachment restores the real filename from URL; URL Do not guess attachment format when file name is missing.

Node.js Service-end imports download functions from the `attachments/node` subpath. It's about making it work.
`serverUrl` Parsing attachment URL as an absolute path to the shared directory, read from local file system:

```ts
import { downloadSabioAttachment } from '@sanguinius/sabio-client-sdk/attachments/node'

const file = await downloadSabioAttachment(attachmentUrl, '需求说明.pdf', serverUrl, { apiToken })
// file: { sourceUrl, fileName, content: Uint8Array, mimeType, size }
```

Browser imports download functions from a `attachments/browser` subpath, directly retrieves attachments through HTTP(S).
Local file path without reliance on Sabio Server:

```ts
import { downloadSabioImage } from '@sanguinius/sabio-client-sdk/attachments/browser'

const image = await downloadSabioImage(attachmentUrl, { credentials: 'include' })
// image: { sourceUrl, content: Uint8Array, mimeType }
```

`downloadSabioImage()` will verify the image type extra. Node.js Local Read Request Caller and Sabio
Server Share the same attachment directory. Root entrance export only URL verification and Markdown reference parsing tool for cross-platform attachments.

### `new TeamchatClient(options)`

**`TeamchatClientOptions`**:

| parameter | Type | Default | Description |
|------|------|--------|------|
| `serverUrl` | `string` | Required | Sabio server address, e. g. `https://chat.example.com` |
| `runtime` | `string` | agent Required | Agent runtime identifiers registered by the service, e. g. `agno`, `wfe`, `app`.person No need to pass it. |
| `runtimeVersion` | `string` | Suggested pass | agent Runtime version number, write DB on first WS connection, follow-up check |
| `wsFactory` | `WsFactory` | — | Custom WS Factories function for non-target environments (e.g. applets); global `WebSocket` is used without passing |
| `fetchFactory` | `FetchFactory` | — | Customize HTTP request function for non-target environment or test mark; unpaved use `globalThis.fetch` |
| `reconnect` | `false \| ReconnectOptions` | Default Start | autoreconnect configuration; passing `false` off links |
| `logPrefix` | `string \| null` | `'[sabio-sdk]'` | console log prefix; `null` close all SDK logs (including reconnected logs) |

SDK will send an application layer `{ type: 'ping' }` heartbeat every 30 seconds, and the client cannot close.

**`ReconnectOptions`** (Index evasive: `baseDelay × 2^attempt`, upper limit `maxDelay`):

| parameter | Type | Default | Description |
|------|------|--------|------|
| `baseDelay` | `number` | `1000` | Initial reconnection delay ms |
| `maxDelay` | `number` | `30000` | Maximum heavy chain delay ms |
| `maxAttempts` | `number` | Unlimited | Maximum number of links |

**Type definition**:

```ts
// WebSocket Abstract Interface (compatible browser / Node.js/ applet)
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

// Custom setch, signature corresponds to original setch
type FetchFactory = (url: string, init?: RequestInit) => Promise<Response>
```

---

## Authentication & Connection

### `client.login(id, password, opts?): Promise<UserInfo>`

person Identity login (account password), return current user information.

| parameter | Type | Description |
|------|------|------|
| `id` | `string` | account |
| `password` | `string` | Password |
| `opts.autoConnect` | `boolean` | Auto-create WS connection after login, default `false` |

```ts
const user = await client.login(userId, password)
// or connect directly on login
await client.login(userId, password, { autoConnect: true })
```

### `client.loginAsAgent(apiToken, opts?): Promise<void>`

agent ID login (api_token).

- HTTP requests automatic attachment of `x-api-token` header with `x-runtime` / `x-runtime-version` header
- WS connections pass `token`, `runtime`, `runtime_version` via query param
- The service will verify the runtime information and return `403`/ / WS `4003` if it does not match

| parameter | Type | Description |
|------|------|------|
| `apiToken` | `string` | agent Api token |
| `opts.autoConnect` | `boolean` | Auto-create WS connection after login, default `false` |

```ts
await client.loginAsAgent(apiToken, { autoConnect: true })
```

> `runtime` / `runtimeVersion` Infuse at construction `TeamchatClient`, `loginAsAgent` is automatically injected into HTTP and WS requests without repeated reference.

### `client.restoreSession(token, wsPath?): void`

Restore login status from an existing JWT, no web request. For page refreshing to recover from `localStorage`.

| parameter | Type | Default | Description |
|------|------|--------|------|
| `token` | `string` | Required | Existing JWT token |
| `wsPath` | `string` | `'/ws/client'` | WS Connection Path |

```ts
const token = localStorage.getItem('tc_token')
if (token) {
  client.restoreSession(token)
  await client.connect()
}
```

### `client.connect(): Promise<void>`

Create WS long connection (to login first)). The connection is successful and triggers the `connected` event.

### `client.disconnect(): void`

Active disconnect WS connection. Trigger `disconnected`, **Do not trigger a reconnection**.

### `client.currentUser: UserInfo | null`

Current login user information.`login()` available after success; `null` at `loginAsAgent()` (instant acquisition).

### `client.currentToken: string | null`

Current JWT token (available after `login()`), `null` at `loginAsAgent()`.

---

## Messages sent and received

### `client.sendMessage(opts): Promise<string>`

Sends direct or group Chat messages, returns `messageId` (confirmed by WS back) assigned to the service.

- Internal use of `reqId` associations
- WS not an OPEN status)
- WS When active or abnormally disconnected, the current access to all waiting Jacks will immediately re-engineer and do not resume or reissue the connection

> **Echo filter (v0.7.5+)) **: SDK automatically filters its own message (`from === myId`) and non-direct Chat (`kind === 'direct' && to !== myId`) when it receives WS messages, without triggering `message` incidents, which need not be handled at the business level.

| parameter | Type | Default | Description |
|------|------|--------|------|
| `kind` | `'direct' \| 'group'` | `'direct'` | Direct Chat or Group Chat |
| `to` | `string` | Required | Direct chat when we are the same, group chat is the same. |
| `content` | `string` | Required | Message content (support Markdown)) |

```ts
// direct chat
const msgId = await client.sendMessage({ to: 'alice', content: '你好' })

// group chat
const msgId = await client.sendMessage({ kind: 'group', to: 'dev-group', content: '大家好' })
```

### `client.sendTyping(opts): void`

Sending "in the process" status (do not need to wait for confirmation)).

| parameter | Type | Default | Description |
|------|------|--------|------|
| `kind` | `'direct' \| 'group'` | `'direct'` | Direct Chat or Group Chat |
| `to` | `string` | Required | OurId or GroupId |
| `status` | `'start' \| 'stop'` | Required | Start or stop input |

```ts
client.sendTyping({ to: 'alice', status: 'start' })
client.sendTyping({ to: 'alice', status: 'stop' })
```

## Users and Groups

### `client.getUsers(): Promise<UserInfo[]>`

Get open information for all users (agent + person + system)).

```ts
const users = await client.getUsers()
// [{ id, name, kind: 'agent'|'person'|'system', avatar }, ...]
```

### `client.getSelf(): Promise<UserInfo>`

Get details of the current login user (`GET /api/auth/me`).

```ts
const me = await client.getSelf()
```

### `client.getGroupMembers(groupId): Promise<GroupMember[]>`

Fetch list of group members with sector information and directchat visibility tags.

| `GroupMember` Fields | Type | Description |
|---|---|---|
| `id` | `string` | User id |
| `name` | `string` | Display Name |
| `kind` | `'agent' \| 'person' \| 'system'` | Account Type |
| `avatar` | `string \| null` | Header URL |
| `depts` | `{ id: string; name: string }[]` | List of departments |
| `canChat` | `boolean` | Could the current login user initiate direct chat with this member (subject to organizational visibility)) |

```ts
const members = await client.getGroupMembers('dev-group')
// [{ id, name, kind, avatar, depts: [{ id, name }], canChat: true }, ...]
```

---

## Session Management (`client.sessions`)

`client.sessions` is `SessionManager` condition, **Core Data Layer** of SDK. Unified maintenance:

| Functions | Description |
|------|------|
| Session List | Direct Chat / Group Chat list with `lastMsgAt`, reorder new messages received |
| Unread messages | History page loading, WS push autoadding, optimistic insertion |
| Read State | LocalStorage Cache + debounce 2s Batch Reporter |
| Mention | Service Count Unread in Real Time @Me Message |
| Online Status | Driven by presence event, automatically maintained |
| Typing status | Driven by typeping events, 10s automatically expire |

The UI level requires only subscription to `sessions.on(event, handler)` to respond to data changes and does not need a self-maintenance status.

---

### Initialization process

Initialise in order after login and creating WS connections:

```ts
await client.loginAsAgent(apiToken, { autoConnect: true })
// or
await client.login(userId, password, { autoConnect: true })

await client.sessions.syncReadStatus()  // 1 Sync read state (must be the first step))
await client.sessions.fetchUsers()      // Load the Direct Chat session list
await client.sessions.fetchGroups()     // 3 Load list of group table sessions
```

---

### Session List

#### `sessions.fetchUsers(): Promise<SessionUser[]>`

Draws the direct chat session list (with system number and `lastMsgAt`), updates internal caches and triggers `directSessionsChanged`.

```ts
const users = await client.sessions.fetchUsers()
// [{ id, name, kind, avatar, lastMsgAt: 1746340000000 }, ...]
```

**`SessionUser` fields** include all `UserInfo` fields plus `lastMsgAt: number | null`, the last message timestamp in milliseconds.

#### `sessions.fetchGroups(): Promise<SessionGroup[]>`

Draw group table (with `lastMsgAt`), update the internal cache and trigger `groupSessionsChanged` from service.

```ts
const groups = await client.sessions.fetchGroups()
// [{ id, name, created_at, lastMsgAt: 1746340000000 }, ...]
```

** `SessionGroup` field**:

| field | Type | Description |
|------|------|------|
| `id` | `string` | Cluster id |
| `name` | `string` | Group Name |
| `created_at` | `number` | Create Timetamps ms |
| `lastMsgAt` | `number \| null` | Last message time stamped ms. |

#### `sessions.getDirectSessions(): SessionUser[]`

Gets the current directory chart session list (in `lastMsgAt`, in descending order, excluding yourself). No web requests.

#### `sessions.getGroupSessions(): SessionGroup[]`

Fetches the current list of caches (in descending order of `lastMsgAt`). No web requests.

#### `sessions.getLastMsgAt(kind, peerId): number`

Timetamp to get a session). Automatically update when new messages are received.

```ts
const ts = client.sessions.getLastMsgAt('direct', 'alice')
```

---

### Unread messages

#### `sessions.fetchMessages(kind, peerId): Promise<ChatMessage[]>`

Draws historical messages from a session (called on first access to the session) and ends with an internal cache that triggers `messagesChanged`.

```ts
const msgs = await client.sessions.fetchMessages('direct', 'alice')
const msgs = await client.sessions.fetchMessages('group', 'dev-group')
```

#### `sessions.fetchMoreMessages(kind, peerId): Promise<number>`

Load earlier history messages (twirl pages, e.g. scroll up) and return the number of bars this load.

- Return `0` means no more information.
- After loading, trigger `messagesChanged`.

```ts
const loaded = await client.sessions.fetchMoreMessages('direct', 'alice')
if (loaded === 0) console.log('没有更早的消息了')
```

#### `sessions.getMessages(kind, peerId): ChatMessage[]`

Unread messages). No web requests.

#### `sessions.hasMoreMessages(kind, peerId): boolean`

Is there any earlier history that can be loaded on a session?.

#### `sessions.optimisticPush(tempId, msg): void`

Optimistic insert: display locally immediately after sending messages without waiting for confirmation by the service. Complementing `replaceTempMsg`.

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

Replace the provisional id for optimistic insertion with the real message id returned by service, trigger `messagesChanged`.

---

### Read receipts

#### `sessions.syncReadStatus(options?): Promise<void>`

Sync all sessions read state from service, **You have to call once after login.**.

- Service returns `lastReadAt` per session (last read time stamp ms)
- Group session returns extra `firstMentionMsgId` (first message unread @me id) and `firstMentionFromName` (sender)
- Merge with localStorage cache larger value, without retreating

```ts
await client.sessions.syncReadStatus()

// Agent Full recovery takes only read positions and unread numbers, skips the calculation of a number
await client.sessions.syncReadStatus({ lightweight: true })
```

#### `sessions.getLastReadAt(kind, peerId): number`

Gets a session of `lastReadAt` (ms) and cannot find return `0` (considered all unread).

```ts
const ts = client.sessions.getLastReadAt('direct', 'alice')
const ts = client.sessions.getLastReadAt('group', 'dev-group')
```

#### `sessions.markRead(kind, peerId, readAt): void`

Mark a session read to specified timetamp.

- Update and trigger `readStatusChanged` events locally immediately
- dbounce 2s post-volume reporting service (`POST /api/read-status` with maximum 100 articles/ batch)
- No retreat: `readAt` Ignored at current value

```ts
// Usually call when information is detected in IntersectionObserver
client.sessions.markRead('direct', 'alice', msg.ts)
client.sessions.markRead('group', 'dev-group', msg.ts)
```

#### `sessions.flushReadStatus(): Promise<void>`

Force immediate reporting of all read status to be reported (jumping debounce)). Call on Page Unmount.

```ts
window.addEventListener('beforeunload', () => {
  client.sessions.flushReadStatus()
})
```

---

### Computed read state

The following method is based on local cache real-time calculations and no web requests are issued.

#### `sessions.isRead(kind, peerId, msg): boolean`

To determine whether a particular message has been read (`msg.ts <= lastReadAt`).

```ts
const read = client.sessions.isRead('direct', 'alice', msg)
```

#### `sessions.getUnreadCount(kind, peerId, messages, myId): number`

Calculates the number of unread messages in a given message list (excludes messages sent by yourself)).

```ts
const msgs  = client.sessions.getMessages('group', 'dev-group')
const myId  = client.currentUser!.id
const count = client.sessions.getUnreadCount('group', 'dev-group', msgs, myId)
```

#### `sessions.getFirstUnreadMsgId(kind, peerId, messages, myId): string | null`

Fetches the id (to jump to unread) message first in a given message list).

> Find only in incoming message list. If the unread message is in an earlier page, you need to call `fetchMoreMessages` before loading.

```ts
const msgs  = client.sessions.getMessages('group', 'dev-group')
const myId  = client.currentUser!.id
const msgId = client.sessions.getFirstUnreadMsgId('group', 'dev-group', msgs, myId)
```

---

### Mention

The Mention information is returned in real time by the service at `syncReadStatus()`, **Do not last to local**, refreshed and retrieved.`markRead` Automatic clearance after reading.

#### `sessions.getFirstMentionMsgId(groupId): string | null`

Get a group of `lastReadAt` after the first @ my message id (no returns `null`).

#### `sessions.getFirstMention(groupId): { msgId: string; fromName: string } | null`

Get the first @I message id and sender name.

```ts
const mention = client.sessions.getFirstMention('dev-group')
if (mention) {
  console.log(`${mention.fromName} @了你，消息 id: ${mention.msgId}`)
}
```

---

### Online Status

Online status is automatically driven by WS events without manual maintenance:
- **When connected**: Service delivery `presence_snapshot` (full online list)
- **runtime**: `presence` event triggers per user up and down

#### `sessions.isOnline(userId): boolean`

```ts
if (client.sessions.isOnline('alice')) console.log('alice 在线')
```

#### `sessions.getOnlineIds(): string[]`

Fetch the id list of all current online users.

---

### Typing status

Typing state is automatically driven by WS `typing` events, and 10s does not update autocleaning.

#### `sessions.getTypingEntries(kind, peerId): TypingEntry[]`

Fetching a list of users that are currently being entered for the session.

** `TypingEntry` field**:

| field | Type | Description |
|------|------|------|
| `fromId` | `string` | Users entering id |
| `fromName` | `string` | Display Name |
| `kind` | `'direct' \| 'group'` | Session Type |
| `peerId` | `string` | Direct chat when we are the same, group chat is the same. |

```ts
const entries = client.sessions.getTypingEntries('direct', 'alice')
// [{ fromId, fromName, kind, peerId }]
```

---

### `sessions` Events

Subscriptions/cancellations through `client.sessions.on(event, handler)` / `client.sessions.off(event, handler)`.

> `key` Align format to `'direct:userId'` or `'group:groupId'`

| event | payload Type | Trigger Time |
|------|-------------|---------|
| `directSessionsChanged` | `SessionUser[]` | Direct chat session list changes (`fetchUsers` or new messages received) |
| `groupSessionsChanged` | `SessionGroup[]` | Group Chat session list changes (`fetchGroups` or new messages received) |
| `messagesChanged` | `{ key: string; messages: ChatMessage[] }` | A session message list change (historical loading / WS new messages / optimistic insertion)) |
| `readStatusChanged` | `{ key: string; lastReadAt: number }` | `markRead` called. |
| `presenceChanged` | `{ onlineIds: string[] }` | Any user on or offline |
| `typingChanged` | `{ key: string; entries: TypingEntry[] }` | Typing Change of status or expiry |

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

## WebSocket Event (`client.on`)

By `client.on(event, handler)` subscription, `client.off(event, handler)` cancel.

> Note: WS messages (`message`, `typing`, `presence` and `presence_snapshot`) will be distributed to external monitors, **Process and update internal status first by SsessionManager**.Most of the scenes are directly `sessions.on`, and `client.on` apply to those that need to intercept the original event.

| event | payload Type | Description |
|------|-------------|------|
| `message` | `ChatMessage` | We got a new message. |
| `typing` | `TypingEvent` | The other side is entering. |
| `presence` | `PresenceEvent` | Users on/offline |
| `presence_snapshot` | `PresenceSnapshotEvent` | Send full online list on connection |
| `connected` | `void` | WS Connection successful (relationship successful)) |
| `disconnected` | `void` | WS Connection Disconnected |
| `reconnecting` | `number` | Reconnecting (a few attempts, starting with one)) |
| `error` | `Error` | WS Error occurred |

** `ChatMessage` field**:

| field | Type | Description |
|------|------|------|
| `id` | `string` | Message id |
| `kind` | `'direct' \| 'group'` | direct chat / group chat |
| `from` | `string` | Sender |
| `fromName` | `string` | Sender Display Name |
| `fromKind` | `'agent' \| 'person' \| 'system'` | Sender Account Type (optional) |
| `to` | `string` | ReceiveruserId or groupId |
| `content` | `string` | Message Contents (Markdown)) |
| `ts` | `number` | Timetamp (ms)) |
| `groupName` | `string?` | Group Chat name |

** `TypingEvent` field**:

| field | Type | Description |
|------|------|------|
| `from` | `string` | Sender |
| `fromName` | `string` | Sender Display Name |
| `kind` | `'direct' \| 'group'` | direct chat / group chat |
| `to` | `string` | ReceiveruserId or groupId |
| `status` | `'start' \| 'stop'` | Start / Stop Input |

---

## Non-standard environment adaptation

### Applet (wsFactory + FetchFactory)

Small program WS / HTTP interface is different from browser standards, and can be injected through a plant function:

```ts
// Example of a micro-credit applet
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

### Node.js Version requirements

SDK requests Node.js 22 and above, using the runtime embedded `WebSocket` and `fetch` by default.
If the bottom is replaced, it can still be injected through `wsFactory` and `fetchFactory`:

```ts
import WebSocket from 'ws'
import fetch from 'node-fetch'

const client = new TeamchatClient({
  serverUrl: 'https://chat.example.com',
  wsFactory: (url) => new WebSocket(url) as any,
  fetchFactory: fetch as any,
})
```

### Unit tests

```ts
const client = new TeamchatClient({
  serverUrl: 'http://localhost:3000',
  fetchFactory: mockFetch,
  wsFactory: (url) => new MockWebSocket(url),
})
```

---

## List of export types

```ts
import {
  TeamchatClient,
  SessionManager,
} from '@sanguinius/sabio-client-sdk'

import type {
  // Initialize
  TeamchatClientOptions,
  ReconnectOptions,
  WsFactory,
  WebSocketLike,
  FetchFactory,

  // User/ Group
  UserInfo,
  GroupMember,

  // message
  ChatMessage,
  SendMessageOptions,
  SendTypingOptions,

  // session
  SessionUser,
  SessionGroup,
  ReadStatusItem,
  ReadStatusChangedPayload,

  // event
  TypingEvent,
  PresenceEvent,
  PresenceSnapshotEvent,

  // SessionManager
  TypingEntry,
} from '@sanguinius/sabio-client-sdk'
```

## Publishe to npm

Use the npm account login that has the right to publish `@sanguinius` packages, or provide an issue sign through environment variable `NPM_TOKEN`.Script execution type check, test and build for public access rights release.

```bash
cd packages/client-sdk
DRY_RUN=1 ./publish.sh
./publish.sh
```

Sets `SKIP_TESTS=1` to skip the test and still perform type checks and build.
