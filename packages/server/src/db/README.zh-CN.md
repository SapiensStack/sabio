[English](https://github.com/SapiensStack/sabio/blob/main/packages/server/src/db/README.md) · **简体中文**

# Database 与 Repository 开发范式

`db` 目录负责数据库连接、Drizzle Schema 和数据访问封装。业务代码应优先通过 Repository 表达数据读写意图，避免在 Route、渠道适配器或其他协议层中散落重复 SQL。

## 目录职责

```text
db/
├── index.ts                  # 数据库连接、Db 类型和通用数据库能力
├── schema.ts                 # Drizzle 表结构与 Row 类型
├── repository.ts             # Repository 统一导出入口
├── repositories/             # 按实体或聚合拆分的数据访问实现
└── tableMutationSubscriptions.ts
```

- `index.ts`：初始化数据库连接并导出共享 `db` 实例，不放具体业务查询。
- `schema.ts`：声明表、索引和 `$inferSelect` 等数据库行类型，不放查询逻辑。
- `repositories/*.ts`：封装查询、写入、批处理和数据库事务。
- `repository.ts`：统一重新导出各 Repository，保留稳定的调用入口。
- `sql/01_schema.sql`：社区版全量建表脚本，与 Drizzle Schema 保持一致。

## 分层边界

推荐调用方向：

```text
Route / Adapter -> Service -> Repository -> Drizzle -> MySQL
```

Repository 负责：

- 将明确的数据访问意图转换为 Drizzle 查询。
- 处理数据库字段筛选、排序、分页、软删除条件和批量写入。
- 返回稳定、明确的数据结果。
- 在单个持久化操作需要原子性时管理数据库事务。

Repository 不负责：

- HTTP 参数校验、状态码和响应结构。
- 用户认证、业务权限和流程编排。
- 调用外部 API、发送消息或触发 WebSocket 事件。
- 隐藏跨多个业务领域的复杂业务规则。

跨 Repository、外部系统或多个业务步骤的编排应放在 Service。新增代码不要直接在 Route 中编写数据库查询；现有直接查询可以在相关功能改造时逐步下沉。

## 文件组织

Repository **优先按照单表对应的数据业务实体划分**，文件使用 `<entity>Repository.ts` 命名。通常一张业务表对应一个 Repository，该 Repository 中的查询和写入都应以这张表代表的业务实体为核心：

```text
repositories/
├── messageRepository.ts
├── userRepository.ts
└── channelBindingRepository.ts
```

例如，`messages`、`users`、`channel_bindings` 表分别对应 `messageRepository.ts`、`userRepository.ts`、`channelBindingRepository.ts`。关系表也按自身表达的数据实体划分，例如 `group_members` 对应 `groupMemberRepository.ts`。

多表 Join 查询仍按返回结果的主要业务实体归属。例如，以渠道绑定为主要结果的用户关联查询放在 `channelBindingRepository.ts`。如果无法明确唯一的主要实体，应拆成多个单表 Repository 查询并由 Service 编排，而不是创建覆盖多个领域的宽泛 Repository。

不要优先按照页面、接口、调用流程或使用场景创建 Repository，例如 `adminRepository.ts`、`onboardingFlowRepository.ts`、`dashboardRepository.ts`。只有单个数据库一致性约束确实需要多表原子写入时，才允许在主要实体的 Repository 中封装边界清晰的事务方法。

当单表 Repository 文件持续变大时，应先按该实体内部的数据访问职责整理函数；不要按单个函数拆文件，也不要仅因文件较大改变“单表业务实体优先”的划分原则。

## 标准写法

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

新增文件后，在统一入口中导出：

```ts
// db/repository.ts
export * from './repositories/userRepository.js'
```

业务调用方默认从统一入口导入：

```ts
import { findActiveUserById } from '../db/repository.js'
```

## 函数命名

函数名应表达数据操作和返回范围，不暴露 SQL 实现细节：

- `findXxx`：查询零或一条，返回 `T | undefined`。
- `getXxx`：获取明确对象或聚合结果；是否允许不存在必须由返回类型体现。
- `listXxx`：查询多条，返回数组；无结果返回空数组。
- `hasXxx`：存在性查询，返回 `boolean`。
- `insertXxx`：新增记录。
- `updateXxx`：更新已有记录。
- `deleteXxx`：物理删除记录。
- `upsertXxx`：新增或按唯一键更新。
- `batchXxx`：显式表示批量操作。

避免使用 `queryData`、`handleRecord`、`processUser` 等无法体现持久化语义的名称。

## 参数与返回值

- 简单查询参数直接列在函数签名中；字段较多的写入使用具名 `XxxInput` 接口。
- 输入接口使用 TypeScript 的 `camelCase` 命名，写入时显式映射到 Schema 字段。
- 查询只选择调用方需要的字段，除非调用方确实需要完整 Row。
- 返回数据库投影时保持 Schema 字段语义；需要领域模型转换时交给 Service。
- 单条可空查询返回 `undefined`，不要同时混用 `null` 和 `undefined`。
- 不需要返回数据库结果的写操作统一返回 `Promise<void>`。
- 调用方需要区分写入结果时，返回明确的联合类型或结果对象，而不是泄漏驱动层结果。

示例：

```ts
/** Bot 身份绑定结果。 */
export type BindBotIdentityResult =
  | 'bound'
  | 'conflict'
  | 'binding_changed'
```

## 查询约定

### 单条查询

单条查询应添加 `limit(1)`，并明确返回 `T | undefined`：

```ts
return (await db
  .select({ id: users.id })
  .from(users)
  .where(eq(users.id, userId))
  .limit(1))[0]
```

### 批量参数

使用 `inArray` 前必须处理空数组，避免生成无效 SQL 或产生不明确行为：

```ts
export async function listUsersByIds(userIds: string[]): Promise<UserSummaryRecord[]> {
  if (userIds.length === 0) return []

  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds))
}
```

### 软删除

表包含 `deleted_at` 等软删除字段时，函数名和查询条件必须保持一致：

- `findActiveXxx`、`listActiveXxx` 必须包含 `isNull(table.deleted_at)`。
- 需要包含已删除记录时，应通过明确命名或参数表达，不能无意遗漏过滤条件。

### 排序与分页

- 返回顺序具有业务含义时必须显式 `orderBy`，不能依赖数据库默认顺序。
- 列表接口应在 Repository 中执行分页，而不是加载全部数据后在内存切片。
- 分页参数应由上层完成基础合法性校验，Repository 仍需保证查询边界明确。

### 原生 SQL

优先使用 Drizzle 查询构造器。只有 Drizzle 难以表达或已确认存在性能需求时才使用 `sql`：

- 所有动态值必须通过 Drizzle 的参数化插值传入。
- 禁止拼接来自用户输入的 SQL 字符串。
- 对原生 SQL 返回值提供明确类型，并检查数据库驱动的数值转换行为。

## 写入与事务

- 由数据库保证唯一性、外键和并发约束，Repository 负责把冲突转换为调用方需要的稳定结果。
- 多条写入必须共同成功或失败时，使用 `db.transaction(...)`。
- 事务回调内的所有查询必须使用回调提供的 `transaction`，不能混用共享 `db`。
- 当前 Repository 默认直接使用共享 `db`。需要组合多个 Repository 操作到同一事务时，应把完整原子操作收敛到一个 Repository 函数中，不要在 Service 外层开启事务后调用仍使用共享 `db` 的 Repository。
- 事务中不要执行 HTTP 请求、消息发送等外部副作用，避免长事务和无法回滚的不一致。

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

## 与依赖注入的关系

Repository 当前是基于共享 `db` 实例的无状态数据访问模块，通过普通 ES Module 导入使用；不要在业务代码中通过容器动态解析 Repository。

Service 仍按 `services/README.md` 的闭包工厂范式管理业务依赖。若未来需要替换数据库实例或对 Repository 做独立生命周期管理，应整体设计 Repository 工厂和事务传递机制，不要只为单个函数增加临时注入包装。

## 禁止写法

```ts
// 禁止：在 Repository 中处理 HTTP 响应。
return reply.code(404).send({ error: 'User not found' })

// 禁止：在 Repository 中编排外部副作用。
await sendMessage(...)
await db.update(users).set(...)

// 禁止：把用户输入直接拼接进 SQL。
await db.execute(sql.raw(`SELECT * FROM users WHERE id = '${userId}'`))

// 禁止：事务中混用共享 db，后一个写入不会加入当前事务。
await db.transaction(async transaction => {
  await transaction.update(users).set(...)
  await updateOtherEntityWithSharedDb(...)
})
```

## 新增 Repository 检查清单

- 文件位于 `db/repositories/<entity>Repository.ts`，优先对应单表数据业务实体。
- 多表查询已明确主要返回实体；无法明确时由多个单表 Repository 与 Service 组合完成。
- 函数名准确表达 `find/get/list/has/insert/update/delete/upsert/batch` 语义。
- 类型、函数和关键查询逻辑有必要注释。
- 查询字段、软删除条件、排序和分页规则明确。
- 空数组、无结果和并发冲突具有确定返回语义。
- 写入参数较多时使用具名 Input 类型，数据库字段映射显式。
- 事务内只使用 `transaction`，不执行外部副作用。
- 新增导出已加入 `db/repository.ts`，调用方从统一入口导入。
- Schema 变化已同步到 `packages/server/sql/01_schema.sql`。
