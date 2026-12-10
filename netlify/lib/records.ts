import type { calendar_v3 } from 'googleapis'

export const GROUP_PHONE_RECORD_TYPE = 'group-phone'
export const GROUP_TITLES = new Set(['сборная', 'сборная группа'])

export interface GroupParticipantPayload {
  parentEventId: string
  date: string
  fullName: string
  phone: string
  notes: string
}

export interface DeleteRecordPayload {
  eventId: string
  date: string
}

export interface ParticipantContact {
  fullName: string
  phone: string
  notes: string
}

export type DeletionPolicy =
  | { allowed: true; kind: 'individual' | 'group-phone'; typeLabel: string }
  | { allowed: false; kind: 'protected'; typeLabel: string }

function privateProperty(
  event: calendar_v3.Schema$Event,
  key: string,
): string {
  return event.extendedProperties?.private?.[key]?.trim() || ''
}

export function isGroupEvent(event: calendar_v3.Schema$Event): boolean {
  if (!event || event.status === 'cancelled') return false
  if (event.transparency === 'transparent') return false
  const title = event.summary?.trim().toLocaleLowerCase('ru-RU') || ''
  return GROUP_TITLES.has(title)
}

export function isSingleWordGroupBooking(fullName: string, phone = ''): boolean {
  return (
    fullName.trim().toLocaleLowerCase('ru-RU') === 'сборная' && !phone.trim()
  )
}

export function buildBookingSummary(fullName: string, phone = ''): string {
  if (isSingleWordGroupBooking(fullName, phone)) return 'Сборная'
  return phone.trim()
    ? `Запись: ${fullName.trim()} (${phone.trim()})`
    : `Запись: ${fullName.trim()}`
}

export function isGroupPhoneParticipant(
  event: calendar_v3.Schema$Event,
): boolean {
  return Boolean(
    event &&
      event.status !== 'cancelled' &&
      event.transparency === 'transparent' &&
      privateProperty(event, 'recordType') === GROUP_PHONE_RECORD_TYPE &&
      privateProperty(event, 'parentEventId'),
  )
}

export function getParticipantContact(
  event: calendar_v3.Schema$Event,
): ParticipantContact {
  const description = event.description || ''
  const phoneFromDescription = description.match(/^Телефон:\s*(.+)$/m)?.[1]?.trim() || ''
  const notesFromDescription = description
    .split('\n')
    .filter((line) => !line.startsWith('Телефон:'))
    .join('\n')
    .trim()

  return {
    fullName:
      privateProperty(event, 'fullName') ||
      event.summary?.replace(/^Сборная\s*·\s*/, '').trim() ||
      'Участник',
    phone: privateProperty(event, 'phone') || phoneFromDescription,
    notes: privateProperty(event, 'notes') || notesFromDescription,
  }
}

export function getDeletionPolicy(
  event: calendar_v3.Schema$Event,
): DeletionPolicy {
  if (isGroupPhoneParticipant(event)) {
    return {
      allowed: true,
      kind: 'group-phone',
      typeLabel: 'Участник «Сборной»',
    }
  }

  const isIndividual =
    event?.status !== 'cancelled' &&
    event?.transparency !== 'transparent' &&
    /^\s*Запись:\s*/.test(event?.summary || '')
  if (isIndividual) {
    return {
      allowed: true,
      kind: 'individual',
      typeLabel: 'Индивидуальная запись',
    }
  }

  return { allowed: false, kind: 'protected', typeLabel: 'Событие календаря' }
}

export function parseGroupParticipantPayload(
  value: unknown,
): { ok: true; value: GroupParticipantPayload } | { ok: false; message: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, message: 'Некорректные данные участника.' }
  }
  const payload = value as Record<string, unknown>
  const fields = ['parentEventId', 'date', 'fullName', 'phone', 'notes']
  if (fields.some((field) => typeof payload[field] !== 'string')) {
    return { ok: false, message: 'Все поля участника должны быть строками.' }
  }

  const parsed: GroupParticipantPayload = {
    parentEventId: (payload.parentEventId as string).trim(),
    date: (payload.date as string).trim(),
    fullName: (payload.fullName as string).trim(),
    phone: (payload.phone as string).trim(),
    notes: (payload.notes as string).trim(),
  }
  if (!parsed.parentEventId || parsed.parentEventId.length > 1024) {
    return { ok: false, message: 'Не указана группа для записи.' }
  }
  if (parsed.fullName.length < 2 || parsed.fullName.length > 200) {
    return { ok: false, message: 'Укажите ФИО участника (от 2 до 200 символов).' }
  }
  if (!parsed.phone || parsed.phone.length > 80) {
    return { ok: false, message: 'Укажите телефон участника (не более 80 символов).' }
  }
  if (parsed.notes.length > 2000) {
    return { ok: false, message: 'Комментарий слишком длинный (максимум 2000 символов).' }
  }
  if (/[\r\n]/.test(parsed.fullName) || /[\r\n]/.test(parsed.phone)) {
    return { ok: false, message: 'ФИО и телефон должны быть записаны одной строкой.' }
  }
  return { ok: true, value: parsed }
}

export function parseDeleteRecordPayload(
  value: unknown,
): { ok: true; value: DeleteRecordPayload } | { ok: false; message: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, message: 'Некорректные данные удаления.' }
  }
  const payload = value as Record<string, unknown>
  if (typeof payload.eventId !== 'string' || typeof payload.date !== 'string') {
    return { ok: false, message: 'ID события и дата должны быть строками.' }
  }
  const parsed = { eventId: payload.eventId.trim(), date: payload.date.trim() }
  if (!parsed.eventId || parsed.eventId.length > 1024) {
    return { ok: false, message: 'Не указано событие для удаления.' }
  }
  return { ok: true, value: parsed }
}

export function buildGroupParticipantEvent(
  parent: calendar_v3.Schema$Event,
  payload: GroupParticipantPayload,
): calendar_v3.Schema$Event {
  if (!parent.id || !isGroupEvent(parent) || !parent.start || !parent.end) {
    throw new Error('PARENT_GROUP_REQUIRED')
  }
  return {
    summary: `Сборная · ${payload.fullName}`,
    description: [`Телефон: ${payload.phone}`, payload.notes]
      .filter(Boolean)
      .join('\n'),
    start: parent.start,
    end: parent.end,
    transparency: 'transparent',
    extendedProperties: {
      private: {
        recordType: GROUP_PHONE_RECORD_TYPE,
        parentEventId: parent.id,
        fullName: payload.fullName,
        phone: payload.phone,
        notes: payload.notes,
      },
    },
  }
}
