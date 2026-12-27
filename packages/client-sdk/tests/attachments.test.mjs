import assert from 'node:assert/strict'
import test from 'node:test'

import {
  extractLocalMessageAttachmentReferences,
  extractSabioFileAttachmentReferences,
  isSabioAttachmentUrl,
} from '../dist/index.js'
import {
  AttachmentLoadError,
  downloadSabioAttachment,
  downloadSabioImage,
} from '../dist/attachments/node.js'

test('extractLocalMessageAttachmentReferences parses local resources without filesystem access', () => {
  assert.deepEqual(extractLocalMessageAttachmentReferences([
    '![结果](/workspace/result.png)',
    '[报告](file:///workspace/report.pdf)',
    '![沙箱截图](sandbox:/mnt/data/screenshot.png)',
    '[沙箱报告](sandbox:/mnt/data/report.pdf)',
    '`[忽略](/workspace/ignored.txt)`',
    '![公网](https://example.com/image.png)',
    '[重复](/workspace/result.png)',
  ].join('\n')), [
    { sourceRef: '/workspace/result.png', filePath: '/workspace/result.png' },
    { sourceRef: 'file:///workspace/report.pdf', filePath: '/workspace/report.pdf' },
    { sourceRef: 'sandbox:/mnt/data/screenshot.png', filePath: '/mnt/data/screenshot.png' },
    { sourceRef: 'sandbox:/mnt/data/report.pdf', filePath: '/mnt/data/report.pdf' },
  ])
})

test('downloadSabioImage reads resolved local path', async () => {
  const requested = []
  const fetchFactory = async (url, init) => {
    requested.push({ url, init })
    return Response.json({ path: '/shared/attachments/session/image.png' })
  }
  const readFileFactory = async path => {
    assert.equal(path, '/shared/attachments/session/image.png')
    return new Uint8Array([1, 2, 3])
  }

  const result = await downloadSabioImage(
    'https://channel.example.com/uploads/attachments/session/image.png',
    'http://sabio-server:3100',
    { apiToken: 'agent-token', fetchFactory, readFileFactory },
  )

  assert.deepEqual([...result.content], [1, 2, 3])
  assert.equal(result.mimeType, 'image/png')
  const requestedUrl = new URL(requested[0].url)
  assert.equal(requestedUrl.pathname, '/api/attachments/resolve-local-path')
  assert.equal(requestedUrl.searchParams.get('url'), 'https://channel.example.com/uploads/attachments/session/image.png')
  assert.equal(requested[0].init.headers['x-api-token'], 'agent-token')
})

test('downloadSabioAttachment returns generic file metadata', async () => {
  const result = await downloadSabioAttachment(
    'https://channel.example.com/uploads/attachments/session/file.pdf',
    '需求说明.pdf',
    'http://sabio-server:3100',
    {
      apiToken: 'agent-token',
      fetchFactory: async () => Response.json({ path: '/shared/file.pdf' }),
      readFileFactory: async () => new Uint8Array([1, 2]),
    },
  )
  assert.equal(result.fileName, '需求说明.pdf')
  assert.equal(result.mimeType, 'application/pdf')
  assert.equal(result.size, 2)
})

test('extractSabioFileAttachmentReferences ignores code and deduplicates URLs', () => {
  const url = 'https://channel.example.com/uploads/attachments/s/file.pdf'
  assert.deepEqual(extractSabioFileAttachmentReferences(
    `\`[📎 ignored](${url})\`\n[📎 需求\\[一\\].pdf](${url})\n[📎 duplicate](${url})`,
  ), [{ fileName: '需求[一].pdf', url }])
})

test('extractSabioFileAttachmentReferences restores voice file name from URL', () => {
  const url = 'https://channel.example.com/uploads/attachments/session/voice%20message.opus'
  assert.deepEqual(
    extractSabioFileAttachmentReferences(`[🎤 语音 2秒](${url})`),
    [{ fileName: 'voice message.opus', url }],
  )
})

test('extractSabioFileAttachmentReferences ignores voice URL without file name', () => {
  const url = 'https://channel.example.com/uploads/attachments/'
  assert.deepEqual(extractSabioFileAttachmentReferences(`[🎤 语音 2秒](${url})`), [])
})

test('downloadSabioAttachment recognizes OPUS audio', async () => {
  const result = await downloadSabioAttachment(
    'https://channel.example.com/uploads/attachments/session/voice.opus',
    'voice.opus',
    'http://sabio-server:3100',
    {
      apiToken: 'agent-token',
      fetchFactory: async () => Response.json({ path: '/shared/voice.opus' }),
      readFileFactory: async () => new Uint8Array([1, 2]),
    },
  )
  assert.equal(result.mimeType, 'audio/opus')
})

test('isSabioAttachmentUrl rejects encoded path traversal', () => {
  assert.equal(
    isSabioAttachmentUrl(
      'https://channel.example.com/uploads/attachments/session/%2e%2e/secret.png',
    ),
    false,
  )
})

test('isSabioAttachmentUrl accepts supported upload directories', () => {
  for (const path of [
    '/uploads/attachments/session/file.pdf',
    '/uploads/avatars/user.png',
    '/uploads/skills/skill.zip',
    '/uploads/tasks/result.txt',
  ]) {
    assert.equal(isSabioAttachmentUrl(`https://channel.example.com${path}`), true)
  }
  assert.equal(isSabioAttachmentUrl('https://channel.example.com/uploads/other/file.txt'), false)
})

test('downloadSabioImage rejects oversized file', async () => {
  const fetchFactory = async () => Response.json({ path: '/shared/image.png' })
  const readFileFactory = async () => new Uint8Array(11)

  await assert.rejects(
    downloadSabioImage(
      'https://channel.example.com/uploads/attachments/session/image.png',
      'http://sabio-server:3100',
      { apiToken: 'agent-token', fetchFactory, readFileFactory, maxBytes: 10 },
    ),
    /超过 10 字节/,
  )
})

test('downloadSabioImage marks unsupported file type', async () => {
  const fetchFactory = async () => Response.json({ path: '/shared/file.html' })

  await assert.rejects(
    downloadSabioImage(
      'https://channel.example.com/uploads/attachments/session/image.png',
      'http://sabio-server:3100',
      { apiToken: 'agent-token', fetchFactory, readFileFactory: async () => new Uint8Array([1]) },
    ),
    error => error instanceof AttachmentLoadError && error.unsupportedType === true,
  )
})
