"""基于一次性临时群的 Sabio API 调用模式。"""
from __future__ import annotations

import asyncio
import inspect
import uuid
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Generic, Optional, TypeVar

from .message_meta import append_sabio_meta, find_sabio_meta, strip_sabio_meta
from .protocol import ChatMessage, CreatedGroup, SendMessageOptions


_API_CALL_NAMESPACE = "api-call"
_API_CALL_GROUP_PREFIX = f"{_API_CALL_NAMESPACE}-"
T = TypeVar("T")
ApiCallParser = Callable[[str], T | Awaitable[T]]
ApiCallValidator = Callable[[T], bool | str | None | Awaitable[bool | str | None]]


def _build_api_call_group_name(request_id: str) -> str:
    """生成 API Call 一次性临时群名称。"""
    return f"{_API_CALL_GROUP_PREFIX}{request_id}"


def is_api_call_group_name(name: str) -> bool:
    """判断群名称是否属于 API Call 一次性临时群。"""
    return name.startswith(_API_CALL_GROUP_PREFIX)


class ApiCallFormatError(Exception):
    """响应格式在限定次数内始终不合法。"""

    def __init__(self, message: str, response: str, attempts: int) -> None:
        super().__init__(message)
        self.response = response
        self.attempts = attempts


class ApiCallTimeoutError(TimeoutError):
    """API 调用超过整体等待时间。"""


@dataclass
class _PendingCall(Generic[T]):
    group_id: str
    request_id: str
    to: str
    prompt: str
    response_format: str
    attempt: int
    max_attempts: int
    parser: ApiCallParser[T]
    validator: Optional[ApiCallValidator[T]]
    future: asyncio.Future[T]
    stream_chunks: dict[str, list[str]] = field(default_factory=dict)


class ApiCallManager:
    """通过一次性临时群提供并发隔离的 API 调用模式。"""

    def __init__(
        self,
        send_message: Callable[[SendMessageOptions], Awaitable[str]],
        create_group: Callable[[str, list[str]], Awaitable[CreatedGroup]],
        dismiss_group: Callable[[str], Awaitable[None]],
    ) -> None:
        self._send_message = send_message
        self._create_group = create_group
        self._dismiss_group = dismiss_group
        self._pending: dict[str, _PendingCall[Any]] = {}

    async def call(
        self,
        *,
        to: str,
        prompt: str,
        response_format: str,
        parser: Optional[ApiCallParser[T]] = None,
        validator: Optional[ApiCallValidator[T]] = None,
        timeout: float = 600.0,
        max_attempts: int = 3,
    ) -> T | str:
        """创建临时群发起调用；结束后自动解散群。"""
        if timeout <= 0:
            raise ValueError("timeout must be greater than 0")
        if isinstance(max_attempts, bool) or not isinstance(max_attempts, int) or max_attempts <= 0:
            raise ValueError("max_attempts must be a positive integer")

        request_id = str(uuid.uuid4())
        group_task = asyncio.create_task(self._create_group(_build_api_call_group_name(request_id), [to]))
        try:
            group = await asyncio.shield(group_task)
        except asyncio.CancelledError:
            try:
                created_group = await group_task
                await self._dismiss_group(created_group.id)
            except Exception:
                pass
            raise
        loop = asyncio.get_running_loop()
        future: asyncio.Future[Any] = loop.create_future()
        pending = _PendingCall(
            group_id=group.id,
            request_id=request_id,
            to=to,
            prompt=prompt,
            response_format=response_format,
            attempt=1,
            max_attempts=max_attempts,
            parser=parser or (lambda content: content),
            validator=validator,
            future=future,
        )
        self._pending[group.id] = pending

        async def _execute_call() -> Any:
            """发送首次请求并等待业务响应，二者共同受整体超时约束。"""
            await self._send_call_message(
                group_id=group.id,
                target_member_id=to,
                request_id=request_id,
                attempt=1,
                prompt=prompt,
                response_format=response_format,
            )
            return await future

        execution_task = asyncio.create_task(_execute_call())
        try:
            done, _ = await asyncio.wait({execution_task}, timeout=timeout)
            if execution_task not in done:
                execution_task.cancel()
                await asyncio.gather(execution_task, return_exceptions=True)
                raise ApiCallTimeoutError(
                    f"API call timeout after {timeout}s (groupId={group.id})"
                )
            return await execution_task
        except asyncio.CancelledError:
            execution_task.cancel()
            await asyncio.gather(execution_task, return_exceptions=True)
            raise
        finally:
            self._pending.pop(group.id, None)
            try:
                await self._dismiss_group(group.id)
            except Exception:
                # 清理失败不能覆盖已经得到的业务结果或原始调用错误。
                pass

    def handle_incoming_message(self, message: ChatMessage) -> bool:
        """消费调用方临时群内由目标成员发来的响应。"""
        if message.kind != "group":
            return False
        pending = self._pending.get(message.to)
        if not pending or pending.to != message.from_user:
            return False

        stream_meta = find_sabio_meta(message.content, "stream", 1)
        if stream_meta:
            return self._handle_stream_part(
                pending,
                stream_meta.fields.get("runId"),
                stream_meta.fields.get("event"),
                strip_sabio_meta(message.content),
                message.id,
            )
        self._schedule(self._handle_response(message, pending))
        return True

    def _handle_stream_part(
        self,
        pending: _PendingCall[Any],
        run_id: Optional[str],
        event_type: Optional[str],
        delta: str,
        source_message_id: Optional[str] = None,
    ) -> bool:
        """处理普通消息中携带的流式 meta 协议。"""
        if not run_id or not event_type:
            return False
        if event_type == "content_delta":
            pending.stream_chunks.setdefault(run_id, []).append(delta)
            return True
        if event_type == "run_completed":
            chunks = pending.stream_chunks.pop(run_id, None)
            if chunks is not None:
                self._schedule(self._handle_response_content(
                    "".join(chunks), pending, source_message_id
                ))
        return True

    async def _handle_response(self, message: ChatMessage, pending: _PendingCall[Any]) -> None:
        await self._handle_response_content(message.content, pending, message.id)

    async def _handle_response_content(
        self,
        content: str,
        pending: _PendingCall[Any],
        source_message_id: Optional[str] = None,
    ) -> None:
        try:
            value = await self._maybe_await(pending.parser(content))
            validation = await self._maybe_await(pending.validator(value)) if pending.validator else None
            if validation is False:
                raise ValueError("response validator returned false")
            if isinstance(validation, str):
                raise ValueError(validation)
            if not pending.future.done():
                pending.future.set_result(value)
        except Exception as error:
            validation_error = str(error)
            if pending.attempt >= pending.max_attempts:
                if not pending.future.done():
                    pending.future.set_exception(
                        ApiCallFormatError(validation_error, content, pending.attempt)
                    )
                return

            pending.attempt += 1
            try:
                await self._send_call_message(
                    group_id=pending.group_id,
                    target_member_id=pending.to,
                    request_id=pending.request_id,
                    attempt=pending.attempt,
                    prompt=pending.prompt,
                    response_format=pending.response_format,
                    validation_error=validation_error,
                    source_message_id=source_message_id,
                )
            except Exception as send_error:
                if not pending.future.done():
                    pending.future.set_exception(send_error)

    async def _send_call_message(
        self,
        *,
        group_id: str,
        target_member_id: str,
        request_id: str,
        attempt: int,
        prompt: str,
        response_format: str,
        validation_error: Optional[str] = None,
        source_message_id: Optional[str] = None,
    ) -> str:
        sections = [
            f"@{target_member_id}",
            "[Sabio API Call]",
            f"需求：\n{prompt}",
            f"返回格式：\n{response_format}",
        ]
        if validation_error:
            sections.append(
                f"上次响应格式校验失败：\n{validation_error}\n请修正格式后重新返回完整结果。"
            )
        content = append_sabio_meta(
            "\n\n".join(sections),
            {
                "namespace": _API_CALL_NAMESPACE,
                "fields": {
                    "requestId": request_id,
                    "attempt": attempt,
                    "kind": "feedback" if validation_error else "request",
                },
            },
        )
        return await self._send_message(SendMessageOptions(
            kind="group",
            to=group_id,
            content=content,
            source_message_id=source_message_id,
        ))

    @staticmethod
    async def _maybe_await(value: T | Awaitable[T]) -> T:
        if inspect.isawaitable(value):
            return await value
        return value

    @staticmethod
    def _schedule(awaitable: Awaitable[None]) -> None:
        """后台执行响应处理并主动读取异常，避免未处理任务告警。"""
        task = asyncio.create_task(awaitable)
        task.add_done_callback(lambda completed: completed.exception() if not completed.cancelled() else None)
