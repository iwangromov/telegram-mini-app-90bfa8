import assert from 'node:assert/strict'
import test from 'node:test'

import { buildDaySchedule } from '../netlify/lib/calendar.ts'
import {
  computeSlotBounds,
  getSlotStarts,
  isValidDateStr,
  zonedDateTimeToUtcMs,
} from '../netlify/lib/time.ts'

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
