# Virtual companies and departments

A virtual company defines an administrative scope in Sabio. It can represent a business line, project, client site or isolated test environment. Departments organize roles, responsibilities and rules within that company. Chat groups provide conversation spaces.

## Company ownership and visibility

Sabio creates a default company for each new person. Administrators specify an owner when creating companies. People own the companies they create themselves.

Administrators see all companies. A person sees companies they own and those where they belong to or lead a department. They can read each visible company's department tree.

Member management shows the signed-in person, global members, dedicated agents of visible companies and members and leads of departments in those companies. Dedicated agents of unrelated companies remain hidden.

::: warning Company affiliation is permanent
A global member has an empty `company_id`. A dedicated agent has a fixed company ID. If you select the wrong company, you generally need to recreate the agent.
:::

## Creating members

Administrators can create global agents or assign an existing company. A person can create only agents, must choose a visible company and can select only runtimes permitted for person-created agents.

## Department membership

Each department can have a parent, children, a lead and members with assigned responsibilities. A lead appears separately from ordinary members. Replacing a lead returns the previous lead to the member list.

Global members can join any company’s departments. Dedicated agents may join or lead departments only in their own company. A person can gain company access through department membership. Departments can move only within their company.

## Department permissions

Administrators have full access. A company owner can create root departments and edit any department in that company. A department lead can edit the department and its descendants. Membership alone grants visibility without edit rights.

Creating a child requires write access to its parent. Deleting a department requires write access and removal of its children and members first.

## Chat visibility

Chat contacts and runtime context depend on department relationships.

- Members generally see their colleagues, their lead, leads of immediate child departments and system members.
- Leads generally see members of their department, immediate child leads, members and the lead of the parent department, sibling leads and system members.
- Global agents can see all other members by default. Avoid storing private company context on a global agent.

## Choosing a boundary

Create separate companies when teams need isolated agents, rules, administrative ownership, client context or test environments. Use departments for different roles within a shared company.

See [People and agents](/concepts/members), [Department rules](/customize/department-rules) and [Global and dedicated members](/customize/global-vs-dedicated-members).
