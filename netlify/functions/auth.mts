import type { Config, Context } from '@netlify/functions'
import { authenticateRequest, formatAdminDisplayName } from '../lib/auth.ts'
import { getTimeZone, getTodayInTimeZone } from '../lib/time.ts'

export default async (req: Request, _context: Context) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return Response.json(
      { error: 'METHOD_NOT_ALLOWED', message: 'Метод не поддерживается.' },
      { status: 405, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const auth = authenticateRequest(req)
  const timeZone = getTimeZone()
  const today = getTodayInTimeZone(timeZone)

  const payload = {
    authorized: auth.authorized,
    configured: auth.configured,
    demoMode: auth.demoMode,
    strictHmac: auth.strictHmac,
    missingEnv: auth.missingEnv,
    reason: auth.reason || null,
    timeZone,
    today,
    user: auth.user
      ? {
          id: auth.user.id,
          displayName: formatAdminDisplayName(auth.user),
        }
      : null,
  }

  // Return 200 on auth status check when in unconfigured demo preview so client can inspect setup status cleanly,
  // and 403 when configured and user is not in ALLOWED_TELEGRAM_IDS.
  const status = auth.authorized || auth.demoMode ? 200 : 403
  return Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

export const config: Config = {
  path: '/api/auth',
}
