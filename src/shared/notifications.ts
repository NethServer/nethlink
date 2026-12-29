export type NotificationType =
  'missed_call' | 'voicemail' | 'summary_ready' | 'transcription_ready'

export type NotificationCategory = 'all' | 'calls' | 'voicemail' | 'ai'

export interface NotificationData {
  number: string
  name: string
  linkedid?: string
  uniqueid?: string
  origin?: 'direct' | 'group' | 'queue'
  origin_number?: string
  mailbox?: string
  voicemail_id?: number
  transcript_id?: number
  duration?: number
}

export interface NotificationItem {
  id: number
  type: NotificationType
  data: NotificationData
  created_at: string
  read: boolean
}

export interface NotificationPreferences {
  types: Record<NotificationType, { enabled: boolean; alert: boolean }>
  missed_call_groups: boolean
  missed_call_queues: boolean
  hide_details: boolean
  mute_in_dnd: boolean
  quiet_hours: { enabled: boolean; start: string; end: string }
}

export type NotificationAction =
  | 'call_back'
  | 'add_contact'
  | 'listen'
  | 'show_summary'
  | 'show_transcription'
  | 'copy_summary'

export interface NotificationEventTypes {
  action:
    | 'created'
    | 'updated'
    | 'removed'
    | 'read_all'
    | 'cleared'
    | 'preferences_updated'
  notification?: NotificationItem | null
  unread_count: number
  alert: boolean
}

const CATEGORY_TYPES: Record<
  Exclude<NotificationCategory, 'all'>,
  NotificationType[]
> = {
  calls: ['missed_call'],
  voicemail: ['voicemail'],
  ai: ['summary_ready', 'transcription_ready'],
}

const belongsTo = (
  item: NotificationItem,
  category: NotificationCategory,
): boolean => category === 'all' || CATEGORY_TYPES[category].includes(item.type)

const isNewer = (
  first: NotificationItem,
  second: NotificationItem,
): boolean => {
  const difference =
    Date.parse(first.created_at) - Date.parse(second.created_at)
  return difference ? difference > 0 : first.id > second.id
}

const insertByDate = (
  items: NotificationItem[],
  notification: NotificationItem,
): NotificationItem[] => {
  const others = items.filter((item) => item.id !== notification.id)
  const older = others.findIndex((item) => isNewer(notification, item))
  const index = older === -1 ? others.length : older
  return [...others.slice(0, index), notification, ...others.slice(index)]
}

export const applyNotificationEvent = (
  items: NotificationItem[],
  event: NotificationEventTypes,
  category: NotificationCategory,
): NotificationItem[] => {
  const { action, notification } = event

  if (action === 'read_all') {
    return items.map((item) => ({ ...item, read: true }))
  }
  if (action === 'cleared') {
    return []
  }
  if (!notification) {
    return items
  }

  switch (action) {
    case 'created':
      return belongsTo(notification, category)
        ? insertByDate(items, notification)
        : items
    case 'updated':
      return items.map((item) =>
        item.id === notification.id ? notification : item,
      )
    case 'removed':
      return items.filter((item) => item.id !== notification.id)
    default:
      return items
  }
}

const dayKey = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')

export const groupByDay = (
  items: NotificationItem[],
  now: Date,
): { day: 'today' | 'yesterday' | string; items: NotificationItem[] }[] => {
  const today = dayKey(now)
  const yesterday = dayKey(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
  )
  const groups = new Map<string, NotificationItem[]>()

  items.forEach((item) => {
    const date = new Date(item.created_at)
    if (Number.isNaN(date.getTime())) {
      return
    }
    const key = dayKey(date)
    const day = key === today ? 'today' : key === yesterday ? 'yesterday' : key
    groups.set(day, [...(groups.get(day) ?? []), item])
  })

  return Array.from(groups, ([day, dayItems]) => ({ day, items: dayItems }))
}

const minutesOfDay = (time: string): number | null => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

export const isQuietTime = (
  quiet: NotificationPreferences['quiet_hours'],
  now: Date,
): boolean => {
  const start = minutesOfDay(quiet.start)
  const end = minutesOfDay(quiet.end)

  if (!quiet.enabled || start === null || end === null) {
    return false
  }

  const current = now.getHours() * 60 + now.getMinutes()

  return start <= end
    ? current >= start && current < end
    : current >= start || current < end
}

export const alertKind = ({
  alert,
  pageFocused,
  dnd,
  preferences,
  now,
}: {
  alert: boolean
  pageFocused: boolean
  dnd: boolean
  preferences: NotificationPreferences
  now: Date
}): 'none' | 'toast' | 'system' => {
  if (
    !alert ||
    (dnd && preferences.mute_in_dnd) ||
    isQuietTime(preferences.quiet_hours, now)
  ) {
    return 'none'
  }

  return pageFocused ? 'toast' : 'system'
}

export const callerNumber = (data: NotificationData): string => {
  const number = data.number.trim()
  return /^<?(anonymous|unknown|unavailable|restricted)>?$/i.test(number)
    ? ''
    : number
}

export const availableActions = ({
  type,
  data,
}: NotificationItem): NotificationAction[] => {
  const number = callerNumber(data)
  const callBack: NotificationAction[] = number ? ['call_back'] : []

  switch (type) {
    case 'missed_call': {
      const knownName = Boolean(data.name) && data.name !== number
      return number && !knownName ? [...callBack, 'add_contact'] : callBack
    }
    case 'voicemail':
      return ['listen', ...callBack]
    case 'summary_ready':
      return ['show_summary', 'copy_summary']
    case 'transcription_ready':
      return ['show_transcription']
    default:
      return []
  }
}

export type NotificationSupport = 'unknown' | 'supported' | 'unsupported'

export interface KnownNotificationSupport {
  accountUID: string
  support: NotificationSupport
}

export interface NotificationPage {
  notifications: NotificationItem[]
  unread_count: number
  next_cursor: string
}

export const supportAfter = (
  current: NotificationSupport,
  status: number | undefined,
): NotificationSupport => {
  switch (status) {
    case 200:
      return 'supported'
    case 404:
      return 'unsupported'
    default:
      return current
  }
}

export const supportOf = (
  known: KnownNotificationSupport | undefined,
  accountUID: string | undefined,
): NotificationSupport =>
  known && known.accountUID === accountUID ? known.support : 'unknown'

export const replayNotificationEvents = (
  page: NotificationPage,
  events: NotificationEventTypes[],
  category: NotificationCategory = 'all',
): NotificationPage =>
  events.reduce(
    (current, event) => ({
      notifications: applyNotificationEvent(
        current.notifications,
        event,
        category,
      ),
      unread_count: event.unread_count,
      next_cursor: event.action === 'cleared' ? '' : current.next_cursor,
    }),
    page,
  )

export const appendNotificationPage = (
  items: NotificationItem[],
  page: NotificationPage,
  events: NotificationEventTypes[],
  category: NotificationCategory,
): NotificationPage => {
  const known = new Set(items.map((item) => item.id))
  const added = page.notifications.filter((item) => !known.has(item.id))
  return replayNotificationEvents(
    { ...page, notifications: [...items, ...added] },
    events,
    category,
  )
}

export const withRead = (
  items: NotificationItem[],
  ids: number[],
  read: boolean,
): NotificationItem[] =>
  items.map((item) => (ids.includes(item.id) ? { ...item, read } : item))

export const numberToCall = (data: NotificationData): string =>
  callerNumber(data).replace(/\s+/g, '')

export const callerText = (data: NotificationData): string => {
  const number = callerNumber(data)
  const name = callerNumber({ ...data, number: data.name ?? '' })
  return [name === number ? '' : name, number].filter(Boolean).join(' · ')
}

export const badgeText = (count: number | undefined): string =>
  !count ? '' : count > 99 ? '99+' : `${count}`

export const notificationPath = ({
  type,
  data,
}: NotificationItem): string | undefined => {
  switch (type) {
    case 'voicemail':
      return `/history?section=${encodeURIComponent('Voicemail inbox')}`
    case 'summary_ready':
    case 'transcription_ready':
      return data.linkedid
        ? `/history?section=Calls&summaryLinkedid=${encodeURIComponent(data.linkedid)}`
        : '/history?section=Calls'
    default:
      return undefined
  }
}

export type NotificationAlertTarget =
  { kind: 'page'; path: string } | { kind: 'list' }

export const alertTarget = (
  notification: NotificationItem,
): NotificationAlertTarget => {
  const path = notificationPath(notification)
  return path ? { kind: 'page', path } : { kind: 'list' }
}

export const hasVoicemailMessage = (
  messages: { id: number | string }[] | undefined,
  id: number,
): boolean => !!messages?.some((message) => `${message.id}` === `${id}`)

export const notificationListState = ({
  items,
  hasFailed,
  hasMore,
}: {
  items: NotificationItem[] | undefined
  hasFailed: boolean
  hasMore: boolean
}): 'rows' | 'error' | 'loading' | 'empty' => {
  if (items?.length) return 'rows'
  if (hasFailed) return 'error'
  return !items || hasMore ? 'loading' : 'empty'
}

export const notificationsToRetry = ({
  support,
  items,
  hasFailed,
  hasPreferences,
}: {
  support: NotificationSupport
  items: NotificationItem[] | undefined
  hasFailed: boolean
  hasPreferences: boolean
}): 'list' | 'preferences' | undefined => {
  if (support === 'unsupported') return undefined
  if (!items || hasFailed) return 'list'
  return hasPreferences ? undefined : 'preferences'
}

export const createPreferencesSync = ({
  read,
  save,
  apply,
  onError,
}: {
  read: () => Promise<NotificationPreferences>
  save: (
    preferences: NotificationPreferences,
  ) => Promise<NotificationPreferences>
  apply: (preferences: NotificationPreferences) => void
  onError: (e: unknown) => void
}) => {
  let current: NotificationPreferences | undefined
  let session = 0
  let lastRequest = 0
  let lastApplied = 0
  let pendingSaves = 0
  let updates = 0
  let knownUpdates = 0

  const isOutdated = () => knownUpdates < updates

  const applyAnswer = (
    preferences: NotificationPreferences,
    request: number,
    seenUpdates: number,
  ) => {
    current = preferences
    lastApplied = request
    knownUpdates = seenUpdates
    apply(preferences)
  }

  const load = async (): Promise<NotificationPreferences> => {
    const requestSession = session
    const seenUpdates = updates
    const request = ++lastRequest
    const preferences = await read()
    if (requestSession !== session) return preferences
    if (request > lastApplied) applyAnswer(preferences, request, seenUpdates)
    return current ?? preferences
  }

  const refresh = () => load().catch(onError)

  return {
    load,
    refresh,
    isOutdated,
    save: async (preferences: NotificationPreferences) => {
      const requestSession = session
      const seenUpdates = updates
      pendingSaves++
      try {
        const saved = await save(preferences)
        if (requestSession === session) {
          applyAnswer(saved, lastRequest, seenUpdates)
        }
      } finally {
        pendingSaves--
        if (!pendingSaves && isOutdated()) refresh()
      }
    },
    onUpdated: () => {
      updates++
      if (!pendingSaves) refresh()
    },
    reset: () => {
      session++
      current = undefined
      knownUpdates = updates
    },
  }
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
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
}

const keepEdits = <T>(saved: T, edited: T, latest: T): T => {
  if (typeof edited !== 'object' || edited === null) {
    return edited === saved ? latest : edited
  }
  const merged = { ...latest }
  for (const key in edited) {
    merged[key] = keepEdits(saved[key], edited[key], latest[key])
  }
  return merged
}

export const mergePreferences = (
  saved: NotificationPreferences,
  edited: NotificationPreferences,
  latest: NotificationPreferences,
): NotificationPreferences => keepEdits(saved, edited, latest)

export const quietHoursErrors = ({
  enabled,
  start,
  end,
}: NotificationPreferences['quiet_hours']): {
  start?: 'missing'
  end?: 'missing' | 'same'
} => {
  if (!enabled) return {}
  if (!start || !end) {
    return {
      ...(!start && { start: 'missing' as const }),
      ...(!end && { end: 'missing' as const }),
    }
  }
  return start === end ? { end: 'same' } : {}
}

export interface NotificationAlertSettings {
  preferences: NotificationPreferences
  dnd: boolean
}

export interface KnownNotificationAlertSettings {
  accountUID: string
  preferences?: NotificationPreferences
  dnd: boolean
}

export const mergeAlertSettings = (
  known: KnownNotificationAlertSettings | undefined,
  update: KnownNotificationAlertSettings,
): KnownNotificationAlertSettings => ({
  ...update,
  preferences:
    update.preferences ??
    (known?.accountUID === update.accountUID ? known.preferences : undefined),
})

export const alertSettingsOf = (
  known: KnownNotificationAlertSettings | undefined,
  accountUID: string | undefined,
): NotificationAlertSettings => {
  const current = known?.accountUID === accountUID ? known : undefined
  return {
    preferences: current?.preferences ?? {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      hide_details: true,
    },
    dnd: current?.dnd ?? false,
  }
}

const LOCAL_NOTICE_TYPES: NotificationType[] = ['missed_call', 'summary_ready']

export const isSystemAlertDue = ({
  event,
  support,
  settings,
  alertedIds,
  now,
}: {
  event: NotificationEventTypes
  support: NotificationSupport
  settings: NotificationAlertSettings
  alertedIds: ReadonlySet<number>
  now: Date
}): boolean => {
  const { action, alert, notification } = event
  if (
    action !== 'created' ||
    !notification ||
    alertedIds.has(notification.id) ||
    support === 'unsupported' ||
    (support === 'unknown' && LOCAL_NOTICE_TYPES.includes(notification.type))
  ) {
    return false
  }
  return alertKind({ alert, pageFocused: false, now, ...settings }) === 'system'
}

export const rememberAlertedId = (
  alertedIds: Set<number>,
  id: number,
  limit = 500,
) => {
  alertedIds.add(id)
  if (alertedIds.size > limit) {
    alertedIds.delete(alertedIds.values().next().value!)
  }
}

export interface NotificationAlertTexts {
  accountUID?: string
  title: string
  body: string
  hiddenBody: string
}
