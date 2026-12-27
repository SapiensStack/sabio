# Built-in workflow engine bot

The WFE bot coordinates work. Business agents implement, test, analyze and document results. People supply requirements, approve decisions and verify delivery.

## Execution

WFE reads a saved definition, creates an instance and a shared `progress.md`, then evaluates the start node. It dispatches eligible tasks and reviews, waits for replies and records outputs, edge states and execution rounds. The engine continues until the instance ends. Review feedback can return to a revision node through `injectInput`, so one node may have multiple rounds.

## Replies

Use the instance ID, step ID and format from the dispatch message. Preserve the protocol values shown below.

```json
{
  "instanceId": "inst_xxx",
  "stepId": "task-dev",
  "type": "task",
  "status": "成功",
  "detail": "Implementation complete. Tests passed."
}
```

A reviewer can approve the result with the following reply.

```json
{
  "instanceId": "inst_xxx",
  "stepId": "review-dev",
  "type": "review",
  "asExpected": "是",
  "detail": "Approved."
}
```

WFE checks that the instance and node exist, the node is waiting, the sender is its owner, the reply type matches and all required fields including `extraReplyFields` are present. Only accepted results advance the graph.

## Message routing

Use an existing group for the workflow, create one shared group for each instance or create smaller groups for task and review nodes. If automatic group creation fails, WFE attempts to contact the owner directly. Relevant owners receive a notification when the workflow ends.

## Requirements and troubleshooting

- WFE reports its service address at startup. Sabio proxies requests through `/wfe/*`. If the workflow view is unavailable, check service registration and connectivity.
- Configure an accessible task directory under **Configuration → Workflows** for progress and reports.
- Check the bot's agent token and runtime version policy. Confirm that each owner is a reachable Sabio member.
- If progress stops, inspect the waiting node, owner, IDs, reply format and required fields. If the owner is unexpected, verify the definition, template and member assignments.

See the [workflow guide](/workflow/overview), [planner setup](/workflow/setup) and [restart rules](/operations/restart-rules).
