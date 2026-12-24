import { useNethlinkData, useSharedState } from '@renderer/store'
import { IPC_EVENTS } from '@shared/constants'
import {
  applyNotificationEvent,
  NotificationEventTypes,
  NotificationSupport,
  replayNotificationEvents,
  supportAfter,
} from '@shared/notifications'
import { Log } from '@shared/utils/logger'
import { getAccountUID } from '@shared/utils/utils'
import { useEffect, useRef } from 'react'
import { useLoggedNethVoiceAPI } from './useLoggedNethVoiceAPI'
import { useRefState } from './useRefState'

export const useNotificationCenter = () => {
  const [account] = useSharedState('account')
  const [connection] = useSharedState('connection')
  const [notifications, setNotifications] = useNethlinkData('notifications')
  const notificationsRef = useRef(notifications)
  notificationsRef.current = notifications
  const [, setUnreadNotifications] = useNethlinkData('unreadNotifications')
  const [, setNotificationPreferences] = useNethlinkData(
    'notificationPreferences',
  )
  const [notificationSupport, setNotificationSupport] = useRefState(
    useNethlinkData('notificationSupport'),
  )
  const { NethVoiceAPI } = useLoggedNethVoiceAPI()
  const apiRef = useRef(NethVoiceAPI)
  apiRef.current = NethVoiceAPI
  const lastRequest = useRef(0)
  const lastConfirmedRequest = useRef(0)
  const eventsDuringRequest = useRef<NotificationEventTypes[]>()

  const accountUID = account ? getAccountUID(account) : undefined
  const accountUIDRef = useRef(accountUID)
  accountUIDRef.current = accountUID

  function resetNotifications() {
    setNotifications(undefined)
    setUnreadNotifications(0)
    setNotificationPreferences(undefined)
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

  async function loadNotifications() {
    const requestAccountUID = accountUIDRef.current
    const isSameAccount = () => requestAccountUID === accountUIDRef.current
    const request = ++lastRequest.current
    const isOutdated = () => request !== lastRequest.current
    const events: NotificationEventTypes[] = []
    eventsDuringRequest.current = events

    try {
      const answer = await apiRef.current.Notifications.list()
      if (!isSameAccount()) return
      const page = replayNotificationEvents(answer, events)
      lastConfirmedRequest.current = Math.max(
        lastConfirmedRequest.current,
        request,
      )
      updateSupport('supported')
      if (isOutdated()) return
      setNotifications(page.notifications)
      setUnreadNotifications(page.unread_count)
    } catch (e: any) {
      if (!isSameAccount()) return
      Log.warning('error during NethVoiceAPI.Notifications.list', e)
      if (request > lastConfirmedRequest.current) {
        updateSupport(
          supportAfter(notificationSupport.current ?? 'unknown', e?.status),
        )
      }
      return
    } finally {
      if (!isOutdated()) eventsDuringRequest.current = undefined
    }

    try {
      const preferences = await apiRef.current.Notifications.preferences()
      if (!isOutdated()) setNotificationPreferences(preferences)
    } catch (e) {
      Log.warning('error during NethVoiceAPI.Notifications.preferences', e)
    }
  }

  function onNotification(event: NotificationEventTypes) {
    eventsDuringRequest.current?.push(event)
    if (notificationSupport.current === 'supported') {
      setNotifications((p) => p && applyNotificationEvent(p, event, 'all'))
      setUnreadNotifications(event.unread_count)
    }
    if (!eventsDuringRequest.current && !notificationsRef.current) {
      loadNotifications()
    }
  }

  useEffect(() => {
    setNotificationSupport(
      window.electron.ipcRenderer.sendSync(
        IPC_EVENTS.GET_NOTIFICATION_SUPPORT,
        accountUID,
      ),
    )
    resetNotifications()
    return () => {
      lastRequest.current++
      eventsDuringRequest.current = undefined
    }
  }, [accountUID])

  useEffect(() => {
    if (accountUID && connection) {
      loadNotifications()
    }
  }, [accountUID, connection])

  return { loadNotifications, onNotification }
}
