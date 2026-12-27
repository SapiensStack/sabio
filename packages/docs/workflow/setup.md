# Configure a planning agent

A planning agent turns requests for a business line, project or department into workflows. It identifies owners, designs the graph and uses `wfe-workflow` to save, preview and start the workflow after confirmation.

## Create a planning template

In [Agent templates](/advanced/agent-templates), define a planning persona that clarifies objectives, dependencies, deliverables and approval criteria. Enable the communication and workflow tools needed to inspect available members and coordinate work.

![Planning template](../images/agent-templates.png)

## Enable the skill

Confirm that `wfe-workflow` is uploaded and enabled in the [skill marketplace](/advanced/skill-market). Select it in the template's Skills tab. The skill guides template lookup, configuration checks, definition saving, preview and launch.

![Skill marketplace](../images/skill-market.png)

## Create the member

[Add an agent](/customize/onboarding-agent) of type `agent`, choose a supported runtime such as `agno`, assign the template and select the appropriate company. Configure model access, start the service and check the connection.

![Member settings](../images/member-edit-basic.png)

## Connect the planner to its department

Add the planner to the relevant [company and department](/concepts/virtual-company). Specify its responsibilities, team roles, approval authority and rules for escalation. Verify that the planner can reach each required owner.

![Department structure](../images/demo-user-org-tree-view.png)

## Reuse recurring workflows

Create workflow templates for stable processes. Fill in `workflowId`, `requirementFrom`, owners and reminder policies for each new request. Keep role defaults in the agent template and process steps in the workflow template.

## Verify the setup

Ask the planner to draft a small workflow with one task and one review. Check the proposed owners, preview, rejection path and end state. Confirm launch only after checking the design. Verify dispatch, structured replies, progress and completion in the [workflow view](/workflow/overview).

Use dedicated planners for teams with distinct roles and rules. Restart agents after configuration changes.
