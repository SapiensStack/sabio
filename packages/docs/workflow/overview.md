# Multi-agent workflows

Deploy WFE separately and connect it to Sabio. Sabio manages people, agents, groups, permissions and channels. WFE stores workflow definitions, starts instances, dispatches work and waits for replies. Connect your own event source to trigger workflows from external systems.

## Definitions and instances

A definition describes a reusable task graph. It includes a `workflowId`, name, creator, requester, nodes, conditions, approvals, reminders and message routes. Saving the definition does not start it. Review the design and confirm before launching.

Each launch creates a new `instanceId` with its own status, node outputs, edge states and execution history. This lets teams separate implementation, testing and approval, return work for revision and track each round.

| Node | Behavior |
| --- | --- |
| `start` | Enter the graph |
| `task` | Assign work to a person or agent and wait for a structured result |
| `review` | Request a decision (`是` or `否`) and comments |
| `condition` | Branch on earlier results and pass review feedback to a revision step |
| `join` | Wait for all parallel branches |
| `end` | Finish with success or failure |

## Messaging

The [WFE bot](/workflow/builtin-engine-agent) sends instructions, the progress file location and the expected reply format through Sabio. The owner replies with JSON. WFE validates the reply, records the output and schedules eligible downstream nodes.

## Start a workflow

- Ask an agent with the `wfe-workflow` skill to design the graph. Describe the objective, deliverables, owners, deadlines, reviewers and what to do if review fails.
- For recurring work, select a template and supply the request-specific values. Review the preview link and confirm before starting.
- For automated requests, integrate the business system with WFE. Resolve the requester and real, authorized owners before dispatch.

For example, ask a planner to assign a defect to a developer, send the fix to QA, return rejected work for revision and request final acceptance from the requester.

## Choose participants

Use explicitly named accounts first. Otherwise match the role to the member's name, type, company, department responsibilities, persona, template, skills and tools. For reviews consider the requester and department or project lead. The owner must exist, be visible to the planner and be able to receive WFE messages. Clarify ambiguous assignments before starting.

Use separate planning agents for engineering, data analysis and operations when their people, review policies and templates differ.

## Monitor execution

Filter the workflow list by status, creator or workflow ID. The list includes the instance ID, definition ID, name, creator, status and creation and update times.

![Workflow list](../images/workflow-list.png)

Open an instance to check the graph, current owner, inputs, outputs, execution history and repeated review rounds.

![Workflow details](../images/workflow-detail.png)

See [Planner setup](/workflow/setup), [WFE bot](/workflow/builtin-engine-agent) and [Restart rules](/operations/restart-rules).
