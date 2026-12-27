"""Sabio 聊天图片附件的识别与共享目录读取。"""
from __future__ import annotations

import asyncio
import mimetypes
import posixpath
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit

import httpx

_ATTACHMENT_PATH_PREFIXES = (
    "/uploads/attachments/",
    "/uploads/avatars/",
    "/uploads/skills/",
    "/uploads/tasks/",
)
_IMAGE_MIME_TYPES = frozenset({"image/jpeg", "image/png", "image/gif", "image/webp"})
_ATTACHMENT_RE = re.compile(r"\[(📎|🎤)\s+((?:\\.|[^\]])+)\]\(([^)]+)\)")
_CODE_RE = re.compile(r"```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`")
_MARKDOWN_RESOURCE_RE = re.compile(
    r"!?\[[^\]\n]*\]\((<[^>\n]+>|[^\s)\n]+)(?:\s+(?:\"[^\"]*\"|'[^']*'|\([^)]*\)))?\)"
)
DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024
DEFAULT_MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024
_DEFAULT_TIMEOUT = httpx.Timeout(15.0, connect=5.0)


class AttachmentLoadError(Exception):
    """Sabio 附件下载或校验失败。"""

    def __init__(self, url: str, reason: str, unsupported_type: bool = False) -> None:
        self.url = url
        self.reason = reason
        self.unsupported_type = unsupported_type
        super().__init__(f"attachment load failed url={url!r}: {reason}")


@dataclass(frozen=True)
class DownloadedAttachment:
    """已下载并通过基础校验的通用附件。"""

    source_url: str
    file_name: str
    content: bytes
    mime_type: str
    size: int


@dataclass(frozen=True)
class DownloadedImage:
    """已下载并通过基础校验的图片附件。"""

    source_url: str
    content: bytes
    mime_type: str


@dataclass(frozen=True)
class SabioFileAttachmentReference:
    """消息正文中的 Sabio 文件或语音附件引用。"""

    file_name: str
    url: str


@dataclass(frozen=True)
class PreparedImageAttachments:
    """清理图片 Markdown 后的文本及对应图片。"""

    text: str
    images: tuple[DownloadedImage, ...]


@dataclass(frozen=True)
class LocalMessageAttachmentReference:
    """Agent 回复正文中可由当前运行时读取的本地附件引用。"""

    source_ref: str
    file_path: Path


def extract_local_message_attachment_references(content: str) -> tuple[LocalMessageAttachmentReference, ...]:
    """纯解析代码块外的绝对路径、file:// 和 sandbox:/ Markdown 本地附件引用。"""
    code_spans = [(match.start(), match.end()) for match in _CODE_RE.finditer(content)]
    references: list[LocalMessageAttachmentReference] = []
    seen: set[str] = set()
    for match in _MARKDOWN_RESOURCE_RE.finditer(content):
        if any(start <= match.start() and match.end() <= end for start, end in code_spans):
            continue
        source_ref = match.group(1).strip().strip("<>")
        parsed = urlsplit(source_ref)
        if parsed.scheme in {"file", "sandbox"}:
            # OpenAI/Agno 工具常以 sandbox:/mnt/data/... 返回本地生成文件；其 path 可直接映射到运行时文件系统。
            path = Path(unquote(parsed.path))
        elif not parsed.scheme and source_ref.startswith("/"):
            path = Path(unquote(source_ref))
        else:
            continue
        if source_ref in seen:
            continue
        seen.add(source_ref)
        references.append(LocalMessageAttachmentReference(source_ref=source_ref, file_path=path))
    return tuple(references)


def is_sabio_attachment_url(url: str) -> bool:
    """判断 HTTP(S) URL 是否使用 Sabio 聊天附件路径。"""
    parsed = urlsplit(url.strip().strip("<>"))
    decoded_path = unquote(parsed.path)
    path_parts = decoded_path.split("/")
    return (
        parsed.scheme in {"http", "https"}
        and decoded_path.startswith(_ATTACHMENT_PATH_PREFIXES)
        and ".." not in path_parts
    )


def extract_sabio_file_attachment_references(content: str) -> tuple[SabioFileAttachmentReference, ...]:
    """提取 code span 外的文件和语音附件标记，按 URL 去重并保持原始顺序。"""
    code_spans = [(match.start(), match.end()) for match in _CODE_RE.finditer(content)]
    references: list[SabioFileAttachmentReference] = []
    seen: set[str] = set()
    for match in _ATTACHMENT_RE.finditer(content):
        if any(start <= match.start() and match.end() <= end for start, end in code_spans):
            continue
        url = match.group(3).strip().strip("<>")
        if not is_sabio_attachment_url(url) or url in seen:
            continue
        file_name = re.sub(r"\\([\\\[\]()])", r"\1", match.group(2))
        if match.group(1) == "🎤":
            # 语音标签展示时长而非文件名，调用方需要真实扩展名进行 MIME 识别。
            file_name = posixpath.basename(unquote(urlsplit(url).path)).strip()
            if not file_name:
                continue
        seen.add(url)
        references.append(SabioFileAttachmentReference(re.sub(r"[\r\n]+", " ", file_name), url))
    return tuple(references)


def _resolve_attachment_path_url(url: str, server_url: str) -> str:
    """构造 Sabio 共享附件绝对路径解析接口地址。"""
    server = urlsplit(server_url)
    if server.scheme not in {"http", "https"} or not server.netloc:
        raise AttachmentLoadError(url, "Sabio Server URL 不是有效的 HTTP(S) 地址")
    return urlunsplit((server.scheme, server.netloc, "/api/attachments/resolve-local-path", "", ""))


async def download_sabio_attachment(
    url: str,
    file_name: str,
    server_url: str,
    api_token: str,
    *,
    max_bytes: int = DEFAULT_MAX_ATTACHMENT_BYTES,
) -> DownloadedAttachment:
    """通过 Sabio Server 解析共享目录路径并读取通用附件。"""
    if not is_sabio_attachment_url(url):
        raise AttachmentLoadError(url, "URL 不是 Sabio 聊天附件地址")

    resolve_url = _resolve_attachment_path_url(url, server_url)
    try:
        async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT, follow_redirects=False) as client:
            response = await client.get(resolve_url, params={"url": url}, headers={"x-api-token": api_token})
            response.raise_for_status()
            attachment_path = Path(response.json()["path"])
        file_size = await asyncio.to_thread(attachment_path.stat)
        if file_size.st_size > max_bytes:
            raise AttachmentLoadError(url, f"附件大小超过 {max_bytes} 字节限制")
        content = await asyncio.to_thread(attachment_path.read_bytes)
    except AttachmentLoadError:
        raise
    except (httpx.HTTPError, KeyError, OSError, TypeError, ValueError) as exc:
        raise AttachmentLoadError(url, str(exc)) from exc

    if not content:
        raise AttachmentLoadError(url, "附件内容为空")
    normalized_name = file_name.strip() or attachment_path.name or "attachment.bin"
    mime_type = (mimetypes.guess_type(attachment_path.name)[0] or "application/octet-stream").lower()
    return DownloadedAttachment(url, normalized_name, content, mime_type, len(content))


async def download_sabio_image(
    url: str,
    server_url: str,
    api_token: str,
    *,
    max_bytes: int = DEFAULT_MAX_IMAGE_BYTES,
) -> DownloadedImage:
    """通过 Sabio Server 解析共享目录路径并直接读取单张图片。"""
    if not is_sabio_attachment_url(url):
        raise AttachmentLoadError(url, "URL 不是 Sabio 聊天附件地址")

    resolve_url = _resolve_attachment_path_url(url, server_url)
    try:
        async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT, follow_redirects=False) as client:
            response = await client.get(resolve_url, params={"url": url}, headers={"x-api-token": api_token})
            response.raise_for_status()
            attachment_path = Path(response.json()["path"])

        mime_type = (mimetypes.guess_type(attachment_path.name)[0] or "").lower()
        if mime_type not in _IMAGE_MIME_TYPES:
            raise AttachmentLoadError(
                url,
                f"附件 Content-Type 不受支持: {mime_type or 'missing'}",
                unsupported_type=True,
            )

        file_size = await asyncio.to_thread(attachment_path.stat)
        if file_size.st_size > max_bytes:
            raise AttachmentLoadError(url, f"附件大小超过 {max_bytes} 字节限制")
        content = await asyncio.to_thread(attachment_path.read_bytes)
    except AttachmentLoadError:
        raise
    except (httpx.HTTPError, KeyError, OSError, TypeError, ValueError) as exc:
        raise AttachmentLoadError(url, str(exc)) from exc

    if not content:
        raise AttachmentLoadError(url, "附件内容为空")
    return DownloadedImage(source_url=url, content=content, mime_type=mime_type)
