import { useNethlinkData, useSharedState } from '@renderer/store'
import {
  applyNotificationEvent,
  NotificationEventTypes,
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
  const [, setNotifications] = useNethlinkData('notifications')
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
  const eventsDuringRequest = useRef<NotificationEventTypes[]>()

  const accountUID = account ? getAccountUID(account) : undefined

  function resetNotifications() {
    setNotifications(undefined)
    setUnreadNotifications(0)
    setNotificationPreferences(undefined)
  }

  async function loadNotifications() {
    const request = ++lastRequest.current
    const isOutdated = () => request !== lastRequest.current
    const events: NotificationEventTypes[] = []
    eventsDuringRequest.current = events

    try {
      const answer = await apiRef.current.Notifications.list()
      if (isOutdated()) return
      const page = replayNotificationEvents(answer, events)
      setNotifications(page.notifications)
      setUnreadNotifications(page.unread_count)
      setNotificationSupport('supported')
    } catch (e: any) {
      if (isOutdated()) return
      Log.warning('error during NethVoiceAPI.Notifications.list', e)
      const support = supportAfter(
        notificationSupport.current ?? 'unknown',
        e?.status,
      )
      setNotificationSupport(support)
      if (support === 'unsupported') resetNotifications()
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
    } else if (!eventsDuringRequest.current) {
      loadNotifications()
    }
  }

  useEffect(() => {
    setNotificationSupport('unknown')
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
