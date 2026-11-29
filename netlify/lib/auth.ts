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

export function getMissingEnvVars(): string[] {
  const missing: string[] = []
  if (!Netlify.env.get('ALLOWED_TELEGRAM_IDS')?.trim()) {
    missing.push('ALLOWED_TELEGRAM_IDS')
  }
  if (!Netlify.env.get('GOOGLE_CALENDAR_ID')?.trim()) {
    missing.push('GOOGLE_CALENDAR_ID')
  }
  if (!Netlify.env.get('GOOGLE_SERVICE_ACCOUNT_JSON')?.trim()) {
    missing.push('GOOGLE_SERVICE_ACCOUNT_JSON')
  }
  return missing
}

function parseAllowedIds(): Set<string> {
  const raw = Netlify.env.get('ALLOWED_TELEGRAM_IDS')?.trim()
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

  const authDate = Number(params.get('auth_date') || 0)
  if (authDate > 0) {
    const ageSeconds = Math.floor(Date.now() / 1000) - authDate
    if (ageSeconds > INIT_DATA_MAX_AGE_SECONDS) {
      return { valid: false, user: null, reason: 'EXPIRED_INIT_DATA' }
    }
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
  const botToken = Netlify.env.get('TELEGRAM_BOT_TOKEN')?.trim() || ''
  const strictHmac = Boolean(botToken)

  const initData = req.headers.get('x-telegram-init-data')?.trim() || ''
  const headerUserId = req.headers.get('x-telegram-user-id')?.trim() || ''
  const headerUserName = req.headers.get('x-telegram-user-name')?.trim() || ''

  // Extract Telegram user info
  let user: TelegramUserInfo | null = null
  let hmacFailedReason: string | undefined

  if (strictHmac) {
    const verified = verifyTelegramInitDataHmac(initData, botToken)
    if (verified.valid) {
      user = verified.user
    } else {
      hmacFailedReason = verified.reason
      // For UX only (showing ID on denied screen), extract unverified ID without granting access
      user =
        parseUserFromInitData(initData) ||
        (/^\d+$/.test(headerUserId) ? { id: headerUserId } : null)
    }
  } else {
    user = parseUserFromInitData(initData)
    if (!user && /^\d+$/.test(headerUserId)) {
      let decodedName: string | undefined
      if (headerUserName) {
        try {
          decodedName = decodeURIComponent(headerUserName)
        } catch {
          decodedName = headerUserName
        }
      }
      user = {
        id: headerUserId,
        firstName: decodedName,
      }
    }
  }

  // If ALLOWED_TELEGRAM_IDS is not configured yet:
  // Never grant access to real Google Calendar endpoints; offer UI preview mode only if Google Calendar isn't configured either.
  if (allowedIds.size === 0) {
    const hasCalendarConfig = Boolean(
      Netlify.env.get('GOOGLE_SERVICE_ACCOUNT_JSON')?.trim() &&
        Netlify.env.get('GOOGLE_CALENDAR_ID')?.trim(),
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

  if (strictHmac && hmacFailedReason) {
    return {
      authorized: false,
      configured: true,
      demoMode: false,
      strictHmac,
      missingEnv,
      user,
      reason: hmacFailedReason,
    }
  }

  if (!user || !allowedIds.has(user.id)) {
    return {
      authorized: false,
      configured: true,
      demoMode: false,
      strictHmac,
      missingEnv,
      user,
      reason: user ? 'NOT_IN_WHITELIST' : 'NO_TELEGRAM_USER',
    }
  }

  return {
    authorized: true,
    configured: true,
    demoMode: false,
    strictHmac,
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
