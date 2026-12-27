---
name: sabio-temporary-agent
description: 创建和管理 Sabio 临时 agent 成员，用于 WFE 工作流启动前的动态人力编排。适用于“创建临时 agent”“为工作流招聘/分配 agent”“给项目补临时后端/前端/测试人员”“工作流 owner 需要按需创建”等场景。
---

# 临时 Agent 技能

使用本技能向 Sabio 申请短生命周期的临时 agent 成员，等待其可用，并将返回的 `userId` 填入 WFE 工作流定义。

从 WFE 视角看，临时 agent 是普通 Sabio 用户。租约生命周期由 Sabio server 单独记录。WFE 工作流节点必须使用返回的 `userId` 作为 `task.owner` 或 `review.owner`。

---

## 标准流程

必须按以下顺序执行，不得跳过租约记录和 ready 检查。

### 1. 判断是否需要临时 Agent

仅当当前需求需要短期执行能力，且没有明确可用的常驻 agent 或 person 时，才创建临时 agent。

以下场景不要创建临时 agent：

- 真人审批。应使用真人的真实 Sabio user id。
- 用户已经明确指定的常驻 agent。
- 主控 agent 自己可以直接完成、无需 WFE 派发的工作。
- 没有落到具体工作流任务的“可能需要”角色。

创建前必须先形成人力计划，包含：

- 角色名称，如后端实现、前端实现、QA 验收、调研分析。
- 角色来源：临时 agent、常驻 agent 或 person。
- 每个临时角色的 `templateId`。
- 每个临时角色的创建目的 `purpose`。
- 未来 WFE 节点负责人：临时角色要等创建返回 `userId` 后才能确定。

如果上下文里没有明确 `templateId`，必须先调用 `temporary_agent_templates` 获取真实可用模板，再选择匹配的模板；仍无法判断时再向用户询问。不得编造模板 ID。

临时成员自动继承创建者配置的模型，不需要选择或传入模型。

模板查询示例：

```json
{
  "tool": "temporary_agent_templates",
  "arguments": {}
}
```

返回中的 `templateId` 可用于 `temporary_agent_create`。临时成员固定使用 Agno runtime，Agno 或 Paseo 创建者都可以自主选择通用 Agent 模板。

运行时环境继承规则：

- Agno 创建者创建 Agno 临时成员时，完整继承创建者的成员级环境变量覆盖。
- Paseo 创建者需显式配置 PASEO_PROVIDER（claude 或 codex）和 PASEO_MODEL，以及对应的成员级 ANTHROPIC_API_KEY 或 OPENAI_API_KEY。仅映射模型连接配置，不复制工作区和 Daemon 配置。
- 如果服务端无法确认模型，请先检查创建者配置，不要尝试改传其他模型。

### 2. 创建每个临时 Agent

每个临时角色调用一次 `temporary_agent_create`。

输入：

```json
{
  "name": "临时后端工程师",
  "templateId": "tpl_agno_coder",
  "purpose": "实现订单模块后端接口和单元测试"
}
```

预期输出：

```json
{
  "leaseId": "lease_backend_001",
  "userId": "agent_tmp_backend_001",
  "agentId": "agent_tmp_backend_001",
  "name": "临时后端工程师",
  "runtime": "agno",
  "status": "ready"
}
```

每创建一个租约，都要立即记录映射关系：

```json
{
  "role": "backend",
  "leaseId": "lease_backend_001",
  "userId": "agent_tmp_backend_001",
  "status": "ready",
  "purpose": "实现订单模块后端接口和单元测试"
}
```

不得暴露、索要或保存 agent API token。token 和运行时细节由本技能及 Sabio server 隐藏。

### 3. 等待所有租约 Ready

如果 `temporary_agent_create` 返回 `status: "ready"`，该 agent 可以立即作为 workflow owner 使用。

如果返回 `status: "creating"`，调用 `temporary_agent_status` 轮询：

```json
{ "leaseId": "lease_backend_001" }
```

状态处理规则：

| status | 必须执行的动作 |
|--------|----------------|
| `ready` | 使用 `userId` 作为 workflow owner。 |
| `creating` | 等待后再次查询，不得启动 WFE。 |
| `error` | 停止启动流程，说明租约错误，并询问是否创建新租约重试。 |
| `released` | 不得使用该租约；如仍需要该角色，创建新的临时 agent。 |

只要 workflow 会使用临时 agent，就必须等所有相关 `leaseId` 都 ready 后才能启动。

### 4. 创建完成后的使用边界

本技能创建完成后，只产生两类后续要用的信息：

- `userId`：临时 agent 的 Sabio 用户 ID。其他技能需要派任务时，把它当作普通 agent user id 使用。
- `leaseId`：临时 agent 的租约 ID。只有在启动使用该临时 agent 的 workflow 时，才需要把它交给 WFE 工作流技能用于绑定和后续回收。

记录每个临时角色和返回 ID 的对应关系：

```json
{
  "role": "backend",
  "leaseId": "lease_backend_001",
  "userId": "agent_tmp_backend_001"
}
```

使用规则：

- 如果后续是普通聊天或直接派活，只使用 `userId`。
- 如果后续是 WFE workflow，workflow 节点 owner 使用 `userId`，启动 workflow 时额外提供这些 `leaseId`。
- 不要把 `leaseId`、`temporary`、`agentLease` 等字段写进 workflow definition。
- 已绑定 workflow 的租约由 WFE 终态回收，不要用本技能释放。

如果 workflow 启动前取消了计划，或创建了未被任何 workflow 使用的临时 agent，可以调用 `temporary_agent_release` 释放自己创建且尚未绑定 workflow 的租约。

---

## 工具说明

### `temporary_agent_templates`

列出可用于创建临时 agent 的真实模板 ID。

输入：

```json
{
  "tool": "temporary_agent_templates",
  "arguments": {}
}
```

返回示例：

```json
[
  {
    "templateId": "tpl_agno_coder",
    "name": "Agno Coder",
    "description": "适合代码实现和测试",
    "toolkits": [],
    "skills": []
  }
]
```

规则：

- 没有明确 `templateId` 时必须先调用本工具，不要猜测或编造模板 ID。
- 根据 `name`、`description`、`toolkits`、`skills` 判断模板是否适合角色。
- 如果候选模板不足以判断，向用户确认。

### `temporary_agent_create`

创建一个临时 agent 租约。

输入：

```json
{
  "name": "临时后端工程师",
  "templateId": "tpl_agno_coder",
  "purpose": "实现订单模块后端接口"
}
```

规则：

- `name` 必填，应能体现临时 agent 的具体角色。
- `templateId` 必填，必须是真实存在的 Sabio agent template ID。
- `purpose` 应足够具体，便于审计和排查。
- 不要传 `role`、`runtime`、`tools`、`skills`、`env`、`groupId`、`waitReady`；当前工具不接受这些字段。

### `temporary_agent_models`

可选查询：返回当前创建者将继承给临时成员的模型 ID 和 Agno 提供方。

### `temporary_agent_status`

按 `leaseId` 查询单个租约。

输入：

```json
{ "leaseId": "lease_backend_001" }
```

创建返回非 ready 时使用；对话中断后恢复上下文时也可以使用。

### `temporary_agent_list`

列出当前 agent 可见的租约。

输入示例：

```json
{ "status": "ready" }
```

```json
{ "workflowInstanceId": "inst_project_001" }
```

```json
{ "createdByAgentId": "agent_pm", "status": "creating" }
```

普通 agent 只能看到自己有权限查看的租约。不要依赖该工具查看无关 agent 的租约。

### `temporary_agent_release`

释放当前 agent 自己创建且尚未绑定 workflow 的临时 agent。

输入：

```json
{
  "leaseId": "lease_backend_001",
  "reason": "planning_aborted"
}
```

规则：

- 只在 workflow 启动前取消计划、创建失败后清理、或明确确认该 lease 没有被 workflow 使用时调用。
- 只能释放当前 agent 自己创建的租约。
- 只能释放 `workflowInstanceId` 为空的未绑定租约。
- 已绑定 workflow 的租约不要调用本工具释放；由 WFE 终态自动回收或管理员处理。
- 释放后不要复用该租约或对应 `userId`。

---

## 生命周期规则

- 创建者 agent 负责申请租约，但 WFE 负责 workflow 绑定和终态回收。
- 只有未绑定 workflow 的孤儿租约可以由创建者通过 `temporary_agent_release` 释放。
- 不要尝试释放已绑定 workflow 的租约。
- 不要复用已 released 的临时 agent。
- 不要将一个 lease 绑定到多个 workflow instance。
- 如果某个 lease 对应的 `userId` 没有出现在已保存 workflow definition 的 `task.owner` 或 `review.owner` 中，不要带着该 lease 启动 WFE。
- 如果 WFE 后续通知自动回收失败，应通知负责人或管理员处理，不要尝试隐藏式释放。

---


## 失败处理

创建失败时：

- 清楚说明错误。
- 不要创建 workflow owner 占位符。
- 询问是否换模板或调整人力计划后重试。

租约长期停留在 `creating` 时：

- 不要启动 WFE。
- 稍后再次查询状态。
- 如果用户要求尽快推进，询问是否将该角色改为常驻 agent，或创建替代租约。

租约交给工作流技能后被拒绝时：

- 查询相关租约状态。
- 如果租约已释放、报错或绑定错误，重新创建有效租约并更新交接映射。
- 不要复用无效租约或对应 `userId`。
