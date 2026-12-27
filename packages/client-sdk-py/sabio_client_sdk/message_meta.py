"""
Sabio message body meta helpers.

The wire format is a Markdown image token whose URL uses:

    sabio://<namespace>/v<version>?<metadata>
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Mapping
from urllib.parse import parse_qsl, quote_plus, urlencode, urlparse


MetaFieldValue = str | int | float | bool | None
SabioMetaFieldValue = MetaFieldValue


@dataclass(frozen=True)
class SabioMessageMeta:
    """解析后的 Sabio meta token，包含它在原文里的位置。"""

    namespace: str
    version: int
    fields: dict[str, str]
    raw: str
    url: str
    start: int
    end: int


# 同时兼容 ![](sabio://wfe/v1?...) 和 ![](<sabio://wfe/v1?...>)。
_META_IMAGE_RE = re.compile(r"!\[[^\]\n]*\]\(\s*<?(sabio://[^\)\s>]+)>?\s*\)")
_NAMESPACE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]*$")
_FIELD_KEY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]*$")
_VERSION_RE = re.compile(r"^/v([1-9][0-9]*)$")
_INVALID_PERCENT_ESCAPE_RE = re.compile(r"%(?![0-9A-Fa-f]{2})")
_MAX_VERSION = 2_147_483_647


def _read_previous_line(content: str, before: int) -> tuple[int, str] | None:
    """从指定位置向前读取一行，不扫描更早的正文。"""
    if before <= 0:
        return None
    end = before - 1 if content[before - 1] == "\n" else before
    start = content.rfind("\n", 0, end) + 1
    return start, content[start:end]


def _is_sabio_meta_line(line: str) -> bool:
    """判断整行是否只包含一个合法 Sabio meta token。"""
    metas = parse_sabio_meta(line)
    return len(metas) == 1 and metas[0].start == 0 and metas[0].end == len(line)


def _find_trailing_meta_block_start(content: str) -> int | None:
    """从消息末尾倒序定位尾部 meta 块。"""
    line = _read_previous_line(content, len(content))
    if line is None or not _is_sabio_meta_line(line[1]):
        return None

    block_start = line[0]
    cursor = line[0]
    while (line := _read_previous_line(content, cursor)) is not None:
        if line[1] == "":
            cursor = line[0]
            continue
        if not _is_sabio_meta_line(line[1]):
            break
        block_start = line[0]
        cursor = line[0]

    if block_start == 0 or content[block_start - 2:block_start] == "\n\n":
        return block_start
    return None


def _assert_namespace(namespace: str) -> None:
    """在写入 URL host 之前校验命名空间。"""
    if not _NAMESPACE_RE.match(namespace):
        raise ValueError(f"invalid Sabio meta namespace: {namespace}")


def _assert_field_key(key: str) -> None:
    """保持 query key 是稳定合法的标识符，方便下游按字段名路由。"""
    if not _FIELD_KEY_RE.match(key):
        raise ValueError(f"invalid Sabio meta field key: {key}")


def _normalize_version(version: int | None) -> int:
    """默认使用协议 v1，并限制为各语言 SDK 均可表示的正整数。"""
    v = 1 if version is None else version
    if isinstance(v, bool) or not isinstance(v, int) or v <= 0 or v > _MAX_VERSION:
        raise ValueError(f"invalid Sabio meta version: {version}")
    return v


def _extract_namespace(netloc: str) -> str:
    """按 WHATWG URL hostname 语义去除 userinfo/port，同时保留自定义 scheme 的大小写。"""
    authority = netloc.rsplit("@", 1)[-1]
    return authority.split(":", 1)[0]


def build_sabio_meta(
    namespace: str,
    fields: Mapping[str, MetaFieldValue] | None = None,
    version: int = 1,
) -> str:
    """
    生成一个 Sabio meta Markdown 图片 token。

    示例：
        build_sabio_meta("wfe", {"instanceId": "abc"})
        -> ![](sabio://wfe/v1?instanceId=abc)
    """
    ns = namespace.strip()
    _assert_namespace(ns)
    v = _normalize_version(version)

    items: list[tuple[str, str]] = []
    for key, value in (fields or {}).items():
        # None 表示“字段不存在”；空字符串会按真实值保留。
        if value is None:
            continue
        _assert_field_key(key)
        # 与 JavaScript String(...) 对齐，确保各语言生成相同字段文本。
        if isinstance(value, bool):
            encoded_value = str(value).lower()
        elif isinstance(value, float) and value != value:
            encoded_value = "NaN"
        elif value == float("inf"):
            encoded_value = "Infinity"
        elif value == float("-inf"):
            encoded_value = "-Infinity"
        else:
            encoded_value = str(value)
        items.append((key, encoded_value))

    # WHATWG URLSearchParams 保留 '*'、编码 '~'；Python quote_plus 的默认恰好相反，需要显式收敛。
    query = urlencode(items, quote_via=quote_plus, safe="*").replace("~", "%7E")
    url = f"sabio://{ns}/v{v}{'?' + query if query else ''}"
    return f"![]({url})"


def append_sabio_meta(
    content: str,
    meta: str | Mapping[str, object] | list[str | Mapping[str, object]],
) -> str:
    """
    按统一格式把一个或多个 meta token 拼到正文后面：
    正文 + 空行 + 每行一个 meta token。
    """
    items = meta if isinstance(meta, list) else [meta]
    lines: list[str] = []
    for item in items:
        if isinstance(item, str):
            # 已经组装好的 token 也直接接受，方便协议特定调用方复用。
            lines.append(item)
        else:
            namespace = str(item["namespace"])
            fields = item.get("fields")
            version = int(item.get("version", 1))
            if fields is not None and not isinstance(fields, Mapping):
                raise ValueError("Sabio meta fields must be a mapping")
            lines.append(build_sabio_meta(namespace, fields, version))

    if not lines:
        return content

    suffix = "\n".join(lines)
    if not content:
        return suffix
    last_line = _read_previous_line(content, len(content))
    separator = "\n" if last_line is not None and _is_sabio_meta_line(last_line[1]) else "\n\n"
    return f"{content}{separator}{suffix}"


def parse_sabio_meta(content: str) -> list[SabioMessageMeta]:
    """
    从原始消息正文里解析出所有 Sabio meta token。

    遇到非法或不像协议的 Markdown 图片时直接跳过，不抛异常，
    避免普通消息展示和投递被脏内容影响。
    """
    result: list[SabioMessageMeta] = []

    for match in _META_IMAGE_RE.finditer(content):
        raw = match.group(0)
        url = match.group(1)
        try:
            parsed = urlparse(url)
        except ValueError:
            # 非法 host 等 URL 结构只影响当前 token，不应中断整条消息解析。
            continue
        # 这里理论上已被正则拦住，但保留一层容错，避免后续调整正则时解析器变脆。
        if parsed.scheme != "sabio":
            continue

        # 只有 /vN 才算合法协议路径，其它 sabio:// 地址一律忽略。
        version_match = _VERSION_RE.match(parsed.path)
        if not version_match:
            continue

        version = int(version_match.group(1))
        # Meta 版本统一限制为 Java int 范围；非法 query 转义只跳过当前 token，避免污染整条消息。
        if version > _MAX_VERSION or _INVALID_PERCENT_ESCAPE_RE.search(parsed.query):
            continue

        fields = {key: value for key, value in parse_qsl(parsed.query, keep_blank_values=True)}
        result.append(
            SabioMessageMeta(
                namespace=_extract_namespace(parsed.netloc),
                version=version,
                fields=fields,
                raw=raw,
                url=url,
                start=match.start(),
                end=match.end(),
            )
        )

    return result


def find_sabio_meta(content: str, namespace: str, version: int = 1) -> SabioMessageMeta | None:
    """返回某个 namespace/version 对应的第一条 meta。"""
    for meta in parse_sabio_meta(content):
        if meta.namespace == namespace and meta.version == version:
            return meta
    return None


def strip_sabio_meta(content: str) -> str:
    """
    从正文里移除 Sabio meta token，供展示或喂给 LLM 使用。

    仅移除消息末尾的 meta 块及 SDK 添加的两个分隔换行，正文空白保持不变。
    """
    block_start = _find_trailing_meta_block_start(content)
    if block_start is None:
        return content
    return "" if block_start == 0 else content[:block_start - 2]
