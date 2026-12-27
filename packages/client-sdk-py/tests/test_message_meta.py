from __future__ import annotations

import pytest

from sabio_client_sdk import (
    append_sabio_meta,
    build_sabio_meta,
    find_sabio_meta,
    parse_sabio_meta,
    strip_sabio_meta,
)


def test_build_and_parse_broadcast_meta() -> None:
    """锁定 broadcastId 与 agent restart 两个 namespace 可以在同一消息里并存解析。"""
    content = append_sabio_meta(
        "广播正文",
        [
            build_sabio_meta("broadcast", {"broadcastId": "br_123"}),
            build_sabio_meta("agent", {"command": "restart"}),
        ],
    )

    metas = parse_sabio_meta(content)
    assert [m.namespace for m in metas] == ["broadcast", "agent"]
    broadcast_meta = find_sabio_meta(content, "broadcast", 1)
    agent_meta = find_sabio_meta(content, "agent", 1)
    assert broadcast_meta is not None
    assert agent_meta is not None
    assert broadcast_meta.fields["broadcastId"] == "br_123"
    assert agent_meta.fields["command"] == "restart"


def test_repeated_append_preserves_body_whitespace() -> None:
    """多次追加与一次追加格式一致，并完整恢复正文尾部空白。"""
    first = build_sabio_meta("stream", {"event": "content_delta"})
    second = build_sabio_meta("channel", {"channel": "feishu"})

    for body in ["hello ", "hello\n", "hello\n\n", " \n ", "\n\n"]:
        one_block = append_sabio_meta(body, [first, second])
        repeated = append_sabio_meta(append_sabio_meta(body, first), second)
        legacy = one_block.replace(f"{first}\n{second}", f"{first}\n\n{second}")

        assert repeated == one_block
        assert f"{first}\n{second}" in repeated
        assert strip_sabio_meta(repeated) == body
        assert strip_sabio_meta(legacy) == body


def test_meta_wire_encoding_matches_typescript_protocol() -> None:
    """特殊字符和非有限浮点数遵循 TS URLSearchParams/String 的 wire 格式。"""
    assert build_sabio_meta("test", {"value": "~"}) == "![](sabio://test/v1?value=%7E)"
    assert build_sabio_meta("test", {"value": "*"}) == "![](sabio://test/v1?value=*)"
    assert build_sabio_meta("test", {"value": float("inf")}) == "![](sabio://test/v1?value=Infinity)"
    assert build_sabio_meta("test", {"value": float("-inf")}) == "![](sabio://test/v1?value=-Infinity)"
    assert build_sabio_meta("test", {"value": float("nan")}) == "![](sabio://test/v1?value=NaN)"


def test_invalid_meta_token_is_ignored() -> None:
    """非法百分号转义和超出跨语言范围的版本只跳过当前 token。"""
    content = "正文 ![](sabio://bad/v1?value=%ZZ) ![](sabio://ok/v1?value=yes)"
    assert [meta.namespace for meta in parse_sabio_meta(content)] == ["ok"]
    assert parse_sabio_meta("![](sabio://OK/v1?&value=yes&&)")[0].fields == {"value": "yes"}
    assert parse_sabio_meta("![](sabio://user@OK:80/v1?value=yes#fragment)")[0].namespace == "OK"
    assert parse_sabio_meta("![](sabio://user@OK:80/v1?value=yes#fragment)")[0].fields == {"value": "yes"}
    assert parse_sabio_meta("![](sabio://test/v999999999999999999999?value=yes)") == []
    with pytest.raises(ValueError, match="invalid Sabio meta version"):
        build_sabio_meta("test", {}, 2_147_483_648)
