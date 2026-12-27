from __future__ import annotations

import asyncio
from typing import Any

from sabio_client_sdk.session import SessionManager


_ATTACHMENT = {
    "id": "attachment-1",
    "sourceRef": "file:///workspace/screenshot.png",
    "url": "https://sabio.example/uploads/attachments/session/screenshot.png",
    "name": "screenshot.png",
    "kind": "image",
    "mimeType": "image/png",
    "size": 128,
}


class _HistoryHttpClient:
    """按顺序返回历史消息响应的最小 HTTP 客户端。"""

    def __init__(self, responses: list[dict[str, Any]]) -> None:
        self._responses = responses
        self.requests: list[tuple[str, dict[str, Any]]] = []

    async def get(self, path: str, **kwargs: Any) -> dict[str, Any]:
        self.requests.append((path, kwargs.get("params", {})))
        return self._responses.pop(0)


async def _fetch_history_with_attachments() -> None:
    manager = SessionManager(_HistoryHttpClient([{
        "data": [{
            "id": "message-1",
            "kind": "direct",
            "from_id": "agent-1",
            "from_name": "Agent 1",
            "from_kind": "agent",
            "to_id": "person-1",
            "content": "![截图](file:///workspace/screenshot.png)",
            "attachments": [_ATTACHMENT],
            "created_at": 100,
        }],
        "hasMore": False,
    }]))  # type: ignore[arg-type]

    messages = await manager.fetch_messages("direct", "agent-1")

    assert len(messages[0].attachments) == 1
    assert messages[0].attachments[0].source_ref == _ATTACHMENT["sourceRef"]
    assert messages[0].attachments[0].url == _ATTACHMENT["url"]


def test_fetch_messages_preserves_attachments() -> None:
    """首次加载历史消息时必须保留服务端返回的附件映射。"""
    asyncio.run(_fetch_history_with_attachments())


async def _fetch_more_history_with_attachments() -> None:
    manager = SessionManager(_HistoryHttpClient([
        {
            "data": [{
                "id": "message-2",
                "kind": "direct",
                "from_id": "agent-1",
                "to_id": "person-1",
                "content": "new",
                "created_at": 200,
            }],
            "hasMore": True,
        },
        {
            "data": [{
                "id": "message-1",
                "kind": "direct",
                "from_id": "agent-1",
                "to_id": "person-1",
                "content": "![截图](file:///workspace/screenshot.png)",
                "attachments": [_ATTACHMENT],
                "created_at": 100,
            }],
            "hasMore": False,
        },
    ]))  # type: ignore[arg-type]

    await manager.fetch_messages("direct", "agent-1")
    await manager.fetch_more_messages("direct", "agent-1")

    messages = manager.get_messages("direct", "agent-1")
    assert len(messages[0].attachments) == 1
    assert messages[0].attachments[0].id == _ATTACHMENT["id"]


def test_fetch_more_messages_preserves_attachments() -> None:
    """向前翻页加载历史消息时必须保留服务端返回的附件映射。"""
    asyncio.run(_fetch_more_history_with_attachments())


async def _fetch_newer_anchor_history() -> None:
    http = _HistoryHttpClient([
        {
            "data": [
                {"id": "message-2", "kind": "direct", "from_id": "agent-1", "to_id": "person-1", "content": "anchor", "created_at": 200},
                {"id": "message-3", "kind": "direct", "from_id": "agent-1", "to_id": "person-1", "content": "newer", "created_at": 300},
            ],
            "hasMore": True,
            "hasOlder": True,
            "hasNewer": True,
        },
        {
            "data": [{"id": "message-4", "kind": "direct", "from_id": "agent-1", "to_id": "person-1", "content": "latest", "created_at": 400}],
            "hasNewer": False,
        },
    ])
    manager = SessionManager(http)  # type: ignore[arg-type]

    await manager.fetch_messages("direct", "agent-1", include_unread=True, last_read_at=100)
    loaded = await manager.fetch_newer_messages("direct", "agent-1")

    assert loaded == 1
    assert manager.has_more_messages("direct", "agent-1") is True
    assert manager.has_newer_messages("direct", "agent-1") is False
    assert [message.id for message in manager.get_messages("direct", "agent-1")] == [
        "message-2", "message-3", "message-4",
    ]
    assert http.requests[1][1] == {"limit": "50", "after": "300"}


def test_fetch_newer_anchor_history() -> None:
    """锚点窗口应支持使用独立时间游标继续向后加载。"""
    asyncio.run(_fetch_newer_anchor_history())
