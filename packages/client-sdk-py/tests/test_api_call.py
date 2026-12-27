"""Sabio 临时群 API 调用模式测试。"""
import asyncio
import json

import pytest

from sabio_client_sdk.api_call import ApiCallFormatError, ApiCallManager, ApiCallTimeoutError
from sabio_client_sdk.message_meta import append_sabio_meta
from sabio_client_sdk.protocol import ChatMessage, CreatedGroup


def create_harness(remote_handler):
    """构造调用方 manager 和使用普通消息处理器的远端。"""
    sequence = 0
    group_sequence = 0
    created_groups = []
    dismissed_groups = []
    manager: ApiCallManager

    async def create_group(name: str, member_ids: list[str]) -> CreatedGroup:
        nonlocal group_sequence
        group_sequence += 1
        group = CreatedGroup(
            id=f"group-{group_sequence}",
            name=name,
            created_by="person-1",
            created_at=0,
        )
        created_groups.append((group, member_ids))
        return group

    async def dismiss_group(group_id: str) -> None:
        dismissed_groups.append(group_id)

    async def send_message(options) -> str:
        nonlocal sequence
        sequence += 1
        request_id = f"msg-{sequence}"
        request = ChatMessage(
            id=request_id,
            kind="group",
            from_user="person-1",
            from_name="Person 1",
            from_kind="person",
            to=options.to,
            content=options.content,
            ts=0,
        )

        async def respond() -> None:
            nonlocal sequence
            response = remote_handler(request)
            if asyncio.iscoroutine(response):
                response = await response
            if response is None:
                return
            sequence += 1
            manager.handle_incoming_message(ChatMessage(
                id=f"msg-{sequence}",
                kind="group",
                from_user="agent-1",
                from_name="Agent 1",
                from_kind="agent",
                to=options.to,
                content=response if isinstance(response, str) else json.dumps(response, ensure_ascii=False),
                ts=0,
            ))

        asyncio.create_task(respond())
        return request_id

    manager = ApiCallManager(send_message, create_group, dismiss_group)
    return manager, created_groups, dismissed_groups


@pytest.mark.asyncio
async def test_api_call_uses_temporary_group() -> None:
    """调用在临时群内完成，并在成功后解散群。"""
    manager, created_groups, dismissed_groups = create_harness(
        lambda message: {"summary": "完成" if "总结今天的告警" in message.content else ""}
    )

    result = await manager.call(
        to="agent-1",
        prompt="总结今天的告警",
        response_format="JSON，必须包含字符串字段 summary",
        parser=json.loads,
        validator=lambda value: isinstance(value.get("summary"), str) or "summary 必须是字符串",
    )

    assert result == {"summary": "完成"}
    assert created_groups[0][1] == ["agent-1"]
    assert dismissed_groups == [created_groups[0][0].id]


@pytest.mark.asyncio
async def test_api_call_feedback_uses_ordinary_message_handler() -> None:
    """格式反馈继续走远端已有的普通消息处理器。"""
    received = []

    def remote_handler(message):
        received.append(message)
        return {"summary": 42 if len(received) == 1 else "已修正"}

    manager, _created_groups, dismissed_groups = create_harness(remote_handler)
    result = await manager.call(
        to="agent-1",
        prompt="总结",
        response_format="JSON，summary 必须是字符串",
        parser=json.loads,
        validator=lambda value: isinstance(value.get("summary"), str) or "summary 必须是字符串",
    )

    assert result == {"summary": "已修正"}
    assert len(received) == 2
    assert received[0].to == received[1].to
    assert all(message.content.startswith("@agent-1\n\n") for message in received)
    assert "summary 必须是字符串" in received[1].content
    assert dismissed_groups == [received[0].to]


@pytest.mark.asyncio
async def test_api_call_concatenates_stream_deltas_from_messages() -> None:
    """普通消息承载 stream meta 时同样聚合 delta 后再解析。"""
    manager: ApiCallManager
    sequence = 0

    def remote_handler(message):
        nonlocal sequence
        for event, content in [
            ("content_delta", '{"summary":'),
            ("content_delta", '"消息流完成"}'),
            ("run_completed", ""),
        ]:
            sequence += 1
            assert manager.handle_incoming_message(ChatMessage(
                id=f"stream-msg-{sequence}",
                kind="group",
                from_user="agent-1",
                from_name="Agent 1",
                from_kind="agent",
                to=message.to,
                content=append_sabio_meta(content, {
                    "namespace": "stream",
                    "fields": {"event": event, "runId": "message-run-1"},
                }),
                ts=0,
            )) is True

    manager, _created_groups, _dismissed_groups = create_harness(remote_handler)
    result = await manager.call(
        to="agent-1",
        prompt="通过普通消息流式返回总结",
        response_format="JSON，summary 必须是字符串",
        parser=json.loads,
    )

    assert result == {"summary": "消息流完成"}


@pytest.mark.asyncio
async def test_api_call_dismisses_group_after_retries_exhausted() -> None:
    """重试耗尽抛出格式错误，同时仍清理临时群。"""
    manager, created_groups, dismissed_groups = create_harness(lambda _message: "not-json")

    with pytest.raises(ApiCallFormatError) as captured:
        await manager.call(
            to="agent-1",
            prompt="返回 JSON",
            response_format="合法 JSON",
            parser=json.loads,
            max_attempts=2,
        )

    assert captured.value.attempts == 2
    assert captured.value.response == "not-json"
    assert dismissed_groups == [created_groups[0][0].id]


@pytest.mark.asyncio
async def test_api_call_dismisses_group_after_timeout() -> None:
    """响应超时后抛出超时错误并清理临时群。"""
    manager, created_groups, dismissed_groups = create_harness(lambda _message: None)

    with pytest.raises(TimeoutError, match="API call timeout"):
        await manager.call(
            to="agent-1",
            prompt="等待响应",
            response_format="文本",
            timeout=0.01,
        )

    assert dismissed_groups == [created_groups[0][0].id]


@pytest.mark.asyncio
async def test_api_call_timeout_includes_initial_send() -> None:
    """首次消息发送一直未完成时，也必须由整体 timeout 终止并清理群组。"""
    dismissed_groups: list[str] = []

    async def send_message(_options) -> str:
        await asyncio.Event().wait()
        raise AssertionError("unreachable")

    async def create_group(name: str, _member_ids: list[str]) -> CreatedGroup:
        return CreatedGroup("group-1", name, "person-1", 0)

    async def dismiss_group(group_id: str) -> None:
        dismissed_groups.append(group_id)

    manager = ApiCallManager(send_message, create_group, dismiss_group)
    with pytest.raises(ApiCallTimeoutError, match="API call timeout"):
        await manager.call(
            to="agent-1",
            prompt="等待发送",
            response_format="文本",
            timeout=0.01,
        )

    assert dismissed_groups == ["group-1"]


@pytest.mark.asyncio
async def test_api_call_cancellation_during_group_creation_cleans_up() -> None:
    """建群请求已发出后取消调用，也必须等待群 ID 并完成清理。"""
    creation_started = asyncio.Event()
    release_creation = asyncio.Event()
    dismissed_groups: list[str] = []

    async def create_group(_name: str, _member_ids: list[str]) -> CreatedGroup:
        creation_started.set()
        await release_creation.wait()
        return CreatedGroup("group-delayed", "Delayed", "person-1", 0)

    async def dismiss_group(group_id: str) -> None:
        dismissed_groups.append(group_id)

    async def send_message(_options) -> str:
        raise AssertionError("取消发生在建群阶段，不应发送消息")

    manager = ApiCallManager(send_message, create_group, dismiss_group)
    task = asyncio.create_task(manager.call(
        to="agent-1",
        prompt="取消测试",
        response_format="文本",
    ))
    await creation_started.wait()
    task.cancel()
    release_creation.set()

    with pytest.raises(asyncio.CancelledError):
        await task
    assert dismissed_groups == ["group-delayed"]
