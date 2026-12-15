import { google, type calendar_v3 } from 'googleapis'
import {
  buildBookingSummary,
  getParticipantContact,
  isGroupEvent,
  isGroupPhoneParticipant,
  type ParticipantContact,
} from './records.ts'
import {
  WORK_END_HOUR,
  WORK_START_HOUR,
  addDays,
  computeSlotBounds,
  formatRfc3339InTimeZone,
  formatTimeLabel,
  getSlotStarts,
  isSlotStartTime,
  isValidDateStr,
  isWeekday,
  zonedDateTimeToUtcMs,
} from './time.ts'

export type EventKind = 'individual' | 'group' | 'group-phone' | 'other'

export interface NormalizedEvent {
  id: string
  summary: string
  description: string
  startMs: number
  endMs: number
  startLabel: string
  endLabel: string
  isAllDay: boolean
  kind: EventKind
  parentEventId?: string
  participant?: ParticipantContact
  canDelete: boolean
}

export interface GroupParticipant extends ParticipantContact {
  id: string
}

export interface GroupSession extends NormalizedEvent {
  kind: 'group'
  participants: GroupParticipant[]
}

export interface SlotItem {
  startTime: string
  endTime: string
  startMs: number
  endMs: number
  status: 'free' | 'busy' | 'group' | 'past'
  events: NormalizedEvent[]
}

export interface BusyInterval {
  id: string
  summary: string
  startLabel: string
  endLabel: string
  leftPct: number
  widthPct: number
  isAllDay: boolean
  kind: EventKind
}

export interface DaySchedule {
  date: string
  totalSlots: number
  freeCount: number
  busyCount: number
  pastCount: number
  independentFreeSlots: number
  /** True when every possible booking start on this date is already in the past. */
  bookingClosed: boolean
  slots: SlotItem[]
  busyIntervals: BusyInterval[]
  groups: GroupSession[]
}

export class CalendarConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CalendarConfigError'
  }
}

export class SlotConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SlotConflictError'
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

interface ServiceAccountCredentials {
  client_email: string
  private_key: string
  [key: string]: unknown
}

function parseServiceAccountCredentials(raw: string): ServiceAccountCredentials {
  let jsonStr = raw.trim()
  if (!jsonStr.startsWith('{')) {
    try {
      jsonStr = Buffer.from(jsonStr, 'base64').toString('utf8').trim()
    } catch {
      throw new CalendarConfigError(
        'Переменная GOOGLE_SERVICE_ACCOUNT_JSON содержит некорректные данные.',
      )
    }
  }

  let parsed: ServiceAccountCredentials
  try {
    parsed = JSON.parse(jsonStr) as ServiceAccountCredentials
  } catch {
    throw new CalendarConfigError(
      'Не удалось разобрать JSON из GOOGLE_SERVICE_ACCOUNT_JSON.',
    )
  }

  if (!parsed.client_email || !parsed.private_key) {
    throw new CalendarConfigError(
      'В GOOGLE_SERVICE_ACCOUNT_JSON отсутствуют client_email или private_key.',
    )
  }

  return {
    ...parsed,
    private_key: parsed.private_key.replace(/\\n/g, '\n'),
  }
}

export function createCalendarClient(): {
  calendar: calendar_v3.Calendar
  calendarId: string
} {
  const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim()
  const serviceAccountRaw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()

  if (!calendarId || !serviceAccountRaw) {
    throw new CalendarConfigError(
      'Не заданы переменные окружения GOOGLE_CALENDAR_ID и/или GOOGLE_SERVICE_ACCOUNT_JSON.',
    )
  }

  const credentials = parseServiceAccountCredentials(serviceAccountRaw)
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/calendar'],
  })

  return {
    calendar: google.calendar({ version: 'v3', auth }),
    calendarId,
  }
}

export function normalizeGoogleEvent(
  event: calendar_v3.Schema$Event,
  timeZone: string,
): NormalizedEvent | null {
  if (!event || event.status === 'cancelled') return null
  const isParticipant = isGroupPhoneParticipant(event)
  // Other transparent events remain invisible, as before. Our linked phone
  // participants are the only exception: they are read but never block time.
  if (event.transparency === 'transparent' && !isParticipant) return null

  const start = event.start
  const end = event.end
  if (!start || !end) return null

  let startMs: number
  let endMs: number
  let isAllDay = false

  if (start.dateTime && end.dateTime) {
    startMs = Date.parse(start.dateTime)
    endMs = Date.parse(end.dateTime)
  } else if (start.date && end.date) {
    isAllDay = true
    startMs = zonedDateTimeToUtcMs(start.date, 0, 0, timeZone)
    endMs = zonedDateTimeToUtcMs(end.date, 0, 0, timeZone)
  } else {
    return null
  }

  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return null
  }

  const kind: EventKind = isParticipant
    ? 'group-phone'
    : isGroupEvent(event)
      ? 'group'
      : /^\s*Запись:\s*/.test(event.summary || '')
        ? 'individual'
        : 'other'

  return {
    id: event.id || `${startMs}-${endMs}`,
    summary: (event.summary || 'Занято').trim(),
    description: (event.description || '').trim(),
    startMs,
    endMs,
    startLabel: isAllDay ? 'Весь день' : formatTimeLabel(startMs, timeZone),
    endLabel: isAllDay ? '' : formatTimeLabel(endMs, timeZone),
    isAllDay,
    kind,
    parentEventId: isParticipant
      ? event.extendedProperties?.private?.parentEventId?.trim()
      : undefined,
    participant: isParticipant ? getParticipantContact(event) : undefined,
    canDelete: kind === 'individual' || kind === 'group-phone',
  }
}

export function getGoogleEventDate(
  event: calendar_v3.Schema$Event,
  timeZone: string,
): string | null {
  if (event.start?.date) return event.start.date
  if (!event.start?.dateTime) return null
  const timestamp = Date.parse(event.start.dateTime)
  if (Number.isNaN(timestamp)) return null
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp))
  const values: Record<string, string> = {}
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value
  }
  return `${values.year}-${values.month}-${values.day}`
}

export async function fetchEventsInRange(
  startDate: string,
  endDate: string,
  timeZone: string,
): Promise<NormalizedEvent[]> {
  const { calendar, calendarId } = createCalendarClient()

  // Pad window by 1 day on both sides to catch all-day or multi-day events spanning boundaries
  const paddedStartMs = zonedDateTimeToUtcMs(addDays(startDate, -1), 0, 0, timeZone)
  const paddedEndMs = zonedDateTimeToUtcMs(addDays(endDate, 2), 0, 0, timeZone)

  const response = await calendar.events.list({
    calendarId,
    timeMin: new Date(paddedStartMs).toISOString(),
    timeMax: new Date(paddedEndMs).toISOString(),
    singleEvents: true,
    orderBy: 'startTime',
    maxResults: 2500,
    timeZone,
  })

  const rawItems = response.data.items || []
  const normalized: NormalizedEvent[] = []
  for (const item of rawItems) {
    const ev = normalizeGoogleEvent(item, timeZone)
    if (ev) normalized.push(ev)
  }
  return normalized
}

export function buildDaySchedule(
  dateStr: string,
  events: NormalizedEvent[],
  timeZone: string,
  nowMs: number,
): DaySchedule {
  const calendarDayStartMs = zonedDateTimeToUtcMs(dateStr, 0, 0, timeZone)
  const calendarDayEndMs = zonedDateTimeToUtcMs(addDays(dateStr, 1), 0, 0, timeZone)
  const dayWorkStartMs = zonedDateTimeToUtcMs(dateStr, WORK_START_HOUR, 0, timeZone)
  const dayWorkEndMs = zonedDateTimeToUtcMs(dateStr, WORK_END_HOUR, 0, timeZone)
  const daySpanMs = dayWorkEndMs - dayWorkStartMs

  // Phone participants are linked records, not additional busy appointments.
  const blockingEvents = events.filter((ev) => ev.kind !== 'group-phone')
  const groups: GroupSession[] = blockingEvents
    .filter(
      (ev) =>
        ev.kind === 'group' &&
        ev.startMs < calendarDayEndMs &&
        ev.endMs > calendarDayStartMs,
    )
    .map((group) => ({
      ...group,
      kind: 'group',
      participants: events
        .filter(
          (ev) => ev.kind === 'group-phone' && ev.parentEventId === group.id,
        )
        .map((ev) => ({
          id: ev.id,
          fullName: ev.participant?.fullName || ev.summary,
          phone: ev.participant?.phone || '',
          notes: ev.participant?.notes || '',
        })),
    }))

  const slotStarts = getSlotStarts()
  const slots: SlotItem[] = slotStarts.map((startTime) => {
    const { startMs, endMs, endTimeLabel } = computeSlotBounds(
      dateStr,
      startTime,
      timeZone,
    )
    const overlapping = blockingEvents.filter(
      (ev) => ev.startMs < endMs && ev.endMs > startMs,
    )
    const hasGroup = overlapping.some((ev) => ev.kind === 'group')

    let status: SlotItem['status']
    if (hasGroup) status = 'group'
    else if (overlapping.length > 0) status = 'busy'
    else if (startMs < nowMs) status = 'past'
    else status = 'free'

    return {
      startTime,
      endTime: endTimeLabel,
      startMs,
      endMs,
      status,
      events: overlapping,
    }
  })

  const busyIntervals: BusyInterval[] = blockingEvents
    .filter((ev) => ev.startMs < dayWorkEndMs && ev.endMs > dayWorkStartMs)
    .map((ev) => {
      const clippedStart = Math.max(ev.startMs, dayWorkStartMs)
      const clippedEnd = Math.min(ev.endMs, dayWorkEndMs)
      const leftPct = Math.max(
        0,
        Math.min(100, ((clippedStart - dayWorkStartMs) / daySpanMs) * 100),
      )
      const widthPct = Math.max(
        1.5,
        Math.min(100 - leftPct, ((clippedEnd - clippedStart) / daySpanMs) * 100),
      )
      return {
        id: ev.id,
        summary: ev.summary,
        startLabel: ev.startLabel,
        endLabel: ev.endLabel,
        leftPct: Number(leftPct.toFixed(2)),
        widthPct: Number(widthPct.toFixed(2)),
        isAllDay: ev.isAllDay,
        kind: ev.kind,
      }
    })

  let freeCount = 0
  let busyCount = 0
  let pastCount = 0
  for (const slot of slots) {
    if (slot.status === 'free') freeCount += 1
    else if (slot.status === 'busy' || slot.status === 'group') busyCount += 1
    else pastCount += 1
  }

  let independentFreeSlots = 0
  let lastFreeEndMs = dayWorkStartMs
  for (const slot of slots) {
    if (slot.status === 'free') {
      if (slot.startMs >= lastFreeEndMs) {
        independentFreeSlots += 1
        lastFreeEndMs = slot.endMs
      }
    } else {
      lastFreeEndMs = dayWorkStartMs
    }
  }

  return {
    date: dateStr,
    totalSlots: slots.length,
    freeCount,
    busyCount,
    pastCount,
    independentFreeSlots,
    bookingClosed: slots.every((slot) => slot.startMs < nowMs),
    slots,
    busyIntervals,
    groups,
  }
}

export async function fetchDaySchedule(
  dateStr: string,
  timeZone: string,
): Promise<DaySchedule> {
  const events = await fetchEventsInRange(dateStr, dateStr, timeZone)
  return buildDaySchedule(dateStr, events, timeZone, Date.now())
}
export interface BookingInput {
  date: string
  startTime: string
  fullName: string
  phone?: string
  notes?: string
  adminLabel: string
  timeZone: string
}

export interface CreatedBooking {
  id: string
  summary: string
  description: string
  date: string
  startTime: string
  endTime: string
  htmlLink?: string
}

export async function createBookingWithOverlapCheck(
  input: BookingInput,
): Promise<CreatedBooking> {
  const date = (input.date || '').trim()
  const startTime = (input.startTime || '').trim()
  const fullName = (input.fullName || '').trim()
  const phone = (input.phone || '').trim()
  const notes = (input.notes || '').trim()

  if (!isValidDateStr(date)) {
    throw new ValidationError('Указана некорректная дата записи.')
  }
  if (!isWeekday(date)) {
    throw new ValidationError('Запись доступна только в будние дни (Пн–Пт).')
  }
  if (!isSlotStartTime(startTime)) {
    throw new ValidationError(
      'Допустимое время начала слота с 11:00 до 15:30 с шагом 30 минут.',
    )
  }
  if (fullName.length < 2 || fullName.length > 120) {
    throw new ValidationError('Введите ФИО клиента (от 2 до 120 символов).')
  }
  if (phone.length > 40) {
    throw new ValidationError('Слишком длинный номер телефона.')
  }
  if (notes.length > 1000) {
    throw new ValidationError('Примечание не должно превышать 1000 символов.')
  }

  const { startMs, endMs, endTimeLabel } = computeSlotBounds(
    date,
    startTime,
    input.timeZone,
  )

  if (startMs < Date.now() - 60_000) {
    throw new ValidationError('Нельзя создать запись на прошедшее время.')
  }

  // Re-check Google Calendar right before creating to prevent double bookings
  const existingEvents = await fetchEventsInRange(date, date, input.timeZone)
  const conflict = existingEvents.find(
    (ev) =>
      ev.kind !== 'group-phone' && ev.startMs < endMs && ev.endMs > startMs,
  )
  if (conflict) {
    throw new SlotConflictError(
      'Выбранный слот уже занят другим администратором или событием в календаре.',
    )
  }

  const { calendar, calendarId } = createCalendarClient()

  const summary = buildBookingSummary(fullName, phone)

  const descriptionLines: string[] = []
  if (notes) {
    descriptionLines.push(notes)
  }
  if (phone) {
    descriptionLines.push(`Телефон: ${phone}`)
  }
  descriptionLines.push(`Записал: ${input.adminLabel}`)
  const description = descriptionLines.join('\n')

  const startDateTime = formatRfc3339InTimeZone(startMs, input.timeZone)
  const endDateTime = formatRfc3339InTimeZone(endMs, input.timeZone)

  const inserted = await calendar.events.insert({
    calendarId,
    requestBody: {
      summary,
      description,
      start: {
        dateTime: startDateTime,
        timeZone: input.timeZone,
      },
      end: {
        dateTime: endDateTime,
        timeZone: input.timeZone,
      },
    },
  })

  return {
    id: inserted.data.id || `${startMs}`,
    summary,
    description,
    date,
    startTime,
    endTime: endTimeLabel,
    htmlLink: inserted.data.htmlLink || undefined,
  }
}
