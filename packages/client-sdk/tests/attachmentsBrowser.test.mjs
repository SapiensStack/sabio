import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AttachmentLoadError,
  downloadSabioAttachment,
  downloadSabioImage,
} from '../dist/attachments/browser.js'

const attachmentUrl = 'https://channel.example.com/uploads/attachments/session/report.pdf'

test('browser attachment download reads bytes over HTTP', async () => {
  const fetchFactory = async (url, init) => {
    assert.equal(url, attachmentUrl)
    assert.equal(init.method, 'GET')
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: {
        'content-disposition': "attachment; filename*=UTF-8''report%20final.pdf",
        'content-type': 'application/pdf',
      },
    })
  }

  const result = await downloadSabioAttachment(attachmentUrl, '', { fetchFactory })

  assert.equal(result.fileName, 'report final.pdf')
  assert.equal(result.mimeType, 'application/pdf')
  assert.deepEqual(result.content, new Uint8Array([1, 2, 3]))
})

test('browser image download validates response MIME', async () => {
  const fetchFactory = async () => new Response(new Uint8Array([1]), {
    headers: { 'content-type': 'text/html' },
  })

  await assert.rejects(
    downloadSabioImage(
      'https://channel.example.com/uploads/attachments/session/image.png',
      { fetchFactory },
    ),
    error => error instanceof AttachmentLoadError && error.unsupportedType === true,
  )
})
