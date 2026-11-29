import type { Config, Context } from '@netlify/functions'
import { authenticateRequest } from '../lib/auth.ts'
import {
  CalendarConfigError,
  buildDaySchedule,
  fetchEventsInRange,
  type DaySchedule,
} from '../lib/calendar.ts'
import {
  getTimeZone,
  getTodayInTimeZone,
  isValidDateStr,
  listWeekdaysInRange,
} from '../lib/time.ts'

export default async (req: Request, _context: Context) => {
  if (req.method !== 'GET') {
    return Response.json(
      { error: 'METHOD_NOT_ALLOWED', message: 'Метод не поддерживается.' },
      { status: 405, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const auth = authenticateRequest(req)
  if (!auth.authorized) {
    return Response.json(
      {
        error: auth.configured ? 'ACCESS_DENIED' : 'NOT_CONFIGURED',
        message: auth.configured
          ? 'Доступ ограничен'
          : 'Сервер не настроен: добавьте переменные окружения в Netlify.',
      },
      {
        status: auth.configured ? 403 : 503,
        headers: { 'Cache-Control': 'no-store' },
      },
    )
  }

  const url = new URL(req.url)
  const start = url.searchParams.get('start')?.trim() || ''
  const end = url.searchParams.get('end')?.trim() || ''

  if (!isValidDateStr(start) || !isValidDateStr(end) || start > end) {
    return Response.json(
      {
        error: 'INVALID_RANGE',
        message: 'Укажите корректный диапазон дат start и end в формате YYYY-MM-DD.',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const weekdays = listWeekdaysInRange(start, end, 370)
  if (weekdays.length === 0) {
    return Response.json(
      {
        timeZone: getTimeZone(),
        today: getTodayInTimeZone(getTimeZone()),
        days: {},
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const timeZone = getTimeZone()
  const today = getTodayInTimeZone(timeZone)

  try {
    const events = await fetchEventsInRange(start, end, timeZone)
    const nowMs = Date.now()
    const days: Record<string, DaySchedule> = {}

    for (const dateStr of weekdays) {
      days[dateStr] = buildDaySchedule(dateStr, events, timeZone, nowMs)
    }

    return Response.json(
      {
        timeZone,
        today,
        start,
        end,
        days,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (err instanceof CalendarConfigError) {
      return Response.json(
        { error: 'CALENDAR_CONFIG_ERROR', message: err.message },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    console.error('[events] Google Calendar API error:', err)
    return Response.json(
      {
        error: 'CALENDAR_API_ERROR',
        message: 'Не удалось загрузить расписание из Google Календаря.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export const config: Config = {
  path: '/api/events',
}
