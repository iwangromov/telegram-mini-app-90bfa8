import type { Config, Context } from '@netlify/functions'
import { authenticateRequest, formatAdminDisplayName } from '../lib/auth.ts'
import {
  CalendarConfigError,
  SlotConflictError,
  ValidationError,
  buildDaySchedule,
  createBookingWithOverlapCheck,
  fetchEventsInRange,
} from '../lib/calendar.ts'
import { getTimeZone } from '../lib/time.ts'

interface BookPayload {
  date?: string
  startTime?: string
  fullName?: string
  phone?: string
  notes?: string
}

export default async (req: Request, _context: Context) => {
  if (req.method !== 'POST') {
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

  let body: BookPayload
  try {
    body = (await req.json()) as BookPayload
  } catch {
    return Response.json(
      { error: 'INVALID_JSON', message: 'Некорректный формат запроса.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const timeZone = getTimeZone()

  try {
    const booking = await createBookingWithOverlapCheck({
      date: body.date || '',
      startTime: body.startTime || '',
      fullName: body.fullName || '',
      phone: body.phone || '',
      notes: body.notes || '',
      adminLabel: formatAdminDisplayName(auth.user),
      timeZone,
    })

    // Return refreshed schedule for the day so UI updates immediately
    const events = await fetchEventsInRange(booking.date, booking.date, timeZone)
    const daySchedule = buildDaySchedule(
      booking.date,
      events,
      timeZone,
      Date.now(),
    )

    return Response.json(
      {
        booking,
        day: daySchedule,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (err instanceof ValidationError) {
      return Response.json(
        { error: 'VALIDATION_ERROR', message: err.message },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    if (err instanceof SlotConflictError) {
      // Also return latest schedule for that day if valid date
      let refreshedDay = null
      if (body.date) {
        try {
          const events = await fetchEventsInRange(body.date, body.date, timeZone)
          refreshedDay = buildDaySchedule(
            body.date,
            events,
            timeZone,
            Date.now(),
          )
        } catch {
          // Ignore secondary refresh error
        }
      }
      return Response.json(
        {
          error: 'SLOT_TAKEN',
          message: err.message,
          day: refreshedDay,
        },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    if (err instanceof CalendarConfigError) {
      return Response.json(
        { error: 'CALENDAR_CONFIG_ERROR', message: err.message },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      )
    }

    console.error('[book] Google Calendar API error:', err)
    return Response.json(
      {
        error: 'CALENDAR_API_ERROR',
        message: 'Ошибка при создании записи в Google Календаре.',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export const config: Config = {
  path: '/api/book',
}
