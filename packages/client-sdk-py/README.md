**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/client-sdk-py/README.zh-CN.md)

# sabio-client-sdk

Sabio Platform Python Client SDK.

## Direct REST API access since 0.2.4

Use the authenticated SDK client via `client.http_client`. It supports asynchronous `get`, `post`, `delete` and `post_multipart` calls. The package also exports `HttpClient`.
For example, after login, use `await client.http_client.get("/api/auth/me", timeout=5.0, follow_redirects=False)` to access current user information.
GET accepts httpx request options. Requests reuse the existing authentication and connection without creating another WebSocket or wrapping the response.
Use trusted relative Sabio API paths only. Never log credential responses or pass them to a model. Keep authentication unchanged and let `TeamchatClient.close()` close the shared client.

## Install

```bash
pip install sabio-client-sdk
```

## Quick Start

Sets the environmental variables `SABIO_AGENT_ID` and `SABIO_AGENT_TOKEN` at the service end, replacing the example address and runtime information with actual configuration.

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

## Log Level

It's possible. `TeamchatClient` Initializing parameters `log_level` Control Python SDK log level, active on `teamchat.client` and `teamchat.ws` logger.

Common Values:

- `WARNING`: Block `[ws recv]` et al. INFO Packing Log
- `DEBUG`: Open the SDK connection debug log
- `OFF`: Close the SDK log

Example:

```python
client = TeamchatClient(
    server_url="http://localhost:3100",
    log_level="WARNING",
)
```

Message sent using 10 seconds ACK timeout.WebSocket The ACK currently waiting on the connection will fail immediately when active or abnormally disconnected,
Optimistic messages will be removed from the local session cache; SDK Do not automatically re-transmit messages across links, and avoid duplicate delivery.

When the client is in use, call `await client.close()` or auto-release WebSocket and HTTP connect pool using a different context:

```python
async with TeamchatClient(server_url="https://chat.example.com", runtime="app", runtime_version="my-app/1.0.0") as client:
    await client.login_as_agent(os.environ["SABIO_AGENT_TOKEN"], auto_connect=True)
    await asyncio.Event().wait()
```

## API Call Mode

Both person and delegate can use `client.api.call()`.Each call creates a temporary group that only includes both parties,
Automatically dissolves after call.; Caller is responsible for defining the decryption and verification rules.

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

Callee does not need to register a new interface and continues using an existing regular message processor:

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

When format is not valid, SDK sends a specific error in the same group and remote normal processor calls LLM again accordingly.
The temporary group will not appear in the normal group list after dissolution, but the service keeps a message record.

## Read Status Synchronization

`SessionManager.sync_read_status()` Default sync all session read positions, unread numbers and group message:

```python
read_status = await client.sessions.sync_read_status()
```

Agent When full post-start execution has not been restored, it usually requires only read location and unread number. Light mode should be enabled in this case, and the service provider does not calculate a cluster of events:

```python
read_status = await client.sessions.sync_read_status(lightweight=True)
```

Light mode only affects the memention field in this response, and does not affect the uploading of `lastReadAt`, `unreadCount` or read status.

## Export API

- `TeamchatClient` - Main Client
- `ApiCallManager` - Temporary group API call manager
- `ApiCallFormatError` / `ApiCallTimeoutError` - Format and Timeout Error
- `SessionManager` - session manager
- `ChatMessage` - Chat Message
- `SendMessageOptions` - Send message parameters
- `SendStreamEventOptions` - Send flow event parameters
- `SendTypingOptions` - Send typeping arguments
- `UserInfo` / `GroupInfo` / `GroupMember` - User/group information
- `TypingEvent` / `TypingEntry` - Typing Event
- `PresenceEvent` / `PresenceSnapshotEvent` - Online status events
- `ReconnectOptions` - Reconnect Configuration
- `extract_sabio_file_attachment_references` - Ripping `[📎 filename](url)` Files and `[🎤 语音 N秒](url)` Voice Attachment Reference
- `download_sabio_attachment` - Read common attachments and their mime, size from shared directories
- `download_sabio_image` - Compatible original image download interface and validate picture type
---

## Description of differences with TS SDK

Current Python SDK has achieved session list, message history page, read state, Typing, Presence and corresponding events, functional scope and
TS SDK Keep Sync. Distinction between the following language only reserved for intentional presence.

### Python SDK unique accessibility

| Functions | Description |
|------|------|
| `send_message` Optimistic insert | `send_message` First write `optimistic_push` locally, then replace `replace_temp_msg`.TS SDK doesn't do optimistic insertions. |
| `ChatMessage` Auxiliary methods | `is_direct()` / `mentions_me()` / `clean_content()` / `from_dict()`.TS SDK No Correspond |
| Client Resource Release | Python uses `await client.close()` or an arctic context to release `httpx.AsyncClient`, TS Native Fetch does not need this step |

### Known Protocol Map Limit

The current `stream` event is mapd with `fromName` and `groupName`; the new service-end event still needs to update the protocol model of SDK in each language simultaneously.

### Achieving differences in detail (behaviours different but all correct)

| Function Point | TS SDK | Python SDK |
|--------|--------|------------|
| `_pendingAcks` Timeout | `setTimeout` Sync Callback | `asyncio.ensure_future` Concise, `future.done()` Pocket Check |
| `attempt` to zero after WS connection successful | Not Zero. | **nil** (preparation for next disconnect reconnection) |
| WS Message Processing | Synchronize Call `onMessage` | `ensure_future` Step execution to avoid blocking the reception cycle |
| HTTP Library | Native `fetch` (enabled to injection `fetchFactory`) | `httpx.AsyncClient` |

## Publishe to PyPI

Install `build`, `twine`, `pytest` and `pytest-asyncio` in the virtual environment of the project. There's no need for proof of the rehearsal. When officially released, scripts use `__token__` usernames to read `TWINE_PASSWORD` first and local file `~/.config/sabio/pypi-token` (one-line pure text with permission of `600`), without any configuration suggesting that input is hidden at the terminal.

```bash
cd packages/client-sdk-py
DRY_RUN=1 ./publish.sh
./publish.sh
```

Scripts build Wheel and source package and execute `twine check`.Skips the test when pytest is not installed or set `SKIP_TESTS=1`.
