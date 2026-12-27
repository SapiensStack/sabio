/**
 * Drizzle 表级数据变更订阅层。
 *
 * 该适配器利用 Drizzle Cache.onMutate 捕获通过当前 db 实例执行的
 * insert/update/delete，并向上层发布涉及的数据库表名。默认不缓存查询；
 * 后续如需接入 Redis Cache，可通过 delegate 组合而无需改动订阅方。
 *
 * 注意：Drizzle 会并行执行 SQL 与 onMutate，因此事件表示“变更语句已发起”，
 * 不保证事务已经提交。该事件适合缓存失效，不适合作为业务成功事件。
 *
 * TODO(consistency): 接入缓存时不能只依赖本事件清空缓存，否则可能出现“先失效、
 * 旧查询后回写”的竞态。后续需增加 mutation 前后屏障和 revision 校验；多实例
 * 部署时还需使用共享 revision 或分布式失效通知。
 */
import { getTableName, type Table } from 'drizzle-orm'
import { Cache, type MutationOption } from 'drizzle-orm/cache/core'
import type { CacheConfig } from 'drizzle-orm/cache/core/types'

/** 可订阅的表引用，支持 Drizzle Table 对象或数据库表名。 */
export type TableReference = Table | string

/** 一次 Drizzle 数据变更涉及的表级事件。 */
export interface TableMutationEvent {
  tables: readonly string[]
  occurredAt: number
}

/** 表变更监听器；监听异常不会影响原数据库写操作。 */
export type TableMutationListener = (event: TableMutationEvent) => void | Promise<void>

interface TableMutationSubscription {
  tableNames: ReadonlySet<string>
  listener: TableMutationListener
}

/** 将 Drizzle 表对象或字符串统一转换为数据库原始表名。 */
function normalizeTableNames(tables: TableReference | readonly TableReference[]): string[] {
  const references: readonly TableReference[] = Array.isArray(tables) ? tables : [tables as TableReference]
  return [...new Set(references.map(table => typeof table === 'string' ? table : getTableName(table)))]
}

/**
 * 将 Drizzle 的缓存变更回调转换为可订阅的表级事件。
 * 可选 delegate 用于组合真正的查询缓存实现。
 */
export class TableMutationSubscriptions extends Cache {
  private readonly subscriptions = new Set<TableMutationSubscription>()

  constructor(private readonly delegate?: Cache) {
    super()
  }

  /** 没有 delegate 时仅显式查询才进入缓存流程，且实际不保存查询结果。 */
  strategy(): 'explicit' | 'all' {
    return this.delegate?.strategy() ?? 'explicit'
  }

  /** 将查询缓存读取委托给可选的底层缓存。 */
  async get(key: string, tables: string[], isTag: boolean, isAutoInvalidate?: boolean): Promise<any[] | undefined> {
    return this.delegate?.get(key, tables, isTag, isAutoInvalidate)
  }

  /** 将查询缓存写入委托给可选的底层缓存。 */
  async put(key: string, response: any, tables: string[], isTag: boolean, config?: CacheConfig): Promise<void> {
    await this.delegate?.put(key, response, tables, isTag, config)
  }

  /** 发布表级变更事件，并同步通知可选的底层缓存执行失效。 */
  async onMutate(params: MutationOption): Promise<void> {
    const tableNames = normalizeTableNames(params.tables ?? [])
    const event: TableMutationEvent = Object.freeze({
      tables: Object.freeze(tableNames),
      occurredAt: Date.now(),
    })

    const listeners = [...this.subscriptions]
      .filter(subscription => tableNames.some(tableName => subscription.tableNames.has(tableName)))
      .map(subscription => Promise.resolve().then(() => subscription.listener(event)))

    const results = await Promise.allSettled([
      ...(this.delegate ? [this.delegate.onMutate(params)] : []),
      ...listeners,
    ])

    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('[db] table mutation subscriber failed:', result.reason)
      }
    }
  }

  /** 订阅指定表的变更，返回取消订阅函数。 */
  subscribe(tables: TableReference | readonly TableReference[], listener: TableMutationListener): () => void {
    const subscription: TableMutationSubscription = {
      tableNames: new Set(normalizeTableNames(tables)),
      listener,
    }
    this.subscriptions.add(subscription)
    return () => this.subscriptions.delete(subscription)
  }
}

/** 服务端共享的表级变更订阅器。 */
export const tableMutationSubscriptions = new TableMutationSubscriptions()

/** 上层模块订阅一个或多个表的变更。 */
export function subscribeToTableMutations(
  tables: TableReference | readonly TableReference[],
  listener: TableMutationListener,
): () => void {
  return tableMutationSubscriptions.subscribe(tables, listener)
}
