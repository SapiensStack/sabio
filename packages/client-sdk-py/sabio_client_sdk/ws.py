"""
WebSocket 连接管理器
对标 TS SDK 的 ws.ts

功能：
- 建立 WS 连接
- 指数退避自动重连
- 应用层 ping/pong 心跳
- 主动断开
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Awaitable, Callable, Optional

import websockets
from websockets.exceptions import ConnectionClosed

from .protocol import ReconnectOptions

logger = logging.getLogger("teamchat.ws")

DEFAULT_RECONNECT = ReconnectOptions(
    base_delay=1.0,
    max_delay=30.0,
    max_attempts=0,  # 不限
)

PING_INTERVAL_SECONDS = 30.0


class WsManager:
    def __init__(
        self,
        url: str,
        on_open: Callable[[], Awaitable[None]],
        on_close: Callable[[], Awaitable[None]],
        on_message: Callable[[str], Awaitable[None]],
        on_error: Callable[[Exception], Awaitable[None]],
        on_reconnecting: Callable[[int], Awaitable[None]],
        reconnect: ReconnectOptions | bool = True,
        log_prefix: Optional[str] = "[teamchat-sdk]",
        ping_extra: Optional[Callable[[], dict[str, str]]] = None,
    ) -> None:
        self._url = url
        self._on_open = on_open
        self._on_close = on_close
        self._on_message = on_message
        self._on_error = on_error
        self._on_reconnecting = on_reconnecting
        self._log_prefix = log_prefix
        self._ping_extra = ping_extra

        # 重连配置
        if reconnect is False:
            self._reconnect: Optional[ReconnectOptions] = None
        elif reconnect is True:
            self._reconnect = DEFAULT_RECONNECT
        else:
            self._reconnect = reconnect

        self._stopped = False
        self._attempt = 0
        self._ws: Optional[websockets.WebSocketClientProtocol] = None
        self._connect_task: Optional[asyncio.Task] = None
        self._ping_task: Optional[asyncio.Task] = None

    @property
    def is_connected(self) -> bool:
        """返回底层 WebSocket 是否已建立，可用于发送前快速失败。"""
        return self._ws is not None

    def _log(self, msg: str) -> None:
        if self._log_prefix is not None:
            logger.debug(f"{self._log_prefix} {msg}")

    async def connect(self) -> None:
        """启动连接循环（在后台 task 中运行）"""
        self._stopped = False
        self._attempt = 0
        self._connect_task = asyncio.ensure_future(self._connect_loop())

    async def disconnect(self) -> None:
        """主动断开，停止重连"""
        self._stopped = True
        self._cancel_ping()
        if self._connect_task and not self._connect_task.done():
            self._connect_task.cancel()
            try:
                await self._connect_task
            except asyncio.CancelledError:
                pass
        if self._ws:
            try:
                await self._ws.close(1000, "client disconnect")
            except Exception:
                pass
            self._ws = None
        await self._on_close()

    async def send(self, data: str) -> None:
        if self._ws is None:
            raise RuntimeError("WebSocket is not connected. Call connect() first.")
        await self._ws.send(data)

    async def _connect_loop(self) -> None:
        while not self._stopped:
            try:
                self._log(f"connecting to {self._url}")
                async with websockets.connect(self._url) as ws:
                    self._ws = ws
                    self._log("connected" if self._attempt == 0 else f"reconnected (attempt={self._attempt})")
                    self._attempt = 0  # 连接成功后归零，为下次断线重连准备
                    self._start_ping(ws)
                    await self._on_open()
                    try:
                        async for raw in ws:
                            # 用 ensure_future 异步执行，避免 handler（如 agent.arun()）
                            # 阻塞接收循环导致 ack 无法被读取
                            task = asyncio.ensure_future(self._on_message(raw))
                            task.add_done_callback(
                                lambda t: t.exception() and
                                logger.error(f"{self._log_prefix} message handler error: {t.exception()}")
                            )
                    except ConnectionClosed:
                        pass
            except asyncio.CancelledError:
                return
            except Exception as e:
                await self._on_error(e)

            if self._stopped:
                return

            self._cancel_ping()
            self._ws = None
            self._log("disconnected")
            await self._on_close()

            # 判断是否重连
            if self._reconnect is None:
                return
            cfg = self._reconnect
            if cfg.max_attempts > 0 and self._attempt >= cfg.max_attempts:
                self._log(f"max reconnect attempts ({cfg.max_attempts}) reached, giving up")
                return

            self._attempt += 1
            delay = min(cfg.base_delay * (2 ** (self._attempt - 1)), cfg.max_delay)
            self._log(f"reconnecting in {delay:.1f}s (attempt={self._attempt})")
            await self._on_reconnecting(self._attempt)
            await asyncio.sleep(delay)

    def _start_ping(self, ws: websockets.WebSocketClientProtocol) -> None:
        self._cancel_ping()

        async def _ping_loop() -> None:
            while not self._stopped:
                await asyncio.sleep(PING_INTERVAL_SECONDS)
                try:
                    ping_frame: dict[str, str] = {"type": "ping"}
                    if self._ping_extra:
                        ping_frame.update(self._ping_extra())
                    await ws.send(json.dumps(ping_frame))
                except Exception:
                    break

        self._ping_task = asyncio.ensure_future(_ping_loop())

    def _cancel_ping(self) -> None:
        if self._ping_task and not self._ping_task.done():
            self._ping_task.cancel()
        self._ping_task = None
