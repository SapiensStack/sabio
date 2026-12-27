**English** · [简体中文](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/db/README.zh-CN.md)

# Database access and repositories

The `db` directory manages connections, Drizzle schemas and data access. Express reads and writes through repositories to avoid duplicating SQL in routes, channel adapters or other protocol code.

## Directory responsibilities

```text
db/
├── index.ts                  # Database connectivity, Db type and common database capacity
├── schema.ts                 # Drizzle Table Structure and Row Type
├── repository.ts             # Repository Harmonized Export Entry
├── repositories/             # Data access achieved by entity or aggregation
└── tableMutationSubscriptions.ts
```

- `index.ts`: Initialize the database connection and export shared `db` access, without specific business queries.
- `schema.ts`: Database row type such as declaration table, index and `$inferSelect`, without the search logic.
- `repositories/*.ts`: Covering queries, writings, batch processing and database services.
- `repository.ts` : Unified re-export of Repository and maintenance of a stable call entrance.
- `sql/01_schema.sql`: Community version of the full sheet script, consistent with Drizzle Schema.

## Layer Boundary

Recommended Call Direction:

```text
Route / Adapter -> Service -> Repository -> Drizzle -> MySQL
```

Repository Responsible:

- Convert a clear data access intent to a Drizzle query.
- Process database fields filtering, sorting, page breaks, soft deletion conditions and batch writing.
- Return to stable, clear data results.
- Manage database services when individual protracted operations require atomicity.

Outside the repository layer:

- HTTP Parameter verification, status code and response structure.
- User authentication, business privileges and process organization.
- Call external API, send messages or trigger WebSocket events.
- Hide complex operational rules across multiple business areas.

CrossRepository, external systems or multiple business steps should be organized in Service. Add a new code instead of writing database queries directly in Route; Existing direct queries can sink gradually while the function is modified.

## Documentation

Repivory **Prioritization by data operational entities according to individual tables**, file named after `<entity>Repository.ts`.Usually a business sheet corresponds to a Repository, where queries and writings should be centred on the operational entity represented by this form:

```text
repositories/
├── messageRepository.ts
├── userRepository.ts
└── channelBindingRepository.ts
```

For example, tables `messages`, `users` and `channel_bindings` correspond to `messageRepository.ts`, `userRepository.ts` and `channelBindingRepository.ts` respectively. The relationship table is also broken down by the data entity expressed in its own right, e.g. `group_members` corresponds to `groupMemberRepository.ts`.

Multiple Table Join Query still belongs to the main business entity with return result. For example, the user-linking query that links to the main result by channel is placed in `channelBindingRepository.ts`.If it is not possible to identify the only main entity, break down into multiple single tables Repository queries and structure them with Service instead of creating a broad Repository that covers multiple fields.

Do not prioritize the creation of Repository by page, interface, call process or use scenes, e. g. `adminRepository.ts`, `onboardingFlowRepository.ts`, `dashboardRepository.ts`.Only when a single database consistency constraint does require multiple atoms to be written will the method of encapsulating border clarity in major entities' repository.

When a single sheet is kept large, the functions should be organized using data access duties within the entity; Do not break down files by single function, and do not change the classification principle of "stand-alone business entity priority" simply because documents are larger.

## Recommended implementation

```ts
/**
 * users 数据访问层。
 */

import { and, eq, isNull } from 'drizzle-orm'
import db from '../index.js'
import { users } from '../schema.js'

/** 用户基础信息查询结果。 */
export interface UserSummaryRecord {
  id: string
  name: string
}

/** 按 ID 查询未删除用户。 */
export async function findActiveUserById(
  userId: string,
): Promise<UserSummaryRecord | undefined> {
  return (await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deleted_at)))
    .limit(1))[0]
}

/** 更新用户名称。 */
export async function updateUserName(userId: string, name: string): Promise<void> {
  await db
    .update(users)
    .set({ name, updated_at: Date.now() })
    .where(eq(users.id, userId))
}
```

After adding a new file, export in the unified entrance:

```ts
// db/repository.ts
export * from './repositories/userRepository.js'
```

Business Caller Default Imports From Unified Entry:

```ts
import { findActiveUserById } from '../db/repository.js'
```

## Function Name

Function name should express the data operation and return range without exposing SQL realization details:

- `findXxx` returns zero or one row as `T | undefined`.
- `getXxx`: Acquire a clear object or aggregate result; allow for no return type to be represented.
- `listXxx`: Query multiple entries and return arrays; do not result in returns empty arrays.
- `hasXxx`: Existence query, returns `boolean`.
- `insertXxx`: New records.
- `updateXxx`: Update of existing records.
- `deleteXxx`: Physical deletion of records.
- `upsertXxx`: Add or press unique keys to update.
- `batchXxx` : Visible representation of batch operations.

Avoid the use of names that do not reflect lasting semantics, such as `queryData`, `handleRecord` and `processUser`.

## Parameters and Return Values

- Simple query parameters are directly listed in the function signature; more fields use a `XxxInput` interface for writing.
- Enter the interface to be named after `camelCase` by TypeScript, which is visible at writing to Schema fields.
- Query only selects fields that are required by the caller, unless the callor really needs complete Row.
- Keep schema field syntax while returning the database projection; Give it to Service when the field model is converted.
- The single entry returns `undefined`, not mixed with `null` and `undefined`.
- Do not need to return database results for writing operations `Promise<void>`.
- Callers need to distinguish between written results and return the specified joint type or result object, rather than leak drive result.

Example:

```ts
/** Bot 身份绑定结果。 */
export type BindBotIdentityResult =
  | 'bound'
  | 'conflict'
  | 'binding_changed'
```

## Query conventions

### Single query

Use `limit(1)` for single-row queries and declare the return type as `T | undefined`.

```ts
return (await db
  .select({ id: users.id })
  .from(users)
  .where(eq(users.id, userId))
  .limit(1))[0]
```

### Batch parameters

Before using `inArray`, empty arrays must be handled to avoid creating invalid SQL or unclear behaviour:

```ts
export async function listUsersByIds(userIds: string[]): Promise<UserSummaryRecord[]> {
  if (userIds.length === 0) return []

  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds))
}
```

### Soft Delete

When the table contains soft deleted fields such as `deleted_at`, the function name and search condition must be consistent:

- `findActiveXxx`, `listActiveXxx` must contain `isNull(table.deleted_at)`.
- Need to include deleted records, expressed through clear naming or parameters and not inadvertently missing filter conditions.

### Sort & & Page Break

- Return order must be visible when it has business meaning `orderBy`, Cannot rely on database default order.
- List interface should execute page breaks in Repository instead of memory slices after loading all data.
- Page break parameters should be verified by the top level for basic legality. Repivory still needs to make sure that search borders are clear.

### Native SQL

Prefer Drizzle Query Constructor. Use `sql` only if Drizzle is difficult to express or has confirmed the need for performance:

- All dynamic values must be passed through the Parametric Plugin of Drizzle.
- Disable SQL strings from user input.
- Provides a clear type of primary SQL return value and checks database driven numerical conversion behaviour.

## Writes and transactions

- Repository is responsible for converting conflicts into stable results required by the caller.
- Use `db.transaction(...)` if multiple entries must be successful or failed together.
- All queries within the service callback must be made using `transaction` provided by callback, and cannot be used to mix `db`.
- Current Repository Default Use shared share `db`.When multiple Repository operations are required to be performed in the same matter, you should shrink the complete atomic operation into a Repositury function and do not call after Service opens the outer layer of the transaction and use shared `db` Repository.
- Do not perform external side effects such as HTTP requests, messages and so forth in the transaction to avoid inconsistencies between long-term business and inability to roll back.

```ts
/** 在同一事务内校验绑定唯一性并完成更新。 */
export async function bindIdentity(input: BindIdentityInput): Promise<BindIdentityResult> {
  return db.transaction(async transaction => {
    const conflict = await transaction
      .select({ ownerId: bindings.owner_id })
      .from(bindings)
      .where(eq(bindings.external_id, input.externalId))
      .limit(1)

    if (conflict.length > 0) return 'conflict'

    await transaction.insert(bindings).values({
      id: input.id,
      owner_id: input.ownerId,
      external_id: input.externalId,
    })
    return 'bound'
  })
}
```

## Dependency injection

Repivory is currently based on shared `db` access to the nonstate data module, which is imported through regular ES Modeule; do not dynamically interpret Repivory by container in the business code.

Service continues to rely on the `services/README.md` closed factory model for its management. If future needs to replace databases or independent life-cycle management for Repository, repository plants and services transfer mechanisms should be designed as a whole, rather than simply adding ad hoc containers for individual functions.

## Patterns to avoid

```ts
// Avoid: handle HTTP responses in Repository.
return reply.code(404).send({ error: 'User not found' })

// Avoid: Arrange external side effects in Repository.
await sendMessage(...)
await db.update(users).set(...)

// Avoid: close user input directly into SQL.
await db.execute(sql.raw(`SELECT * FROM users WHERE id = '${userId}'`))

// Avoid: mix sharing db in a matter, the latter writing will not add to the current matter.
await db.transaction(async transaction => {
  await transaction.update(users).set(...)
  await updateOtherEntityWithSharedDb(...)
})
```

## Add Repository Checklist

- The document is located in `db/repositories/<entity>Repository.ts`, giving priority to the operational entity for individual tables.
- Multiple Query has identified the main returning entity; Multiple Tables Repository and Service when Undefined.
- Function name accurately expresses the `find/get/list/has/insert/update/delete/upsert/batch` syntax.
- Type, function and key query logic need comment.
- Query fields, soft deletion conditions, sorting and page break rules are clear.
- Empty arrays, non-results and simultaneous clashes have the semantic of determining return.
- Use Input type, database field map when writing more arguments.
- Only `transaction` is used within the service and no external side effects are performed.
- Adds a new export to `db/repository.ts`, and the caller imports from the Unified Entry.
- Schema changes are synchronized to `packages/server/sql/01_schema.sql`.
