import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import bookFn from '../netlify/functions/book.mts'

const TOKEN = 'test-bot-token'

function authHeader() {
  const params = new URLSearchParams({
    user: JSON.stringify({ id: 12345, first_name: 'Test' }),
    auth_date: String(Math.floor(Date.now() / 1000)),
  })
  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n')
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest()
  params.set('hash', crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex'))
  return params.toString()
}

async function callBook(body) {
  process.env.ALLOWED_TELEGRAM_IDS = '12345'
  process.env.TELEGRAM_BOT_TOKEN = TOKEN
  return bookFn(new Request('http://localhost/api/book', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-init-data': authHeader(),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

test('null JSON body returns 400 instead of 502', async () => {
  const response = await callBook(null)
  assert.equal(response.status, 400)
  const data = await response.json()
  assert.equal(data.error, 'VALIDATION_ERROR')
})

test('non-string fields return 400 instead of 502', async () => {
  const response = await callBook({ date: '2026-12-07', startTime: '11:00', fullName: 42 })
  assert.equal(response.status, 400)
  const data = await response.json()
  assert.equal(data.error, 'VALIDATION_ERROR')
})

test('malformed JSON returns 400', async () => {
  const response = await callBook('{')
  assert.equal(response.status, 400)
  const data = await response.json()
  assert.equal(data.error, 'INVALID_JSON')
})
