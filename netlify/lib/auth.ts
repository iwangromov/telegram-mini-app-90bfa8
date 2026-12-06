import crypto from 'node:crypto'

export interface TelegramUserInfo {
  id: string
  firstName?: string
  lastName?: string
  username?: string
}

export interface AuthResult {
  authorized: boolean
  configured: boolean
  demoMode: boolean
  strictHmac: boolean
  missingEnv: string[]
  user: TelegramUserInfo | null
  reason?: string
}

const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60
const INIT_DATA_MAX_FUTURE_SKEW_SECONDS = 60

export function getMissingEnvVars(): string[] {
  const missing: string[] = []
  if (!process.env.ALLOWED_TELEGRAM_IDS?.trim()) {
    missing.push('ALLOWED_TELEGRAM_IDS')
  }
  if (!process.env.GOOGLE_CALENDAR_ID?.trim()) {
    missing.push('GOOGLE_CALENDAR_ID')
  }
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()) {
    missing.push('GOOGLE_SERVICE_ACCOUNT_JSON')
  }
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) {
    missing.push('TELEGRAM_BOT_TOKEN')
  }
  return missing
}

function parseAllowedIds(): Set<string> {
  const raw = process.env.ALLOWED_TELEGRAM_IDS?.trim()
  if (!raw) return new Set()
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter((item) => /^\d+$/.test(item)),
  )
}

function parseUserFromInitData(initData: string): TelegramUserInfo | null {
  try {
    const params = new URLSearchParams(initData)
    const userRaw = params.get('user')
    if (!userRaw) return null
    const parsed = JSON.parse(userRaw) as {
      id?: number | string
      first_name?: string
      last_name?: string
      username?: string
    }
    if (!parsed?.id) return null
    return {
      id: String(parsed.id),
      firstName: parsed.first_name,
      lastName: parsed.last_name,
      username: parsed.username,
    }
  } catch {
    return null
  }
}

function verifyTelegramInitDataHmac(
  initData: string,
  botToken: string,
): { valid: boolean; user: TelegramUserInfo | null; reason?: string } {
  if (!initData) {
    return { valid: false, user: null, reason: 'MISSING_INIT_DATA' }
  }

  const params = new URLSearchParams(initData)
  const hash = params.get('hash')
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    return { valid: false, user: null, reason: 'INVALID_HASH' }
  }

  const authDateRaw = params.get('auth_date') || ''
  if (!/^\d+$/.test(authDateRaw)) {
    return { valid: false, user: null, reason: 'MISSING_AUTH_DATE' }
  }

  const authDate = Number(authDateRaw)
  const nowSeconds = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(authDate) || authDate <= 0) {
    return { valid: false, user: null, reason: 'INVALID_AUTH_DATE' }
  }
  if (authDate > nowSeconds + INIT_DATA_MAX_FUTURE_SKEW_SECONDS) {
    return { valid: false, user: null, reason: 'AUTH_DATE_IN_FUTURE' }
  }
  if (nowSeconds - authDate > INIT_DATA_MAX_AGE_SECONDS) {
    return { valid: false, user: null, reason: 'EXPIRED_INIT_DATA' }
  }

  const entries: string[] = []
  for (const [key, value] of params.entries()) {
    if (key !== 'hash') {
      entries.push(`${key}=${value}`)
    }
  }
  entries.sort()
  const dataCheckString = entries.join('\n')

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(botToken)
    .digest()
  const expectedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex')

  const hashBuf = Buffer.from(hash.toLowerCase(), 'hex')
  const expectedBuf = Buffer.from(expectedHash.toLowerCase(), 'hex')
  if (
    hashBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(hashBuf, expectedBuf)
  ) {
    return { valid: false, user: null, reason: 'INVALID_SIGNATURE' }
  }

  const user = parseUserFromInitData(initData)
  if (!user) {
    return { valid: false, user: null, reason: 'MISSING_USER' }
  }

  return { valid: true, user }
}

export function authenticateRequest(req: Request): AuthResult {
  const allowedIds = parseAllowedIds()
  const missingEnv = getMissingEnvVars()
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || ''
  const strictHmac = Boolean(botToken)

  const initData = req.headers.get('x-telegram-init-data')?.trim() || ''
  const headerUserId = req.headers.get('x-telegram-user-id')?.trim() || ''
  const headerUserName = req.headers.get('x-telegram-user-name')?.trim() || ''

  // This information is unverified and is used only on the denied screen.
  let user = parseUserFromInitData(initData)
  if (!user && /^\d+$/.test(headerUserId)) {
    let decodedName: string | undefined
    if (headerUserName) {
      try {
        decodedName = decodeURIComponent(headerUserName)
      } catch {
        decodedName = headerUserName
      }
    }
    user = { id: headerUserId, firstName: decodedName }
  }

  // Demo mode never grants access to the real Google Calendar endpoints.
  if (allowedIds.size === 0) {
    const hasCalendarConfig = Boolean(
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() &&
        process.env.GOOGLE_CALENDAR_ID?.trim(),
    )
    return {
      authorized: false,
      configured: false,
      demoMode: !hasCalendarConfig,
      strictHmac,
      missingEnv,
      user,
      reason: 'NOT_CONFIGURED',
    }
  }

  // A whitelist entry is not proof of identity. Real mode always requires HMAC.
  if (!botToken) {
    return {
      authorized: false,
      configured: false,
      demoMode: false,
      strictHmac: false,
      missingEnv,
      user,
      reason: 'TELEGRAM_BOT_TOKEN_REQUIRED',
    }
  }

  const verified = verifyTelegramInitDataHmac(initData, botToken)
  if (!verified.valid) {
    return {
      authorized: false,
      configured: true,
      demoMode: false,
      strictHmac: true,
      missingEnv,
      user,
      reason: verified.reason,
    }
  }

  user = verified.user
  if (!user || !allowedIds.has(user.id)) {
    return {
      authorized: false,
      configured: true,
      demoMode: false,
      strictHmac: true,
      missingEnv,
      user,
      reason: user ? 'NOT_IN_WHITELIST' : 'NO_TELEGRAM_USER',
    }
  }

  return {
    authorized: true,
    configured: true,
    demoMode: false,
    strictHmac: true,
    missingEnv,
    user,
  }
}

export function formatAdminDisplayName(user: TelegramUserInfo | null): string {
  if (!user) return 'Администратор'
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim()
  if (fullName && user.username) return `${fullName} (@${user.username})`
  if (fullName) return fullName
  if (user.username) return `@${user.username}`
  return `ID ${user.id}`
}
