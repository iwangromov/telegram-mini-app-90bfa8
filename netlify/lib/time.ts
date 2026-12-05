export const WORK_START_HOUR = 11
export const WORK_END_HOUR = 17
export const SLOT_DURATION_MINUTES = 90
export const SLOT_STEP_MINUTES = 30
export const DEFAULT_TIMEZONE = 'Europe/Moscow'

export function getSlotStarts(): string[] {
  const starts: string[] = []
  const startTotalMins = WORK_START_HOUR * 60
  const endTotalMins = WORK_END_HOUR * 60
  for (let m = startTotalMins; m + SLOT_DURATION_MINUTES <= endTotalMins; m += SLOT_STEP_MINUTES) {
    const h = Math.floor(m / 60)
    const min = m % 60
    starts.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`)
  }
  return starts
}

export function getTimeZone(): string {
  const raw = process.env.CALENDAR_TIMEZONE?.trim()
  if (!raw) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw })
    return raw
  } catch {
    return DEFAULT_TIMEZONE
  }
}

export function isValidDateStr(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
  const [y, m, d] = dateStr.split('-').map(Number)
  const check = new Date(Date.UTC(y, m - 1, d))
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  )
}

export function isSlotStartTime(value: string): boolean {
  if (!value || typeof value !== 'string') return false
  const starts = getSlotStarts()
  return starts.includes(value)
}

export function getDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function isWeekday(dateStr: string): boolean {
  const dow = getDayOfWeek(dateStr)
  return dow >= 1 && dow <= 5
}

export function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function getTodayInTimeZone(timeZone: string): string {
  const parts = getZonedParts(Date.now(), timeZone)
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

export function listWeekdaysInRange(
  startDate: string,
  endDate: string,
  maxDays = 100,
): string[] {
  const result: string[] = []
  let current = startDate
  let guard = 0
  while (current <= endDate && guard < maxDays) {
    if (isWeekday(current)) {
      result.push(current)
    }
    current = addDays(current, 1)
    guard += 1
  }
  return result
}

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function getZonedParts(utcMs: number, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(new Date(utcMs))
  const map: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value)
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  }
}

export function zonedDateTimeToUtcMs(
  dateStr: string,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const [year, month, day] = dateStr.split('-').map(Number)
  const targetWallUtc = Date.UTC(year, month - 1, day, hour, minute, 0)
  let guess = targetWallUtc

  for (let i = 0; i < 3; i += 1) {
    const p = getZonedParts(guess, timeZone)
    const actualWallUtc = Date.UTC(
      p.year,
      p.month - 1,
      p.day,
      p.hour,
      p.minute,
      p.second,
    )
    const diff = targetWallUtc - actualWallUtc
    if (diff === 0) break
    guess += diff
  }

  return guess
}

export function formatRfc3339InTimeZone(
  utcMs: number,
  timeZone: string,
): string {
  const p = getZonedParts(utcMs, timeZone)
  const wallAsUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  )
  const offsetMinutes = Math.round((wallAsUtc - utcMs) / 60_000)
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absOffset = Math.abs(offsetMinutes)
  const offsetH = String(Math.floor(absOffset / 60)).padStart(2, '0')
  const offsetM = String(absOffset % 60).padStart(2, '0')

  const yyyy = String(p.year).padStart(4, '0')
  const mm = String(p.month).padStart(2, '0')
  const dd = String(p.day).padStart(2, '0')
  const hh = String(p.hour).padStart(2, '0')
  const min = String(p.minute).padStart(2, '0')
  const ss = String(p.second).padStart(2, '0')

  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}${sign}${offsetH}:${offsetM}`
}

export function formatTimeLabel(utcMs: number, timeZone: string): string {
  const p = getZonedParts(utcMs, timeZone)
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
}

export function parseSlotStart(slotStart: string): {
  hour: number
  minute: number
} {
  const [hour, minute] = slotStart.split(':').map(Number)
  return { hour, minute }
}

export function computeSlotBounds(
  dateStr: string,
  slotStart: string,
  timeZone: string,
): { startMs: number; endMs: number; endTimeLabel: string } {
  const { hour, minute } = parseSlotStart(slotStart)
  const startMs = zonedDateTimeToUtcMs(dateStr, hour, minute, timeZone)
  const endMs = startMs + SLOT_DURATION_MINUTES * 60_000
  const endTimeLabel = formatTimeLabel(endMs, timeZone)
  return { startMs, endMs, endTimeLabel }
}
