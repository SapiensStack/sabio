/**
 * GroupManager
 *
 * 群组相关写操作的封装：
 * - createGroup：创建群组
 * - dismissGroup：解散群组
 *
 * 挂载在 TeamchatClient.groups 下，与 SessionManager（数据层）职责分离。
 */

import type { HttpClient } from './http.js'
import type { CreateGroupOptions, CreatedGroup } from './types.js'

export class GroupManager {
  private http: HttpClient

  constructor(http: HttpClient) {
    this.http = http
  }

  /**
   * 创建群组
   * @param opts 群名 + 初始成员 ID 列表（创建者自动入群，无需显式传入）
   * @returns 创建的群组信息（含 id）
   */
  createGroup(opts: CreateGroupOptions): Promise<CreatedGroup> {
    return this.http.post<CreatedGroup>('/api/groups', opts)
  }

  /**
   * 解散群组（软删除，仅创建者可调用）
   * @param groupId 群组 id
   */
  async dismissGroup(groupId: string): Promise<void> {
    await this.http.delete(`/api/groups/${encodeURIComponent(groupId)}`)
  }
}