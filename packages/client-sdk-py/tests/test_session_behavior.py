from __future__ import annotations

import asyncio
from typing import Any

from sabio_client_sdk import ChatMessage, GroupInfo, MessageAttachment
from sabio_client_sdk.session import SessionManager


class _ReadStatusHttpClient:
    """记录已读状态请求，并可在指定批次模拟失败。"""

    def __init__(self, fail_at: int | None = None) -> None:
        self.fail_at = fail_at
        self.batches: list[list[dict[str, Any]]] = []

    async def post(self, _path: str, body: dict[str, Any]) -> dict[str, bool]:
        self.batches.append(body["updates"])
        if self.fail_at == len(self.batches):
            raise RuntimeError("temporary failure")
        return {"ok": True}


def test_replace_temp_message_preserves_attachments() -> None:
    """临时 ID 替换只能修改 ID，不能丢失附件或其他消息字段。"""
    manager = SessionManager(_ReadStatusHttpClient())  # type: ignore[arg-type]
    attachment = MessageAttachment("a1", "file:///a", "/a", "a.txt", "file", "text/plain", 1)
    message = ChatMessage("temp-1", "group", "me", "Me", "agent", "g1", "hello", 1, "Group", [attachment])
    manager.optimistic_push("temp-1", message)

    manager.replace_temp_msg("temp-1", "message-1")

    replaced = manager.get_messages("group", "g1")[0]
    assert replaced.id == "message-1"
    assert replaced.attachments == [attachment]
    assert replaced.group_name == "Group"
    assert replaced.from_kind == "agent"


async def _flush_all_batches() -> None:
    http = _ReadStatusHttpClient()
    manager = SessionManager(http)  # type: ignore[arg-type]
    for index in range(201):
        manager.mark_read("direct", f"peer-{index}", index + 1)

    await manager.flush_read_status()

    assert [len(batch) for batch in http.batches] == [100, 100, 1]
    assert manager._pending_read == {}


def test_flush_read_status_sends_all_batches() -> None:
    """一次 flush 必须发送全部 pending，而不是只发送首批 100 条。"""
    asyncio.run(_flush_all_batches())


async def _failed_batch_keeps_newer_value() -> None:
    http = _ReadStatusHttpClient(fail_at=1)
    manager = SessionManager(http)  # type: ignore[arg-type]
    manager.mark_read("direct", "peer", 10)

    await manager.flush_read_status()
    manager.mark_read("direct", "peer", 20)

    assert manager._pending_read["direct:peer"]["lastReadAt"] == 20
    manager._cancel_flush()


def test_failed_read_batch_does_not_overwrite_newer_value() -> None:
    """失败批次重新入队时不能覆盖 flush 期间产生的较新时间戳。"""
    asyncio.run(_failed_batch_keeps_newer_value())


class _GroupSyncHttpClient:
    """记录已读同步，并提供临时群与普通群查询结果。"""

    def __init__(self) -> None:
        self.read_status_requests = 0
        self.requested_paths: list[str] = []

    async def get(self, path: str) -> dict[str, Any]:
        self.requested_paths.append(path)
        if path == "/api/read-status":
            self.read_status_requests += 1
            return {}
        if path == "/api/groups/api-fallback":
            return {"id": "api-fallback", "name": "api-call-fallback", "created_at": 1, "lastMsgAt": None}
        if path == "/api/groups/group-fallback":
            return {"id": "group-fallback", "name": "业务群", "created_at": 1, "lastMsgAt": None}
        if path in {"/api/read-status/group/group-1", "/api/read-status/group/group-fallback"}:
            return {"lastReadAt": 12, "unreadCount": 3, "firstMentionMsgId": None, "firstMentionFromName": None}
        raise AssertionError(f"unexpected GET {path}")


async def _api_call_groups_skip_read_status_sync() -> None:
    http = _GroupSyncHttpClient()
    manager = SessionManager(http)  # type: ignore[arg-type]

    manager.handle_member_joined(GroupInfo("api-joined", "api-call-request-id", 1))
    await manager.ensure_group_session("api-fallback")
    await asyncio.sleep(0)

    assert http.read_status_requests == 0
    assert sorted(group.id for group in manager.get_group_sessions()) == ["api-fallback", "api-joined"]


def test_api_call_groups_skip_read_status_sync() -> None:
    """API Call 临时群通过入群事件或消息补全时都不能触发全量已读查询。"""
    asyncio.run(_api_call_groups_skip_read_status_sync())


async def _regular_group_still_syncs_read_status() -> None:
    http = _GroupSyncHttpClient()
    manager = SessionManager(http)  # type: ignore[arg-type]

    manager.handle_member_joined(GroupInfo("group-1", "业务群", 1))
    await asyncio.sleep(0)

    assert http.requested_paths == ["/api/read-status/group/group-1"]
    assert manager.get_last_read_at("group", "group-1") == 12
    assert manager.get_server_unread_count("group", "group-1") == 3


def test_regular_group_still_syncs_read_status() -> None:
    """普通群入群只同步当前群的已读状态。"""
    asyncio.run(_regular_group_still_syncs_read_status())


async def _unknown_regular_group_syncs_only_itself() -> None:
    http = _GroupSyncHttpClient()
    manager = SessionManager(http)  # type: ignore[arg-type]

    await manager.ensure_group_session("group-fallback")

    assert http.requested_paths == [
        "/api/groups/group-fallback",
        "/api/read-status/group/group-fallback",
    ]


def test_unknown_regular_group_syncs_only_itself() -> None:
    """未知普通群补全后只查询该群，不能触发全量同步。"""
    asyncio.run(_unknown_regular_group_syncs_only_itself())


async def _concurrent_full_syncs_share_one_request() -> None:
    request_count = 0
    release_request = asyncio.Event()

    class _HttpClient:
        async def get(self, path: str) -> dict[str, Any]:
            nonlocal request_count
            assert path == "/api/read-status"
            request_count += 1
            await release_request.wait()
            return {}

    manager = SessionManager(_HttpClient())  # type: ignore[arg-type]
    first = asyncio.create_task(manager.sync_read_status())
    second = asyncio.create_task(manager.sync_read_status())
    await asyncio.sleep(0)
    await asyncio.sleep(0)

    assert request_count == 1
    release_request.set()
    await asyncio.gather(first, second)
    assert request_count == 1


def test_concurrent_full_syncs_share_one_request() -> None:
    """并发全量同步必须复用同一个 HTTP 请求。"""
    asyncio.run(_concurrent_full_syncs_share_one_request())


async def _lightweight_sync_uses_query_parameter() -> None:
    requested_paths: list[str] = []

    class _HttpClient:
        async def get(self, path: str) -> dict[str, Any]:
            requested_paths.append(path)
            return {}

    manager = SessionManager(_HttpClient())  # type: ignore[arg-type]
    await manager.sync_read_status(lightweight=True)

    assert requested_paths == ["/api/read-status?lightweight=1"]


def test_lightweight_sync_uses_query_parameter() -> None:
    """Agent 轻量同步必须显式请求服务端跳过 mention。"""
    asyncio.run(_lightweight_sync_uses_query_parameter())
