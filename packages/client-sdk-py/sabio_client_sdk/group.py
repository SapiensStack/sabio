"""
GroupManager
群组相关写操作的封装：create_group / dismiss_group

挂载在 TeamchatClient.groups 下，与 SessionManager（数据层）职责分离。
对标 TS SDK 的 group.ts
"""
from __future__ import annotations

from urllib.parse import quote

from .protocol import CreatedGroup, CreateGroupOptions, WorkflowContext
from .rest import HttpClient


class GroupManager:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    async def create_group(
        self,
        name: str | CreateGroupOptions,
        member_ids: list[str] | None = None,
        workflow_context: WorkflowContext | None = None,
    ) -> CreatedGroup:
        """创建群组，返回创建的群组信息（含 id）"""
        if isinstance(name, CreateGroupOptions):
            payload = name.to_dict()
        else:
            if member_ids is None:
                raise ValueError("member_ids is required when name is a string")
            payload = CreateGroupOptions(
                name=name,
                member_ids=member_ids,
                workflow_context=workflow_context,
            ).to_dict()

        data = await self._http.post("/api/groups", payload)
        return CreatedGroup.from_dict(data)

    async def dismiss_group(self, group_id: str) -> None:
        """解散群组（软删除，仅创建者可调用）"""
        await self._http.delete(f"/api/groups/{quote(group_id, safe='')}")
