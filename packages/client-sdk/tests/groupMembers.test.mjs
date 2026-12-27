import assert from 'node:assert/strict'
import test from 'node:test'

import { TeamchatClient } from '../dist/index.js'

test('getGroupMembers reads members from response object', async () => {
  const fetchFactory = async (url, init) => {
    assert.equal(url, 'http://sabio-server:3100/api/groups/feedback-group/members')
    assert.equal(init.method, 'GET')
    return Response.json({
      created_by: 'person-1',
      members: [
        {
          id: 'person-1',
          name: '用户',
          kind: 'person',
          avatar: null,
          depts: [],
          canChat: true,
        },
        {
          id: 'agent-1',
          name: 'Agent',
          kind: 'agent',
          avatar: null,
          depts: [],
          canChat: true,
        },
      ],
    })
  }
  const client = new TeamchatClient({
    serverUrl: 'http://sabio-server:3100',
    fetchFactory,
  })

  const members = await client.getGroupMembers('feedback-group')

  assert.deepEqual(
    members.map(member => [member.id, member.kind]),
    [
      ['person-1', 'person'],
      ['agent-1', 'agent'],
    ],
  )
})
