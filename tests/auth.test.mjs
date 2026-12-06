import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { authenticateRequest } from '../netlify/lib/auth.ts'

const TOKEN = 'test-bot-token'
const ENV_KEYS = [
  'ALLOWED_TELEGRAM_IDS',
  'TELEGRAM_BOT_TOKEN',
  'GOOGLE_CALENDAR_ID',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
]

function withEnv(overrides, callback) {
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  for (const key of ENV_KEYS) delete process.env[key]
  Object.assign(process.env, overrides)
  try {
    callback()
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

function signedInitData({ userId = 12345, authDate = Math.floor(Date.now() / 1000), token = TOKEN } = {}) {
  const params = new URLSearchParams()
  params.set('user', JSON.stringify({ id: userId, first_name: 'Test' }))
  if (authDate !== null) params.set('auth_date', String(authDate))
  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n')
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token).digest()
  params.set('hash', crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex'))
  return params.toString()
}

function requestWithInitData(initData) {
  return new Request('http://localhost/api/auth', {
    headers: { 'x-telegram-init-data': initData },
  })
}

test('unconfigured installation exposes demo mode only', () => {
  withEnv({}, () => {
    const result = authenticateRequest(new Request('http://localhost/api/auth'))
    assert.equal(result.authorized, false)
    assert.equal(result.demoMode, true)
  })
})

test('whitelist header never grants access without bot token', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345' }, () => {
    const result = authenticateRequest(new Request('http://localhost/api/auth', {
      headers: { 'x-telegram-user-id': '12345' },
    }))
    assert.equal(result.authorized, false)
    assert.equal(result.demoMode, false)
    assert.equal(result.reason, 'TELEGRAM_BOT_TOKEN_REQUIRED')
  })
})

test('whitelist header never bypasses HMAC when token exists', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const result = authenticateRequest(new Request('http://localhost/api/auth', {
      headers: { 'x-telegram-user-id': '12345' },
    }))
    assert.equal(result.authorized, false)
    assert.equal(result.reason, 'MISSING_INIT_DATA')
  })
})

test('correctly signed current initData grants access to whitelisted user', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const result = authenticateRequest(requestWithInitData(signedInitData()))
    assert.equal(result.authorized, true)
    assert.equal(result.user.id, '12345')
  })
})

test('valid signature does not bypass whitelist', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const result = authenticateRequest(requestWithInitData(signedInitData({ userId: 999 })))
    assert.equal(result.authorized, false)
    assert.equal(result.reason, 'NOT_IN_WHITELIST')
  })
})

test('invalid signature is rejected', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const result = authenticateRequest(requestWithInitData(signedInitData({ token: 'wrong-token' })))
    assert.equal(result.authorized, false)
    assert.equal(result.reason, 'INVALID_SIGNATURE')
  })
})

test('missing auth_date is rejected even with valid signature', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const result = authenticateRequest(requestWithInitData(signedInitData({ authDate: null })))
    assert.equal(result.authorized, false)
    assert.equal(result.reason, 'MISSING_AUTH_DATE')
  })
})

test('expired initData is rejected', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const authDate = Math.floor(Date.now() / 1000) - 24 * 60 * 60 - 1
    const result = authenticateRequest(requestWithInitData(signedInitData({ authDate })))
    assert.equal(result.authorized, false)
    assert.equal(result.reason, 'EXPIRED_INIT_DATA')
  })
})

test('auth_date far in the future is rejected', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const authDate = Math.floor(Date.now() / 1000) + 120
    const result = authenticateRequest(requestWithInitData(signedInitData({ authDate })))
    assert.equal(result.authorized, false)
    assert.equal(result.reason, 'AUTH_DATE_IN_FUTURE')
  })
})

test('small clock skew is accepted', () => {
  withEnv({ ALLOWED_TELEGRAM_IDS: '12345', TELEGRAM_BOT_TOKEN: TOKEN }, () => {
    const authDate = Math.floor(Date.now() / 1000) + 30
    const result = authenticateRequest(requestWithInitData(signedInitData({ authDate })))
    assert.equal(result.authorized, true)
  })
})
