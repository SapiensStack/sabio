from __future__ import annotations

import asyncio
from typing import Any

from sabio_client_sdk import TeamchatClient, WorkflowContext


class _GroupMembersHttpClient:
    """返回服务端群成员接口的真实响应结构。"""

    async def get(self, path: str) -> dict[str, Any]:
        assert path == "/api/groups/feedback%2Fgroup/members"
        return {
            "created_by": "person-1",
            "members": [
                {
                    "id": "person-1",
                    "name": "用户",
                    "kind": "person",
                    "avatar": None,
                    "depts": [],
                    "canChat": True,
                },
                {
                    "id": "agent-1",
                    "name": "Agent",
                    "kind": "agent",
                    "avatar": None,
                    "depts": [],
                    "canChat": True,
                },
            ],
        }


def test_get_group_members_reads_members_from_response_object() -> None:
    """群成员接口返回对象时，应解析其中的 members 数组。"""
    client = TeamchatClient(server_url="http://localhost:3100")
    original_http = client._http
    client._http = _GroupMembersHttpClient()  # type: ignore[assignment]

    try:
        members = asyncio.run(client.get_group_members("feedback/group"))
    finally:
        asyncio.run(original_http.close())

    assert [(member.id, member.kind) for member in members] == [
        ("person-1", "person"),
        ("agent-1", "agent"),
    ]


def test_workflow_context_supports_parent_and_task_groups() -> None:
    """父级群仅传实例 ID，任务子群可附带节点、owner 和父群。"""
    assert WorkflowContext(workflow_instance_id="inst-1").to_dict() == {
        "workflowInstanceId": "inst-1",
    }
    assert WorkflowContext(
        workflow_instance_id="inst-1",
        step_id="task-a",
        owner_id="agent-1",
        parent_group_id="group-parent",
    ).to_dict() == {
        "workflowInstanceId": "inst-1",
        "stepId": "task-a",
        "ownerId": "agent-1",
        "parentGroupId": "group-parent",
    }
