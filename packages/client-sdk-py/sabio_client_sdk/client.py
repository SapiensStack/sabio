"""
TeamchatClient 主入口
对标 TS SDK 的 client.ts

功能：
- agent 登录（loginAsAgent）/ person 登录（login）/ session 恢复（restoreSession）
- WebSocket 长连接（connect / disconnect）
- 消息发送（sendMessage，带 ack 超时机制）
- API 调用（需求、返回格式、校验失败反馈与重试）
- Typing 状态发送（sendTyping）
- 运行状态上报（report_runtime_status / busy_scope）
- REST 接口（getUsers / getSelf / getGroupMembers）
- 事件回调（message / typing / presence / presence_snapshot / connected / disconnected / error / reconnecting）
- SDK 层消息过滤（防回声 + 私聊边界）
- SessionManager（会话列表、消息缓存、在线状态、typing 状态）
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import mimetypes
from dataclasses import dataclass
from pathlib import Path
from types import TracebackType
import time
import uuid
from typing import Any, AsyncIterator, Awaitable, Callable, Literal, Optional, TypeVar, overload

from .protocol import (
    ChatMessage,
    CreatedGroup,
    MemberJoinedEvent,
    MemberLeftEvent,
    MessageAttachment,
    GroupInfo,
    GroupMember,
    PresenceEvent,
    PresenceSnapshotEvent,
    ReconnectOptions,
    SendMessageOptions,
    SendStreamEventOptions,
    SendTypingOptions,
    StreamEventPayload,
    SuperiorInfo,
    TypingEvent,
    UserInfo,
)
from .rest import HttpClient
from .session import SessionManager
from .group import GroupManager
from .ws import WsManager
from .api_call import ApiCallManager


_SDK_LOGGER_NAMES = ("teamchat.client", "teamchat.ws")
_MAX_MESSAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024
_LOG_LEVELS = {
    "CRITICAL": logging.CRITICAL,
    "ERROR": logging.ERROR,
    "WARNING": logging.WARNING,
    "WARN": logging.WARNING,
    "INFO": logging.INFO,
    "DEBUG": logging.DEBUG,
    "NOTSET": logging.NOTSET,
    "OFF": logging.CRITICAL + 1,
}


def _apply_log_level(log_level: str | int | None) -> None:
    if log_level is None:
        return

    if isinstance(log_level, int):
        level = log_level
    else:
        level_name = log_level.strip().upper()
        if not level_name:
            return
        level = _LOG_LEVELS.get(level_name)
        if level is None:
            logging.getLogger("teamchat.client").warning(
                "Invalid TeamchatClient log_level=%r, expected one of: %s",
                log_level,
                ", ".join(sorted(_LOG_LEVELS)),
            )
            return

    for logger_name in _SDK_LOGGER_NAMES:
        logging.getLogger(logger_name).setLevel(level)


# ── 事件类型 ──────────────────────────────────────────────

EventName = Literal[
    "message",
    "typing",
    "stream",
    "presence",
    "presence_snapshot",
    "member_joined",
    "member_left",
    "connected",
    "disconnected",
    "error",
    "reconnecting",
]

_ACK_TIMEOUT = 10.0  # 秒


@dataclass
class _PendingAck:
    """单条待确认消息的 Future、临时消息和超时任务。"""

    future: asyncio.Future[str]
    temp_id: Optional[str]
    timeout_task: asyncio.Task[None]


class TeamchatClient:
    def __init__(
        self,
        server_url: str,
        reconnect: ReconnectOptions | bool = True,
        log_prefix: Optional[str] = "[teamchat-sdk]",
        runtime: Optional[str] = None,
        runtime_version: Optional[str] = None,
        log_level: str | int | None = None,
    ) -> None:
        _apply_log_level(log_level)

        self._server_url = server_url.rstrip("/")
        self._reconnect = reconnect
        self._log_prefix = log_prefix
        self._runtime = runtime
        self._runtime_version = runtime_version

        self._http = HttpClient(self._server_url)
        self._ws: Optional[WsManager] = None
        self._ws_url: Optional[str] = None

        self._current_user: Optional[UserInfo] = None
        self._current_token: Optional[str] = None

        # 事件回调注册表
        self._handlers: dict[str, list[Callable[..., Any]]] = {}

        # SessionManager
        self.sessions = SessionManager(self._http)
        # GroupManager：群组写操作（创建/解散）
        self.groups = GroupManager(self._http)
        # API 调用管理器：请求/响应关联、格式校验和纠错重试。
        self.api = ApiCallManager(
            self.send_message,
            lambda name, member_ids: self.groups.create_group(name, member_ids),
            self.groups.dismiss_group,
        )

        # ack 等待表：reqId → Future、临时消息和超时任务
        self._pending_acks: dict[str, _PendingAck] = {}

        # Runtime 工作状态（busy/idle）
        self._active_count: int = 0
        self._work_status: Literal["busy", "idle"] = "idle"


    # ── 事件系统（对标 TS on/off）──────────────────────────

    def on(self, event: EventName, handler: Callable[..., Any]) -> None:
        """注册事件回调"""
        self._handlers.setdefault(event, []).append(handler)

    def off(self, event: EventName, handler: Callable[..., Any]) -> None:
        """取消事件回调"""
        handlers = self._handlers.get(event, [])
        if handler in handlers:
            handlers.remove(handler)

    def on_message(self, fn: Callable[[ChatMessage], Any]) -> Callable[[ChatMessage], Any]:
        """装饰器形式注册 message 回调"""
        self.on("message", fn)
        return fn

    async def _emit(self, event: str, *args: Any) -> None:
        _logger = logging.getLogger("teamchat.client")
        for handler in list(self._handlers.get(event, [])):
            try:
                result = handler(*args)
                if asyncio.iscoroutine(result):
                    if event == "message":
                        # message handler 可能耗时较长（如 LLM 推理），
                        # 用 ensure_future 异步执行，避免阻塞 WS 接收循环
                        def _on_done(t: asyncio.Task, _ev: str = event) -> None:
                            if not t.cancelled() and t.exception():
                                _logger.exception(f"Event handler error ({_ev}): {t.exception()}")
                        task = asyncio.ensure_future(result)
                        task.add_done_callback(_on_done)
                    else:
                        await result
            except Exception as e:
                # 避免回调异常吞掉其他事件
                _logger.exception(f"Event handler error ({event}): {e}")

    # ── 属性（对标 TS currentUser / currentToken）─────────

    @property
    def current_user(self) -> Optional[UserInfo]:
        return self._current_user

    @property
    def current_token(self) -> Optional[str]:
        return self._current_token

    # ── 会话恢复（对标 TS restoreSession）────────────────

    async def restore_session(self, token: str, ws_path: str = "/ws/client") -> None:
        """通过已有 JWT 恢复登录状态（页面刷新 / 重启后恢复）"""
        self._http.set_jwt(token)
        self._current_token = token
        self._ws_url = self._build_ws_url(ws_path, token)
        self_info = await self.get_self()
        self._current_user = self_info
        self.sessions.set_my_id(self_info.id)

    # ── 登录（对标 TS login / loginAsAgent）──────────────

    async def login(self, user_id: str, password: str, auto_connect: bool = False) -> UserInfo:
        """person 登录（账号密码）"""
        res = await self._http.post("/api/auth/login", {"id": user_id, "password": password})
        token: str = res["token"]
        user_data: dict = res["user"]

        self._http.set_jwt(token)
        self._current_token = token
        self._current_user = UserInfo(
            id=user_data["id"],
            name=user_data["name"],
            kind=user_data["kind"],
            avatar=user_data.get("avatar"),
        )
        self._ws_url = self._build_ws_url("/ws/client", token)
        self.sessions.set_my_id(self._current_user.id)

        if auto_connect:
            await self.connect()
        return self._current_user

    async def login_as_agent(self, api_token: str, auto_connect: bool = False) -> None:
        """agent 登录（api_token）"""
        self._http.set_api_token(api_token)
        # 运行时信息注入到 HTTP 客户端（每次 REST 请求自动带上）
        self._http.set_runtime(self._runtime, self._runtime_version)
        self._ws_url = self._build_ws_url("/ws/agent", api_token)

        # 同步获取自身 id，确保 myId 在 connect() 前就绪，防止回声过滤失效
        try:
            self_info = await self.get_self()
            self._current_user = self_info
            self.sessions.set_my_id(self_info.id)
        except Exception:
            pass  # 获取失败不阻断登录，connect 后 myId 仍为 None 但 Bug1 服务端已兜底

        if auto_connect:
            await self.connect()

    # ── WebSocket 连接（对标 TS connect / disconnect）────

    async def connect(self) -> None:
        """建立 WebSocket 长连接（需先登录）"""
        if not self._ws_url:
            raise RuntimeError("Please login before connecting")

        if self._ws:
            await self._ws.disconnect()

        connected_event: asyncio.Future[None] = asyncio.get_event_loop().create_future()
        first_connect = True

        async def on_open() -> None:
            nonlocal first_connect
            if first_connect:
                first_connect = False
                if not connected_event.done():
                    connected_event.set_result(None)
            await self._emit("connected")

        async def on_close() -> None:
            self._fail_all_pending_acks(ConnectionError("WebSocket disconnected"))
            await self._emit("disconnected")

        async def on_message(raw: str) -> None:
            try:
                await self._handle_message(raw)
            except Exception as error:
                await on_error(error)

        async def on_error(err: Exception) -> None:
            if not connected_event.done():
                connected_event.set_exception(err)
            await self._emit("error", err)

        async def on_reconnecting(attempt: int) -> None:
            await self._emit("reconnecting", attempt)

        self._ws = WsManager(
            url=self._ws_url,
            on_open=on_open,
            on_close=on_close,
            on_message=on_message,
            on_error=on_error,
            on_reconnecting=on_reconnecting,
            reconnect=self._reconnect,
            log_prefix=self._log_prefix,
            ping_extra=lambda: {"work_status": self._work_status},
        )
        await self._ws.connect()

        # 等待首次连接成功（或失败）
        await connected_event

    async def disconnect(self) -> None:
        """断开 WebSocket 连接"""
        self._fail_all_pending_acks(ConnectionError("WebSocket disconnected"))
        if self._ws:
            await self._ws.disconnect()
            self._ws = None

    async def close(self) -> None:
        """断开 WebSocket 并释放底层 HTTP 连接池。"""
        await self.disconnect()
        await self._http.close()

    async def __aenter__(self) -> "TeamchatClient":
        """进入异步上下文并返回当前客户端。"""
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        """退出异步上下文时释放所有网络资源。"""
        await self.close()

    # ── 消息发送（对标 TS sendMessage / sendStreamEvent / sendTyping）──

    async def send_message(self, opts: SendMessageOptions) -> str:
        """发送消息，返回 server 分配的 messageId（带 ack 超时 10s）"""
        if not self._ws or not self._ws.is_connected:
            raise RuntimeError("WebSocket is not connected. Call connect() first.")

        req_id = str(uuid.uuid4())
        loop = asyncio.get_event_loop()
        future: asyncio.Future[str] = loop.create_future()

        # 乐观插入
        temp_id: Optional[str] = None
        if self._current_user:
            temp_id = f"temp-{req_id}"
            optimistic_msg = ChatMessage(
                id=temp_id,
                kind=opts.kind,
                from_user=self._current_user.id,
                from_name=self._current_user.name,
                from_kind=self._current_user.kind,
                to=opts.to,
                content=opts.content,
                ts=int(time.time() * 1000),
            )
            self.sessions.optimistic_push(temp_id, optimistic_msg)

        # ack 超时
        async def _timeout() -> None:
            await asyncio.sleep(_ACK_TIMEOUT)
            self._fail_ack(
                req_id,
                TimeoutError(f"sendMessage ack timeout (reqId={req_id})"),
            )

        timeout_task = asyncio.create_task(_timeout())
        self._pending_acks[req_id] = _PendingAck(future, temp_id, timeout_task)

        # 发送 WS 消息
        frame: dict = {"type": "send", "kind": opts.kind, "to": opts.to, "content": opts.content, "reqId": req_id}
        if opts.source_message_id:
            frame["source_message_id"] = opts.source_message_id
        if opts.attachment_ids:
            frame["attachment_ids"] = opts.attachment_ids
        try:
            await self._ws.send(json.dumps(frame))
        except Exception as error:
            self._fail_ack(req_id, error)

        try:
            return await future
        except asyncio.CancelledError as error:
            self._fail_ack(req_id, error)
            raise

    async def upload_message_attachment(
        self,
        *,
        file_path: str | Path,
        kind: Literal["direct", "group"],
        to: str,
        source_ref: str | None = None,
    ) -> MessageAttachment:
        """上传聊天消息附件；网页场景可省略 source_ref，由服务端使用云端 URL。"""
        if not self._current_user:
            raise RuntimeError("Client is not authenticated")
        path = Path(file_path)
        if path.stat().st_size > _MAX_MESSAGE_ATTACHMENT_BYTES:
            raise ValueError(f"Attachment exceeds {_MAX_MESSAGE_ATTACHMENT_BYTES} byte limit")
        content = path.read_bytes()
        mime_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        data = {
            "kind": kind,
            "from": self._current_user.id,
            "to": to,
        }
        if source_ref:
            data["source_ref"] = source_ref
        response = await self._http.post_multipart(
            "/api/chat-upload/attachment",
            data=data,
            files={"file": (path.name, content, mime_type)},
        )
        if not response.get("id"):
            raise RuntimeError("Attachment upload response is missing id")
        return MessageAttachment.from_dict(response)

    async def send_stream_event(self, opts: SendStreamEventOptions) -> None:
        """发送流式事件（fire-and-forget，不存库、不进消息监控列表）"""
        if not self._ws:
            raise RuntimeError("WebSocket is not connected. Call connect() first.")
        await self._ws.send(
            json.dumps({
                "type": "stream",
                "kind": opts.kind,
                "to": opts.to,
                "run_id": opts.run_id,
                "event_type": opts.event_type,
                "data": opts.data,
            })
        )

    def send_typing(self, opts: SendTypingOptions) -> None:
        """发送 typing 状态（fire-and-forget，不等 ack）"""
        if not self._ws:
            raise RuntimeError("WebSocket is not connected. Call connect() first.")
        asyncio.ensure_future(
            self._ws.send(
                json.dumps({"type": "typing", "kind": opts.kind, "to": opts.to, "status": opts.status})
            )
        )

    # ── 运行状态上报（对标 TS workStatus / busyScope）────

    @property
    def work_status(self) -> Literal["busy", "idle"]:
        return self._work_status

    async def _report_runtime_status(self, status: Literal["busy", "idle"]) -> None:
        """上报 Agent 运行状态（busy/idle），失败只记日志不阻断主流程。"""
        _logger = logging.getLogger("teamchat.client")
        self._work_status = status
        if not self._ws:
            _logger.debug("_report_runtime_status: WS not connected, skipped")
            return
        try:
            await self._ws.send(json.dumps({"type": "runtime_status", "status": status}))
        except Exception as e:
            _logger.warning(f"_report_runtime_status failed: {e}")

    @contextlib.asynccontextmanager
    async def busy_scope(self) -> AsyncIterator[None]:
        """活动计数管理：进入时 +1，退出时 -1，自动上报 busy/idle。"""
        self._active_count += 1
        if self._active_count == 1:
            await self._report_runtime_status("busy")
        try:
            yield
        finally:
            self._active_count = max(0, self._active_count - 1)
            if self._active_count == 0:
                await self._report_runtime_status("idle")

    # ── REST 接口（对标 TS getUsers / getSelf / getGroupMembers / getUserSuperiors）──

    async def get_users(self) -> list[UserInfo]:
        """获取所有用户列表"""
        data = await self._http.get("/api/users")
        return [
            UserInfo(id=u["id"], name=u["name"], kind=u["kind"], avatar=u.get("avatar"))
            for u in data
        ]

    @property
    def http_client(self) -> HttpClient:
        return self._http

    async def get_self(self) -> UserInfo:
        """获取当前登录用户信息"""
        data = await self._http.get("/api/auth/me")
        return UserInfo(id=data["id"], name=data["name"], kind=data["kind"], avatar=data.get("avatar"))

    async def get_group_members(self, group_id: str) -> list[GroupMember]:
        """获取群组成员列表"""
        from urllib.parse import quote
        data = await self._http.get(f"/api/groups/{quote(group_id, safe='')}/members")
        members = data["members"]
        return [
            GroupMember(
                id=m["id"],
                name=m["name"],
                kind=m["kind"],
                avatar=m.get("avatar"),
                depts=m.get("depts", []),
                canChat=m.get("canChat", False),
            )
            for m in members
        ]

    async def get_user_superiors(self, user_id: str) -> list[SuperiorInfo]:
        """查询某用户的上级列表"""
        from urllib.parse import quote
        data = await self._http.get(f"/api/users/{quote(user_id, safe='')}/superiors")
        return [SuperiorInfo.from_dict(s) for s in data]

    # ── 内部方法（对标 TS _buildWsUrl / _wsSend / _handleMessage）──

    def _build_ws_url(self, path: str, token: str) -> str:
        base = self._server_url.replace("http://", "ws://").replace("https://", "wss://")
        from urllib.parse import quote
        url = f"{base}{path}?token={quote(token, safe='')}"
        if self._runtime:
            url += f"&runtime={quote(self._runtime, safe='')}"
        if self._runtime_version:
            url += f"&runtime_version={quote(self._runtime_version, safe='')}"
        return url

    async def _handle_message(self, raw: str) -> None:
        logger = logging.getLogger("teamchat.client")
        try:
            msg = json.loads(raw)
        except Exception:
            logger.info(f"[ws recv] {raw}")
            return

        msg_type = msg.get("type")
        if msg_type == "pong":
            # pong 是心跳响应，降到 DEBUG 避免默认 INFO 日志刷屏。
            logger.debug(f"[ws recv] {raw}")
        else:
            logger.info(f"[ws recv] {raw}")

        if msg_type == "message":
            # ── SDK 层消息过滤 ────────────────────────────
            my_id = self.sessions.get_my_id()
            if my_id:
                # 防回声：过滤自己发出的消息
                if msg.get("from") == my_id:
                    return
                # 私聊边界：只处理发给自己的私聊
                if msg.get("kind") == "direct" and msg.get("to") != my_id:
                    return

            chat_msg = ChatMessage.from_dict({**msg, "from": msg.get("from", "")})
            self.sessions.handle_incoming_message(chat_msg)
            # 群消息：若该群不在会话列表，自动补入（处理 member_joined 推送丢失的场景）
            if chat_msg.kind == "group":
                asyncio.ensure_future(self.sessions.ensure_group_session(chat_msg.to))
            # 仅调用方消费匹配临时群中的目标响应；请求方消息仍走普通 message 处理器。
            if self.api.handle_incoming_message(chat_msg):
                return
            await self._emit("message", chat_msg)

        elif msg_type == "typing":
            typing_evt = TypingEvent.from_dict(msg)
            self.sessions.handle_typing(
                typing_evt.from_user,
                typing_evt.from_name,
                typing_evt.kind,
                typing_evt.to,
                typing_evt.status == "start",
            )
            await self._emit("typing", typing_evt)

        elif msg_type == "ack":
            req_id = msg.get("reqId")
            if req_id:
                self._complete_ack(req_id, msg["msgId"])

        elif msg_type == "error":
            req_id = msg.get("reqId")
            if req_id:
                self._fail_ack(req_id, Exception(f"sendMessage error: {msg.get('code')}"))

        elif msg_type == "presence":
            evt = PresenceEvent.from_dict(msg)
            self.sessions.handle_presence(evt.user_id, evt.status)
            await self._emit("presence", evt)

        elif msg_type == "presence_snapshot":
            evt = PresenceSnapshotEvent.from_dict(msg)
            self.sessions.handle_presence_snapshot(evt.online_ids)
            await self._emit("presence_snapshot", evt)

        elif msg_type == "member_joined":
            evt = MemberJoinedEvent.from_dict(msg)
            self.sessions.handle_member_joined(GroupInfo(
                id=evt.group_id,
                name=evt.group_name,
                created_at=int(time.time() * 1000),
                lastMsgAt=None,
            ))
            await self._emit("member_joined", evt)

        elif msg_type == "member_left":
            evt = MemberLeftEvent.from_dict(msg)
            self.sessions.handle_member_left(evt.group_id)
            await self._emit("member_left", evt)

        elif msg_type == "stream":
            # SDK 层过滤：非发给自己的私聊 + 自己发出的（回声过滤）
            my_id = self.sessions.get_my_id()
            if my_id:
                if msg.get("kind") == "direct" and msg.get("to") != my_id:
                    return
                if msg.get("from") == my_id:
                    return
            evt = StreamEventPayload.from_dict(msg)
            await self._emit("stream", evt)

        # pong 静默处理

    def _complete_ack(self, req_id: str, message_id: str) -> None:
        """完成 ACK 并用服务端消息 ID 替换乐观消息。"""
        pending = self._pending_acks.pop(req_id, None)
        if pending is None:
            return
        pending.timeout_task.cancel()
        if pending.temp_id:
            self.sessions.replace_temp_msg(pending.temp_id, message_id)
        if not pending.future.done():
            pending.future.set_result(message_id)

    def _fail_ack(self, req_id: str, error: BaseException) -> None:
        """失败单条 ACK，并清理超时任务和乐观消息。"""
        pending = self._pending_acks.pop(req_id, None)
        if pending is None:
            return
        if pending.timeout_task is not asyncio.current_task():
            pending.timeout_task.cancel()
        if pending.temp_id:
            self.sessions.remove_temp_msg(pending.temp_id)
        if not pending.future.done():
            pending.future.set_exception(error)

    def _fail_all_pending_acks(self, error: BaseException) -> None:
        """连接关闭时一次性失败并清理全部待处理 ACK。"""
        for req_id in list(self._pending_acks):
            self._fail_ack(req_id, error)
