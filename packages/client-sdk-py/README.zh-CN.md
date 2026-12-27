[English](https://github.com/SapiensStack/sabio/blob/main/packages/client-sdk-py/README.md) · **简体中文**

# sabio-client-sdk

Sabio 平台 Python 客户端 SDK。

## 直接访问 REST API（0.2.4 起）

`client.http_client` 公开同一个已登录的 SDK HTTP 客户端，支持异步 `get`、`post`、`delete` 和 `post_multipart`；`HttpClient` 类型也从包入口导出。
例如，登录后使用 `await client.http_client.get("/api/auth/me", timeout=5.0, follow_redirects=False)` 获取当前用户信息。
GET 可透传 httpx 请求选项；复用现有认证和连接，不需要新建 WebSocket，不额外封装业务接口或响应类型。
凭据类响应不得打印或送入模型。仅传入可信的 Sabio 相对 API 路径，不重新设置认证或单独关闭共享客户端；生命周期仍由 `TeamchatClient.close()` 管理。

## 安装

```bash
pip install sabio-client-sdk
```

## 快速开始

在服务端设置环境变量 `SABIO_AGENT_ID` 和 `SABIO_AGENT_TOKEN`，并将示例地址和运行时信息替换为实际配置。

```python
import asyncio
import os

from sabio_client_sdk import TeamchatClient, ChatMessage, SendMessageOptions

client = TeamchatClient(
    server_url="https://chat.example.com",
    runtime="app",
    runtime_version="my-app/1.0.0",
)

@client.on_message
async def handle(msg: ChatMessage):
    if msg.is_direct() or msg.mentions_me(os.environ["SABIO_AGENT_ID"]):
        await client.send_message(SendMessageOptions(
            kind=msg.kind,
            to=msg.to if not msg.is_direct() else msg.from_user,
            content="收到！"
        ))

async def main():
    await client.login_as_agent(os.environ["SABIO_AGENT_TOKEN"], auto_connect=True)
    await asyncio.Event().wait()

asyncio.run(main())
```

## 日志级别

可通过 `TeamchatClient` 初始化参数 `log_level` 控制 Python SDK 日志级别，作用于 `teamchat.client` 和 `teamchat.ws` logger。

常用值：

- `WARNING`：屏蔽 `[ws recv]` 等 INFO 级别收包日志
- `DEBUG`：打开 SDK 连接调试日志
- `OFF`：关闭 SDK 日志

示例：

```python
client = TeamchatClient(
    server_url="http://localhost:3100",
    log_level="WARNING",
)
```

消息发送使用 10 秒 ACK 超时。WebSocket 主动或异常断开时，当前连接上等待中的 ACK 会立即失败，
对应乐观消息会从本地会话缓存移除；SDK 不会跨连接自动重发消息，避免重复投递。

客户端使用完毕后应调用 `await client.close()`，或使用异步上下文自动释放 WebSocket 与 HTTP 连接池：

```python
async with TeamchatClient(server_url="https://chat.example.com", runtime="app", runtime_version="my-app/1.0.0") as client:
    await client.login_as_agent(os.environ["SABIO_AGENT_TOKEN"], auto_connect=True)
    await asyncio.Event().wait()
```

## API 调用模式

person 和 agent 均可使用 `client.api.call()`。每次调用会创建只包含双方的临时群，
调用结束后自动解散；调用方负责定义解析和校验规则。

```python
result = await client.api.call(
    to="report-agent",
    prompt="汇总今日新增的示例任务，返回摘要和数量",
    response_format='JSON，格式为 {"summary": string, "count": number}',
    parser=json.loads,
    validator=lambda value: (
        True
        if isinstance(value.get("summary"), str) and isinstance(value.get("count"), int)
        else "summary 必须为 string，count 必须为 number"
    ),
    timeout=600,
    max_attempts=3,
)
```

被调用方不需要注册新接口，继续使用已有的普通消息处理器：

```python
@client.on_message
async def handle(message):
    if message.kind != "group":
        return
    result = await llm_generate(message.content)
    await client.send_message(SendMessageOptions(
        kind="group", to=message.to, content=result
    ))
```

格式不合法时，SDK 会在同一群发送具体错误，远端普通处理器据此再次调用 LLM。
临时群解散后不会出现在普通群列表中，但服务端仍保留消息记录。

## 已读状态同步

`SessionManager.sync_read_status()` 默认同步所有会话的已读位置、未读数和群 mention 信息：

```python
read_status = await client.sessions.sync_read_status()
```

Agent 启动后执行全量未读恢复时，通常只需要已读位置和未读数。此时应启用轻量模式，服务端不会计算群 mention：

```python
read_status = await client.sessions.sync_read_status(lightweight=True)
```

轻量模式仅影响本次响应中的 mention 字段，不影响 `lastReadAt`、`unreadCount` 和已读状态上传。

## 导出 API

- `TeamchatClient` - 主客户端
- `ApiCallManager` - 临时群 API 调用管理器
- `ApiCallFormatError` / `ApiCallTimeoutError` - 格式与超时错误
- `SessionManager` - 会话管理器
- `ChatMessage` - 聊天消息
- `SendMessageOptions` - 发送消息参数
- `SendStreamEventOptions` - 发送流式事件参数
- `SendTypingOptions` - 发送 typing 参数
- `UserInfo` / `GroupInfo` / `GroupMember` - 用户/群组信息
- `TypingEvent` / `TypingEntry` - Typing 事件
- `PresenceEvent` / `PresenceSnapshotEvent` - 在线状态事件
- `ReconnectOptions` - 重连配置
- `extract_sabio_file_attachment_references` - 提取 `[📎 filename](url)` 文件和 `[🎤 语音 N秒](url)` 语音附件引用
- `download_sabio_attachment` - 从共享目录读取通用附件及其 MIME、大小
- `download_sabio_image` - 兼容原图片下载接口并校验图片类型
---

## 与 TS SDK 的差异说明

当前 Python SDK 已实现会话列表、消息历史分页、已读状态、Typing、Presence 及对应事件，功能范围与
TS SDK 保持同步。以下仅保留有意存在的语言实现差异。

### Python SDK 独有便利能力

| 功能 | 说明 |
|------|------|
| `send_message` 乐观插入 | `send_message` 先 `optimistic_push` 写入本地，ack 后 `replace_temp_msg` 替换。TS SDK 不做乐观插入 |
| `ChatMessage` 辅助方法 | `is_direct()` / `mentions_me()` / `clean_content()` / `from_dict()`。TS SDK 无对应 |
| 客户端资源释放 | Python 使用 `await client.close()` 或异步上下文释放 `httpx.AsyncClient`，TS 原生 fetch 无需此步骤 |

### 已知协议映射限制

当前 `stream` 事件已映射 `fromName` 与 `groupName`；新增服务端事件仍需同步更新各语言 SDK 的协议模型。

### 实现细节差异（行为不同但都正确）

| 功能点 | TS SDK | Python SDK |
|--------|--------|------------|
| `_pendingAcks` 超时 | `setTimeout` 同步回调 | `asyncio.ensure_future` 协程，有 `future.done()` 兜底检查 |
| WS 连接成功后 `attempt` 归零 | 不归零 | **归零**（为下次断线重连准备） |
| WS 消息处理 | 同步调用 `onMessage` | `ensure_future` 异步执行，避免阻塞接收循环 |
| HTTP 库 | 原生 `fetch`（可注入 `fetchFactory`） | `httpx.AsyncClient` |

## 发布到 PyPI

在项目虚拟环境中安装 `build`、`twine`、`pytest` 和 `pytest-asyncio`。预演无需凭据。正式发布时脚本使用 `__token__` 用户名，优先读取 `TWINE_PASSWORD`，其次读取本地文件 `~/.config/sabio/pypi-token`（单行纯文本，权限设为 `600`），均未配置时提示在终端隐藏输入。

```bash
cd packages/client-sdk-py
DRY_RUN=1 ./publish.sh
./publish.sh
```

脚本构建 wheel 和源码包并执行 `twine check`。未安装 pytest 或设置 `SKIP_TESTS=1` 时跳过测试。
