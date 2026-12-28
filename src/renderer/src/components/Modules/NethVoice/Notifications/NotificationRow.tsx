import { useEffect, useId, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import {
  faArrowUpRightFromSquare,
  faBell,
  faCheck,
  faCircleMinus,
  faCircleNotch,
  faCirclePlus,
  faCopy,
  faEnvelope,
  faEnvelopeOpen,
  faFileLines,
  faPhone,
  faTrash,
  faVoicemail,
} from '@fortawesome/free-solid-svg-icons'
import { faMissed } from '@nethesis/nethesis-solid-svg-icons'
import { t } from 'i18next'
import { format } from 'date-fns'
import classNames from 'classnames'
import {
  availableActions,
  NotificationAction,
  NotificationItem,
  numberToCall,
} from '@shared/notifications'
import { Button } from '@renderer/components/Nethesis'
import { CustomThemedTooltip } from '@renderer/components/Nethesis/CustomThemedTooltip'
import { useAccount } from '@renderer/hooks/useAccount'
import { useIsTruncated } from '@renderer/hooks/useIsTruncated'
import {
  getNotificationCaller,
  getNotificationTitle,
  isKnownNotificationType,
} from '@renderer/lib/notifications'
import { useNethlinkData } from '@renderer/store'
import { validatePhoneNumber } from '@renderer/utils'
import { formatWait } from '../Queues/QueueItem'
import { ActionsMenu, ActionsMenuItem } from './ActionsMenu'
import { faAiSpark } from './icons'

const TYPE_ICONS: Record<string, { icon: IconDefinition; color: string }> = {
  missed_call: {
    icon: faMissed as IconDefinition,
    color: 'text-red-700 dark:text-red-500',
  },
  voicemail: {
    icon: faVoicemail,
    color: 'text-gray-700 dark:text-gray-200',
  },
  summary_ready: {
    icon: faAiSpark,
    color: 'text-textIndigoLight dark:text-textIndigoDark',
  },
  transcription_ready: {
    icon: faFileLines,
    color: 'text-gray-700 dark:text-gray-200',
  },
}

const DEFAULT_ICON = {
  icon: faBell,
  color: 'text-gray-700 dark:text-gray-200',
}

const ACTION_ICONS: Record<NotificationAction, IconDefinition> = {
  call_back: faPhone,
  add_contact: faCirclePlus,
  listen: faArrowUpRightFromSquare,
  show_summary: faArrowUpRightFromSquare,
  show_transcription: faArrowUpRightFromSquare,
  copy_summary: faCopy,
}

const getActionLabel = (action: NotificationAction): string => {
  switch (action) {
    case 'call_back':
      return t('Notifications.Call back')
    case 'add_contact':
      return t('Notifications.Add to phonebook')
    case 'listen':
      return t('Notifications.Listen')
    case 'show_summary':
      return t('Notifications.Show summary')
    case 'show_transcription':
      return t('Notifications.Show transcription')
    case 'copy_summary':
      return t('Notifications.Copy')
  }
}

const TruncatedText = ({
  id,
  text,
  className,
}: {
  id?: string
  text: string
  className: string
}) => {
  const tooltipId = useId()
  const [ref, isTruncated] = useIsTruncated<HTMLParagraphElement>([text])

  return (
    <>
      <p
        id={id}
        ref={ref}
        className={classNames('truncate', className)}
        data-tooltip-id={isTruncated ? tooltipId : undefined}
        data-tooltip-content={isTruncated ? text : undefined}
      >
        {text}
      </p>
      {isTruncated && <CustomThemedTooltip id={tooltipId} place='bottom' />}
    </>
  )
}

export interface NotificationRowProps {
  notification: NotificationItem
  onAction: (action: NotificationAction, item: NotificationItem) => void
  onCopy: (item: NotificationItem) => Promise<boolean>
  onSetRead: (id: number, read: boolean) => void
  onRemove: (item: NotificationItem) => void
  onDeleteMessage: (item: NotificationItem) => void
}

export const NotificationRow = ({
  notification,
  onAction,
  onCopy,
  onSetRead,
  onRemove,
  onDeleteMessage,
}: NotificationRowProps) => {
  const { type, data, read, created_at: createdAt } = notification
  const [queues] = useNethlinkData('queues')
  const { isCallsEnabled } = useAccount()
  const titleId = useId()
  const callerId = useId()
  const [copyState, setCopyState] = useState<'idle' | 'pending' | 'copied'>(
    'idle',
  )
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>()
  const isMounted = useRef(true)

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      clearTimeout(copiedTimer.current)
    }
  }, [])

  const isKnownType = isKnownNotificationType(type)
  const { icon, color } = TYPE_ICONS[type] ?? DEFAULT_ICON
  const describedBy = isKnownType ? `${titleId} ${callerId}` : titleId

  const getOrigin = (): string | null | undefined => {
    const number = data.origin_number
    if (!number) return undefined
    if (data.origin === 'queue') {
      return t('Notifications.Queue origin', {
        name: queues?.[number]?.name || number,
      })
    }
    return data.origin === 'group'
      ? t('Notifications.Group origin', { name: number })
      : undefined
  }

  const getDetails = (): string | null | undefined => {
    if (type === 'missed_call') return getOrigin()
    return type === 'voicemail' && data.duration
      ? t('Notifications.Duration', { duration: formatWait(data.duration) })
      : undefined
  }

  const copy = async () => {
    if (copyState === 'pending') return
    clearTimeout(copiedTimer.current)
    setCopyState('pending')
    const isCopied = await onCopy(notification)
    if (!isMounted.current) return
    setCopyState(isCopied ? 'copied' : 'idle')
    if (isCopied) {
      copiedTimer.current = setTimeout(() => setCopyState('idle'), 2000)
    }
  }

  const getActionIcon = (action: NotificationAction): IconDefinition => {
    if (action !== 'copy_summary' || copyState === 'idle') {
      return ACTION_ICONS[action]
    }
    return copyState === 'pending' ? faCircleNotch : faCheck
  }

  const details = getDetails()
  const canCallBack = validatePhoneNumber(numberToCall(data))
  const actions = availableActions(notification).filter(
    (action) => action !== 'call_back' || canCallBack,
  )
  const menuItems: ActionsMenuItem[] = [
    {
      icon: read ? faEnvelope : faEnvelopeOpen,
      label: read
        ? t('Notifications.Mark notification as unread')
        : t('Notifications.Mark notification as read'),
      onClick: () => onSetRead(notification.id, !read),
    },
    {
      icon: faCircleMinus,
      label: t('Notifications.Remove'),
      onClick: () => onRemove(notification),
    },
    ...(type === 'voicemail' && data.voicemail_id
      ? [
          {
            icon: faTrash,
            label: t('Notifications.Delete message'),
            onClick: () => onDeleteMessage(notification),
          },
        ]
      : []),
  ]

  return (
    <div className='flex items-start gap-3 py-3'>
      <div className='relative flex size-8 shrink-0 items-center justify-center rounded-full bg-elevationL2 dark:bg-elevationL2Dark'>
        <FontAwesomeIcon
          icon={icon}
          className={classNames('size-4', color)}
          aria-hidden='true'
        />
        {!read && (
          <span className='absolute -left-0.5 -top-0.5 size-3 rounded-full border-2 border-bgLight bg-textBlueLight dark:border-bgDark dark:bg-textBlueDark'>
            <span className='sr-only'>{t('Notifications.Unread')}</span>
          </span>
        )}
      </div>
      <div className='flex min-w-0 flex-1 flex-col gap-1'>
        <div className='flex items-baseline justify-between gap-3'>
          <h3
            id={titleId}
            className={classNames(
              'min-w-0 truncate text-sm leading-5 text-titleLight dark:text-titleDark',
              read ? 'font-normal' : 'font-medium',
            )}
          >
            {getNotificationTitle(type)}
          </h3>
          <time
            dateTime={createdAt}
            className='shrink-0 text-xs leading-4 tabular-nums text-gray-600 dark:text-gray-400'
          >
            {format(new Date(createdAt), 'HH:mm')}
          </time>
        </div>
        {isKnownType && (
          <TruncatedText
            id={callerId}
            text={getNotificationCaller(notification)}
            className='text-sm leading-5 text-gray-700 dark:text-gray-200'
          />
        )}
        {details && (
          <TruncatedText
            text={details}
            className='text-xs leading-4 text-gray-600 dark:text-gray-400'
          />
        )}
        {actions.length > 0 && (
          <div className='flex flex-wrap gap-2 pt-1'>
            {actions.map((action, idx) => (
              <Button
                key={action}
                variant={idx === 0 ? 'white' : 'ghost'}
                size='small'
                className='gap-2'
                disabled={action === 'call_back' && !isCallsEnabled}
                aria-describedby={describedBy}
                onClick={() =>
                  action === 'copy_summary'
                    ? copy()
                    : onAction(action, notification)
                }
              >
                <FontAwesomeIcon
                  icon={getActionIcon(action)}
                  spin={action === 'copy_summary' && copyState === 'pending'}
                  className='size-4'
                  aria-hidden='true'
                />
                {action === 'copy_summary' && copyState === 'copied'
                  ? t('Common.Copied')
                  : getActionLabel(action)}
              </Button>
            ))}
            <span role='status' className='sr-only'>
              {copyState === 'copied' && t('Common.Copied')}
            </span>
          </div>
        )}
      </div>
      <ActionsMenu items={menuItems} describedBy={describedBy} />
    </div>
  )
}
