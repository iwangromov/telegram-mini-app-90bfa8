import type { Config } from '@netlify/functions'
import { authenticateRequest } from '../lib/auth.ts'
import {
  CalendarConfigError,
  createCalendarClient,
  fetchDaySchedule,
} from '../lib/calendar.ts'
import {
  getDeletionPolicy,
  getParticipantContact,
  parseDeleteRecordPayload,
} from '../lib/records.ts'
import { getTimeZone, isValidDateStr } from '../lib/time.ts'

const JSON_HEADERS = { 'Cache-Control': 'no-store' }

function errorResponse(error: string, message: string, status: number): Response {
  return Response.json({ error, message }, { status, headers: JSON_HEADERS })
}

function upstreamStatus(error: unknown): number {
  const value = error as { code?: unknown; status?: unknown }
  return Number(value.code || value.status || 0)
}

export function createDeleteRecordHandler(
  clientFactory: typeof createCalendarClient = createCalendarClient,
  refreshDay: typeof fetchDaySchedule = fetchDaySchedule,
) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'DELETE') {
      return errorResponse('METHOD_NOT_ALLOWED', 'Метод не поддерживается.', 405)
    }
    const auth = authenticateRequest(req)
    if (!auth.authorized) {
      return errorResponse(
        auth.configured ? 'ACCESS_DENIED' : 'NOT_CONFIGURED',
        auth.configured ? 'Доступ ограничен' : 'Сервер не настроен.',
        auth.configured ? 403 : 503,
      )
    }

    let rawBody: string
    try {
      rawBody = await req.text()
    } catch {
      return errorResponse('INVALID_BODY', 'Не удалось прочитать запрос.', 400)
    }
    if (rawBody.length > 10_000) {
      return errorResponse('PAYLOAD_TOO_LARGE', 'Размер запроса превышает 10 КБ.', 413)
    }

    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      return errorResponse('INVALID_JSON', 'Некорректный JSON в теле запроса.', 400)
    }
    const parsed = parseDeleteRecordPayload(body)
    if (!parsed.ok) return errorResponse('VALIDATION_ERROR', parsed.message, 400)
    if (!isValidDateStr(parsed.value.date)) {
      return errorResponse('VALIDATION_ERROR', 'Указана некорректная дата записи.', 400)
    }

    const timeZone = getTimeZone()
    try {
      const { calendar, calendarId } = clientFactory()
      let alreadyDeleted = false
      let existing = null

      try {
        const response = await calendar.events.get({
          calendarId,
          eventId: parsed.value.eventId,
        })
        existing = response.data
      } catch (error) {
        if ([404, 410].includes(upstreamStatus(error))) alreadyDeleted = true
        else throw error
      }

      if (existing) {
        const policy = getDeletionPolicy(existing)
        if (!policy.allowed) {
          return errorResponse(
            'DELETE_NOT_ALLOWED',
            'Основную «Сборную» и произвольные события календаря удалять через мини-апп нельзя.',
            403,
          )
        }
        try {
          await calendar.events.delete({
            calendarId,
            eventId: parsed.value.eventId,
          })
        } catch (error) {
          if ([404, 410].includes(upstreamStatus(error))) alreadyDeleted = true
          else throw error
        }
      }

      let day = null
      let scheduleRefreshed = true
      try {
        day = await refreshDay(parsed.value.date, timeZone)
      } catch (refreshError) {
        scheduleRefreshed = false
        console.error('[records] refresh after delete failed:', refreshError)
      }

      return Response.json(
        {
          ok: true,
          alreadyDeleted,
          eventId: parsed.value.eventId,
          recordType: existing ? getDeletionPolicy(existing).kind : null,
          participant: existing && getDeletionPolicy(existing).kind === 'group-phone'
            ? getParticipantContact(existing)
            : null,
          day,
          scheduleRefreshed,
        },
        { status: 200, headers: JSON_HEADERS },
      )
    } catch (error) {
      if (error instanceof CalendarConfigError) {
        return errorResponse('CALENDAR_CONFIG_ERROR', error.message, 503)
      }
      console.error('[records] Google Calendar API error:', error)
      return errorResponse(
        'CALENDAR_API_ERROR',
        'Не удалось удалить запись в Google Календаре.',
        502,
      )
    }
  }
}

export default createDeleteRecordHandler()

export const config: Config = {
  path: '/api/records',
}
