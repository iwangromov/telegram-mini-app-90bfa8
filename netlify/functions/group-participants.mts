import type { Config } from '@netlify/functions'
import { authenticateRequest } from '../lib/auth.ts'
import {
  CalendarConfigError,
  createCalendarClient,
  fetchDaySchedule,
  getGoogleEventDate,
} from '../lib/calendar.ts'
import {
  buildGroupParticipantEvent,
  isGroupEvent,
  parseGroupParticipantPayload,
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

export function createGroupParticipantsHandler(
  clientFactory: typeof createCalendarClient = createCalendarClient,
  refreshDay: typeof fetchDaySchedule = fetchDaySchedule,
) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') {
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
    const parsed = parseGroupParticipantPayload(body)
    if (!parsed.ok) return errorResponse('VALIDATION_ERROR', parsed.message, 400)
    if (!isValidDateStr(parsed.value.date)) {
      return errorResponse('VALIDATION_ERROR', 'Указана некорректная дата группы.', 400)
    }

    const timeZone = getTimeZone()
    try {
      const { calendar, calendarId } = clientFactory()
      const parentResponse = await calendar.events.get({
        calendarId,
        eventId: parsed.value.parentEventId,
      })
      const parent = parentResponse.data
      if (!isGroupEvent(parent)) {
        return errorResponse(
          'PARENT_NOT_GROUP',
          'Участников можно добавлять только в событие «Сборная» или «Сборная группа».',
          400,
        )
      }
      if (getGoogleEventDate(parent, timeZone) !== parsed.value.date) {
        return errorResponse(
          'GROUP_DATE_MISMATCH',
          'Дата группы изменилась. Обновите расписание и попробуйте снова.',
          409,
        )
      }

      const inserted = await calendar.events.insert({
        calendarId,
        requestBody: buildGroupParticipantEvent(parent, parsed.value),
      })

      let day = null
      let scheduleRefreshed = true
      try {
        day = await refreshDay(parsed.value.date, timeZone)
      } catch (refreshError) {
        scheduleRefreshed = false
        console.error('[group-participants] refresh after insert failed:', refreshError)
      }

      return Response.json(
        {
          ok: true,
          participant: {
            id: inserted.data.id || '',
            fullName: parsed.value.fullName,
            phone: parsed.value.phone,
          },
          day,
          scheduleRefreshed,
        },
        { status: 201, headers: JSON_HEADERS },
      )
    } catch (error) {
      if (error instanceof CalendarConfigError) {
        return errorResponse('CALENDAR_CONFIG_ERROR', error.message, 503)
      }
      if (upstreamStatus(error) === 404) {
        return errorResponse(
          'GROUP_NOT_FOUND',
          'Группа уже удалена или недоступна. Обновите расписание.',
          404,
        )
      }
      console.error('[group-participants] Google Calendar API error:', error)
      return errorResponse(
        'CALENDAR_API_ERROR',
        'Не удалось добавить участника в Google Календарь.',
        502,
      )
    }
  }
}

export default createGroupParticipantsHandler()

export const config: Config = {
  path: '/api/group-participants',
}
