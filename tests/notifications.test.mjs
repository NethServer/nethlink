import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  alertKind,
  alertSettingsOf,
  alertTarget,
  appendNotificationPage,
  applyNotificationEvent,
  availableActions,
  badgeText,
  callerNumber,
  callerText,
  createPreferencesSync,
  DEFAULT_NOTIFICATION_PREFERENCES,
  groupByDay,
  hasVoicemailMessage,
  isQuietTime,
  isSystemAlertDue,
  mergeAlertSettings,
  mergePreferences,
  notificationListState,
  notificationPath,
  notificationsToRetry,
  quietHoursErrors,
  rememberAlertedId,
  replayNotificationEvents,
  supportAfter,
  supportOf,
  withRead,
} from '../src/shared/notifications.ts'

process.env.TZ = 'Europe/Rome'

const item = (id, over = {}) => ({
  id,
  type: 'missed_call',
  data: { number: '0000000001', name: '' },
  created_at: '2026-12-24T10:00:00Z',
  read: false,
  ...over,
})

const event = (action, notification) => ({
  action,
  notification,
  unread_count: 0,
  alert: false,
})

const ids = (items) => items.map((i) => i.id)

const frozen = (items) => Object.freeze(items.map((i) => Object.freeze(i)))

test('a created notification goes on top, only once', () => {
  const items = frozen([item(2), item(1)])
  assert.deepEqual(
    ids(applyNotificationEvent(items, event('created', item(3)), 'all')),
    [3, 2, 1],
  )
  const again = applyNotificationEvent(
    items,
    event('created', item(1, { read: true })),
    'all',
  )
  assert.deepEqual(ids(again), [2, 1])
  assert.equal(again[1].read, true)
  assert.deepEqual(ids(items), [2, 1])
})

test('a created notification of another category is ignored', () => {
  const cases = {
    calls: ['missed_call'],
    voicemail: ['voicemail'],
    ai: ['summary_ready', 'transcription_ready'],
  }
  const types = Object.values(cases).flat()
  for (const [category, accepted] of Object.entries(cases)) {
    for (const type of types) {
      const result = applyNotificationEvent(
        [],
        event('created', item(1, { type })),
        category,
      )
      assert.equal(
        result.length,
        accepted.includes(type) ? 1 : 0,
        `${category} ${type}`,
      )
    }
  }
})

test('an unknown type belongs only to the list of all notifications', () => {
  const created = event('created', item(1, { type: 'chat_message' }))
  assert.deepEqual(ids(applyNotificationEvent([], created, 'all')), [1])
  for (const category of ['calls', 'voicemail', 'ai']) {
    assert.deepEqual(applyNotificationEvent([], created, category), [])
  }
})

test('an updated notification replaces the one in the list', () => {
  const items = frozen([item(2), item(1)])
  const result = applyNotificationEvent(
    items,
    event('updated', item(1, { read: true })),
    'all',
  )
  assert.deepEqual(
    result.map((i) => [i.id, i.read]),
    [
      [2, false],
      [1, true],
    ],
  )
  assert.equal(items[1].read, false)
  assert.deepEqual(
    ids(applyNotificationEvent(items, event('updated', item(9)), 'all')),
    [2, 1],
  )
})

test('a removed notification leaves the list', () => {
  const items = frozen([item(2), item(1)])
  assert.deepEqual(
    ids(applyNotificationEvent(items, event('removed', item(2)), 'all')),
    [1],
  )
  assert.deepEqual(ids(items), [2, 1])
})

test('read all marks every notification and cleared empties the list', () => {
  const items = frozen([item(2), item(1)])
  const read = applyNotificationEvent(items, event('read_all'), 'all')
  assert.deepEqual(
    read.map((i) => i.read),
    [true, true],
  )
  assert.equal(items[0].read, false)
  assert.deepEqual(applyNotificationEvent(items, event('cleared'), 'all'), [])
  assert.equal(items.length, 2)
})

test('updated preferences change only the counter', () => {
  const updated = {
    action: 'preferences_updated',
    notification: null,
    unread_count: 4,
    alert: false,
  }
  const items = frozen([item(2), item(1, { read: true })])
  assert.equal(applyNotificationEvent(items, updated, 'all'), items)
  const page = { notifications: items, unread_count: 1, next_cursor: 'next' }
  assert.deepEqual(replayNotificationEvents(page, [updated]), {
    ...page,
    unread_count: 4,
  })
  assert.equal(
    isSystemAlertDue({
      event: { ...updated, alert: true },
      support: 'supported',
      settings: { preferences: DEFAULT_NOTIFICATION_PREFERENCES, dnd: false },
      alertedIds: new Set(),
      now: new Date('2026-12-24T12:00:00'),
    }),
    false,
  )
})

test('notifications are grouped as today, yesterday and by date', () => {
  const items = [
    item(3, { created_at: '2026-12-24T08:00:00Z' }),
    item(2, { created_at: '2026-12-23T08:00:00Z' }),
    item(1, { created_at: '2026-12-20T08:00:00Z' }),
  ]
  const groups = groupByDay(items, new Date('2026-12-24T12:00:00Z'))
  assert.deepEqual(
    groups.map((g) => [g.day, ids(g.items)]),
    [
      ['today', [3]],
      ['yesterday', [2]],
      ['2026-12-20', [1]],
    ],
  )
  assert.deepEqual(groupByDay([], new Date()), [])
})

test('the day changes at local midnight', () => {
  const items = [
    item(2, { created_at: '2026-12-23T23:01:00Z' }),
    item(1, { created_at: '2026-12-23T22:59:00Z' }),
  ]
  const groups = groupByDay(items, new Date('2026-12-23T23:30:00Z'))
  assert.deepEqual(
    groups.map((g) => [g.day, ids(g.items)]),
    [
      ['today', [2]],
      ['yesterday', [1]],
    ],
  )
})

test('yesterday is found across a year and a daylight saving change', () => {
  const newYear = groupByDay(
    [item(1, { created_at: '2026-12-31T12:00:00Z' })],
    new Date('2027-01-01T12:00:00Z'),
  )
  assert.equal(newYear[0].day, 'yesterday')
  const dst = groupByDay(
    [item(1, { created_at: '2026-03-28T22:30:00Z' })],
    new Date('2026-03-29T22:30:00Z'),
  )
  assert.equal(dst[0].day, '2026-03-28')
})

const at = (time) => new Date(`2026-12-24T${time}:00`)
const quiet = (start, end, enabled = true) => ({ enabled, start, end })

test('quiet hours can cross midnight', () => {
  const night = quiet('20:00', '08:00')
  assert.equal(isQuietTime(night, at('20:00')), true)
  assert.equal(isQuietTime(night, at('21:00')), true)
  assert.equal(isQuietTime(night, at('00:00')), true)
  assert.equal(isQuietTime(night, at('07:59')), true)
  assert.equal(isQuietTime(night, at('08:00')), false)
  assert.equal(isQuietTime(night, at('12:00')), false)
  assert.equal(isQuietTime(night, at('19:59')), false)
})

test('quiet hours within the same day', () => {
  const lunch = quiet('12:00', '14:00')
  assert.equal(isQuietTime(lunch, at('12:00')), true)
  assert.equal(isQuietTime(lunch, at('13:59')), true)
  assert.equal(isQuietTime(lunch, at('14:00')), false)
  assert.equal(isQuietTime(lunch, at('11:59')), false)
})

test('quiet hours that are disabled, empty or invalid are never quiet', () => {
  assert.equal(isQuietTime(quiet('20:00', '08:00', false), at('21:00')), false)
  assert.equal(isQuietTime(quiet('20:00', '20:00'), at('20:00')), false)
  assert.equal(isQuietTime(quiet('', ''), at('21:00')), false)
  assert.equal(isQuietTime(quiet('20:00', ''), at('21:00')), false)
  assert.equal(isQuietTime(quiet('', '08:00'), at('07:00')), false)
  assert.equal(isQuietTime(quiet('25:00', '08:00'), at('07:00')), false)
  assert.equal(isQuietTime(quiet('20:00', 'eight'), at('21:00')), false)
})

const alertInput = (over = {}, preferences = {}) => ({
  alert: true,
  pageFocused: false,
  dnd: false,
  now: at('12:00'),
  preferences: {
    mute_in_dnd: true,
    quiet_hours: quiet('', '', false),
    ...preferences,
  },
  ...over,
})

test('the alert is a toast on the focused page and a system one otherwise', () => {
  assert.equal(alertKind(alertInput({ pageFocused: true })), 'toast')
  assert.equal(alertKind(alertInput()), 'system')
})

test('nothing is shown when the server does not ask for an alert', () => {
  assert.equal(alertKind(alertInput({ alert: false })), 'none')
  assert.equal(
    alertKind(alertInput({ alert: false, pageFocused: true })),
    'none',
  )
})

test('do not disturb mutes only when the user asked for it', () => {
  assert.equal(alertKind(alertInput({ dnd: true })), 'none')
  assert.equal(alertKind(alertInput({ dnd: true, pageFocused: true })), 'none')
  assert.equal(
    alertKind(alertInput({ dnd: true }, { mute_in_dnd: false })),
    'system',
  )
})

test('quiet hours mute every alert', () => {
  const preferences = { quiet_hours: quiet('20:00', '08:00') }
  assert.equal(alertKind(alertInput({ now: at('21:00') }, preferences)), 'none')
  assert.equal(
    alertKind(alertInput({ now: at('21:00'), pageFocused: true }, preferences)),
    'none',
  )
  assert.equal(
    alertKind(alertInput({ now: at('12:00') }, preferences)),
    'system',
  )
})

test('a missed call can be called back and added to the phonebook', () => {
  assert.deepEqual(availableActions(item(1)), ['call_back', 'add_contact'])
  const sameAsNumber = item(1, {
    data: { number: '0000000001', name: '0000000001' },
  })
  assert.deepEqual(availableActions(sameAsNumber), ['call_back', 'add_contact'])
  const known = item(1, { data: { number: '0000000001', name: 'Mario Rossi' } })
  assert.deepEqual(availableActions(known), ['call_back'])
})

test('the actions of the other types', () => {
  assert.deepEqual(availableActions(item(1, { type: 'voicemail' })), [
    'listen',
    'call_back',
  ])
  assert.deepEqual(availableActions(item(1, { type: 'summary_ready' })), [
    'show_summary',
    'copy_summary',
  ])
  assert.deepEqual(availableActions(item(1, { type: 'transcription_ready' })), [
    'show_transcription',
  ])
  assert.deepEqual(availableActions(item(1, { type: 'chat_message' })), [])
})

test('an anonymous number cannot be called back or added', () => {
  const data = { number: '', name: '' }
  assert.deepEqual(availableActions(item(1, { data })), [])
  assert.deepEqual(
    availableActions(item(1, { data: { number: '', name: 'Anonymous' } })),
    [],
  )
  assert.deepEqual(availableActions(item(1, { type: 'voicemail', data })), [
    'listen',
  ])
})

test('placeholders of hidden callers are not numbers', () => {
  const placeholders = [
    '',
    '  ',
    'anonymous',
    'Anonymous',
    '<unknown>',
    'UNAVAILABLE',
    ' <restricted> ',
  ]
  for (const number of placeholders) {
    const data = { number, name: '' }
    assert.equal(callerNumber(data), '', number)
    assert.deepEqual(availableActions(item(1, { data })), [], number)
    assert.deepEqual(
      availableActions(item(1, { type: 'voicemail', data })),
      ['listen'],
      number,
    )
  }
})

test('a real number is only trimmed', () => {
  assert.equal(
    callerNumber({ number: '+39 000 000001', name: '' }),
    '+39 000 000001',
  )
  assert.equal(callerNumber({ number: ' 0000000001 ', name: '' }), '0000000001')
  const padded = item(1, {
    data: { number: ' 0000000001 ', name: '0000000001' },
  })
  assert.deepEqual(availableActions(padded), ['call_back', 'add_contact'])
})

const createdAt = (id, time) =>
  item(id, { created_at: `2026-12-24T${time}:00Z` })

const create = (items, notification) =>
  ids(
    applyNotificationEvent(
      frozen(items),
      event('created', notification),
      'all',
    ),
  )

test('an older notification created later goes to its place', () => {
  const items = [createdAt(5, '12:00'), createdAt(4, '10:00')]
  assert.deepEqual(create(items, createdAt(6, '11:00')), [5, 6, 4])
  assert.deepEqual(create(items, createdAt(6, '09:00')), [5, 4, 6])
  assert.deepEqual(create(items, createdAt(6, '13:00')), [6, 5, 4])
  assert.deepEqual(create(items, createdAt(4, '13:00')), [4, 5])
})

test('the id orders notifications with equal or invalid dates', () => {
  const items = [createdAt(5, '10:00'), createdAt(3, '10:00')]
  assert.deepEqual(create(items, createdAt(4, '10:00')), [5, 4, 3])
  assert.deepEqual(create(items, item(4, { created_at: '' })), [5, 4, 3])
  assert.deepEqual(
    create([item(5, { created_at: 'x' })], createdAt(6, '09:00')),
    [6, 5],
  )
})

test('items of the same day keep their order and malformed dates are skipped', () => {
  const items = [
    createdAt(1, '08:00'),
    item(2, { created_at: 'yesterday' }),
    createdAt(3, '09:00'),
    item(4, { created_at: '' }),
  ]
  const groups = groupByDay(items, new Date('2026-12-24T12:00:00Z'))
  assert.deepEqual(
    groups.map((g) => [g.day, ids(g.items)]),
    [['today', [1, 3]]],
  )
})

test('the answer of the server tells whether it has the notification center', () => {
  for (const current of ['unknown', 'supported', 'unsupported']) {
    assert.equal(supportAfter(current, 200), 'supported')
    assert.equal(supportAfter(current, 404), 'unsupported')
    for (const status of [500, 502, 401, 403, undefined]) {
      assert.equal(supportAfter(current, status), current, `${status}`)
    }
  }
})

test('the last known support is valid only for its account', () => {
  const uid = 'pbx.invalid@mario'
  for (const support of ['unknown', 'supported', 'unsupported']) {
    const known = { accountUID: uid, support }
    assert.equal(supportOf(known, uid), support)
    assert.equal(supportOf(known, 'pbx.invalid@luigi'), 'unknown')
    assert.equal(supportOf(known, undefined), 'unknown')
  }
  assert.equal(supportOf(undefined, uid), 'unknown')
  assert.equal(supportOf(undefined, undefined), 'unknown')
})

const page = (notifications, unread_count) => ({
  notifications: frozen(notifications),
  unread_count,
  next_cursor: 'next',
})

test('without events the page of the server is kept as it is', () => {
  const answer = page([item(2), item(1)], 40)
  assert.deepEqual(replayNotificationEvents(answer, []), answer)
})

test('events received during the request are not undone by its answer', () => {
  const events = [
    { ...event('created', createdAt(3, '11:00')), unread_count: 41 },
    { ...event('updated', item(2, { read: true })), unread_count: 40 },
    { ...event('removed', item(1)), unread_count: 39 },
  ]
  const result = replayNotificationEvents(page([item(2), item(1)], 40), events)
  assert.deepEqual(
    result.notifications.map((i) => [i.id, i.read]),
    [
      [3, false],
      [2, true],
    ],
  )
  assert.equal(result.unread_count, 39)
  assert.equal(result.next_cursor, 'next')
})

test('an event already in the answer is not added twice', () => {
  const events = [{ ...event('created', item(2)), unread_count: 0 }]
  const result = replayNotificationEvents(page([item(2), item(1)], 2), events)
  assert.deepEqual(ids(result.notifications), [2, 1])
  assert.equal(result.unread_count, 0)
})

test('events received during the request follow the chosen category', () => {
  const events = [
    { ...event('created', item(3, { type: 'voicemail' })), unread_count: 3 },
    { ...event('created', item(4)), unread_count: 4 },
  ]
  const result = replayNotificationEvents(page([item(2)], 2), events, 'calls')
  assert.deepEqual(ids(result.notifications), [4, 2])
  assert.equal(result.unread_count, 4)
})

test('the next page goes under the loaded one, without doubles', () => {
  const loaded = frozen([item(5), item(4, { read: true })])
  const next = { ...page([item(4), item(3), item(2)], 9), next_cursor: 'more' }
  const result = appendNotificationPage(loaded, next, [], 'all')
  assert.deepEqual(ids(result.notifications), [5, 4, 3, 2])
  assert.equal(result.notifications[1].read, true)
  assert.equal(result.unread_count, 9)
  assert.equal(result.next_cursor, 'more')
})

test('events received while loading the next page are kept', () => {
  const events = [
    { ...event('removed', item(3)), unread_count: 8 },
    { ...event('updated', item(2, { read: true })), unread_count: 7 },
  ]
  const result = appendNotificationPage(
    frozen([item(5)]),
    page([item(3), item(2)], 9),
    events,
    'all',
  )
  assert.deepEqual(
    result.notifications.map((i) => [i.id, i.read]),
    [
      [5, false],
      [2, true],
    ],
  )
  assert.equal(result.unread_count, 7)
})

test('a next page asked before everything was removed stays empty', () => {
  const events = [{ ...event('cleared'), unread_count: 0 }]
  const result = appendNotificationPage([], page([item(1)], 1), events, 'all')
  assert.deepEqual(result.notifications, [])
  assert.equal(result.next_cursor, '')
})

test('the read state changes only for the given notifications', () => {
  const items = frozen([item(3), item(2, { read: true }), item(1)])
  assert.deepEqual(
    withRead(items, [3], true).map((i) => i.read),
    [true, true, false],
  )
  assert.deepEqual(
    withRead(items, [2, 9], false).map((i) => i.read),
    [false, false, false],
  )
})

test('the caller is the name and the number, without repeating them', () => {
  const caller = (number, name) => callerText({ number, name })
  assert.equal(caller('0000000001', 'Anna Prova'), 'Anna Prova · 0000000001')
  assert.equal(caller('0000000001', ''), '0000000001')
  assert.equal(caller('0000000001', '0000000001'), '0000000001')
  assert.equal(caller('', 'Anna Prova'), 'Anna Prova')
  assert.equal(caller('anonymous', 'Anonymous'), '')
  assert.equal(caller('', ''), '')
})

test('the counter is hidden at zero and stops at 99+', () => {
  assert.equal(badgeText(undefined), '')
  assert.equal(badgeText(0), '')
  assert.equal(badgeText(7), '7')
  assert.equal(badgeText(99), '99')
  assert.equal(badgeText(100), '99+')
})

test('summaries, transcriptions and voicemails have a page of the CTI', () => {
  const summary = item(1, {
    type: 'summary_ready',
    data: { number: '1', name: '', linkedid: '17 6.1&a' },
  })
  const path = '/history?section=Calls&summaryLinkedid=17%206.1%26a'
  assert.equal(notificationPath(summary), path)
  assert.equal(
    notificationPath({ ...summary, type: 'transcription_ready' }),
    path,
  )
  assert.equal(
    notificationPath({ ...summary, data: { number: '1', name: '' } }),
    '/history?section=Calls',
  )
  assert.equal(
    notificationPath(item(1, { type: 'voicemail' })),
    '/history?section=Voicemail%20inbox',
  )
  assert.equal(notificationPath(item(1)), undefined)
  assert.equal(notificationPath(item(1, { type: 'fax' })), undefined)
})

test('a click on the alert opens the page of the CTI, or the list', () => {
  assert.deepEqual(alertTarget(item(1, { type: 'voicemail' })), {
    kind: 'page',
    path: '/history?section=Voicemail%20inbox',
  })
  assert.deepEqual(alertTarget(item(1, { type: 'fax' })), { kind: 'list' })
})

test('a click on the alert of a missed call never dials', () => {
  for (const number of ['0000000001', '+39 000 1', 'anonymous', '']) {
    const missed = item(1, { data: { number, name: '' } })
    assert.deepEqual(alertTarget(missed), { kind: 'list' }, number)
  }
})

test('the default preferences alert for everything but transcriptions', () => {
  assert.deepEqual(DEFAULT_NOTIFICATION_PREFERENCES, {
    types: {
      missed_call: { enabled: true, alert: true },
      voicemail: { enabled: true, alert: true },
      summary_ready: { enabled: true, alert: true },
      transcription_ready: { enabled: false, alert: true },
    },
    missed_call_groups: true,
    missed_call_queues: true,
    hide_details: false,
    mute_in_dnd: true,
    quiet_hours: { enabled: false, start: '', end: '' },
  })
})

const UNKNOWN_PREFERENCES = {
  ...DEFAULT_NOTIFICATION_PREFERENCES,
  hide_details: true,
}

test('the alert settings of another account are ignored', () => {
  const preferences = {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    hide_details: true,
  }
  const known = { accountUID: 'a', preferences, dnd: true }
  assert.deepEqual(alertSettingsOf(known, 'a'), { preferences, dnd: true })
  const defaults = { preferences: UNKNOWN_PREFERENCES, dnd: false }
  assert.deepEqual(alertSettingsOf(known, 'b'), defaults)
  assert.deepEqual(alertSettingsOf(undefined, 'a'), defaults)
  assert.deepEqual(alertSettingsOf(known, undefined), defaults)
})

test('the details are hidden while the preferences are not known', () => {
  assert.deepEqual(alertSettingsOf({ accountUID: 'a', dnd: true }, 'a'), {
    preferences: UNKNOWN_PREFERENCES,
    dnd: true,
  })
  const known = {
    accountUID: 'a',
    preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    dnd: false,
  }
  assert.equal(alertSettingsOf(known, 'a').preferences.hide_details, false)
})

test('a window that loads again does not forget the preferences', () => {
  const preferences = {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    hide_details: true,
  }
  const known = { accountUID: 'a', preferences, dnd: true }
  assert.deepEqual(mergeAlertSettings(known, { accountUID: 'a', dnd: false }), {
    accountUID: 'a',
    preferences,
    dnd: false,
  })
  assert.deepEqual(mergeAlertSettings(known, { accountUID: 'b', dnd: false }), {
    accountUID: 'b',
    preferences: undefined,
    dnd: false,
  })
})

test('a system alert is due once, for a created notification', () => {
  const now = new Date('2026-12-24T10:00:00')
  const settings = { preferences: DEFAULT_NOTIFICATION_PREFERENCES, dnd: false }
  const created = { ...event('created', item(1)), alert: true }
  const due = (over = {}, input = {}) =>
    isSystemAlertDue({
      event: { ...created, ...over },
      support: 'supported',
      settings,
      alertedIds: new Set(),
      now,
      ...input,
    })
  assert.equal(due(), true)
  assert.equal(due({ alert: false }), false)
  assert.equal(due({ action: 'updated' }), false)
  assert.equal(due({ notification: undefined }), false)
  assert.equal(due({}, { alertedIds: new Set([1]) }), false)
  assert.equal(due({}, { settings: { ...settings, dnd: true } }), false)
  assert.equal(due({}, { support: 'unsupported' }), false)
})

test('before the first answer only the types without a local notice alert', () => {
  const due = (type) =>
    isSystemAlertDue({
      event: { ...event('created', item(1, { type })), alert: true },
      support: 'unknown',
      settings: { preferences: DEFAULT_NOTIFICATION_PREFERENCES, dnd: false },
      alertedIds: new Set(),
      now: new Date('2026-12-24T10:00:00'),
    })
  assert.equal(due('missed_call'), false)
  assert.equal(due('summary_ready'), false)
  assert.equal(due('voicemail'), true)
  assert.equal(due('transcription_ready'), true)
})

test('only the last alerted notifications are remembered', () => {
  const alerted = new Set()
  for (const id of [1, 2, 3, 3, 4]) rememberAlertedId(alerted, id, 3)
  assert.deepEqual([...alerted], [2, 3, 4])
})

test('a failed load is an error only without rows', () => {
  const state = (items, hasFailed, hasMore) =>
    notificationListState({ items, hasFailed, hasMore })
  assert.equal(state(undefined, false, false), 'loading')
  assert.equal(state(undefined, true, false), 'error')
  assert.equal(state([], false, false), 'empty')
  assert.equal(state([], false, true), 'loading')
  assert.equal(state([], true, false), 'error')
  assert.equal(state([], true, true), 'error')
  assert.equal(state([item(1)], true, true), 'rows')
  assert.equal(state([item(1)], false, false), 'rows')
})

test('the interval loads again only what is missing or failed', () => {
  const retry = (over) =>
    notificationsToRetry({
      support: 'supported',
      items: [],
      hasFailed: false,
      hasPreferences: true,
      ...over,
    })
  assert.equal(retry({}), undefined)
  assert.equal(retry({ items: undefined }), 'list')
  assert.equal(retry({ hasFailed: true }), 'list')
  assert.equal(retry({ items: [item(1)], hasFailed: true }), 'list')
  assert.equal(retry({ hasPreferences: false }), 'preferences')
  assert.equal(retry({ support: 'unknown', items: undefined }), 'list')
  assert.equal(
    retry({ support: 'unsupported', items: undefined, hasFailed: true }),
    undefined,
  )
})

test('a voicemail message exists when the server lists its id', () => {
  const messages = [{ id: 7 }, { id: '8' }]
  assert.equal(hasVoicemailMessage(messages, 7), true)
  assert.equal(hasVoicemailMessage(messages, 8), true)
  assert.equal(hasVoicemailMessage(messages, 9), false)
  assert.equal(hasVoicemailMessage(undefined, 7), false)
})

test('enabled quiet hours need a start and a different end', () => {
  const errors = (start, end, enabled = true) =>
    quietHoursErrors({ enabled, start, end })
  assert.deepEqual(errors('22:00', '07:00'), {})
  assert.deepEqual(errors('09:00', '18:00'), {})
  assert.deepEqual(errors('', ''), { start: 'missing', end: 'missing' })
  assert.deepEqual(errors('', '07:00'), { start: 'missing' })
  assert.deepEqual(errors('22:00', ''), { end: 'missing' })
  assert.deepEqual(errors('22:00', '22:00'), { end: 'same' })
  assert.deepEqual(errors('22:00', '22:00', false), {})
  assert.deepEqual(errors('', '', false), {})
})

test('only the edited preferences replace the ones changed elsewhere', () => {
  const saved = DEFAULT_NOTIFICATION_PREFERENCES
  const edited = {
    ...saved,
    types: {
      ...saved.types,
      voicemail: { ...saved.types.voicemail, alert: false },
    },
    quiet_hours: { enabled: true, start: '22:00', end: '07:00' },
  }
  const latest = {
    ...saved,
    types: {
      ...saved.types,
      voicemail: { ...saved.types.voicemail, enabled: false },
      missed_call: { ...saved.types.missed_call, alert: false },
    },
    hide_details: !saved.hide_details,
    quiet_hours: { enabled: false, start: '21:00', end: '06:00' },
  }

  assert.deepEqual(mergePreferences(saved, edited, latest), {
    ...saved,
    types: {
      ...saved.types,
      voicemail: { enabled: false, alert: false },
      missed_call: { ...saved.types.missed_call, alert: false },
    },
    hide_details: !saved.hide_details,
    quiet_hours: { enabled: true, start: '22:00', end: '07:00' },
  })
  assert.deepEqual(mergePreferences(saved, saved, latest), latest)
  assert.deepEqual(mergePreferences(saved, edited, saved), edited)
})

const preferencesSync = () => {
  const reads = []
  const saves = []
  const applied = []
  const errors = []
  const request = (list) =>
    new Promise((resolve, reject) => list.push({ resolve, reject }))
  const sync = createPreferencesSync({
    read: () => request(reads),
    save: () => request(saves),
    apply: (preferences) => applied.push(preferences),
    onError: (e) => errors.push(e),
  })
  return { sync, reads, saves, applied, errors }
}

const settled = () => new Promise((resolve) => setImmediate(resolve))

test('preferences updated elsewhere are read once and applied', async () => {
  const { sync, reads, applied } = preferencesSync()
  sync.onUpdated()
  assert.equal(sync.isOutdated(), true)
  reads[0].resolve('new')
  await settled()
  assert.deepEqual(applied, ['new'])
  assert.equal(sync.isOutdated(), false)
  assert.equal(reads.length, 1)
})

test('preferences read for the dialog are applied and returned', async () => {
  const { sync, reads, applied } = preferencesSync()
  const loaded = sync.load()
  reads[0].resolve('fresh')
  assert.equal(await loaded, 'fresh')
  assert.deepEqual(applied, ['fresh'])
  const failed = sync.load()
  reads[1].reject(new Error('offline'))
  await assert.rejects(failed)
  assert.deepEqual(applied, ['fresh'])
})

test('an answer older than the applied one is dropped', async () => {
  const { sync, reads, applied } = preferencesSync()
  const first = sync.load()
  const second = sync.load()
  reads[1].resolve('new')
  assert.equal(await second, 'new')
  reads[0].resolve('old')
  assert.equal(await first, 'new')
  assert.deepEqual(applied, ['new'])
})

test('an answer older than a save is dropped', async () => {
  const { sync, reads, saves, applied } = preferencesSync()
  const loaded = sync.load()
  const saved = sync.save('mine')
  saves[0].resolve('mine')
  await saved
  reads[0].resolve('old')
  assert.equal(await loaded, 'mine')
  assert.deepEqual(applied, ['mine'])
  assert.equal(reads.length, 1)
})

test('an update during a save is read when the save ends', async () => {
  const { sync, reads, saves, applied } = preferencesSync()
  const saved = sync.save('mine')
  sync.onUpdated()
  sync.onUpdated()
  assert.equal(reads.length, 0)
  saves[0].resolve('mine')
  await saved
  assert.deepEqual(applied, ['mine'])
  assert.equal(reads.length, 1)
  reads[0].resolve('last')
  await settled()
  assert.deepEqual(applied, ['mine', 'last'])
  assert.equal(sync.isOutdated(), false)
  assert.equal(reads.length, 1)
})

test('an update during a failed save is read too', async () => {
  const { sync, reads, saves, applied } = preferencesSync()
  const saved = sync.save('mine')
  sync.onUpdated()
  saves[0].reject(new Error('timeout'))
  await assert.rejects(saved)
  reads[0].resolve('last')
  await settled()
  assert.deepEqual(applied, ['last'])
})

test('preferences stay outdated until they are read after the update', async () => {
  const { sync, reads, applied, errors } = preferencesSync()
  sync.load()
  sync.onUpdated()
  reads[0].resolve('old')
  reads[1].reject(new Error('offline'))
  await settled()
  assert.equal(errors.length, 1)
  assert.deepEqual(applied, ['old'])
  assert.equal(sync.isOutdated(), true)
  const retried = sync.load()
  reads[2].resolve('new')
  await retried
  assert.deepEqual(applied, ['old', 'new'])
  assert.equal(sync.isOutdated(), false)
})

test('answers for the previous account are dropped', async () => {
  const { sync, reads, saves, applied } = preferencesSync()
  const loaded = sync.load()
  const saved = sync.save('mine')
  sync.onUpdated()
  sync.reset()
  assert.equal(sync.isOutdated(), false)
  reads[0].resolve('old')
  saves[0].resolve('mine')
  await Promise.all([loaded, saved])
  assert.deepEqual(applied, [])
  assert.equal(reads.length, 1)
})
