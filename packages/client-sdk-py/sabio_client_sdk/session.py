"""
SessionManager
对标 TS SDK 的 session.ts

功能：
- 会话列表（用户/群组，按 lastMsgAt 排序）
- 消息缓存（WS 推送 + 乐观插入 + 历史分页加载）
- 在线状态
- Typing 状态（10s 超时）
- 已读/未读状态管理（sync / mark / flush / mention）
- 事件发射（readStatusChanged / directSessionsChanged / groupSessionsChanged /
  messagesChanged / presenceChanged / typingChanged）
"""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import replace
from typing import Any, Callable, Optional
from urllib.parse import quote

from .api_call import is_api_call_group_name
from .protocol import (
    ChatMessage,
    GroupInfo,
    GroupMember,
    MessageAttachment,
    TypingEntry,
    UserInfo,
)
from .emitter import Emitter
from .rest import HttpClient

_logger = logging.getLogger("teamchat.client")

_FLUSH_DEBOUNCE_S = 2.0
_MAX_BATCH = 100
PAGE_SIZE = 50


def _session_key(kind: str, peer_id: str) -> str:
    return f"{kind}:{peer_id}"


class SessionManager:
    def __init__(self, http: HttpClient) -> None:
        self._http = http
        self._my_id: Optional[str] = None

        # 会话列表
        self._users: list[UserInfo] = []
        self._groups: list[GroupInfo] = []
        self._last_msg_at: dict[str, int] = {}

        # 消息缓存：key → list[ChatMessage]
        self._messages: dict[str, list[ChatMessage]] = {}
        self._has_more: dict[str, bool] = {}
        self._has_newer: dict[str, bool] = {}
        # 锚点窗口已连续加载到的最新历史时间，不受实时消息插入影响。
        self._newer_cursor: dict[str, int] = {}

        # 在线状态
        self._online_ids: set[str] = set()

        # Typing 状态：key → {from_id → (TypingEntry, asyncio.TimerHandle)}
        self._typing: dict[str, dict[str, tuple[TypingEntry, asyncio.TimerHandle]]] = {}

        # 已读状态（对齐 TS SDK session.ts）
        self._read_cache: dict[str, int] = {}
        self._unread_count_cache: dict[str, int] = {}
        self._mention_cache: dict[str, dict | None] = {}
        self._pending_read: dict[str, dict] = {}
        self._flush_handle: Optional[asyncio.TimerHandle] = None
        self._flush_lock = asyncio.Lock()
        self._flush_retry_attempt = 0
        # 正在执行的完整全量同步；并发调用复用同一个任务。
        self._active_read_status_sync: asyncio.Task[dict[str, dict]] | None = None

        # 事件发射器（对标 TS SDK mitt）
        self._emitter = Emitter()

    # ── 事件系统 ──────────────────────────────────────────

    def on(self, event: str, handler: Callable) -> None:
        self._emitter.on(event, handler)

    def off(self, event: str, handler: Callable) -> None:
        self._emitter.off(event, handler)

    # ── 初始化 ────────────────────────────────────────────

    def set_my_id(self, my_id: str) -> None:
        self._my_id = my_id

    def get_my_id(self) -> Optional[str]:
        return self._my_id

    # ── 会话列表（对标 TS fetchUsers / fetchGroups / getDirectSessions / getGroupSessions / getLastMsgAt）──

    async def fetch_users(self) -> list[UserInfo]:
        """拉取所有用户列表"""
        data = await self._http.get("/api/users?include_system=1")
        self._users = [
            UserInfo(
                id=u["id"],
                name=u["name"],
                kind=u["kind"],
                avatar=u.get("avatar"),
            )
            for u in data
        ]
        for u in data:
            self._last_msg_at[_session_key("direct", u["id"])] = u.get("lastMsgAt") or 0
        self._emitter.emit("directSessionsChanged", self.get_direct_sessions())
        return self._users

    async def fetch_groups(self) -> list[GroupInfo]:
        """拉取群组列表"""
        data = await self._http.get("/api/groups")
        self._groups = [
            GroupInfo(
                id=g["id"],
                name=g["name"],
                created_at=g.get("created_at", 0),
                lastMsgAt=g.get("lastMsgAt"),
            )
            for g in data
        ]
        for g in data:
            self._last_msg_at[_session_key("group", g["id"])] = g.get("lastMsgAt") or 0
        self._emitter.emit("groupSessionsChanged", self.get_group_sessions())
        return self._groups

    def get_direct_sessions(self) -> list[UserInfo]:
        """返回用户列表，按 lastMsgAt 降序排序"""
        return sorted(
            list(self._users),
            key=lambda u: self._last_msg_at.get(_session_key("direct", u.id), 0),
            reverse=True,
        )

    def get_group_sessions(self) -> list[GroupInfo]:
        """返回群组列表，按 lastMsgAt 降序排序"""
        return sorted(
            list(self._groups),
            key=lambda g: self._last_msg_at.get(_session_key("group", g.id), 0),
            reverse=True,
        )

    def get_users(self) -> list[UserInfo]:
        """向后兼容别名"""
        return list(self._users)

    def get_groups(self) -> list[GroupInfo]:
        """向后兼容别名"""
        return list(self._groups)

    def get_last_msg_at(self, kind: str, peer_id: str) -> int:
        return self._last_msg_at.get(_session_key(kind, peer_id), 0)

    # ── 消息缓存（对标 TS 的初始加载、双向分页和本地消息更新）──

    async def fetch_messages(
        self,
        kind: str,
        peer_id: str,
        include_unread: bool = False,
        last_read_at: int | None = None,
        limit: int | None = None,
    ) -> list[ChatMessage]:
        """拉取初始消息历史，对标 TS fetchMessages"""
        key = _session_key(kind, peer_id)
        params: dict[str, str] = {"limit": str(limit or PAGE_SIZE)}
        if include_unread and last_read_at is not None:
            params["include_unread"] = "1"
            params["last_read_at"] = str(last_read_at)

        path = f"/api/messages/{kind}/{quote(peer_id, safe='')}"
        res = await self._http.get(path, params=params)
        self._messages[key] = self._normalize_msgs(res.get("data", []))
        self._has_more[key] = res.get("hasOlder", res.get("hasMore", False))
        self._has_newer[key] = res.get("hasNewer", False)
        if self._messages[key]:
            self._newer_cursor[key] = self._messages[key][-1].ts
        else:
            self._newer_cursor.pop(key, None)
        self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})
        return self._messages[key]

    async def fetch_more_messages(self, kind: str, peer_id: str) -> int:
        """向上翻页加载更老消息，对标 TS fetchMoreMessages"""
        key = _session_key(kind, peer_id)
        if not self._has_more.get(key, False):
            return 0

        existing = self._messages.get(key, [])
        if not existing:
            return 0

        before = existing[0].ts
        path = f"/api/messages/{kind}/{quote(peer_id, safe='')}"
        res = await self._http.get(path, params={
            "limit": str(PAGE_SIZE),
            "before": str(before),
        })
        new_msgs = res.get("data", [])
        if not new_msgs:
            self._has_more[key] = False
            self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})
            return 0

        self._messages[key] = self._normalize_msgs(new_msgs) + existing
        self._has_more[key] = res.get("hasOlder", res.get("hasMore", False))
        self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})
        return len(new_msgs)

    async def fetch_newer_messages(self, kind: str, peer_id: str) -> int:
        """向下加载锚点窗口之后的更新消息，对标 TS fetchNewerMessages。"""
        key = _session_key(kind, peer_id)
        if not self._has_newer.get(key, False):
            return 0

        cursor = self._newer_cursor.get(key)
        if cursor is None:
            return 0

        path = f"/api/messages/{kind}/{quote(peer_id)}"
        res = await self._http.get(path, params={
            "limit": str(PAGE_SIZE),
            "after": str(cursor),
        })
        raw_messages = res.get("data", [])
        if not raw_messages:
            self._has_newer[key] = False
            self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages.get(key, [])})
            return 0

        existing = self._messages.get(key, [])
        existing_ids = {message.id for message in existing}
        normalized = self._normalize_msgs(raw_messages)
        added = [message for message in normalized if message.id not in existing_ids]
        self._messages[key] = sorted(existing + added, key=lambda message: message.ts)
        self._has_newer[key] = res.get("hasNewer", False)
        self._newer_cursor[key] = normalized[-1].ts
        self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})
        return len(added)

    def get_messages(self, kind: str, peer_id: str) -> list[ChatMessage]:
        return list(self._messages.get(_session_key(kind, peer_id), []))

    def has_more_messages(self, kind: str, peer_id: str) -> bool:
        return self._has_more.get(_session_key(kind, peer_id), False)

    def has_newer_messages(self, kind: str, peer_id: str) -> bool:
        """返回锚点窗口之后是否还有尚未加载的更新消息。"""
        return self._has_newer.get(_session_key(kind, peer_id), False)

    def optimistic_push(self, temp_id: str, msg: ChatMessage) -> None:
        """乐观插入：发送消息后立即写入本地缓存"""
        key = _session_key(msg.kind, msg.to)

        if key not in self._messages:
            self._messages[key] = []
        if not any(m.id == temp_id for m in self._messages[key]):
            self._messages[key].append(msg)
        self._update_last_msg_at(key, msg.ts)
        self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})

    def replace_temp_msg(self, temp_id: str, real_id: str) -> None:
        """用服务端真实 id 替换乐观插入的临时 id"""
        for key, msgs in self._messages.items():
            for i, m in enumerate(msgs):
                if m.id == temp_id:
                    self._messages[key][i] = replace(m, id=real_id)
                    self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})
                    return

    def remove_temp_msg(self, temp_id: str) -> None:
        """发送失败、超时或断线时删除指定乐观消息。"""
        for key, msgs in self._messages.items():
            filtered = [message for message in msgs if message.id != temp_id]
            if len(filtered) != len(msgs):
                self._messages[key] = filtered
                self._emitter.emit("messagesChanged", {"key": key, "messages": filtered})
                return

    # ── 群组变更推送（对标 TS _ensureGroupSession / handleMemberJoined / handleMemberLeft）──

    async def ensure_group_session(self, group_id: str) -> None:
        """收到群消息时，若该群不在会话列表，自动拉取群信息并补入。
        处理 member_joined 推送丢失（网络抖动/断连错过）等场景。
        幂等、静默失败。
        """
        if any(g.id == group_id for g in self._groups):
            return
        try:
            data = await self._http.get(f"/api/groups/{quote(group_id, safe='')}")
            if not any(g.id == data["id"] for g in self._groups):
                group = GroupInfo(
                    id=data["id"],
                    name=data["name"],
                    created_at=data.get("created_at", 0),
                    lastMsgAt=data.get("lastMsgAt"),
                )
                self._groups.append(group)
                self._last_msg_at[_session_key("group", data["id"])] = data.get("lastMsgAt") or 0
                self._emitter.emit("groupSessionsChanged", self.get_group_sessions())

                # API Call 临时群生命周期短且不展示会话角标，避免为其触发全量已读扫描。
                if not is_api_call_group_name(group.name):
                    try:
                        count_key = _session_key("group", data["id"])
                        await self._sync_session_read_status("group", group.id)
                        self._emitter.emit("readStatusChanged", {"key": count_key, "lastReadAt": self._read_cache.get(count_key, 0)})
                    except Exception:
                        pass
        except Exception:
            pass

    def handle_member_joined(self, group: GroupInfo) -> None:
        """WS 推送成员加入事件，幂等追加到 _groups"""
        if any(g.id == group.id for g in self._groups):
            return
        self._groups.append(group)
        self._last_msg_at[_session_key("group", group.id)] = group.lastMsgAt or 0
        self._emitter.emit("groupSessionsChanged", self.get_group_sessions())

        # API Call 临时群已在创建时初始化已读状态，不需要执行昂贵的全量同步。
        if is_api_call_group_name(group.name):
            return

        count_key = _session_key("group", group.id)

        async def _sync() -> None:
            try:
                await self._sync_session_read_status("group", group.id)
                self._emitter.emit("readStatusChanged", {"key": count_key, "lastReadAt": self._read_cache.get(count_key, 0)})
            except Exception:
                pass

        asyncio.ensure_future(_sync())

    def handle_member_left(self, group_id: str) -> None:
        """WS 推送成员离开事件，从 _groups 中移除"""
        before = len(self._groups)
        self._groups = [g for g in self._groups if g.id != group_id]
        if len(self._groups) != before:
            self._emitter.emit("groupSessionsChanged", self.get_group_sessions())

    # ── WS 消息推送（对标 TS handleIncomingMessage）──────────

    def handle_incoming_message(self, msg: ChatMessage) -> None:
        """WS 收到新消息，写入缓存（去重）"""
        my_id = self._my_id
        if msg.kind == "direct":
            peer = msg.to if msg.from_user == my_id else msg.from_user
        else:
            peer = msg.to
        key = _session_key(msg.kind, peer)

        if key not in self._messages:
            self._messages[key] = []

        msgs = self._messages[key]
        is_dup = any(m.id == msg.id for m in msgs) or any(
            m.id.startswith("temp-")
            and m.from_user == msg.from_user
            and m.content == msg.content
            and abs(m.ts - msg.ts) < 2000
            for m in msgs
        )
        if not is_dup:
            self._messages[key].append(msg)
            self._update_last_msg_at(key, msg.ts)
            self._emitter.emit("messagesChanged", {"key": key, "messages": self._messages[key]})
            if msg.kind == "direct":
                self._emitter.emit("directSessionsChanged", self.get_direct_sessions())
            else:
                self._emitter.emit("groupSessionsChanged", self.get_group_sessions())

            # 对方发的消息 → 递增未读计数
            if msg.from_user != my_id:
                count_key = (
                    _session_key("direct", msg.from_user if msg.from_user != my_id else msg.to)
                    if msg.kind == "direct"
                    else _session_key("group", msg.to)
                )
                cached = self._unread_count_cache.get(count_key)
                if cached is not None and cached >= 0:
                    self._unread_count_cache[count_key] = cached + 1

        # 清除该用户的 typing 状态
        if msg.from_user != my_id:
            typing_key = (
                _session_key("direct", msg.from_user)
                if msg.kind == "direct"
                else _session_key("group", msg.to)
            )
            self._clear_typing_user(typing_key, msg.from_user)

    # ── 在线状态（对标 TS handlePresenceSnapshot / handlePresence / isOnline / getOnlineIds）──

    def handle_presence_snapshot(self, online_ids: list[str]) -> None:
        self._online_ids = set(online_ids)
        self._emitter.emit("presenceChanged", {"onlineIds": list(self._online_ids)})

    def handle_presence(self, user_id: str, status: str) -> None:
        if status == "online":
            self._online_ids.add(user_id)
        else:
            self._online_ids.discard(user_id)
        self._emitter.emit("presenceChanged", {"onlineIds": list(self._online_ids)})

    def is_online(self, user_id: str) -> bool:
        return user_id in self._online_ids

    def get_online_ids(self) -> list[str]:
        return list(self._online_ids)

    # ── Typing 状态（对标 TS handleTyping / getTypingEntries）──

    def handle_typing(
        self,
        from_id: str,
        from_name: str,
        kind: str,
        peer_id: str,
        is_typing: bool,
    ) -> None:
        key = (
            _session_key("direct", from_id)
            if kind == "direct"
            else _session_key("group", peer_id)
        )

        if key not in self._typing:
            self._typing[key] = {}

        if is_typing:
            existing = self._typing[key].get(from_id)
            if existing:
                existing[1].cancel()

            loop = asyncio.get_event_loop()
            handle = loop.call_later(
                10.0,
                self._clear_typing_user,
                key,
                from_id,
            )
            entry = TypingEntry(
                from_id=from_id,
                from_name=from_name,
                kind=kind,  # type: ignore[arg-type]
                peer_id=peer_id,
            )
            self._typing[key][from_id] = (entry, handle)
            self._emitter.emit("typingChanged", {"key": key, "entries": self._get_typing_entries(key)})
        else:
            self._clear_typing_user(key, from_id)

    def get_typing_entries(self, kind: str, peer_id: str) -> list[TypingEntry]:
        key = (
            _session_key("direct", peer_id)
            if kind == "direct"
            else _session_key("group", peer_id)
        )
        return self._get_typing_entries(key)

    # ── 已读状态（对标 TS syncReadStatus / getLastReadAt / markRead / flushReadStatus）──

    async def sync_read_status(self, *, lightweight: bool = False) -> dict[str, dict]:
        """拉取服务端已读状态；轻量模式跳过 mention 计算。"""
        if not lightweight and self._active_read_status_sync is not None:
            return await self._active_read_status_sync

        if lightweight:
            return await self._perform_read_status_sync(lightweight=True)

        task = asyncio.create_task(self._perform_read_status_sync(lightweight=False))
        self._active_read_status_sync = task
        try:
            return await task
        finally:
            if self._active_read_status_sync is task:
                self._active_read_status_sync = None

    async def _perform_read_status_sync(self, *, lightweight: bool) -> dict[str, dict]:
        """执行一次全量已读状态同步并更新本地缓存。"""
        path = "/api/read-status?lightweight=1" if lightweight else "/api/read-status"
        remote: dict[str, dict] = await self._http.get(path)
        for key, item in remote.items():
            self._apply_read_status(key, item)
        return remote

    async def _sync_session_read_status(self, kind: str, peer_id: str) -> dict:
        """仅同步指定会话，避免增量发现会话时触发全量扫描。"""
        key = _session_key(kind, peer_id)
        item: dict = await self._http.get(f"/api/read-status/{kind}/{quote(peer_id, safe='')}")
        self._apply_read_status(key, item)
        return item

    def _apply_read_status(self, key: str, item: dict) -> None:
        """合并服务端已读状态到本地缓存，防止 lastReadAt 回退。"""
        remote_ts = item.get("lastReadAt", 0)
        local_ts = self._read_cache.get(key, 0)
        if remote_ts > local_ts:
            self._read_cache[key] = remote_ts

        self._unread_count_cache[key] = item.get("unreadCount", 0)

        if key.startswith("group:") and "firstMentionMsgId" in item:
            msg_id = item.get("firstMentionMsgId")
            from_name = item.get("firstMentionFromName", "")
            self._mention_cache[key] = {"msgId": msg_id, "fromName": from_name} if msg_id else None

    def get_last_read_at(self, kind: str, peer_id: str) -> int:
        return self._read_cache.get(_session_key(kind, peer_id), 0)

    def get_server_unread_count(self, kind: str, peer_id: str) -> int:
        return self._unread_count_cache.get(_session_key(kind, peer_id), -1)

    def get_first_mention(self, group_id: str) -> dict | None:
        return self._mention_cache.get(_session_key("group", group_id))

    def get_first_mention_msg_id(self, group_id: str) -> str | None:
        mention = self._mention_cache.get(_session_key("group", group_id))
        return mention["msgId"] if mention else None

    def is_read(self, kind: str, peer_id: str, msg: ChatMessage) -> bool:
        return msg.ts <= self.get_last_read_at(kind, peer_id)

    def get_unread_count(self, kind: str, peer_id: str, messages: list[ChatMessage], my_id: str) -> int:
        last_read_at = self.get_last_read_at(kind, peer_id)
        return sum(1 for m in messages if m.from_user != my_id and m.ts > last_read_at)

    def get_first_unread_msg_id(self, kind: str, peer_id: str, messages: list[ChatMessage], my_id: str) -> str | None:
        last_read_at = self.get_last_read_at(kind, peer_id)
        for m in messages:
            if m.from_user != my_id and m.ts > last_read_at:
                return m.id
        return None

    def mark_read(self, kind: str, peer_id: str, read_at: int) -> None:
        """标记会话已读到指定时间戳，加入 pending 队列等待批量上传。"""
        key = _session_key(kind, peer_id)
        current = self._read_cache.get(key, 0)
        if read_at <= current:
            return

        self._read_cache[key] = read_at
        self._unread_count_cache.pop(key, None)
        self._emitter.emit("readStatusChanged", {"key": key, "lastReadAt": read_at})

        # 群聊：清除 mention 缓存
        if kind == "group":
            if self._mention_cache.get(key):
                self._mention_cache[key] = None

        existing = self._pending_read.get(key)
        if not existing or read_at > existing["lastReadAt"]:
            self._pending_read[key] = {"kind": kind, "peerId": peer_id, "lastReadAt": read_at}
        self._schedule_flush()

    async def flush_read_status(self) -> None:
        """立即上传 pending 已读更新。"""
        self._cancel_flush()
        await self._do_flush()

    # ── 内部工具（对标 TS private utils）──────────────────

    def _normalize_msgs(self, msgs: list[dict]) -> list[ChatMessage]:
        """API 返回字段标准化（from_id→from_user, created_at→ts 等）"""
        result = []
        for m in msgs:
            result.append(ChatMessage(
                id=m.get("id", ""),
                kind=m.get("kind", "direct"),
                from_user=m.get("from", m.get("from_id", "")),
                from_name=m.get("fromName", m.get("from_name", m.get("from", m.get("from_id", "")))),
                from_kind=m.get("fromKind", m.get("from_kind")),
                to=m.get("to", m.get("to_id", "")),
                content=m.get("content", ""),
                ts=m.get("ts", m.get("created_at", 0)),
                group_name=m.get("groupName") or m.get("group_name"),
                attachments=[MessageAttachment.from_dict(item) for item in m.get("attachments", [])],
            ))
        return result

    def _update_last_msg_at(self, key: str, ts: int) -> None:
        if self._last_msg_at.get(key, 0) < ts:
            self._last_msg_at[key] = ts

    def _clear_typing_user(self, key: str, from_id: str) -> None:
        if key in self._typing and from_id in self._typing[key]:
            _, handle = self._typing[key].pop(from_id)
            handle.cancel()
            self._emitter.emit("typingChanged", {"key": key, "entries": self._get_typing_entries(key)})

    def _get_typing_entries(self, key: str) -> list[TypingEntry]:
        return [entry for entry, _ in self._typing.get(key, {}).values()]

    def _schedule_flush(self, delay: float = _FLUSH_DEBOUNCE_S) -> None:
        """安排唯一一次延迟 flush，避免 debounce 与失败重试并发。"""
        if self._flush_handle is not None:
            return
        loop = asyncio.get_event_loop()
        self._flush_handle = loop.call_later(
            delay,
            lambda: asyncio.ensure_future(self._do_flush()),
        )

    def _cancel_flush(self) -> None:
        if self._flush_handle is not None:
            self._flush_handle.cancel()
            self._flush_handle = None

    async def _do_flush(self) -> None:
        self._flush_handle = None
        async with self._flush_lock:
            while self._pending_read:
                updates = list(self._pending_read.values())[:_MAX_BATCH]
                flushed_keys = [_session_key(u["kind"], u["peerId"]) for u in updates]
                for key in flushed_keys:
                    self._pending_read.pop(key, None)
                try:
                    await self._http.post("/api/read-status", {"updates": updates})
                    self._flush_retry_attempt = 0
                except Exception:
                    _logger.warning("flush_read_status failed, re-queuing updates")
                    for update in updates:
                        key = _session_key(update["kind"], update["peerId"])
                        existing = self._pending_read.get(key)
                        if not existing or update["lastReadAt"] > existing["lastReadAt"]:
                            self._pending_read[key] = update
                    self._flush_retry_attempt += 1
                    retry_delay = min(_FLUSH_DEBOUNCE_S * (2 ** (self._flush_retry_attempt - 1)), 30.0)
                    self._schedule_flush(retry_delay)
                    return
