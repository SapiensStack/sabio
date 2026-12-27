from __future__ import annotations

import asyncio
from typing import Any

from sabio_client_sdk import SendMessageOptions, TeamchatClient, UserInfo


class _FakeWs:
    """用于验证 ACK 生命周期的最小已连接 WebSocket。"""

    def __init__(self, send_error: Exception | None = None) -> None:
        self.is_connected = True
        self.send_error = send_error
        self.frames: list[str] = []

    async def send(self, data: str) -> None:
        if self.send_error:
            raise self.send_error
        self.frames.append(data)

    async def disconnect(self) -> None:
        self.is_connected = False


class _FakeHttp:
    """记录 TeamchatClient 是否释放了 HTTP 连接池。"""

    def __init__(self) -> None:
        self.closed = False

    async def close(self) -> None:
        self.closed = True


async def _send_before_connect() -> None:
    client = TeamchatClient("http://localhost:3100")
    client._current_user = UserInfo("me", "Me", "agent", None)

    try:
        await client.send_message(SendMessageOptions(to="peer", content="hello"))
    except RuntimeError:
        pass
    else:
        raise AssertionError("send_message should fail before connecting")

    assert client._pending_acks == {}
    assert client.sessions.get_messages("direct", "peer") == []


def test_send_before_connect_does_not_create_pending_state() -> None:
    """未连接发送必须快速失败，且不能留下 ACK 或乐观消息。"""
    asyncio.run(_send_before_connect())


async def _disconnect_fails_pending_ack() -> None:
    client = TeamchatClient("http://localhost:3100")
    client._current_user = UserInfo("me", "Me", "agent", None)
    client.sessions.set_my_id("me")
    client._ws = _FakeWs()  # type: ignore[assignment]

    sending = asyncio.create_task(client.send_message(SendMessageOptions(to="peer", content="hello")))
    await asyncio.sleep(0)
    assert len(client._pending_acks) == 1
    assert len(client.sessions.get_messages("direct", "peer")) == 1

    await client.disconnect()

    try:
        await sending
    except ConnectionError:
        pass
    else:
        raise AssertionError("disconnect should fail pending ACKs")
    assert client._pending_acks == {}
    assert client.sessions.get_messages("direct", "peer") == []


def test_disconnect_fails_pending_ack_and_removes_optimistic_message() -> None:
    """断线后旧连接不可能补发 ACK，应立即失败并移除临时消息。"""
    asyncio.run(_disconnect_fails_pending_ack())


async def _send_failure_cleans_pending_state() -> None:
    client = TeamchatClient("http://localhost:3100")
    client._current_user = UserInfo("me", "Me", "agent", None)
    client._ws = _FakeWs(RuntimeError("send failed"))  # type: ignore[assignment]

    try:
        await client.send_message(SendMessageOptions(to="peer", content="hello"))
    except RuntimeError as error:
        assert str(error) == "send failed"
    else:
        raise AssertionError("send failure should be propagated")
    assert client._pending_acks == {}
    assert client.sessions.get_messages("direct", "peer") == []


def test_send_failure_cleans_pending_state() -> None:
    """底层发送失败时必须取消超时并回滚乐观消息。"""
    asyncio.run(_send_failure_cleans_pending_state())


async def _close_releases_http_client() -> None:
    client = TeamchatClient("http://localhost:3100")
    original_http = client._http
    fake_http = _FakeHttp()
    client._http = fake_http  # type: ignore[assignment]
    try:
        await client.close()
        assert fake_http.closed is True
    finally:
        await original_http.close()


def test_close_releases_http_client() -> None:
    """公开 close 必须释放内部 httpx.AsyncClient。"""
    asyncio.run(_close_releases_http_client())


async def _cancelled_send_cleans_pending_state() -> None:
    client = TeamchatClient("http://localhost:3100")
    client._current_user = UserInfo("me", "Me", "agent", None)
    client._ws = _FakeWs()  # type: ignore[assignment]

    sending = asyncio.create_task(client.send_message(SendMessageOptions(to="peer", content="hello")))
    await asyncio.sleep(0)
    sending.cancel()
    try:
        await sending
    except asyncio.CancelledError:
        pass

    assert client._pending_acks == {}
    assert client.sessions.get_messages("direct", "peer") == []


def test_cancelled_send_cleans_pending_state() -> None:
    """调用方取消等待 ACK 时必须同步回滚本地状态。"""
    asyncio.run(_cancelled_send_cleans_pending_state())
