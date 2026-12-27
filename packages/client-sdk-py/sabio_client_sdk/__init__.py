"""
Sabio Python Client SDK

快速开始：
    from sabio_client_sdk import TeamchatClient, ChatMessage

    client = TeamchatClient(server_url="http://localhost:3100")

    @client.on_message
    async def handle(msg: ChatMessage):
        if msg.is_direct() or msg.mentions_me("my_agent_id"):
            await client.send_message(SendMessageOptions(
                kind=msg.kind, to=msg.to if not msg.is_direct() else msg.from_user,
                content="收到！"
            ))

    async def main():
        await client.login_as_agent("my_api_token", auto_connect=True)
        # 保持运行...
        await asyncio.Event().wait()
"""

from .client import TeamchatClient
from .rest import HttpClient
from .api_call import (
    ApiCallFormatError,
    ApiCallManager,
    ApiCallTimeoutError,
)
from .emitter import Emitter
from .session import SessionManager
from .group import GroupManager
from .attachments import (
    AttachmentLoadError,
    DEFAULT_MAX_ATTACHMENT_BYTES,
    DEFAULT_MAX_IMAGE_BYTES,
    DownloadedAttachment,
    DownloadedImage,
    PreparedImageAttachments,
    LocalMessageAttachmentReference,
    SabioFileAttachmentReference,
    download_sabio_attachment,
    download_sabio_image,
    extract_sabio_file_attachment_references,
    is_sabio_attachment_url,
    extract_local_message_attachment_references,
)
from .message_meta import (
    SabioMessageMeta,
    SabioMetaFieldValue,
    MetaFieldValue,
    append_sabio_meta,
    build_sabio_meta,
    find_sabio_meta,
    parse_sabio_meta,
    strip_sabio_meta,
)
from .protocol import (
    UserInfo,
    GroupInfo,
    GroupMember,
    ChatMessage,
    TypingEvent,
    TypingEntry,
    PresenceEvent,
    PresenceSnapshotEvent,
    ReconnectOptions,
    SendMessageOptions,
    SendStreamEventOptions,
    SendTypingOptions,
    StreamEventPayload,
    WorkflowContext,
    CreateGroupOptions,
    CreatedGroup,
    SuperiorInfo,
    MemberJoinedEvent,
    MemberLeftEvent,
    MessageAttachment,
    ReadStatusItem,
    ReadStatusChangedPayload,
)

__version__ = "0.2.3"

__all__ = [
    "TeamchatClient",
    "ApiCallManager",
    "ApiCallFormatError",
    "ApiCallTimeoutError",
    "Emitter",
    "SessionManager",
    "GroupManager",
    "AttachmentLoadError",
    "DEFAULT_MAX_ATTACHMENT_BYTES",
    "DEFAULT_MAX_IMAGE_BYTES",
    "DownloadedAttachment",
    "DownloadedImage",
    "PreparedImageAttachments",
    "LocalMessageAttachmentReference",
    "SabioFileAttachmentReference",
    "download_sabio_attachment",
    "download_sabio_image",
    "extract_sabio_file_attachment_references",
    "is_sabio_attachment_url",
    "extract_local_message_attachment_references",
    "SabioMessageMeta",
    "SabioMetaFieldValue",
    "MetaFieldValue",
    "append_sabio_meta",
    "build_sabio_meta",
    "find_sabio_meta",
    "parse_sabio_meta",
    "strip_sabio_meta",
    "UserInfo",
    "HttpClient",
    "GroupInfo",
    "GroupMember",
    "ChatMessage",
    "TypingEvent",
    "TypingEntry",
    "PresenceEvent",
    "PresenceSnapshotEvent",
    "ReconnectOptions",
    "SendMessageOptions",
    "SendStreamEventOptions",
    "SendTypingOptions",
    "StreamEventPayload",
    "WorkflowContext",
    "CreateGroupOptions",
    "CreatedGroup",
    "SuperiorInfo",
    "MemberJoinedEvent",
    "MemberLeftEvent",
    "MessageAttachment",
    "ReadStatusItem",
    "ReadStatusChangedPayload",
]
