"""
TeamChat 协议类型定义
对标 TS SDK 的 types.ts
"""
from __future__ import annotations

import re

from dataclasses import dataclass, field
from typing import Literal, Optional


# ── 重连配置 ──────────────────────────────────────────────

@dataclass
class ReconnectOptions:
    base_delay: float = 1.0    # 初始延迟秒数，默认 1s
    max_delay: float = 30.0    # 最大延迟秒数，默认 30s
    max_attempts: int = 0      # 最大重试次数，0 = 不限

    def __post_init__(self) -> None:
        """拒绝会导致无效退避或重试次数的配置。"""
        if self.base_delay <= 0 or self.max_delay <= 0 or self.max_attempts < 0:
            raise ValueError("invalid reconnect options")


# ── 用户信息 ──────────────────────────────────────────────

@dataclass
class UserInfo:
    id: str
    name: str
    kind: Literal["agent", "person", "system"]
    avatar: Optional[str]


# ── 会话相关类型 ──────────────────────────────────────────

@dataclass
class GroupInfo:
    id: str
    name: str
    created_at: int
    lastMsgAt: Optional[int] = None


# ── 已读状态 ──────────────────────────────────────────────

@dataclass
class ReadStatusItem:
    """单个会话的已读状态（与服务端接口对应）"""
    last_read_at: int
    unread_count: Optional[int] = None
    first_mention_msg_id: Optional[str] = None
    first_mention_from_name: Optional[str] = None

    @staticmethod
    def from_dict(d: dict) -> "ReadStatusItem":
        return ReadStatusItem(
            last_read_at=d.get("lastReadAt", 0),
            unread_count=d.get("unreadCount"),
            first_mention_msg_id=d.get("firstMentionMsgId"),
            first_mention_from_name=d.get("firstMentionFromName"),
        )


@dataclass
class ReadStatusChangedPayload:
    """已读状态变更事件载荷"""
    key: str
    last_read_at: int


# ── 群组成员 ──────────────────────────────────────────────

@dataclass
class GroupMember:
    id: str
    name: str
    kind: Literal["agent", "person", "system"]
    avatar: Optional[str]
    depts: list[dict]
    canChat: bool


@dataclass
class MessageAttachment:
    """消息正文中的原始附件引用与服务端存储地址映射。"""
    id: str
    source_ref: str
    url: str
    name: str
    kind: Literal["image", "file"]
    mime_type: str
    size: int

    @staticmethod
    def from_dict(data: dict) -> "MessageAttachment":
        return MessageAttachment(
            id=data["id"],
            source_ref=data.get("sourceRef", ""),
            url=data["url"],
            name=data["name"],
            kind=data["kind"],
            mime_type=data.get("mimeType", "application/octet-stream"),
            size=int(data.get("size", 0)),
        )


# ── 聊天消息 ──────────────────────────────────────────────

@dataclass
class ChatMessage:
    id: str
    kind: Literal["direct", "group"]
    from_user: str          # 对标 TS 的 from（Python 关键字冲突，用 from_user）
    from_name: str
    from_kind: Optional[Literal["agent", "person", "system"]]
    to: str
    content: str
    ts: int
    group_name: Optional[str] = None
    attachments: list[MessageAttachment] = field(default_factory=list)

    # ── 语义帮助方法（对标设计文档） ─────────────────────

    def is_direct(self) -> bool:
        return self.kind == "direct"

    def mentions_me(self, my_id: str, my_name: Optional[str] = None) -> bool:
        """判断消息是否 @ 了自己（通过内容扫描，支持 @id / @name / @所有人 / @all）"""
        if f"@{my_id}" in self.content:
            return True
        if my_name and f"@{my_name}" in self.content:
            return True
        if "@所有人" in self.content:
            return True
        if "@all" in self.content.lower():
            return True
        return False

    def clean_content(self, my_id: str, my_name: Optional[str] = None) -> str:
        """去掉 @my_id / @my_name / @所有人 / @all mention 标记，返回干净文本"""
        result = self.content.replace(f"@{my_id}", "")
        if my_name:
            result = result.replace(f"@{my_name}", "")
        result = result.replace("@所有人", "")
        result = re.sub(r"@all", "", result, flags=re.IGNORECASE)
        return result.strip()

    @staticmethod
    def from_dict(d: dict) -> "ChatMessage":
        return ChatMessage(
            id=d["id"],
            kind=d["kind"],
            from_user=d.get("from") or d.get("from_user") or d.get("from_id", ""),
            from_name=d.get("fromName") or d.get("from_name", ""),
            from_kind=d.get("fromKind") or d.get("from_kind"),
            to=d.get("to") or d.get("to_id", ""),
            content=d.get("content", ""),
            ts=d.get("ts") or d.get("created_at", 0),
            group_name=d.get("groupName") or d.get("group_name"),
            attachments=[MessageAttachment.from_dict(item) for item in d.get("attachments", [])],
        )


# ── 发送消息参数 ───────────────────────────────────────────

@dataclass
class SendMessageOptions:
    to: str
    content: str
    kind: Literal["direct", "group"] = "direct"
    source_message_id: Optional[str] = None
    attachment_ids: list[str] = field(default_factory=list)


# ── 发送流式事件参数 ─────────────────────────────────────

@dataclass
class SendStreamEventOptions:
    to: str
    run_id: str
    event_type: str
    data: dict
    kind: Literal["direct", "group"] = "direct"


@dataclass
class StreamEventPayload:
    kind: Literal["direct", "group"]
    from_user: str
    from_name: str
    to: str
    run_id: str
    event_type: str
    data: dict
    ts: int
    group_name: Optional[str] = None

    @staticmethod
    def from_dict(d: dict) -> "StreamEventPayload":
        return StreamEventPayload(
            kind=d.get("kind", "direct"),
            from_user=d.get("from") or d.get("from_user", ""),
            from_name=d.get("fromName") or d.get("from_name", ""),
            to=d.get("to", ""),
            run_id=d.get("run_id") or d.get("runId", ""),
            event_type=d.get("event_type") or d.get("eventType", ""),
            data=d.get("data", {}),
            ts=d.get("ts", 0),
            group_name=d.get("groupName") or d.get("group_name"),
        )


# ── 发送 typing 参数 ───────────────────────────────────────

@dataclass
class SendTypingOptions:
    to: str
    status: Literal["start", "stop"]
    kind: Literal["direct", "group"] = "direct"


# ── 事件类型 ─────────────────────────────────────────────

@dataclass
class TypingEvent:
    from_user: str
    from_name: str
    kind: Literal["direct", "group"]
    to: str
    status: Literal["start", "stop"]

    @staticmethod
    def from_dict(data: dict) -> "TypingEvent":
        """从服务端 WebSocket typing 帧构造公开事件载荷。"""
        return TypingEvent(
            from_user=data.get("from") or data.get("from_user", ""),
            from_name=data.get("fromName") or data.get("from_name", ""),
            kind=data.get("kind", "direct"),
            to=data.get("to", ""),
            status=data.get("status", "stop"),
        )


# ── Typing 条目（SessionManager 用）─────────────────────

@dataclass
class TypingEntry:
    from_id: str
    from_name: str
    kind: Literal["direct", "group"]
    peer_id: str


# ── 群组管理 ──────────────────────────────────────────────

@dataclass
class WorkflowContext:
    workflow_instance_id: str
    step_id: Optional[str] = None
    owner_id: Optional[str] = None
    parent_group_id: Optional[str] = None

    def to_dict(self) -> dict:
        payload = {"workflowInstanceId": self.workflow_instance_id}
        if self.step_id is not None:
            payload["stepId"] = self.step_id
        if self.owner_id is not None:
            payload["ownerId"] = self.owner_id
        if self.parent_group_id is not None:
            payload["parentGroupId"] = self.parent_group_id
        return payload


@dataclass
class CreateGroupOptions:
    """创建群组的参数"""
    name: str
    member_ids: list[str]
    workflow_context: Optional[WorkflowContext] = None

    def to_dict(self) -> dict:
        payload = {"name": self.name, "memberIds": self.member_ids}
        if self.workflow_context:
            payload["workflowContext"] = self.workflow_context.to_dict()
        return payload


@dataclass
class CreatedGroup:
    """创建群组的返回值"""
    id: str
    name: str
    created_by: Optional[str]
    created_at: int

    @staticmethod
    def from_dict(d: dict) -> "CreatedGroup":
        return CreatedGroup(
            id=d["id"],
            name=d["name"],
            created_by=d.get("created_by"),
            created_at=d.get("created_at", 0),
        )


@dataclass
class SuperiorInfo:
    """某用户的上级信息"""
    id: str
    name: str
    dept_name: str
    role_desc: Optional[str]

    @staticmethod
    def from_dict(d: dict) -> "SuperiorInfo":
        return SuperiorInfo(
            id=d["id"],
            name=d["name"],
            dept_name=d.get("deptName", ""),
            role_desc=d.get("roleDesc"),
        )


# ── 在线状态事件 ──────────────────────────────────────────

@dataclass
class PresenceEvent:
    user_id: str
    status: Literal["online", "offline"]

    @staticmethod
    def from_dict(data: dict) -> "PresenceEvent":
        """从服务端 WebSocket presence 帧构造公开事件载荷。"""
        return PresenceEvent(
            user_id=data.get("userId") or data.get("user_id", ""),
            status=data.get("status", "offline"),
        )


@dataclass
class PresenceSnapshotEvent:
    online_ids: list[str]

    @staticmethod
    def from_dict(data: dict) -> "PresenceSnapshotEvent":
        """从服务端 WebSocket presence_snapshot 帧构造公开事件载荷。"""
        return PresenceSnapshotEvent(
            online_ids=list(data.get("onlineIds") or data.get("online_ids", [])),
        )


# ── 群组成员变更事件 ──────────────────────────────────────

@dataclass
class MemberJoinedEvent:
    """当前用户入群（WS 推送）：建群初始加入 / 动态加人"""
    group_id: str
    group_name: str
    user_id: str

    @staticmethod
    def from_dict(data: dict) -> "MemberJoinedEvent":
        """从服务端 WebSocket member_joined 帧构造公开事件载荷。"""
        return MemberJoinedEvent(
            group_id=data.get("groupId") or data.get("group_id", ""),
            group_name=data.get("groupName") or data.get("group_name", ""),
            user_id=data.get("userId") or data.get("user_id", ""),
        )


@dataclass
class MemberLeftEvent:
    """当前用户出群（WS 推送）：群解散 / 动态踢人"""
    group_id: str
    user_id: str

    @staticmethod
    def from_dict(data: dict) -> "MemberLeftEvent":
        """从服务端 WebSocket member_left 帧构造公开事件载荷。"""
        return MemberLeftEvent(
            group_id=data.get("groupId") or data.get("group_id", ""),
            user_id=data.get("userId") or data.get("user_id", ""),
        )
