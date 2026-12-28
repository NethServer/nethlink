import { useNethlinkData, useSharedState } from '@renderer/store'
import { IPC_EVENTS } from '@shared/constants'
import {
  appendNotificationPage,
  applyNotificationEvent,
  hasVoicemailMessage,
  NotificationCategory,
  NotificationEventTypes,
  NotificationItem,
  NotificationPreferences,
  notificationsToRetry,
  NotificationSupport,
  replayNotificationEvents,
  supportAfter,
  withRead,
} from '@shared/notifications'
import { Log } from '@shared/utils/logger'
import { getAccountUID } from '@shared/utils/utils'
import { t } from 'i18next'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useLoggedNethVoiceAPI } from './useLoggedNethVoiceAPI'
import { useRefState } from './useRefState'

export interface NotificationError {
  title: string
  isNetworkError: boolean
  description?: string
}

export const useNotificationCenter = () => {
  const [account] = useSharedState('account')
  const [connection] = useSharedState('connection')
  const [notifications, setNotifications] = useNethlinkData('notifications')
  const notificationsRef = useRef(notifications)
  notificationsRef.current = notifications
  const [unreadNotifications, setUnreadNotifications] = useNethlinkData(
    'unreadNotifications',
  )
  const [notificationPreferences, setNotificationPreferences] = useNethlinkData(
    'notificationPreferences',
  )
  const preferencesRef = useRef(notificationPreferences)
  preferencesRef.current = notificationPreferences
  const supportState = useNethlinkData('notificationSupport')
  const [notificationSupport, setNotificationSupport] =
    useRefState(supportState)
  const [category, setCategory] = useState<NotificationCategory>('all')
  const categoryRef = useRef(category)
  const [nextCursor, setNextCursor] = useState('')
  const nextCursorRef = useRef(nextCursor)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<NotificationError>()
  const loadErrorRef = useRef(loadError)
  const [actionError, setActionError] = useState<NotificationError>()
  const { NethVoiceAPI } = useLoggedNethVoiceAPI()
  const apiRef = useRef(NethVoiceAPI)
  apiRef.current = NethVoiceAPI
  const lastRequest = useRef(0)
  const lastConfirmedRequest = useRef(0)
  const lastPreferencesRequest = useRef(0)
  const eventsDuringRequest = useRef<NotificationEventTypes[]>()
  const eventsDuringLoadMore = useRef<NotificationEventTypes[]>()

  const accountUID = account ? getAccountUID(account) : undefined
  const accountUIDRef = useRef(accountUID)
  accountUIDRef.current = accountUID

  function resetNotifications() {
    setNotifications(undefined)
    setUnreadNotifications(0)
    setNotificationPreferences(undefined)
    resetPaging()
    setActionError(undefined)
  }

  function updateNextCursor(cursor: string) {
    nextCursorRef.current = cursor
    setNextCursor(cursor)
  }

  function updateLoadError(error: NotificationError | undefined) {
    loadErrorRef.current = error
    setLoadError(error)
  }

  function resetPaging() {
    updateNextCursor('')
    updateLoadError(undefined)
    setIsLoadingMore(false)
    eventsDuringLoadMore.current = undefined
  }

  function updateSupport(support: NotificationSupport) {
    setNotificationSupport(support)
    if (support === 'unsupported') resetNotifications()
    window.electron.send(
      IPC_EVENTS.UPDATE_NOTIFICATION_SUPPORT,
      accountUIDRef.current,
      support,
    )
  }

  async function loadList(): Promise<boolean> {
    const requestAccountUID = accountUIDRef.current
    const requestCategory = categoryRef.current
    const isSameAccount = () => requestAccountUID === accountUIDRef.current
    const request = ++lastRequest.current
    const isOutdated = () => request !== lastRequest.current
    const events: NotificationEventTypes[] = []
    eventsDuringRequest.current = events
    if (loadErrorRef.current && !notificationsRef.current?.length) {
      setNotifications(undefined)
    }
    updateLoadError(undefined)

    try {
      const answer = await apiRef.current.Notifications.list({
        category: requestCategory,
      })
      if (!isSameAccount()) return false
      const page = replayNotificationEvents(answer, events, requestCategory)
      lastConfirmedRequest.current = Math.max(
        lastConfirmedRequest.current,
        request,
      )
      updateSupport('supported')
      if (isOutdated()) return false
      setNotifications(page.notifications)
      setUnreadNotifications(page.unread_count)
      resetPaging()
      updateNextCursor(page.next_cursor)
      return true
    } catch (e: any) {
      if (!isSameAccount()) return false
      Log.warning('error during NethVoiceAPI.Notifications.list', e)
      if (request > lastConfirmedRequest.current) {
        updateSupport(
          supportAfter(notificationSupport.current ?? 'unknown', e?.status),
        )
      }
      if (!isOutdated() && notificationSupport.current !== 'unsupported') {
        updateLoadError(
          errorOf(t('Notifications.Cannot retrieve notifications'), e),
        )
      }
      return false
    } finally {
      if (!isOutdated()) {
        eventsDuringRequest.current = undefined
      }
    }
  }

  async function loadPreferences() {
    const requestAccountUID = accountUIDRef.current
    const request = ++lastPreferencesRequest.current
    try {
      const preferences = await apiRef.current.Notifications.preferences()
      if (
        request === lastPreferencesRequest.current &&
        requestAccountUID === accountUIDRef.current
      ) {
        setNotificationPreferences(preferences)
      }
    } catch (e) {
      Log.warning('error during NethVoiceAPI.Notifications.preferences', e)
    }
  }

  async function loadNotifications() {
    if (await loadList()) await loadPreferences()
  }

  function retryNotifications() {
    if (eventsDuringRequest.current) return
    const missing = notificationsToRetry({
      support: notificationSupport.current ?? 'unknown',
      items: notificationsRef.current,
      hasFailed: !!loadErrorRef.current,
      hasPreferences: !!preferencesRef.current,
    })
    if (missing === 'list') {
      loadNotifications()
    } else if (missing === 'preferences') {
      loadPreferences()
    }
  }

  async function loadMore() {
    if (
      !nextCursorRef.current ||
      eventsDuringLoadMore.current ||
      eventsDuringRequest.current
    ) {
      return
    }
    const request = lastRequest.current
    const events: NotificationEventTypes[] = []
    eventsDuringLoadMore.current = events
    setIsLoadingMore(true)

    try {
      const answer = await apiRef.current.Notifications.list({
        category: categoryRef.current,
        cursor: nextCursorRef.current,
      })
      if (request !== lastRequest.current) return
      const page = appendNotificationPage(
        notificationsRef.current ?? [],
        answer,
        events,
        categoryRef.current,
      )
      setNotifications(page.notifications)
      setUnreadNotifications(page.unread_count)
      updateNextCursor(page.next_cursor)
    } catch (e) {
      Log.warning('error during NethVoiceAPI.Notifications.list', e)
      if (request === lastRequest.current) {
        const showError = notificationsRef.current?.length
          ? setActionError
          : updateLoadError
        showError(errorOf(t('Notifications.Cannot retrieve notifications'), e))
      }
    } finally {
      if (eventsDuringLoadMore.current === events) {
        eventsDuringLoadMore.current = undefined
        setIsLoadingMore(false)
      }
    }
  }

  async function savePreferences(preferences: NotificationPreferences) {
    const requestAccountUID = accountUIDRef.current
    lastPreferencesRequest.current++
    const saved =
      await apiRef.current.Notifications.savePreferences(preferences)
    if (requestAccountUID !== accountUIDRef.current) return
    lastPreferencesRequest.current++
    setNotificationPreferences(saved)
  }

  function onNotification(event: NotificationEventTypes) {
    eventsDuringRequest.current?.push(event)
    eventsDuringLoadMore.current?.push(event)
    if (notificationSupport.current === 'supported') {
      if (event.action === 'cleared') {
        updateNextCursor('')
        updateLoadError(undefined)
      }
      setNotifications(
        (p) => p && applyNotificationEvent(p, event, categoryRef.current),
      )
      setUnreadNotifications(event.unread_count)
    }
    if (!eventsDuringRequest.current && !notificationsRef.current) {
      loadNotifications()
    }
  }

  function selectCategory(selected: NotificationCategory) {
    if (selected === categoryRef.current) return
    categoryRef.current = selected
    setCategory(selected)
    setNotifications(undefined)
    resetPaging()
    loadList()
  }

  function errorOf(title: string, e: any): NotificationError {
    return { title, isNetworkError: !e?.status }
  }

  function withoutNotification(id: number) {
    setNotifications((p) => p?.filter((item) => item.id !== id))
  }

  async function runAction({
    call,
    errorTitle,
    onError,
    onGone,
  }: {
    call: () => Promise<unknown>
    errorTitle: string
    onError?: () => void
    onGone?: () => void
  }): Promise<boolean> {
    const actionAccountUID = accountUIDRef.current
    setActionError(undefined)
    try {
      await call()
      return actionAccountUID === accountUIDRef.current
    } catch (e: any) {
      if (actionAccountUID !== accountUIDRef.current) return false
      Log.warning('error during a notification action', e)
      if (onGone && e?.status === 404) {
        onGone()
        return true
      }
      onError?.()
      setActionError(errorOf(errorTitle, e))
      return false
    }
  }

  async function setRead(id: number, read: boolean) {
    const wasRead = notificationsRef.current?.find((i) => i.id === id)?.read
    setNotifications((p) => p && withRead(p, [id], read))
    await runAction({
      call: () => apiRef.current.Notifications.setRead(id, read),
      errorTitle: read
        ? t('Notifications.Cannot mark notification as read')
        : t('Notifications.Cannot mark notification as unread'),
      onGone: () => withoutNotification(id),
      onError: () => {
        if (wasRead !== undefined) {
          setNotifications((p) => p && withRead(p, [id], wasRead))
        }
      },
    })
  }

  function markAsRead(item: NotificationItem) {
    if (!item.read) setRead(item.id, true)
  }

  async function markAllRead() {
    const unreadIds = (notificationsRef.current ?? [])
      .filter((item) => !item.read)
      .map((item) => item.id)
    setNotifications((p) => p && withRead(p, unreadIds, true))
    await runAction({
      call: () => apiRef.current.Notifications.markAllRead(),
      errorTitle: t('Notifications.Cannot mark all notifications as read'),
      onError: () =>
        setNotifications((p) => p && withRead(p, unreadIds, false)),
    })
  }

  async function remove(notification: NotificationItem) {
    const { id } = notification
    withoutNotification(id)
    await runAction({
      call: () => apiRef.current.Notifications.remove(id),
      errorTitle: t('Notifications.Cannot remove notification'),
      onGone: () => undefined,
      onError: () =>
        setNotifications(
          (p) =>
            p &&
            applyNotificationEvent(
              p,
              {
                action: 'created',
                notification,
                unread_count: 0,
                alert: false,
              },
              categoryRef.current,
            ),
        ),
    })
  }

  async function removeAll() {
    const ids = new Set(notificationsRef.current?.map((item) => item.id))
    const isDone = await runAction({
      call: () => apiRef.current.Notifications.removeAll(),
      errorTitle: t('Notifications.Cannot remove all notifications'),
    })
    if (isDone) {
      updateNextCursor('')
      updateLoadError(undefined)
      setNotifications((p) => p?.filter((item) => !ids.has(item.id)))
    }
  }

  async function deleteMessage(notification: NotificationItem) {
    const voicemailId = notification.data.voicemail_id
    if (!voicemailId) return
    const errorTitle = t('Notifications.Cannot delete message')
    let isMissing = false
    const isDone = await runAction({
      call: async () => {
        const messages = await apiRef.current.Voicemail.list()
        isMissing = !hasVoicemailMessage(messages, voicemailId)
        if (!isMissing) await apiRef.current.Voicemail.remove(voicemailId)
      },
      errorTitle,
    })
    if (!isDone) return
    if (isMissing) {
      setActionError({
        title: errorTitle,
        description:
          t('Notifications.The message no longer exists') ?? undefined,
        isNetworkError: false,
      })
      return
    }
    await remove(notification)
  }

  async function copySummary(notification: NotificationItem) {
    const isCopied = await runAction({
      call: async () => {
        const { summary } = await apiRef.current.Summary.get(notification.data)
        if (!summary) {
          throw Object.assign(new Error('empty summary'), { status: 200 })
        }
        window.api.copyToClipboard(summary)
      },
      errorTitle: t('Notifications.Cannot copy summary'),
    })
    if (isCopied) markAsRead(notification)
    return isCopied
  }

  useEffect(() => {
    setNotificationSupport(
      window.electron.ipcRenderer.sendSync(
        IPC_EVENTS.GET_NOTIFICATION_SUPPORT,
        accountUID,
      ),
    )
    categoryRef.current = 'all'
    setCategory('all')
    resetNotifications()
    return () => {
      lastRequest.current++
      lastPreferencesRequest.current++
      eventsDuringRequest.current = undefined
      eventsDuringLoadMore.current = undefined
    }
  }, [accountUID])

  useEffect(() => {
    if (accountUID && connection) {
      loadNotifications()
    }
  }, [accountUID, connection])

  const isDoNotDisturb = account?.data?.mainPresence === 'dnd'
  useEffect(() => {
    if (accountUID) {
      window.electron.send(IPC_EVENTS.UPDATE_NOTIFICATION_ALERT_SETTINGS, {
        accountUID,
        preferences: notificationPreferences,
        dnd: isDoNotDisturb,
      })
    }
  }, [accountUID, notificationPreferences, isDoNotDisturb])

  const hasList = notifications !== undefined
  useEffect(() => {
    if (
      accountUID &&
      (hasList || notificationSupport.current !== 'supported')
    ) {
      const count = unreadNotifications ?? 0
      window.electron.send(
        IPC_EVENTS.UPDATE_UNREAD_NOTIFICATIONS,
        count,
        count ? t('Notifications.unread_count', { count }) : '',
      )
    }
  }, [accountUID, unreadNotifications, hasList, supportState[0]])

  return {
    loadNotifications,
    retryNotifications,
    onNotification,
    category,
    selectCategory,
    hasMore: !!nextCursor,
    isLoadingMore,
    loadMore,
    savePreferences,
    loadError,
    actionError,
    clearActionError: () => setActionError(undefined),
    setRead,
    markAsRead,
    markAllRead,
    remove,
    removeAll,
    deleteMessage,
    copySummary,
  }
}

export type NotificationCenter = ReturnType<typeof useNotificationCenter>

export const NotificationCenterContext = createContext<
  NotificationCenter | undefined
>(undefined)

export const useNotificationCenterContext = () =>
  useContext(NotificationCenterContext)!
