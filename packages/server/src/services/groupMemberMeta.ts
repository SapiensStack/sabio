import { createHash } from 'node:crypto'
import { appendSabioMeta, parseSabioMeta } from '@sanguinius/sabio-client-sdk'

export interface GroupMemberIdentity {
  id: string
  kind: string
}

/** 与 Agent 使用同一编码、排序和 SHA-256 算法；成员顺序不影响版本，身份或类型变化才影响版本。 */
export function getGroupMemberVersion(members: GroupMemberIdentity[]): string {
  const identities = members.map(member => [
    Buffer.from(member.id, 'utf8').toString('hex'),
    Buffer.from(member.kind, 'utf8').toString('hex'),
  ]).sort()
  return createHash('sha256').update(JSON.stringify(identities)).digest('hex')
}

/** 仅移除 group-members Meta；从末尾向前删除，保持解析得到的字符位置有效。 */
export function stripGroupMemberMeta(content: string): string {
  let stripped = content
  for (const meta of parseSabioMeta(content).filter(meta => meta.namespace === 'group-members').reverse()) {
    stripped = stripped.slice(0, meta.start) + stripped.slice(meta.end)
  }
  return stripped.trimEnd()
}

/** 附加唯一的服务端成员版本；非空非法版本直接报错，不能伪装成无版本消息。 */
export function appendGroupMemberMeta(content: string, groupId: string, memberVersion: string): string {
  if (!/^[0-9a-f]{64}$/.test(memberVersion)) throw new Error(`Invalid group member version: ${groupId}`)
  return appendSabioMeta(stripGroupMemberMeta(content), {
    namespace: 'group-members',
    fields: { groupId, memberVersion },
  })
}
