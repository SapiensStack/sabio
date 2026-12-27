import { getServiceContainer } from '../../../di/serviceContainer.js'
import type { IdentityMapper } from '../../core/identityMapper.js'
import { registerFeishuMember } from './feishuExternalIdentity.js'

export class FeishuGroupMemberSync {
  private readonly joinsInFlight = new Map<string, Promise<void>>()

  constructor(private readonly mapper: Pick<IdentityMapper, 'batchExternalToPersonId'>) {}

  async syncMembers(chatId: string, groupId: string, unionIds: string[], tenants?: ReadonlyMap<string, string | undefined>): Promise<void> {
    const pendingJoins = new Set<Promise<void>>()
    const claimedUnionIds: string[] = []
    const claimedKeys: string[] = []
    for (const unionId of new Set(unionIds)) {
      const key = JSON.stringify([chatId, unionId])
      const pending = this.joinsInFlight.get(key)
      if (pending) {
        pendingJoins.add(pending)
      } else {
        claimedUnionIds.push(unionId)
        claimedKeys.push(key)
      }
    }
    if (claimedUnionIds.length > 0) {
      const join = Promise.resolve().then(() => this.syncBatch(chatId, groupId, claimedUnionIds, tenants)).catch(error => {
        console.error('[FeishuGroupMemberSync] member batch failed', { chatId, groupId, unionIds: claimedUnionIds, error })
        throw error
      }).finally(() => {
        for (const key of claimedKeys) this.joinsInFlight.delete(key)
      })
      for (const key of claimedKeys) this.joinsInFlight.set(key, join)
      pendingJoins.add(join)
    }
    await Promise.all(pendingJoins)
  }

  private async syncBatch(chatId: string, groupId: string, unionIds: string[], tenants?: ReadonlyMap<string, string | undefined>): Promise<void> {
    const userIds = await this.mapper.batchExternalToPersonId(unionIds)
    const missing = unionIds.filter(unionId => !userIds.has(unionId))
    const registrations = await Promise.allSettled(missing.map(unionId => registerFeishuMember(unionId, tenants?.get(unionId))))
    const errors: unknown[] = []
    registrations.forEach((result, index) => {
      if (result.status === 'rejected') errors.push(result.reason)
      else if (result.value) userIds.set(missing[index], result.value)
    })
    if (userIds.size > 0) {
      const group = getServiceContainer().resolve('group')
      const members = new Set((await group.getGroupMembers(groupId)).map(member => member.id))
      const addedUserIds = [...new Set(userIds.values())].filter(userId => !members.has(userId))
      if (addedUserIds.length > 0) {
        await group.addGroupMembers(groupId, addedUserIds, undefined, undefined, {
          channel: 'feishu',
          externalId: chatId,
        })
        console.info('[FeishuGroupMemberSync] members joined', { chatId, groupId, count: addedUserIds.length })
      }
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, 'Feishu member registrations failed')
  }
}
