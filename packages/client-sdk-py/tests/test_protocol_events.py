from sabio_client_sdk import (
    MemberJoinedEvent,
    MemberLeftEvent,
    PresenceEvent,
    PresenceSnapshotEvent,
    StreamEventPayload,
    TypingEvent,
)


def test_typing_event_decodes_websocket_payload() -> None:
    event = TypingEvent.from_dict({
        "from": "agent-1",
        "fromName": "Agent",
        "kind": "group",
        "to": "group-1",
        "status": "start",
    })
    assert event == TypingEvent("agent-1", "Agent", "group", "group-1", "start")


def test_presence_events_decode_websocket_payloads() -> None:
    assert PresenceEvent.from_dict({"userId": "user-1", "status": "online"}) == PresenceEvent(
        "user-1", "online"
    )
    assert PresenceSnapshotEvent.from_dict({"onlineIds": ["user-1"]}) == PresenceSnapshotEvent(
        ["user-1"]
    )


def test_member_events_accept_camel_and_snake_case() -> None:
    assert MemberJoinedEvent.from_dict({
        "groupId": "group-1",
        "groupName": "研发群",
        "userId": "user-1",
    }) == MemberJoinedEvent("group-1", "研发群", "user-1")
    assert MemberLeftEvent.from_dict({
        "group_id": "group-1",
        "user_id": "user-1",
    }) == MemberLeftEvent("group-1", "user-1")


def test_stream_event_accepts_camel_case_fields() -> None:
    """Python SDK 应兼容旧版 camelCase stream 字段。"""
    event = StreamEventPayload.from_dict({
        "kind": "group",
        "from": "agent-1",
        "to": "group-1",
        "runId": "run-1",
        "eventType": "content_delta",
        "data": {},
        "ts": 1,
    })

    assert event.run_id == "run-1"
    assert event.event_type == "content_delta"
