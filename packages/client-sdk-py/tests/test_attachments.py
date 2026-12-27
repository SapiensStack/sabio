from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import httpx
import pytest

import sabio_client_sdk.attachments as attachments
from sabio_client_sdk import TeamchatClient


def _mock_async_client(
    monkeypatch: pytest.MonkeyPatch,
    handler: Callable[[httpx.Request], Awaitable[httpx.Response]],
) -> None:
    """让附件模块使用 httpx MockTransport，避免测试访问真实网络。"""
    real_async_client = httpx.AsyncClient
    transport = httpx.MockTransport(handler)

    def build_client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = transport
        return real_async_client(*args, **kwargs)

    monkeypatch.setattr(attachments.httpx, "AsyncClient", build_client)


def test_download_sabio_image_reads_resolved_local_path(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    """Sabio 图片应通过服务端解析共享路径并从本地读取。"""
    async def scenario() -> None:
        image_path = tmp_path / "image.png"
        image_path.write_bytes(b"image-data")
        requests: list[httpx.Request] = []

        async def handler(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            return httpx.Response(200, json={"path": str(image_path)})

        _mock_async_client(monkeypatch, handler)
        result = await attachments.download_sabio_image(
            "https://channel.example.com/uploads/attachments/session/image.png",
            "http://sabio-server:3100",
            "agent-token",
        )

        assert result.content == b"image-data"
        assert result.mime_type == "image/png"
        assert requests[0].url.path == "/api/attachments/resolve-local-path"
        assert requests[0].url.params["url"] == "https://channel.example.com/uploads/attachments/session/image.png"
        assert requests[0].headers["x-api-token"] == "agent-token"

    asyncio.run(scenario())

def test_is_sabio_attachment_url_rejects_path_traversal() -> None:
    """编码后的路径穿越不能被识别为合法附件。"""
    assert not attachments.is_sabio_attachment_url(
        "https://channel.example.com/uploads/attachments/session/%2e%2e/secret.png"
    )


def test_is_sabio_attachment_url_accepts_supported_upload_directories() -> None:
    """附件 URL 校验应接受四类公开上传目录。"""
    for path in (
        "/uploads/attachments/session/file.pdf",
        "/uploads/avatars/user.png",
        "/uploads/skills/skill.zip",
        "/uploads/tasks/result.txt",
    ):
        assert attachments.is_sabio_attachment_url(f"https://channel.example.com{path}")
    assert not attachments.is_sabio_attachment_url(
        "https://channel.example.com/uploads/other/file.txt"
    )


def test_download_sabio_image_rejects_oversized_file(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    """共享目录中的图片超过限制时应拒绝。"""
    async def scenario() -> None:
        image_path = tmp_path / "image.png"
        image_path.write_bytes(b"12345678901")

        async def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"path": str(image_path)})

        _mock_async_client(monkeypatch, handler)

        with pytest.raises(attachments.AttachmentLoadError, match="超过 10 字节"):
            await attachments.download_sabio_image(
                "https://channel.example.com/uploads/attachments/session/image.png",
                "http://sabio-server:3100",
                "agent-token",
                max_bytes=10,
            )

    asyncio.run(scenario())


def test_download_sabio_image_rejects_non_image_file(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    """非图片文件不能转发给多模态模型。"""
    async def scenario() -> None:
        attachment_path = tmp_path / "attachment.html"
        attachment_path.write_bytes(b"not-image")

        async def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"path": str(attachment_path)})

        _mock_async_client(monkeypatch, handler)

        with pytest.raises(attachments.AttachmentLoadError) as exc_info:
            await attachments.download_sabio_image(
                "https://channel.example.com/uploads/attachments/session/image.png",
                "http://sabio-server:3100",
                "agent-token",
            )

        assert exc_info.value.unsupported_type is True

    asyncio.run(scenario())


def test_download_sabio_attachment_returns_file_metadata(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    """通用下载接口应返回文件名、MIME、大小与内容。"""
    async def scenario() -> None:
        attachment_path = tmp_path / "attachment.pdf"
        attachment_path.write_bytes(b"pdf")

        async def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"path": str(attachment_path)})

        _mock_async_client(monkeypatch, handler)
        result = await attachments.download_sabio_attachment(
            "https://channel.example.com/uploads/attachments/session/file.pdf",
            "需求说明.pdf",
            "http://sabio-server:3100",
            "agent-token",
        )
        assert result.file_name == "需求说明.pdf"
        assert result.mime_type == "application/pdf"
        assert result.size == 3

    asyncio.run(scenario())


def test_extract_sabio_file_attachment_references_ignores_code_and_duplicates() -> None:
    """附件提取应忽略代码片段，并按 URL 去重。"""
    url = "https://channel.example.com/uploads/attachments/s/file.pdf"
    result = attachments.extract_sabio_file_attachment_references(
        f"`[📎 ignored]({url})`\n[📎 需求\\[一\\].pdf]({url})\n[📎 duplicate]({url})"
    )
    assert result == (attachments.SabioFileAttachmentReference("需求[一].pdf", url),)


def test_extract_sabio_file_attachment_references_supports_voice_marker() -> None:
    """语音标记应从 URL 恢复真实 OPUS 文件名，并复用普通附件引用模型。"""
    url = (
        "https://channel.example.com/uploads/attachments/session/"
        "0044800c-b1ad-4de9-8360-3a29db135ccb.opus"
    )
    result = attachments.extract_sabio_file_attachment_references(
        f"[🎤 语音 2秒]({url})"
    )

    assert result == (
        attachments.SabioFileAttachmentReference(
            "0044800c-b1ad-4de9-8360-3a29db135ccb.opus",
            url,
        ),
    )


def test_extract_sabio_file_attachment_references_ignores_voice_without_file_name() -> None:
    """语音 URL 缺少真实文件名时不应猜测附件格式。"""
    url = "https://channel.example.com/uploads/attachments/"

    result = attachments.extract_sabio_file_attachment_references(
        f"[🎤 语音 2秒]({url})"
    )

    assert result == ()


def test_extract_local_message_attachment_references_reads_local_markdown_only(tmp_path) -> None:
    """Agent 出站附件解析本地及 sandbox 资源，并忽略代码和 HTTP 链接。"""
    image_path = tmp_path / "result.png"
    file_path = tmp_path / "report.pdf"
    image_path.write_bytes(b"image")
    file_path.write_bytes(b"pdf")
    missing_path = tmp_path / "missing.txt"

    result = attachments.extract_local_message_attachment_references(
        "\n".join((
            f"![结果]({image_path})",
            f"[报告](file://{file_path})",
            "![沙箱截图](sandbox:/mnt/data/screenshot.png)",
            "[沙箱报告](sandbox:/mnt/data/report.pdf)",
            f"`[忽略]({file_path})`",
            "![公网](https://example.com/image.png)",
            f"[尚未生成]({missing_path})",
        ))
    )

    assert result == (
        attachments.LocalMessageAttachmentReference(str(image_path), image_path),
        attachments.LocalMessageAttachmentReference(f"file://{file_path}", file_path),
        attachments.LocalMessageAttachmentReference("sandbox:/mnt/data/screenshot.png", Path("/mnt/data/screenshot.png")),
        attachments.LocalMessageAttachmentReference("sandbox:/mnt/data/report.pdf", Path("/mnt/data/report.pdf")),
        attachments.LocalMessageAttachmentReference(str(missing_path), missing_path),
    )


def test_upload_message_attachment_allows_omitting_source_ref(tmp_path) -> None:
    """网页上传可省略 source_ref，并使用服务端返回的云端 URL 映射。"""
    async def scenario() -> None:
        file_path = tmp_path / "result.png"
        file_path.write_bytes(b"image")
        client = TeamchatClient(server_url="http://sabio-server:3100")
        client._current_user = SimpleNamespace(id="user-1")  # type: ignore[assignment]
        await client._http.close()
        post_multipart = AsyncMock(return_value={
            "id": "attachment-1",
            "sourceRef": "https://sabio.example/uploads/attachments/result.png",
            "url": "https://sabio.example/uploads/attachments/result.png",
            "name": "result.png",
            "kind": "image",
            "mimeType": "image/png",
            "size": 5,
        })
        client._http = SimpleNamespace(post_multipart=post_multipart)  # type: ignore[assignment]

        result = await client.upload_message_attachment(
            file_path=file_path,
            kind="direct",
            to="agent-1",
        )

        request = post_multipart.await_args
        assert request.args == ("/api/chat-upload/attachment",)
        assert request.kwargs["data"] == {
            "kind": "direct",
            "from": "user-1",
            "to": "agent-1",
        }
        assert result.id == "attachment-1"
        assert result.source_ref == result.url

    asyncio.run(scenario())
