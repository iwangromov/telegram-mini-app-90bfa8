import assert from 'node:assert/strict'
import test from 'node:test'

import { buildDaySchedule, normalizeGoogleEvent } from '../server/lib/calendar.ts'
import {
  computeSlotBounds,
  getSlotStarts,
  isValidDateStr,
  zonedDateTimeToUtcMs,
} from '../server/lib/time.ts'

const TIME_ZONE = 'Europe/Moscow'
const DATE = '2026-12-07'

function nowAtStartOfDay() {
  return zonedDateTimeToUtcMs(DATE, 0, 0, TIME_ZONE)
}

test('slot generator exposes 30-minute starts for 90-minute bookings', () => {
  const starts = getSlotStarts()
  assert.equal(starts.length, 10)
  assert.equal(starts[0], '11:00')
  assert.equal(starts[1], '11:30')
  assert.equal(starts.at(-1), '15:30')
})

test('date validation handles leap years', () => {
  assert.equal(isValidDateStr('2024-02-29'), true)
  assert.equal(isValidDateStr('2023-02-29'), false)
})

test('Moscow wall time converts to the expected UTC instant', () => {
  const bounds = computeSlotBounds(DATE, '11:00', TIME_ZONE)
  assert.equal(new Date(bounds.startMs).toISOString(), '2026-12-07T08:00:00.000Z')
  assert.equal(bounds.endTimeLabel, '12:30')
})

test('empty day has four independent free windows', () => {
  const day = buildDaySchedule(DATE, [], TIME_ZONE, nowAtStartOfDay())
  assert.equal(day.freeCount, 10)
  assert.equal(day.independentFreeSlots, 4)
  assert.equal(day.bookingClosed, false)
})

test('an 11:00–12:30 event blocks three overlapping starts', () => {
  const bounds = computeSlotBounds(DATE, '11:00', TIME_ZONE)
  const event = {
    id: 'event-1',
    summary: 'Test',
    description: '',
    startMs: bounds.startMs,
    endMs: bounds.endMs,
    startLabel: '11:00',
    endLabel: '12:30',
    isAllDay: false,
  }
  const day = buildDaySchedule(DATE, [event], TIME_ZONE, nowAtStartOfDay())
  assert.equal(day.busyCount, 3)
  assert.equal(day.independentFreeSlots, 3)
})

test('separate events keep distinct IDs even when summaries match', () => {
  const date = '2026-12-16'
  const makeEvent = (id, startTime, summary) => {
    const bounds = computeSlotBounds(date, startTime, TIME_ZONE)
    return {
      id,
      summary,
      description: '',
      startMs: bounds.startMs,
      endMs: bounds.endMs,
      startLabel: startTime,
      endLabel: bounds.endTimeLabel,
      isAllDay: false,
    }
  }

  const events = [
    makeEvent('event-1', '11:00', 'Запись: Одинаковое имя'),
    makeEvent('event-2', '13:00', 'Запись: Одинаковое имя'),
    makeEvent('event-3', '15:30', 'Запись: Другой клиент'),
  ]
  const day = buildDaySchedule(date, events, TIME_ZONE, nowAtStartOfDay())
  const eventsById = new Map()
  for (const slot of day.slots) {
    for (const event of slot.events) {
      if (!eventsById.has(event.id)) eventsById.set(event.id, event)
    }
  }
  const uniqueEvents = [...eventsById.values()]

  assert.equal(day.busyCount, 10)
  assert.equal(day.independentFreeSlots, 0)
  assert.equal(day.bookingClosed, false)
  assert.equal(uniqueEvents.length, 3)
  assert.deepEqual(
    uniqueEvents.map((event) => event.id),
    ['event-1', 'event-2', 'event-3'],
  )
  assert.deepEqual(
    uniqueEvents.map((event) => event.summary),
    ['Запись: Одинаковое имя', 'Запись: Одинаковое имя', 'Запись: Другой клиент'],
  )
  assert.deepEqual(
    uniqueEvents.map((event) => `${event.startLabel}–${event.endLabel}`),
    ['11:00–12:30', '13:00–14:30', '15:30–17:00'],
  )
})


function rawTimedEvent(id, summary, startTime, endTime, extra = {}) {
  return {
    id,
    summary,
    start: { dateTime: `${DATE}T${startTime}:00+03:00` },
    end: { dateTime: `${DATE}T${endTime}:00+03:00` },
    ...extra,
  }
}

test('only the two exact group titles are recognized', () => {
  assert.equal(normalizeGoogleEvent(rawTimedEvent('g1', 'Сборная', '14:00', '15:30'), TIME_ZONE).kind, 'group')
  assert.equal(normalizeGoogleEvent(rawTimedEvent('g2', '  сборная группа ', '14:00', '15:30'), TIME_ZONE).kind, 'group')
  assert.equal(normalizeGoogleEvent(rawTimedEvent('g3', 'Сборная группа № 2', '14:00', '15:30'), TIME_ZONE).kind, 'other')
  assert.equal(normalizeGoogleEvent(rawTimedEvent('g4', 'Сборная по телефону', '14:00', '15:30'), TIME_ZONE).kind, 'other')
})

test('linked transparent participants are read while unrelated transparent events stay hidden', () => {
  const participant = normalizeGoogleEvent(rawTimedEvent('p1', 'Сборная · Иванов Иван', '14:00', '15:30', {
    transparency: 'transparent',
    description: 'Телефон: +7 900 000-00-00\nКомментарий',
    extendedProperties: { private: { recordType: 'group-phone', parentEventId: 'group-1' } },
  }), TIME_ZONE)
  assert.equal(participant.kind, 'group-phone')
  assert.equal(participant.parentEventId, 'group-1')
  assert.equal(participant.participant.phone, '+7 900 000-00-00')
  assert.equal(participant.participant.notes, 'Комментарий')
  assert.equal(normalizeGoogleEvent(rawTimedEvent('free', 'Не блокирует', '14:00', '15:30', {
    transparency: 'transparent',
  }), TIME_ZONE), null)
})

test('group blocks individual slots once and phone participants do not affect availability', () => {
  const parent = normalizeGoogleEvent(rawTimedEvent('group-1', 'Сборная', '14:00', '15:30'), TIME_ZONE)
  const participant = normalizeGoogleEvent(rawTimedEvent('participant-1', 'Сборная · Иванов Иван', '14:00', '15:30', {
    transparency: 'transparent',
    extendedProperties: { private: { recordType: 'group-phone', parentEventId: 'group-1' } },
  }), TIME_ZONE)
  const parentOnly = buildDaySchedule(DATE, [parent], TIME_ZONE, nowAtStartOfDay())
  const withParticipant = buildDaySchedule(DATE, [parent, participant], TIME_ZONE, nowAtStartOfDay())

  assert.equal(parentOnly.busyCount, 5)
  assert.equal(withParticipant.busyCount, parentOnly.busyCount)
  assert.equal(withParticipant.freeCount, parentOnly.freeCount)
  assert.equal(withParticipant.independentFreeSlots, parentOnly.independentFreeSlots)
  assert.equal(withParticipant.slots.filter((slot) => slot.status === 'group').length, 5)
  assert.equal(withParticipant.busyIntervals.length, 1)
  assert.equal(withParticipant.busyIntervals[0].kind, 'group')
  assert.equal(withParticipant.groups.length, 1)
  assert.equal(withParticipant.groups[0].participants.length, 1)
})

test('participants attach only to their parent and multiple groups never mix', () => {
  const group1 = normalizeGoogleEvent(rawTimedEvent('group-1', 'Сборная', '11:00', '12:30'), TIME_ZONE)
  const group2 = normalizeGoogleEvent(rawTimedEvent('group-2', 'Сборная группа', '14:00', '15:30'), TIME_ZONE)
  const makeParticipant = (id, parentEventId) => normalizeGoogleEvent(rawTimedEvent(id, `Сборная · ${id}`, '14:00', '15:30', {
    transparency: 'transparent',
    extendedProperties: { private: { recordType: 'group-phone', parentEventId } },
  }), TIME_ZONE)
  const day = buildDaySchedule(DATE, [
    group1,
    group2,
    makeParticipant('p1', 'group-1'),
    makeParticipant('p2', 'group-2'),
    makeParticipant('orphan', 'missing-group'),
  ], TIME_ZONE, nowAtStartOfDay())

  assert.deepEqual(day.groups.map((group) => group.participants.map((p) => p.id)), [['p1'], ['p2']])
  assert.equal(day.busyIntervals.length, 2)
})

test('ordinary individual records remain deletable but protected events do not', () => {
  const individual = normalizeGoogleEvent(rawTimedEvent('i1', 'Запись: Петров Пётр', '11:00', '12:30'), TIME_ZONE)
  const manual = normalizeGoogleEvent(rawTimedEvent('m1', 'Внутреннее совещание', '11:00', '12:30'), TIME_ZONE)
  const group = normalizeGoogleEvent(rawTimedEvent('g1', 'Сборная', '11:00', '12:30'), TIME_ZONE)
  assert.equal(individual.canDelete, true)
  assert.equal(manual.canDelete, false)
  assert.equal(group.canDelete, false)
})


test('multi-week event ranges attach each group card only to its own date', () => {
  const mondayGroup = normalizeGoogleEvent(rawTimedEvent('monday-group', 'Сборная', '14:00', '15:30'), TIME_ZONE)
  const tuesdayGroup = normalizeGoogleEvent(rawTimedEvent('tuesday-group', 'Сборная группа', '14:00', '15:30', {
    start: { dateTime: '2026-12-08T14:00:00+03:00' },
    end: { dateTime: '2026-12-08T15:30:00+03:00' },
  }), TIME_ZONE)
  const sharedRange = [mondayGroup, tuesdayGroup]
  const monday = buildDaySchedule(DATE, sharedRange, TIME_ZONE, nowAtStartOfDay())
  const tuesday = buildDaySchedule('2026-12-08', sharedRange, TIME_ZONE, nowAtStartOfDay())
  assert.deepEqual(monday.groups.map((group) => group.id), ['monday-group'])
  assert.deepEqual(tuesday.groups.map((group) => group.id), ['tuesday-group'])
})

test('bookingClosed depends on remaining start times, not on earlier busy events', () => {
  const group = normalizeGoogleEvent(
    rawTimedEvent('past-group', 'Сборная', '14:00', '15:30'),
    TIME_ZONE,
  )
  const duringWorkday = buildDaySchedule(
    DATE,
    [group],
    TIME_ZONE,
    zonedDateTimeToUtcMs(DATE, 13, 0, TIME_ZONE),
  )
  const afterLastStart = buildDaySchedule(
    DATE,
    [group],
    TIME_ZONE,
    zonedDateTimeToUtcMs(DATE, 16, 10, TIME_ZONE),
  )
  const emptyDayAfterLastStart = buildDaySchedule(
    DATE,
    [],
    TIME_ZONE,
    zonedDateTimeToUtcMs(DATE, 16, 10, TIME_ZONE),
  )

  assert.equal(duringWorkday.bookingClosed, false)
  assert.equal(afterLastStart.busyCount > 0, true)
  assert.equal(afterLastStart.independentFreeSlots, 0)
  assert.equal(afterLastStart.bookingClosed, true)
  assert.equal(emptyDayAfterLastStart.bookingClosed, true)
})
