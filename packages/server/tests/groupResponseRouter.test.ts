/** 群消息语义响应路由的确定性规则测试。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  evaluateGroupResponseScope,
  injectAgentMention,
  mentionsAnyGroupMember,
  parseGroupResponseConfidenceThreshold,
  parseGroupResponseRoutingMode,
  type GroupResponseMember,
} from '../src/services/groupResponseRouter.js'

/** 构造覆盖 person、Agent 和 system 的基础群成员。 */
function createMembers(): GroupResponseMember[] {
  return [
    { id: 'person-1', name: '用户一', kind: 'person', templateDescription: null, templatePersona: null },
    { id: 'person-2', name: '用户二', kind: 'person', templateDescription: null, templatePersona: null },
    { id: 'agent-1', name: '工程师一', kind: 'agent', templateDescription: '研发', templatePersona: null },
    { id: 'system', name: '系统', kind: 'system', templateDescription: null, templatePersona: null },
  ]
}

test('只允许多成员群中的 person 未 mention 消息进入语义判断', () => {
  const result = evaluateGroupResponseScope({
    fromId: 'person-1',
    content: '这个问题接下来应该怎么处理？',
    isAgentOnline: agentId => agentId === 'agent-1',
  }, createMembers())

  assert.equal(result.eligible, true)
  if (result.eligible) assert.deepEqual(result.candidateMembers.map(member => member.id), ['agent-1'])
})

test('双成员群、Agent 发送、已有 mention 和离线 Agent 均不进入语义判断', () => {
  const members = createMembers()
  const twoMemberResult = evaluateGroupResponseScope({
    fromId: 'person-1',
    content: '帮忙看看',
    isAgentOnline: () => true,
  }, members.slice(0, 1).concat(members.slice(2, 3)))
  const agentSenderResult = evaluateGroupResponseScope({
    fromId: 'agent-1',
    content: '任务完成',
    isAgentOnline: () => true,
  }, members)
  const mentionedResult = evaluateGroupResponseScope({
    fromId: 'person-1',
    content: '@工程师一 帮忙看看',
    isAgentOnline: () => true,
  }, members)
  const offlineResult = evaluateGroupResponseScope({
    fromId: 'person-1',
    content: '帮忙看看',
    isAgentOnline: () => false,
  }, members)

  assert.equal(twoMemberResult.eligible, false)
  assert.equal(agentSenderResult.eligible, false)
  assert.equal(mentionedResult.eligible, false)
  assert.equal(offlineResult.eligible, false)
  if (!twoMemberResult.eligible) assert.equal(twoMemberResult.reasonCode, 'NOT_MULTI_MEMBER_GROUP')
  if (!agentSenderResult.eligible) assert.equal(agentSenderResult.reasonCode, 'SENDER_NOT_PERSON')
  if (!mentionedResult.eligible) assert.equal(mentionedResult.reasonCode, 'ALREADY_MENTIONED')
  if (!offlineResult.eligible) assert.equal(offlineResult.reasonCode, 'NO_ONLINE_AGENT')
})

test('mention 检测覆盖成员 ID、成员名称和所有人', () => {
  const members = createMembers()

  assert.equal(mentionsAnyGroupMember('@agent-1 处理一下', members), true)
  assert.equal(mentionsAnyGroupMember('@工程师一 处理一下', members), true)
  assert.equal(mentionsAnyGroupMember('@所有人 请关注', members), true)
  assert.equal(mentionsAnyGroupMember('@all please check', members), true)
  assert.equal(mentionsAnyGroupMember('@unknown 请关注', members), false)
})

test('合成 mention 不重复注入，并正确解析运行参数', () => {
  assert.equal(injectAgentMention('请处理', 'agent-1'), '@agent-1 请处理')
  assert.equal(injectAgentMention('@agent-1 请处理', 'agent-1'), '@agent-1 请处理')
  assert.equal(parseGroupResponseRoutingMode(undefined), 'shadow')
  assert.equal(parseGroupResponseRoutingMode('shadow'), 'shadow')
  assert.equal(parseGroupResponseRoutingMode('invalid'), 'off')
  assert.equal(parseGroupResponseConfidenceThreshold('0.9'), 0.9)
  assert.equal(parseGroupResponseConfidenceThreshold('2'), 0.8)
})
