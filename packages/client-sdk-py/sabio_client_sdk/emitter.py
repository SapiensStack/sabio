"""
轻量事件发射器，对标 TS SDK 使用的 mitt 模块。

用法：
    emitter = Emitter()
    emitter.on("change", lambda payload: print(payload))
    emitter.emit("change", {"key": "value"})
    emitter.off("change", handler)
"""
from __future__ import annotations

import logging
from typing import Any, Callable

_logger = logging.getLogger("teamchat.client")


class Emitter:
    __slots__ = ("_handlers",)

    def __init__(self) -> None:
        self._handlers: dict[str, list[Callable]] = {}

    def on(self, event: str, handler: Callable) -> None:
        self._handlers.setdefault(event, []).append(handler)

    def off(self, event: str, handler: Callable) -> None:
        handlers = self._handlers.get(event, [])
        if handler in handlers:
            handlers.remove(handler)

    def emit(self, event: str, payload: Any = None) -> None:
        for handler in list(self._handlers.get(event, [])):
            try:
                handler(payload)
            except Exception:
                _logger.exception(f"Event handler error ({event})")
