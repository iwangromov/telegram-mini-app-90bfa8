const WEEKS_PER_BATCH = 6
const SLOT_STARTS = []
const SLOT_ENDS = {}
for (let m = 11 * 60; m + 90 <= 17 * 60; m += 30) {
  const h = Math.floor(m / 60)
  const min = m % 60
  const startStr = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
  const endM = m + 90
  const endH = Math.floor(endM / 60)
  const endMin = endM % 60
  const endStr = `${String(endH).padStart(2, '0')}:${String(endMin).padStart(2, '0')}`
  SLOT_STARTS.push(startStr)
  SLOT_ENDS[startStr] = endStr
}

const MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
]

const MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

const WEEKDAYS_FULL = [
  'воскресенье',
  'понедельник',
  'вторник',
  'среда',
  'четверг',
  'пятница',
  'суббота',
]

const tg = window.Telegram?.WebApp || null

const state = {
  demoMode: false,
  timeZone: 'Europe/Moscow',
  today: getLocalTodayStr(),
  adminName: '',
  firstMonday: '',
  loadedWeeks: 0,
  days: new Map(), // dateStr -> DaySchedule
  demoEvents: new Map(), // dateStr -> DemoEvent[] (only used in unconfigured preview mode)
  selectedDate: null,
  selectedSlotStart: null,
  selectedGroupId: null,
  pendingDelete: null,
  loadingRange: false,
  failedRange: null,
  submitting: false,
  deleting: false,
  toastTimer: null,
}

const el = {
  screenBoot: document.getElementById('screen-boot'),
  screenDenied: document.getElementById('screen-denied'),
  screenApp: document.getElementById('screen-app'),
  deniedMessage: document.getElementById('denied-message'),
  deniedIdBox: document.getElementById('denied-id-box'),
  deniedIdValue: document.getElementById('denied-id-value'),
  btnCopyId: document.getElementById('btn-copy-id'),
  btnCloseTma: document.getElementById('btn-close-tma'),
  demoBanner: document.getElementById('demo-banner'),
  btnOpenSetup: document.getElementById('btn-open-setup'),

  viewCalendar: document.getElementById('view-calendar'),
  calendarSubtitle: document.getElementById('calendar-subtitle'),
  calendarError: document.getElementById('calendar-error'),
  calendarErrorText: document.getElementById('calendar-error-text'),
  btnRetryCalendar: document.getElementById('btn-retry-calendar'),
  calendarWeeks: document.getElementById('calendar-weeks'),
  btnNearest: document.getElementById('btn-nearest'),
  btnRefreshCalendar: document.getElementById('btn-refresh-calendar'),
  btnLoadMore: document.getElementById('btn-load-more'),
  loadedRangeNote: document.getElementById('loaded-range-note'),

  viewDay: document.getElementById('view-day'),
  btnBackCalendar: document.getElementById('btn-back-calendar'),
  btnPrevDay: document.getElementById('btn-prev-day'),
  btnNextDay: document.getElementById('btn-next-day'),
  btnRefreshDay: document.getElementById('btn-refresh-day'),
  dayTitle: document.getElementById('day-title'),
  dayTodayBadge: document.getElementById('day-today-badge'),
  dayMeta: document.getElementById('day-meta'),
  dayTimelineBusy: document.getElementById('day-timeline-busy'),
  daySlots: document.getElementById('day-slots'),

  sheetBooking: document.getElementById('sheet-booking'),
  bookingSlotBadge: document.getElementById('booking-slot-badge'),
  bookingForm: document.getElementById('booking-form'),
  bookingFormError: document.getElementById('booking-form-error'),
  inputFullName: document.getElementById('input-fullname'),
  errorFullName: document.getElementById('error-fullname'),
  inputPhone: document.getElementById('input-phone'),
  inputNotes: document.getElementById('input-notes'),
  btnSubmitBooking: document.getElementById('btn-submit-booking'),

  sheetGroupParticipant: document.getElementById('sheet-group-participant'),
  groupSlotBadge: document.getElementById('group-slot-badge'),
  groupParticipantForm: document.getElementById('group-participant-form'),
  groupFormError: document.getElementById('group-form-error'),
  groupFullName: document.getElementById('group-full-name'),
  groupFullNameError: document.getElementById('group-full-name-error'),
  groupPhone: document.getElementById('group-phone'),
  groupPhoneError: document.getElementById('group-phone-error'),
  groupNotes: document.getElementById('group-notes'),
  btnSubmitGroupParticipant: document.getElementById('btn-submit-group-participant'),
  sheetDelete: document.getElementById('sheet-delete'),
  deleteRecordName: document.getElementById('delete-record-name'),
  deleteRecordType: document.getElementById('delete-record-type'),
  deleteRecordTime: document.getElementById('delete-record-time'),
  deleteFormError: document.getElementById('delete-form-error'),
  btnCancelDelete: document.getElementById('btn-cancel-delete'),
  btnConfirmDelete: document.getElementById('btn-confirm-delete'),

  sheetSetup: document.getElementById('sheet-setup'),
  toast: document.getElementById('toast'),
}

/* ---------------- Telegram SDK Helpers ---------------- */

function initTelegramSdk() {
  if (!tg) return
  try {
    tg.ready()
    tg.expand()
    syncTelegramTheme()
    tg.onEvent?.('themeChanged', syncTelegramTheme)
    tg.BackButton?.onClick(() => {
      if (!el.sheetBooking.hidden) {
        closeSheet('sheet-booking')
      } else if (!el.sheetGroupParticipant.hidden) {
        closeSheet('sheet-group-participant')
      } else if (!el.sheetDelete.hidden) {
        closeSheet('sheet-delete')
      } else if (!el.sheetSetup.hidden) {
        closeSheet('sheet-setup')
      } else if (!el.viewDay.hidden) {
        openCalendarView()
      }
    })
  } catch {
    // Safe fallback outside Telegram
  }
}

function syncTelegramTheme() {
  if (!tg) return
  const scheme = tg.colorScheme === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = scheme
  try {
    tg.setHeaderColor?.('secondary_bg_color')
    tg.setBackgroundColor?.('secondary_bg_color')
  } catch {
    // Ignore on older Telegram clients
  }
}

function updateTelegramBackButton() {
  if (!tg?.BackButton) return
  const shouldShow =
    !el.sheetBooking.hidden ||
    !el.sheetGroupParticipant.hidden ||
    !el.sheetDelete.hidden ||
    !el.sheetSetup.hidden ||
    !el.viewDay.hidden
  if (shouldShow) {
    tg.BackButton.show()
  } else {
    tg.BackButton.hide()
  }
}

function haptic(type, style) {
  try {
    const hf = tg?.HapticFeedback
    if (!hf) return
    if (type === 'select') hf.selectionChanged()
    else if (type === 'impact') hf.impactOccurred(style || 'light')
    else if (type === 'notify') hf.notificationOccurred(style || 'success')
  } catch {
    // Ignore outside Telegram
  }
}

function getAuthHeaders() {
  const headers = {}
  const initData = tg?.initData || ''
  const user = tg?.initDataUnsafe?.user || null
  if (initData) {
    headers['X-Telegram-Init-Data'] = initData
  }
  if (user?.id) {
    headers['X-Telegram-User-Id'] = String(user.id)
  }
  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim()
  if (fullName) {
    headers['X-Telegram-User-Name'] = encodeURIComponent(fullName)
  }
  return headers
}

/* ---------------- Date Helpers ---------------- */

function getLocalTodayStr() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function parseDateParts(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return { y, m, d }
}

function addDays(dateStr, delta) {
  const { y, m, d } = parseDateParts(dateStr)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function getDayOfWeek(dateStr) {
  const { y, m, d } = parseDateParts(dateStr)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function getStartingMonday(todayStr) {
  const dow = getDayOfWeek(todayStr)
  if (dow === 6) return addDays(todayStr, 2) // Saturday -> next Monday
  if (dow === 0) return addDays(todayStr, 1) // Sunday -> next Monday
  return addDays(todayStr, 1 - dow) // Current week's Monday
}

function formatDayHeading(dateStr) {
  const { m, d } = parseDateParts(dateStr)
  const dow = getDayOfWeek(dateStr)
  return `${WEEKDAYS_FULL[dow]}, ${d} ${MONTHS_GENITIVE[m - 1]}`
}

function formatWeekRangeLabel(mondayStr) {
  const fridayStr = addDays(mondayStr, 4)
  const mon = parseDateParts(mondayStr)
  const fri = parseDateParts(fridayStr)
  if (mon.m === fri.m) {
    return `${mon.d} — ${fri.d} ${MONTHS_SHORT[mon.m - 1]}`
  }
  return `${mon.d} ${MONTHS_SHORT[mon.m - 1]} — ${fri.d} ${MONTHS_SHORT[fri.m - 1]}`
}

function shiftWeekday(dateStr, direction) {
  let cursor = addDays(dateStr, direction)
  while (getDayOfWeek(cursor) === 0 || getDayOfWeek(cursor) === 6) {
    cursor = addDays(cursor, direction)
  }
  return cursor
}

/* ---------------- Demo Schedule Generator (Only when unconfigured) ---------------- */

const DEMO_CLIENTS = [
  { name: 'Соколова Марина', phone: '+7 916 482-19-04', note: 'Первичная консультация' },
  { name: 'Ковалёв Дмитрий', phone: '+7 903 715-63-28', note: 'Повторный приём, проверка документов' },
  { name: 'Никитина Ольга', phone: '', note: 'Консультация по договору' },
  { name: 'Громов Алексей', phone: '+7 925 304-88-11', note: 'Подписание акта' },
  { name: 'Белова Екатерина', phone: '+7 917 640-27-55', note: 'Очная встреча' },
  { name: 'Орлов Сергей', phone: '+7 985 219-40-72', note: 'Обсуждение этапа' },
  { name: 'Захарова Наталья', phone: '+7 905 811-34-19', note: 'Срочный визит' },
  { name: 'Морозов Павел', phone: '+7 926 510-22-14', note: 'Пакет документов готов' },
]

function seedDemoWeekdays(weekdates) {
  for (const dateStr of weekdates) {
    if (state.demoEvents.has(dateStr)) continue
    const hash = dateStr
      .split('')
      .reduce((acc, ch, idx) => acc + ch.charCodeAt(0) * (idx + 3), 0)
    const pattern = hash % 6
    const dayEvents = []

    const pickClient = (offset) =>
      DEMO_CLIENTS[(hash + offset) % DEMO_CLIENTS.length]

    const addSlotEvent = (slotIdx, offset) => {
      const startTime = SLOT_STARTS[slotIdx]
      const endTime = SLOT_ENDS[startTime]
      const client = pickClient(offset)
      const summary = client.phone
        ? `Запись: ${client.name} (${client.phone})`
        : `Запись: ${client.name}`
      dayEvents.push({
        id: `demo-${dateStr}-${slotIdx}`,
        summary,
        description: client.note,
        startMin: timeToMinutes(startTime),
        endMin: timeToMinutes(endTime),
        startLabel: startTime,
        endLabel: endTime,
        isAllDay: false,
        kind: 'individual',
        canDelete: true,
      })
    }

    if (pattern === 0) {
      addSlotEvent(0, 1)
      addSlotEvent(2, 3)
    } else if (pattern === 1) {
      addSlotEvent(1, 2)
    } else if (pattern === 2) {
      addSlotEvent(0, 0)
      addSlotEvent(1, 4)
      addSlotEvent(2, 5)
      addSlotEvent(3, 6)
    } else if (pattern === 3) {
      // Non-standard calendar block overlapping 12:30–14:00 & 14:00–15:30 to show timeline accuracy
      dayEvents.push({
        id: `demo-${dateStr}-custom`,
        summary: 'Внутреннее совещание',
        description: 'Планирование недели',
        startMin: 13 * 60,
        endMin: 14 * 60 + 15,
        startLabel: '13:00',
        endLabel: '14:15',
        isAllDay: false,
        kind: 'other',
        canDelete: false,
      })
    } else if (pattern === 4) {
      addSlotEvent(0, 2)
      addSlotEvent(3, 7)
    }
    // pattern === 5: completely free day

    if (getDayOfWeek(dateStr) === 1) {
      const groupId = `demo-group-${dateStr}`
      dayEvents.push({
        id: groupId,
        summary: 'Сборная группа',
        description: 'Групповое посещение',
        startMin: 14 * 60,
        endMin: 15 * 60 + 30,
        startLabel: '14:00',
        endLabel: '15:30',
        isAllDay: false,
        kind: 'group',
        canDelete: false,
      })
      const demoParticipants = [
        { fullName: 'Соколова Марина', phone: '+7 916 482-19-04', notes: 'Записана по телефону' },
        { fullName: 'Ковалёв Дмитрий', phone: '+7 903 715-63-28', notes: '' },
      ]
      for (const [index, participant] of demoParticipants.entries()) {
        dayEvents.push({
          id: `${groupId}-participant-${index + 1}`,
          summary: `Сборная · ${participant.fullName}`,
          description: '',
          startMin: 14 * 60,
          endMin: 15 * 60 + 30,
          startLabel: '14:00',
          endLabel: '15:30',
          isAllDay: false,
          kind: 'group-phone',
          parentEventId: groupId,
          participant,
          canDelete: true,
        })
      }
    }

    state.demoEvents.set(dateStr, dayEvents)
  }
}

function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

function buildDemoDaySchedule(dateStr) {
  const events = state.demoEvents.get(dateStr) || []
  const blockingEvents = events.filter((ev) => ev.kind !== 'group-phone')
  const groups = blockingEvents
    .filter((ev) => ev.kind === 'group')
    .map((group) => ({
      ...group,
      participants: events
        .filter((ev) => ev.kind === 'group-phone' && ev.parentEventId === group.id)
        .map((ev) => ({ id: ev.id, ...ev.participant })),
    }))
  const now = new Date()
  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  const isToday = dateStr === state.today
  const isPastDay = dateStr < state.today

  const slots = SLOT_STARTS.map((startTime) => {
    const startMin = timeToMinutes(startTime)
    const endMin = startMin + 90
    const overlapping = blockingEvents.filter(
      (ev) => ev.startMin < endMin && ev.endMin > startMin,
    )
    let status = 'free'
    if (overlapping.some((ev) => ev.kind === 'group')) status = 'group'
    else if (overlapping.length > 0) status = 'busy'
    else if (isPastDay || (isToday && startMin < nowMinutes)) status = 'past'

    return {
      startTime,
      endTime: SLOT_ENDS[startTime],
      startMs: startMin * 60_000,
      endMs: endMin * 60_000,
      status,
      events: overlapping,
    }
  })

  const dayStart = 11 * 60
  const dayEnd = 17 * 60
  const span = dayEnd - dayStart
  const busyIntervals = blockingEvents
    .filter((ev) => ev.startMin < dayEnd && ev.endMin > dayStart)
    .map((ev) => {
      const cStart = Math.max(ev.startMin, dayStart)
      const cEnd = Math.min(ev.endMin, dayEnd)
      return {
        id: ev.id,
        summary: ev.summary,
        startLabel: ev.startLabel,
        endLabel: ev.endLabel,
        leftPct: Number((((cStart - dayStart) / span) * 100).toFixed(2)),
        widthPct: Number((((cEnd - cStart) / span) * 100).toFixed(2)),
        isAllDay: ev.isAllDay,
        kind: ev.kind,
      }
    })

  // Compute independent free slots (max 4 per day)
  let independentFreeSlots = 0
  let lastFreeEndMin = dayStart
  for (const slot of slots) {
    if (slot.status === 'free') {
      if (slot.startMs >= lastFreeEndMin * 60_000) {
        independentFreeSlots += 1
        lastFreeEndMin = slot.endMs / 60_000
      }
    } else {
      lastFreeEndMin = dayStart
    }
  }

  return {
    date: dateStr,
    totalSlots: slots.length,
    freeCount: slots.filter((s) => s.status === 'free').length,
    busyCount: slots.filter((s) => s.status === 'busy' || s.status === 'group').length,
    pastCount: slots.filter((s) => s.status === 'past').length,
    independentFreeSlots,
    slots,
    busyIntervals,
    groups,
  }
}

/* ---------------- API Layer ---------------- */

async function checkAuth() {
  const res = await fetch('/api/auth', {
    method: 'GET',
    headers: getAuthHeaders(),
    cache: 'no-store',
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

async function loadWeeksRange(startWeekIndex, countWeeks) {
  if (state.loadingRange) return false
  state.loadingRange = true
  hideCalendarError()

  const startDate = addDays(state.firstMonday, startWeekIndex * 7)
  const endDate = addDays(startDate, countWeeks * 7 - 3) // Friday of the last week in batch

  renderSkeletonWeeks(startWeekIndex, countWeeks)
  setLoadMoreLoading(true)

  try {
    if (state.demoMode) {
      const weekDates = []
      for (let w = 0; w < countWeeks; w += 1) {
        const monday = addDays(startDate, w * 7)
        for (let d = 0; d < 5; d += 1) {
          weekDates.push(addDays(monday, d))
        }
      }
      seedDemoWeekdays(weekDates)
      for (const dateStr of weekDates) {
        state.days.set(dateStr, buildDemoDaySchedule(dateStr))
      }
    } else {
      const params = new URLSearchParams({ start: startDate, end: endDate })
      const res = await fetch(`/api/events?${params.toString()}`, {
        headers: getAuthHeaders(),
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 403) {
        showDeniedScreen(data.message || 'Доступ ограничен')
        return false
      }
      if (!res.ok) {
        throw new Error(data.message || 'Не удалось загрузить расписание.')
      }
      if (data.today) state.today = data.today
      if (data.timeZone) state.timeZone = data.timeZone
      for (const [dateStr, schedule] of Object.entries(data.days || {})) {
        state.days.set(dateStr, schedule)
      }
    }

    state.loadedWeeks = Math.max(state.loadedWeeks, startWeekIndex + countWeeks)
    state.failedRange = null
    renderCalendarGrid()
    return true
  } catch (err) {
    state.failedRange = { startWeekIndex, countWeeks }
    removeSkeletonWeeks()
    if (state.loadedWeeks > 0) renderCalendarGrid()
    showCalendarError(err.message || 'Ошибка сети при загрузке календаря.')
    return false
  } finally {
    state.loadingRange = false
    setLoadMoreLoading(false)
  }
}

async function refreshAllLoadedWeeks() {
  if (state.loadingRange) return
  el.btnRefreshCalendar.classList.add('is-spinning')
  try {
    const totalWeeks = Math.max(WEEKS_PER_BATCH, state.loadedWeeks)
    const updated = await loadWeeksRange(0, totalWeeks)
    showToast(
      updated ? 'Расписание обновлено' : 'Не удалось обновить расписание',
      updated ? 'default' : 'error',
    )
  } finally {
    el.btnRefreshCalendar.classList.remove('is-spinning')
  }
}

async function refreshSingleDay(dateStr, showFeedback = false) {
  el.btnRefreshDay.classList.add('is-spinning')
  try {
    if (state.demoMode) {
      seedDemoWeekdays([dateStr])
      state.days.set(dateStr, buildDemoDaySchedule(dateStr))
    } else {
      const params = new URLSearchParams({ start: dateStr, end: dateStr })
      const res = await fetch(`/api/events?${params.toString()}`, {
        headers: getAuthHeaders(),
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 403) {
        showDeniedScreen('Доступ ограничен')
        return false
      }
      if (!res.ok) {
        throw new Error(data.message || 'Не удалось обновить день.')
      }
      if (data.days?.[dateStr]) {
        state.days.set(dateStr, data.days[dateStr])
      }
    }

    if (state.selectedDate === dateStr) {
      renderDayView(dateStr)
    }
    renderCalendarGrid()
    if (showFeedback) showToast('День обновлён', 'default')
    return true
  } catch (err) {
    showToast(err.message || 'Ошибка обновления', 'error')
    return false
  } finally {
    el.btnRefreshDay.classList.remove('is-spinning')
  }
}

async function submitBooking(payload) {
  if (state.demoMode) {
    const events = state.demoEvents.get(payload.date) || []
    const startMin = timeToMinutes(payload.startTime)
    const endMin = startMin + 90
    const conflict = events.some(
      (ev) => ev.kind !== 'group-phone' && ev.startMin < endMin && ev.endMin > startMin,
    )
    if (conflict) {
      const day = buildDemoDaySchedule(payload.date)
      state.days.set(payload.date, day)
      const err = new Error(
        'Выбранный слот уже занят. Расписание обновлено.',
      )
      err.code = 'SLOT_TAKEN'
      throw err
    }

    const isGroup = payload.fullName.trim().toLocaleLowerCase('ru-RU') === 'сборная' && !payload.phone.trim()
    const summary = isGroup
      ? 'Сборная'
      : payload.phone
        ? `Запись: ${payload.fullName} (${payload.phone})`
        : `Запись: ${payload.fullName}`
    events.push({
      id: `demo-created-${Date.now()}`,
      summary,
      description: payload.notes || '',
      startMin,
      endMin,
      startLabel: payload.startTime,
      endLabel: SLOT_ENDS[payload.startTime],
      isAllDay: false,
      kind: isGroup ? 'group' : 'individual',
      canDelete: !isGroup,
    })
    state.demoEvents.set(payload.date, events)
    const updatedDay = buildDemoDaySchedule(payload.date)
    state.days.set(payload.date, updatedDay)
    return { day: updatedDay, summary }
  }

  const res = await fetch('/api/book', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))

  if (res.status === 403) {
    showDeniedScreen('Доступ ограничен')
    throw new Error('Доступ ограничен')
  }

  if (res.status === 409) {
    if (data.day) {
      state.days.set(payload.date, data.day)
      renderDayView(payload.date)
      renderCalendarGrid()
    }
    const err = new Error(
      data.message || 'Этот слот только что заняли. Расписание обновлено.',
    )
    err.code = 'SLOT_TAKEN'
    throw err
  }

  if (!res.ok) {
    throw new Error(data.message || 'Не удалось создать запись.')
  }

  if (data.day) {
    state.days.set(payload.date, data.day)
  }
  return data
}

async function submitGroupParticipant(payload) {
  if (state.demoMode) {
    const events = state.demoEvents.get(payload.date) || []
    const parent = events.find(
      (ev) => ev.id === payload.parentEventId && ev.kind === 'group',
    )
    if (!parent) throw new Error('Группа не найдена. Обновите расписание.')
    events.push({
      id: `demo-participant-${Date.now()}`,
      summary: `Сборная · ${payload.fullName}`,
      description: payload.notes,
      startMin: parent.startMin,
      endMin: parent.endMin,
      startLabel: parent.startLabel,
      endLabel: parent.endLabel,
      isAllDay: false,
      kind: 'group-phone',
      parentEventId: parent.id,
      participant: {
        fullName: payload.fullName,
        phone: payload.phone,
        notes: payload.notes,
      },
      canDelete: true,
    })
    state.demoEvents.set(payload.date, events)
    const day = buildDemoDaySchedule(payload.date)
    state.days.set(payload.date, day)
    return { ok: true, day, scheduleRefreshed: true }
  }

  const res = await fetch('/api/group-participants', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 403 && data.error === 'ACCESS_DENIED') {
    showDeniedScreen('Доступ ограничен')
    throw new Error('Доступ ограничен')
  }
  if (!res.ok) throw new Error(data.message || 'Не удалось добавить участника.')
  if (data.day) state.days.set(payload.date, data.day)
  return data
}

async function deleteRecord(payload) {
  if (state.demoMode) {
    const events = state.demoEvents.get(payload.date) || []
    const existing = events.find((ev) => ev.id === payload.eventId)
    if (existing && !['individual', 'group-phone'].includes(existing.kind)) {
      throw new Error('Это событие нельзя удалить через мини-апп.')
    }
    state.demoEvents.set(
      payload.date,
      events.filter((ev) => ev.id !== payload.eventId),
    )
    const day = buildDemoDaySchedule(payload.date)
    state.days.set(payload.date, day)
    return { ok: true, day, scheduleRefreshed: true, alreadyDeleted: !existing }
  }

  const res = await fetch('/api/records', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 403 && data.error === 'ACCESS_DENIED') {
    showDeniedScreen('Доступ ограничен')
    throw new Error('Доступ ограничен')
  }
  if (!res.ok) throw new Error(data.message || 'Не удалось удалить запись.')
  if (data.day) state.days.set(payload.date, data.day)
  return data
}

/* ---------------- Rendering: Screens & Calendar ---------------- */

function showDeniedScreen(message, detectedId) {
  el.screenBoot.hidden = true
  el.screenApp.hidden = true
  el.screenDenied.hidden = false
  el.deniedMessage.textContent =
    message ||
    'Это внутреннее приложение доступно только авторизованным администраторам.'

  const uid = detectedId || tg?.initDataUnsafe?.user?.id || ''
  if (uid) {
    el.deniedIdBox.hidden = false
    el.deniedIdValue.textContent = String(uid)
  } else {
    el.deniedIdBox.hidden = true
  }

  el.btnCloseTma.hidden = !tg?.close
}

function renderSkeletonWeeks(startWeekIndex, countWeeks) {
  if (startWeekIndex === 0) {
    el.calendarWeeks.innerHTML = ''
  }
  const frag = document.createDocumentFragment()
  for (let w = 0; w < countWeeks; w += 1) {
    const monday = addDays(state.firstMonday, (startWeekIndex + w) * 7)
    const block = document.createElement('div')
    block.className = 'week-block week-block--skeleton'
    block.innerHTML = `
      <div class="week-grid">
        ${Array.from({ length: 5 })
          .map(
            () => `
          <div class="day-card day-card--skeleton" aria-hidden="true">
            <div class="skel-line skel-line--num"></div>
            <div class="skel-line skel-line--track"></div>
            <div class="skel-line skel-line--status"></div>
          </div>
        `,
          )
          .join('')}
      </div>
    `
    frag.appendChild(block)
  }
  el.calendarWeeks.appendChild(frag)
}

function removeSkeletonWeeks() {
  el.calendarWeeks
    .querySelectorAll('.week-block--skeleton')
    .forEach((node) => node.remove())
}

function renderCalendarGrid() {
  el.calendarWeeks.innerHTML = ''
  const frag = document.createDocumentFragment()

  let totalUpcomingFree = 0
  let totalUpcomingDaysWithSlots = 0
  let lastLoadedDate = state.firstMonday

  for (let w = 0; w < state.loadedWeeks; w += 1) {
    const monday = addDays(state.firstMonday, w * 7)
    const weekBlock = document.createElement('div')
    weekBlock.className = 'week-block'
    weekBlock.style.animationDelay = `${Math.min(w, 4) * 35}ms`

    const grid = document.createElement('div')
    grid.className = 'week-grid'
    grid.setAttribute('role', 'row')

    for (let d = 0; d < 5; d += 1) {
      const dateStr = addDays(monday, d)
      lastLoadedDate = dateStr
      const schedule = state.days.get(dateStr)
      const isToday = dateStr === state.today
      const isPast = dateStr < state.today
      const parts = parseDateParts(dateStr)

      if (!isPast && schedule) {
        totalUpcomingFree += schedule.independentFreeSlots
        if (schedule.independentFreeSlots > 0) totalUpcomingDaysWithSlots += 1
      }

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'day-card'
      btn.dataset.date = dateStr
      btn.setAttribute('role', 'gridcell')

      if (isToday) btn.classList.add('day-card--today')
      if (isPast) {
        btn.classList.add('day-card--past')
        btn.disabled = true
      } else if (schedule && schedule.independentFreeSlots === 0 && schedule.busyCount > 0) {
        btn.classList.add('day-card--full')
      }

      const showMonth = true
      const barsHtml = (schedule?.slots || SLOT_STARTS.map(() => ({ status: 'free' })))
        .map(
          (slot) =>
            `<span class="day-card__bar day-card__bar--${isPast ? 'past' : slot.status}"></span>`,
        )
        .join('')

      let ariaStatus = isPast ? 'Прошло' : ''
      if (!isPast && schedule) {
        if (schedule.independentFreeSlots === 0 && schedule.busyCount > 0) {
          ariaStatus = 'Занято'
        } else if (schedule.independentFreeSlots > 0) {
          ariaStatus = `${schedule.independentFreeSlots} своб.`
        } else if (isToday) {
          // If today but no free slots (all passed), show as "passed"
          ariaStatus = 'Прошло'
        }
      }

      btn.setAttribute(
        'aria-label',
        `${formatDayHeading(dateStr)}, ${ariaStatus}`,
      )

      let trackHtml = ''
      if (isPast) {
        trackHtml = `<div class="day-card__track day-card__track--past"></div>`
      } else if (schedule && schedule.independentFreeSlots === 0 && schedule.busyCount > 0) {
        trackHtml = `<div class="day-card__track ${schedule.groups?.length ? 'day-card__track--group' : 'day-card__track--full'}"></div>`
      } else if (schedule && schedule.busyIntervals && schedule.busyIntervals.length > 0) {
        const segs = schedule.busyIntervals
          .map(
            (seg) =>
              `<span class="day-card__busy-seg ${seg.kind === 'group' ? 'day-card__busy-seg--group' : ''}" style="left:${seg.leftPct}%;width:${seg.widthPct}%"></span>`,
          )
          .join('')
        trackHtml = `<div class="day-card__track day-card__track--partial">${segs}</div>`
      } else {
        trackHtml = `<div class="day-card__track day-card__track--free"></div>`
      }

      btn.innerHTML = `
        <div class="day-card__head">
          <span class="day-card__num">${parts.d}</span>
          <span class="day-card__month">${MONTHS_SHORT[parts.m - 1]}</span>
        </div>
        ${trackHtml}
        <div class="day-card__status">${ariaStatus}</div>
      `

      grid.appendChild(btn)
    }

    weekBlock.appendChild(grid)
    frag.appendChild(weekBlock)
  }

  el.calendarWeeks.appendChild(frag)


  const endParts = parseDateParts(lastLoadedDate)
  el.loadedRangeNote.textContent = `Показано ${state.loadedWeeks} ${pluralize(state.loadedWeeks, ['неделя', 'недели', 'недель'])} · по ${endParts.d} ${MONTHS_GENITIVE[endParts.m - 1]}`
}

/* ---------------- Rendering: Day Detail View ---------------- */

function openDayView(dateStr) {
  state.selectedDate = dateStr
  el.viewCalendar.hidden = true
  el.viewDay.hidden = false
  window.scrollTo({ top: 0, behavior: 'instant' })
  updateTelegramBackButton()

  if (!state.days.has(dateStr)) {
    renderDayLoadingState(dateStr)
    refreshSingleDay(dateStr, false)
  } else {
    renderDayView(dateStr)
  }
}

function openCalendarView() {
  state.selectedDate = null
  el.viewDay.hidden = true
  el.viewCalendar.hidden = false
  updateTelegramBackButton()
}

function renderDayLoadingState(dateStr) {
  el.dayTitle.textContent = formatDayHeading(dateStr)
  el.dayTodayBadge.hidden = dateStr !== state.today
  el.dayMeta.textContent = 'Загрузка расписания...'
  el.dayTimelineBusy.innerHTML = ''
  el.daySlots.innerHTML = ''
}

function deleteButtonHtml(eventId, label) {
  return `
    <button type="button" class="delete-btn" data-delete-event-id="${escapeHtml(eventId)}" aria-label="Удалить ${escapeHtml(label)}" title="Удалить запись">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v5"></path><path d="M14 11v5"></path>
      </svg>
    </button>`
}

function createGroupCard(group) {
  const card = document.createElement('article')
  card.className = 'group-card'
  card.dataset.groupId = group.id
  const timeText = group.isAllDay
    ? 'Весь день'
    : `${group.startLabel} – ${group.endLabel}`
  const participants = group.participants || []
  const countLabel = `${participants.length} ${pluralize(participants.length, ['участник', 'участника', 'участников'])}`
  const participantsHtml = participants.length
    ? `<ul class="group-card__participants">${participants
        .map(
          (participant) => `
            <li class="group-participant">
              <div class="group-participant__info">
                <span class="group-participant__name">${escapeHtml(participant.fullName)}</span>
                <span class="group-participant__phone">${escapeHtml(participant.phone)}</span>
                ${participant.notes ? `<span class="group-participant__notes">${escapeHtml(participant.notes)}</span>` : ''}
              </div>
              ${deleteButtonHtml(participant.id, `участника ${participant.fullName}`)}
            </li>`,
        )
        .join('')}</ul>`
    : '<p class="group-card__empty">Телефонных участников пока нет</p>'

  card.innerHTML = `
    <div class="group-card__header">
      <span class="group-card__time">${escapeHtml(timeText)}</span>
      <span class="slot-badge slot-badge--group">Сборная</span>
    </div>
    <h4 class="group-card__title">${escapeHtml(group.summary)}</h4>
    <div class="group-card__participants-head">
      <span>Записано по телефону</span>
      <span class="group-card__count">${countLabel}</span>
    </div>
    ${participantsHtml}
    <button type="button" class="group-card__add" data-add-group-id="${escapeHtml(group.id)}">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
      Записать по телефону
    </button>`
  return card
}

function renderDayView(dateStr) {
  const schedule = state.days.get(dateStr)
  el.dayTitle.textContent = formatDayHeading(dateStr)
  el.dayTodayBadge.hidden = dateStr !== state.today
  el.btnPrevDay.disabled = shiftWeekday(dateStr, -1) < state.today

  if (!schedule) {
    renderDayLoadingState(dateStr)
    return
  }

  if (schedule.independentFreeSlots > 0) {
    el.dayMeta.textContent = schedule.busyCount > 0 ? 'Есть свободные окна для записи' : 'День свободен'
  } else if (schedule.busyCount > 0) {
    el.dayMeta.textContent = 'Все окна заняты'
  } else {
    el.dayMeta.textContent = 'Рабочие слоты на сегодня прошли'
  }

  // Timeline busy intervals
  el.dayTimelineBusy.innerHTML = ''
  for (const seg of schedule.busyIntervals || []) {
    const bar = document.createElement('div')
    bar.className = `timeline-busy-seg ${seg.kind === 'group' ? 'timeline-busy-seg--group' : ''}`
    bar.style.left = `${seg.leftPct}%`
    bar.style.width = `${seg.widthPct}%`
    bar.title = seg.isAllDay
      ? `${seg.summary} (Весь день)`
      : `${seg.summary} (${seg.startLabel}–${seg.endLabel})`
    el.dayTimelineBusy.appendChild(bar)
  }

  // Slot cards
  el.daySlots.innerHTML = ''
  const frag = document.createDocumentFragment()
  for (const group of schedule.groups || []) {
    frag.appendChild(createGroupCard(group))
  }

  const renderedBusyEventIds = new Set()
  let i = 0
  while (i < schedule.slots.length) {
    const slot = schedule.slots[i]

    if (slot.status === 'free') {
      // Render free slot
      const card = document.createElement('button')
      card.type = 'button'
      card.className = 'slot-card slot-card--free'
      card.dataset.startTime = slot.startTime
      card.disabled = false
      card.setAttribute('aria-disabled', 'false')

      const detailHtml = `<div class="slot-card__detail">Свободное окно для записи</div>`
      const badgeHtml = `
        <span class="slot-badge slot-badge--free">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
          <span>Записать</span>
        </span>
      `

      card.innerHTML = `
        <div class="slot-card__left">
          <div class="slot-card__time-row">
            <span class="slot-card__dot" aria-hidden="true"></span>
            <span class="slot-card__time">${slot.startTime} – ${slot.endTime}</span>
            <span class="slot-card__duration">1.5 ч</span>
          </div>
          ${detailHtml}
        </div>
        <div class="slot-card__right">${badgeHtml}</div>
      `

      frag.appendChild(card)
      i++
    } else if (slot.status === 'busy' || slot.status === 'group') {
      // One calendar event can overlap several candidate slots. Render it only once,
      // but never merge distinct events, even when their summaries are identical.
      for (const ev of slot.events) {
        if (ev.kind === 'group') continue // Rendered above as an expanded blue card.
        if (renderedBusyEventIds.has(ev.id)) continue
        renderedBusyEventIds.add(ev.id)

        const startTime = ev.isAllDay ? 'Весь день' : ev.startLabel
        const endTime = ev.isAllDay ? '' : ev.endLabel
        const timeText = endTime ? `${startTime} – ${endTime}` : startTime

        const card = document.createElement('article')
        card.className = 'slot-card slot-card--busy'

        const badgeHtml = `
          <span class="slot-badge slot-badge--busy">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="11" width="16" height="10" rx="2"></rect>
              <path d="M8 11V7a4 4 0 0 1 8 0v4"></path>
            </svg>
            <span>Занято</span>
          </span>
        `

        card.innerHTML = `
          <div class="slot-card__left">
            <div class="slot-card__time-row">
              <span class="slot-card__dot" aria-hidden="true"></span>
              <span class="slot-card__time">${escapeHtml(timeText)}</span>
              <span class="slot-card__duration">Событие</span>
            </div>
            <div class="slot-card__detail">${escapeHtml(ev.summary)}</div>
          </div>
          <div class="slot-card__right ${ev.canDelete ? 'slot-card__right--actions' : ''}">
            ${badgeHtml}
            ${ev.canDelete ? deleteButtonHtml(ev.id, ev.summary) : ''}
          </div>
        `

        frag.appendChild(card)
      }
      i++
    } else {
      // Past slot
      const card = document.createElement('button')
      card.type = 'button'
      card.className = 'slot-card slot-card--past'
      card.dataset.startTime = slot.startTime
      card.disabled = true
      card.setAttribute('aria-disabled', 'true')

      const detailHtml = `<div class="slot-card__detail">Время слота уже прошло</div>`
      const badgeHtml = `<span class="slot-badge slot-badge--past">Прошло</span>`

      card.innerHTML = `
        <div class="slot-card__left">
          <div class="slot-card__time-row">
            <span class="slot-card__dot" aria-hidden="true"></span>
            <span class="slot-card__time">${slot.startTime} – ${slot.endTime}</span>
            <span class="slot-card__duration">1.5 ч</span>
          </div>
          ${detailHtml}
        </div>
        <div class="slot-card__right">${badgeHtml}</div>
      `

      frag.appendChild(card)
      i++
    }
  }

  el.daySlots.appendChild(frag)
}

/* ---------------- Sheets & Booking Form ---------------- */

function openBookingSheet(dateStr, startTime) {
  state.selectedDate = dateStr
  state.selectedSlotStart = startTime
  const endTime = SLOT_ENDS[startTime]

  el.bookingSlotBadge.textContent = `${formatDayHeading(dateStr)} · ${startTime} – ${endTime} (1.5 ч)`
  el.bookingForm.reset()
  clearBookingErrors()
  el.sheetBooking.hidden = false
  updateTelegramBackButton()
  haptic('impact', 'light')

  requestAnimationFrame(() => {
    el.inputFullName.focus()
  })
}

function openGroupParticipantSheet(groupId) {
  const schedule = state.days.get(state.selectedDate)
  const group = schedule?.groups?.find((item) => item.id === groupId)
  if (!group || !state.selectedDate) {
    showToast('Группа не найдена. Обновите расписание.', 'error')
    return
  }
  state.selectedGroupId = groupId
  const groupTime = group.isAllDay
    ? 'Весь день'
    : `${group.startLabel}–${group.endLabel}`
  el.groupSlotBadge.textContent = `${formatDayHeading(state.selectedDate)} · ${groupTime}`
  el.groupParticipantForm.reset()
  el.groupFormError.hidden = true
  el.groupFullNameError.hidden = true
  el.groupPhoneError.hidden = true
  el.groupFullName.classList.remove('is-invalid')
  el.groupPhone.classList.remove('is-invalid')
  el.sheetGroupParticipant.hidden = false
  updateTelegramBackButton()
  haptic('impact', 'light')
  requestAnimationFrame(() => el.groupFullName.focus())
}

function findDeletableRecord(eventId) {
  const schedule = state.days.get(state.selectedDate)
  if (!schedule || !state.selectedDate) return null
  for (const group of schedule.groups || []) {
    const participant = (group.participants || []).find((item) => item.id === eventId)
    if (participant) {
      return {
        eventId,
        date: state.selectedDate,
        name: participant.fullName,
        type: `Участник «${group.summary}» · ${participant.phone}`,
        time: `${formatDayHeading(state.selectedDate)} · ${group.isAllDay ? 'Весь день' : `${group.startLabel}–${group.endLabel}`}`,
      }
    }
  }
  const seen = new Set()
  for (const slot of schedule.slots || []) {
    for (const event of slot.events || []) {
      if (event.id !== eventId || seen.has(event.id) || !event.canDelete) continue
      seen.add(event.id)
      return {
        eventId,
        date: state.selectedDate,
        name: event.summary,
        type: 'Индивидуальная запись',
        time: `${formatDayHeading(state.selectedDate)} · ${event.startLabel}${event.endLabel ? `–${event.endLabel}` : ''}`,
      }
    }
  }
  return null
}

function openDeleteSheet(eventId) {
  const record = findDeletableRecord(eventId)
  if (!record) {
    showToast('Запись не найдена или удаление запрещено.', 'error')
    return
  }
  state.pendingDelete = record
  el.deleteRecordName.textContent = record.name
  el.deleteRecordType.textContent = record.type
  el.deleteRecordTime.textContent = record.time
  el.deleteFormError.hidden = true
  el.deleteFormError.textContent = ''
  el.sheetDelete.hidden = false
  updateTelegramBackButton()
  haptic('impact', 'light')
}

function setGroupSubmitLoading(isLoading) {
  state.submitting = isLoading
  el.btnSubmitGroupParticipant.disabled = isLoading
  el.btnSubmitGroupParticipant.querySelector('.btn__spinner').hidden = !isLoading
  el.btnSubmitGroupParticipant.querySelector('.btn__label').textContent = isLoading
    ? 'Добавляем...'
    : 'Добавить участника'
}

function setDeleteLoading(isLoading) {
  state.deleting = isLoading
  el.btnConfirmDelete.disabled = isLoading
  el.btnCancelDelete.disabled = isLoading
  el.btnConfirmDelete.querySelector('.btn__spinner').hidden = !isLoading
  el.btnConfirmDelete.querySelector('.btn__label').textContent = isLoading
    ? 'Удаляем...'
    : 'Удалить запись'
}

function openSetupSheet() {
  el.sheetSetup.hidden = false
  updateTelegramBackButton()
}

function closeSheet(id) {
  const sheet = document.getElementById(id)
  if (sheet) sheet.hidden = true
  updateTelegramBackButton()
}

function clearBookingErrors() {
  el.bookingFormError.hidden = true
  el.bookingFormError.textContent = ''
  el.errorFullName.hidden = true
  el.errorFullName.textContent = ''
  el.inputFullName.classList.remove('is-invalid')
}

function setSubmitLoading(isLoading) {
  state.submitting = isLoading
  el.btnSubmitBooking.disabled = isLoading
  el.btnSubmitBooking.querySelector('.btn__spinner').hidden = !isLoading
  el.btnSubmitBooking.querySelector('.btn__label').textContent = isLoading
    ? 'Сохраняем запись...'
    : 'Записать'
}

function setLoadMoreLoading(isLoading) {
  el.btnLoadMore.disabled = isLoading
  el.btnLoadMore.querySelector('.btn__label').textContent = isLoading
    ? 'Загрузка недель...'
    : 'Загрузить ещё 6 недель'
}

function showCalendarError(message) {
  el.calendarErrorText.textContent = message
  el.calendarError.hidden = false
}

function hideCalendarError() {
  el.calendarError.hidden = true
}

function showToast(message, variant = 'default') {
  clearTimeout(state.toastTimer)
  el.toast.textContent = message
  el.toast.className = 'toast'
  if (variant === 'success') el.toast.classList.add('toast--success')
  if (variant === 'error') el.toast.classList.add('toast--error')
  el.toast.hidden = false

  state.toastTimer = setTimeout(() => {
    el.toast.hidden = true
  }, 3200)
}

/* ---------------- Utilities ---------------- */

function pluralize(count, forms) {
  const mod100 = Math.abs(count) % 100
  const mod10 = mod100 % 10
  if (mod100 > 10 && mod100 < 20) return forms[2]
  if (mod10 > 1 && mod10 < 5) return forms[1]
  if (mod10 === 1) return forms[0]
  return forms[2]
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/* ---------------- Event Listeners ---------------- */

function bindEvents() {
  // Day cell click (event delegation)
  el.calendarWeeks.addEventListener('click', (event) => {
    const card = event.target.closest('.day-card[data-date]')
    if (!card || card.disabled) return
    haptic('select')
    openDayView(card.dataset.date)
  })

  // Slot, group and deletion clicks (event delegation)
  el.daySlots.addEventListener('click', (event) => {
    const deleteBtn = event.target.closest('[data-delete-event-id]')
    if (deleteBtn) {
      openDeleteSheet(deleteBtn.dataset.deleteEventId)
      return
    }
    const addGroupBtn = event.target.closest('[data-add-group-id]')
    if (addGroupBtn) {
      openGroupParticipantSheet(addGroupBtn.dataset.addGroupId)
      return
    }
    const slotBtn = event.target.closest('.slot-card--free[data-start-time]')
    if (!slotBtn || slotBtn.disabled || !state.selectedDate) return
    openBookingSheet(state.selectedDate, slotBtn.dataset.startTime)
  })

  // Load next 6 weeks
  el.btnLoadMore.addEventListener('click', () => {
    haptic('impact', 'light')
    loadWeeksRange(state.loadedWeeks, WEEKS_PER_BATCH)
  })

  // Jump to nearest day with a free slot
  el.btnNearest.addEventListener('click', () => {
    haptic('select')
    const sortedDates = Array.from(state.days.keys()).sort()
    const nearest = sortedDates.find((dateStr) => {
      if (dateStr < state.today) return false
      const day = state.days.get(dateStr)
      return day && day.independentFreeSlots > 0
    })
    if (nearest) {
      openDayView(nearest)
    } else {
      showToast('В загруженных неделях нет свободных слотов', 'error')
    }
  })

  // Refresh calendar & retry
  el.btnRefreshCalendar.addEventListener('click', () => {
    haptic('impact', 'light')
    refreshAllLoadedWeeks()
  })
  el.btnRetryCalendar.addEventListener('click', () => {
    const range = state.failedRange || { startWeekIndex: 0, countWeeks: WEEKS_PER_BATCH }
    loadWeeksRange(range.startWeekIndex, range.countWeeks)
  })

  // Day view navigation
  el.btnBackCalendar.addEventListener('click', () => {
    haptic('select')
    openCalendarView()
  })

  el.btnPrevDay.addEventListener('click', () => {
    if (!state.selectedDate) return
    const prev = shiftWeekday(state.selectedDate, -1)
    if (prev < state.today) return
    haptic('select')
    openDayView(prev)
  })

  el.btnNextDay.addEventListener('click', () => {
    if (!state.selectedDate) return
    const next = shiftWeekday(state.selectedDate, 1)
    haptic('select')
    openDayView(next)
  })

  el.btnRefreshDay.addEventListener('click', () => {
    if (!state.selectedDate) return
    haptic('impact', 'light')
    refreshSingleDay(state.selectedDate, true)
  })

  // Sheet close handlers
  document.querySelectorAll('[data-close-sheet]').forEach((node) => {
    node.addEventListener('click', () => {
      closeSheet(node.dataset.closeSheet)
    })
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!el.sheetBooking.hidden) closeSheet('sheet-booking')
      if (!el.sheetGroupParticipant.hidden) closeSheet('sheet-group-participant')
      if (!el.sheetDelete.hidden) closeSheet('sheet-delete')
      if (!el.sheetSetup.hidden) closeSheet('sheet-setup')
    }
  })

  // Setup sheet
  el.btnOpenSetup.addEventListener('click', openSetupSheet)

  // Denied screen helpers
  el.btnCopyId.addEventListener('click', async () => {
    const idText = el.deniedIdValue.textContent
    if (!idText) return
    try {
      await navigator.clipboard.writeText(idText)
      el.btnCopyId.textContent = 'Скопировано'
      setTimeout(() => {
        el.btnCopyId.textContent = 'Копировать'
      }, 1800)
    } catch {
      showToast(`Ваш ID: ${idText}`)
    }
  })

  el.btnCloseTma.addEventListener('click', () => {
    tg?.close?.()
  })

  // Booking form input validation reset
  el.inputFullName.addEventListener('input', () => {
    el.inputFullName.classList.remove('is-invalid')
    el.errorFullName.hidden = true
  })

  // Booking form submit
  el.bookingForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (state.submitting || !state.selectedDate || !state.selectedSlotStart) {
      return
    }

    clearBookingErrors()

    const fullName = el.inputFullName.value.trim()
    const phone = el.inputPhone.value.trim()
    const notes = el.inputNotes.value.trim()

    if (fullName.length < 2) {
      el.inputFullName.classList.add('is-invalid')
      el.errorFullName.textContent = 'Укажите ФИО клиента (минимум 2 символа).'
      el.errorFullName.hidden = false
      el.inputFullName.focus()
      haptic('notify', 'error')
      return
    }

    setSubmitLoading(true)
    try {
      const result = await submitBooking({
        date: state.selectedDate,
        startTime: state.selectedSlotStart,
        fullName,
        phone,
        notes,
      })

      let scheduleUpdated = result.scheduleRefreshed !== false
      if (!scheduleUpdated) {
        scheduleUpdated = await refreshSingleDay(state.selectedDate, false)
      }

      haptic('notify', 'success')
      closeSheet('sheet-booking')
      renderDayView(state.selectedDate)
      renderCalendarGrid()
      showToast(
        scheduleUpdated
          ? `${result.summary === 'Сборная' ? 'Группа «Сборная» создана' : 'Запись создана'}: ${state.selectedSlotStart}–${SLOT_ENDS[state.selectedSlotStart]}`
          : 'Запись создана, но расписание не обновилось. Нажмите «Обновить».',
        scheduleUpdated ? 'success' : 'default',
      )
    } catch (err) {
      haptic('notify', 'error')
      el.bookingFormError.textContent =
        err.message || 'Не удалось создать запись. Попробуйте ещё раз.'
      el.bookingFormError.hidden = false
      if (err.code === 'SLOT_TAKEN') {
        renderDayView(state.selectedDate)
        renderCalendarGrid()
      }
    } finally {
      setSubmitLoading(false)
    }
  })

  el.groupFullName.addEventListener('input', () => {
    el.groupFullName.classList.remove('is-invalid')
    el.groupFullNameError.hidden = true
  })
  el.groupPhone.addEventListener('input', () => {
    el.groupPhone.classList.remove('is-invalid')
    el.groupPhoneError.hidden = true
  })

  el.groupParticipantForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (state.submitting || !state.selectedDate || !state.selectedGroupId) return
    const fullName = el.groupFullName.value.trim()
    const phone = el.groupPhone.value.trim()
    const notes = el.groupNotes.value.trim()
    el.groupFormError.hidden = true
    el.groupFullNameError.hidden = true
    el.groupPhoneError.hidden = true
    el.groupFullName.classList.remove('is-invalid')
    el.groupPhone.classList.remove('is-invalid')

    if (fullName.length < 2) {
      el.groupFullName.classList.add('is-invalid')
      el.groupFullNameError.textContent = 'Укажите ФИО участника (минимум 2 символа).'
      el.groupFullNameError.hidden = false
      el.groupFullName.focus()
      return
    }
    if (!phone) {
      el.groupPhone.classList.add('is-invalid')
      el.groupPhoneError.textContent = 'Укажите телефон участника.'
      el.groupPhoneError.hidden = false
      el.groupPhone.focus()
      return
    }

    const date = state.selectedDate
    setGroupSubmitLoading(true)
    try {
      const result = await submitGroupParticipant({
        parentEventId: state.selectedGroupId,
        date,
        fullName,
        phone,
        notes,
      })
      let scheduleUpdated = result.scheduleRefreshed !== false
      if (!scheduleUpdated) scheduleUpdated = await refreshSingleDay(date, false)
      haptic('notify', 'success')
      closeSheet('sheet-group-participant')
      renderDayView(date)
      renderCalendarGrid()
      showToast(
        scheduleUpdated
          ? `Участник добавлен: ${fullName}`
          : 'Участник добавлен, но список не обновился. Нажмите «Обновить».',
        scheduleUpdated ? 'success' : 'default',
      )
    } catch (err) {
      haptic('notify', 'error')
      el.groupFormError.textContent = err.message || 'Не удалось добавить участника.'
      el.groupFormError.hidden = false
    } finally {
      setGroupSubmitLoading(false)
    }
  })

  el.btnConfirmDelete.addEventListener('click', async () => {
    if (state.deleting || !state.pendingDelete) return
    const record = { ...state.pendingDelete }
    el.deleteFormError.hidden = true
    setDeleteLoading(true)
    try {
      const result = await deleteRecord({ eventId: record.eventId, date: record.date })
      let scheduleUpdated = result.scheduleRefreshed !== false
      if (!scheduleUpdated) scheduleUpdated = await refreshSingleDay(record.date, false)
      haptic('notify', 'success')
      closeSheet('sheet-delete')
      state.pendingDelete = null
      renderDayView(record.date)
      renderCalendarGrid()
      showToast(
        scheduleUpdated
          ? result.alreadyDeleted
            ? 'Запись уже была удалена'
            : 'Запись удалена'
          : 'Запись удалена, но список не обновился. Нажмите «Обновить».',
        scheduleUpdated ? 'success' : 'default',
      )
    } catch (err) {
      haptic('notify', 'error')
      el.deleteFormError.textContent = err.message || 'Не удалось удалить запись.'
      el.deleteFormError.hidden = false
    } finally {
      setDeleteLoading(false)
    }
  })
}

/* ---------------- Bootstrap ---------------- */

async function boot() {
  initTelegramSdk()
  bindEvents()

  try {
    const { status, data } = await checkAuth()

    if (data.today) state.today = data.today
    if (data.timeZone) state.timeZone = data.timeZone

    if (!data.authorized && !data.demoMode) {
      const customMsg =
        data.reason === 'TELEGRAM_BOT_TOKEN_REQUIRED'
          ? 'Сервер не настроен: для безопасной авторизации задайте TELEGRAM_BOT_TOKEN.'
          : status === 403 && data.reason === 'NO_TELEGRAM_USER'
            ? 'Откройте приложение внутри Telegram. Доступ разрешён только администраторам из белого списка.'
            : 'Доступ ограничен. Ваш Telegram ID не найден в списке администраторов.'
      showDeniedScreen(customMsg, data.user?.id)
      return
    }

    state.demoMode = Boolean(data.demoMode && !data.authorized)
    state.adminName = data.user?.displayName || ''
    state.firstMonday = getStartingMonday(state.today)

    el.demoBanner.hidden = !state.demoMode
    el.calendarSubtitle.textContent = state.demoMode
      ? 'Пн–Пт · 11:00–17:00 · слот 1.5 ч · Демо'
      : 'Пн–Пт · 11:00–17:00 Мск'

    el.screenBoot.hidden = true
    el.screenApp.hidden = false

    await loadWeeksRange(0, WEEKS_PER_BATCH)
  } catch {
    showDeniedScreen(
      'Не удалось связаться с сервером авторизации. Проверьте подключение и попробуйте снова.',
    )
  }
}

boot()
