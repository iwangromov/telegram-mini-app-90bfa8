import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { createGroupParticipantsHandler } from '../netlify/functions/group-participants.mts'
import { createDeleteRecordHandler } from '../netlify/functions/records.mts'
import {
  buildBookingSummary,
  buildGroupParticipantEvent,
  getDeletionPolicy,
  isSingleWordGroupBooking,
  parseGroupParticipantPayload,
} from '../netlify/lib/records.ts'

const TOKEN = 'test-bot-token'
const DATE = '2026-12-07'
process.env.ALLOWED_TELEGRAM_IDS = '12345'
process.env.TELEGRAM_BOT_TOKEN = TOKEN
process.env.GOOGLE_CALENDAR_ID = 'test-calendar'

function authHeader() {
  const params = new URLSearchParams({
    user: JSON.stringify({ id: 12345, first_name: 'Test' }),
    auth_date: String(Math.floor(Date.now() / 1000)),
  })
  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n')
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest()
  params.set('hash', crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex'))
  return params.toString()
}

function parentGroup(overrides = {}) {
  return {
    id: 'group-1',
    summary: 'Сборная',
    start: { dateTime: `${DATE}T14:00:00+03:00` },
    end: { dateTime: `${DATE}T15:30:00+03:00` },
    ...overrides,
  }
}

function participantPayload(overrides = {}) {
  return {
    parentEventId: 'group-1',
    date: DATE,
    fullName: 'Иванов Иван',
    phone: '+7 900 000-00-00',
    notes: 'Записан по телефону',
    ...overrides,
  }
}

function fakeClient(events) {
  return () => ({ calendar: { events }, calendarId: 'test-calendar' })
}

async function call(handler, method, path, body) {
  return handler(new Request(`http://localhost${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-telegram-init-data': authHeader(),
    },
    body: JSON.stringify(body),
  }))
}

const refreshedDay = async (date) => ({ date, groups: [] })

test('single-word Сборная without a phone creates a group instead of an individual summary', () => {
  assert.equal(isSingleWordGroupBooking('Сборная'), true)
  assert.equal(isSingleWordGroupBooking('  сборная  ', ''), true)
  assert.equal(isSingleWordGroupBooking('Сборная', '+7 900 000-00-00'), false)
  assert.equal(isSingleWordGroupBooking('Сборная группа'), false)
  assert.equal(isSingleWordGroupBooking('Сборная Иванова'), false)
  assert.equal(buildBookingSummary('Сборная'), 'Сборная')
  assert.equal(buildBookingSummary('Сборная', '+7 900 000-00-00'), 'Запись: Сборная (+7 900 000-00-00)')
  assert.equal(buildBookingSummary('Сборная группа'), 'Запись: Сборная группа')
  assert.equal(buildBookingSummary('Иванов Иван'), 'Запись: Иванов Иван')
})

test('participant event inherits group time and stores a transparent parent link', () => {
  const payload = participantPayload()
  const resource = buildGroupParticipantEvent(parentGroup(), payload)
  assert.equal(resource.transparency, 'transparent')
  assert.deepEqual(resource.start, parentGroup().start)
  assert.deepEqual(resource.end, parentGroup().end)
  assert.equal(resource.extendedProperties.private.recordType, 'group-phone')
  assert.equal(resource.extendedProperties.private.parentEventId, 'group-1')
  assert.equal(resource.extendedProperties.private.fullName, payload.fullName)
  assert.match(resource.description, /Телефон:/)
})

test('participant validation rejects missing phone and non-string fields', () => {
  assert.equal(parseGroupParticipantPayload(participantPayload({ phone: '' })).ok, false)
  assert.equal(parseGroupParticipantPayload(participantPayload({ fullName: 42 })).ok, false)
  assert.equal(parseGroupParticipantPayload(participantPayload({ fullName: 'И' })).ok, false)
  assert.equal(parseGroupParticipantPayload(participantPayload()).ok, true)
})

test('deletion policy permits only individual and linked phone records', () => {
  assert.deepEqual(getDeletionPolicy({ summary: 'Запись: Иванов Иван' }).allowed, true)
  assert.equal(getDeletionPolicy(parentGroup()).allowed, false)
  assert.equal(getDeletionPolicy({ summary: 'Внутреннее совещание' }).allowed, false)
  assert.equal(getDeletionPolicy({
    summary: 'Сборная · Иванов Иван',
    transparency: 'transparent',
    extendedProperties: { private: { recordType: 'group-phone', parentEventId: 'group-1' } },
  }).allowed, true)
  assert.equal(getDeletionPolicy({ summary: 'Запись: Иванов Иван', transparency: 'transparent' }).allowed, false)
})

test('adding a participant verifies the parent, inserts and refreshes the day', async () => {
  let inserted
  let refreshed = ''
  const handler = createGroupParticipantsHandler(fakeClient({
    get: async () => ({ data: parentGroup() }),
    insert: async (request) => {
      inserted = request
      return { data: { id: 'participant-1' } }
    },
  }), async (date) => {
    refreshed = date
    return refreshedDay(date)
  })
  const response = await call(handler, 'POST', '/api/group-participants', participantPayload())
  const data = await response.json()
  assert.equal(response.status, 201)
  assert.equal(data.participant.id, 'participant-1')
  assert.equal(data.scheduleRefreshed, true)
  assert.equal(inserted.requestBody.extendedProperties.private.parentEventId, 'group-1')
  assert.equal(refreshed, DATE)
})

test('adding to a non-group event is rejected without an insert', async () => {
  let inserts = 0
  const handler = createGroupParticipantsHandler(fakeClient({
    get: async () => ({ data: parentGroup({ summary: 'Собрание администраторов' }) }),
    insert: async () => { inserts += 1 },
  }), refreshedDay)
  const response = await call(handler, 'POST', '/api/group-participants', participantPayload())
  assert.equal(response.status, 400)
  assert.equal((await response.json()).error, 'PARENT_NOT_GROUP')
  assert.equal(inserts, 0)
})

test('a changed group date returns 409 instead of adding to stale UI state', async () => {
  const handler = createGroupParticipantsHandler(fakeClient({
    get: async () => ({ data: parentGroup({ start: { dateTime: '2026-12-08T14:00:00+03:00' } }) }),
    insert: async () => ({ data: { id: 'should-not-insert' } }),
  }), refreshedDay)
  const response = await call(handler, 'POST', '/api/group-participants', participantPayload())
  assert.equal(response.status, 409)
  assert.equal((await response.json()).error, 'GROUP_DATE_MISMATCH')
})

test('a refresh failure does not turn a successful participant insert into an error', async () => {
  const handler = createGroupParticipantsHandler(fakeClient({
    get: async () => ({ data: parentGroup() }),
    insert: async () => ({ data: { id: 'participant-1' } }),
  }), async () => { throw new Error('refresh unavailable') })
  const response = await call(handler, 'POST', '/api/group-participants', participantPayload())
  const data = await response.json()
  assert.equal(response.status, 201)
  assert.equal(data.ok, true)
  assert.equal(data.scheduleRefreshed, false)
  assert.equal(data.day, null)
})

test('an individual record can be deleted after server-side policy verification', async () => {
  let deletedId = ''
  const handler = createDeleteRecordHandler(fakeClient({
    get: async () => ({ data: { id: 'record-1', summary: 'Запись: Иванов Иван' } }),
    delete: async ({ eventId }) => { deletedId = eventId },
  }), refreshedDay)
  const response = await call(handler, 'DELETE', '/api/records', { eventId: 'record-1', date: DATE })
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.recordType, 'individual')
  assert.equal(data.alreadyDeleted, false)
  assert.equal(deletedId, 'record-1')
})

test('the main group and arbitrary manual events cannot be deleted', async () => {
  for (const existing of [parentGroup(), { id: 'manual-1', summary: 'Внутреннее совещание' }]) {
    let deletes = 0
    const handler = createDeleteRecordHandler(fakeClient({
      get: async () => ({ data: existing }),
      delete: async () => { deletes += 1 },
    }), refreshedDay)
    const response = await call(handler, 'DELETE', '/api/records', { eventId: existing.id, date: DATE })
    assert.equal(response.status, 403)
    assert.equal((await response.json()).error, 'DELETE_NOT_ALLOWED')
    assert.equal(deletes, 0)
  }
})

test('repeated deletion is successful and marked as already deleted', async () => {
  const handler = createDeleteRecordHandler(fakeClient({
    get: async () => { throw { code: 404 } },
    delete: async () => { throw new Error('delete should not be called') },
  }), refreshedDay)
  const response = await call(handler, 'DELETE', '/api/records', { eventId: 'missing', date: DATE })
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.ok, true)
  assert.equal(data.alreadyDeleted, true)
})

test('a refresh failure does not turn a successful delete into an error', async () => {
  const handler = createDeleteRecordHandler(fakeClient({
    get: async () => ({ data: { id: 'record-1', summary: 'Запись: Иванов Иван' } }),
    delete: async () => ({}),
  }), async () => { throw new Error('refresh unavailable') })
  const response = await call(handler, 'DELETE', '/api/records', { eventId: 'record-1', date: DATE })
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.ok, true)
  assert.equal(data.scheduleRefreshed, false)
})
