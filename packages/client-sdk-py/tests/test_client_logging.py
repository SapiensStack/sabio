from __future__ import annotations

import asyncio
import logging
from typing import Any

from sabio_client_sdk import TeamchatClient


def test_pong_recv_log_is_hidden_at_info_level(caplog: Any) -> None:
    """pong 是心跳响应，默认 INFO 业务日志中不应刷屏。"""
    logging.getLogger("teamchat.client").setLevel(logging.NOTSET)
    client = TeamchatClient(server_url="http://localhost:3100")

    with caplog.at_level(logging.INFO, logger="teamchat.client"):
        asyncio.run(client._handle_message('{"type":"pong"}'))

    assert "[ws recv]" not in caplog.text


def test_pong_recv_log_is_visible_at_debug_level(caplog: Any) -> None:
    """需要排查链路时，DEBUG 级别仍可看到 pong 原始收包。"""
    logging.getLogger("teamchat.client").setLevel(logging.NOTSET)
    client = TeamchatClient(server_url="http://localhost:3100")

    with caplog.at_level(logging.DEBUG, logger="teamchat.client"):
        asyncio.run(client._handle_message('{"type":"pong"}'))

    assert '[ws recv] {"type":"pong"}' in caplog.text
