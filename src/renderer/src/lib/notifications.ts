import {
  callerText,
  NotificationAlertTexts,
  NotificationItem,
} from '@shared/notifications'
import { t } from 'i18next'

export const getNotificationTitle = (type: string): string => {
  switch (type) {
    case 'missed_call':
      return t('Notifications.Missed call')
    case 'voicemail':
      return t('Notifications.New voicemail')
    case 'summary_ready':
      return t('Notifications.Summary ready')
    case 'transcription_ready':
      return t('Notifications.Transcription ready')
    default:
      return t('Notifications.Notification')
  }
}

export const getNotificationCaller = ({ data }: NotificationItem): string =>
  callerText(data) || t('Notifications.Unknown number')

export const isKnownNotificationType = (type: string): boolean =>
  ['missed_call', 'voicemail', 'summary_ready', 'transcription_ready'].includes(
    type,
  )

export const getNotificationAlertTexts = (
  notification: NotificationItem,
): NotificationAlertTexts => {
  const hiddenBody = t('Notifications.Open NethVoice for details')
  return {
    title: getNotificationTitle(notification.type),
    body: isKnownNotificationType(notification.type)
      ? getNotificationCaller(notification)
      : hiddenBody,
    hiddenBody,
  }
}
