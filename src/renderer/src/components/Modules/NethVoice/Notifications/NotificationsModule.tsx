import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowRotateLeft,
  faBell,
  faCircleMinus,
  faCircleNotch,
  faEnvelopeOpen,
} from '@fortawesome/free-solid-svg-icons'
import i18next, { t } from 'i18next'
import { format } from 'date-fns'
import { enGB, it } from 'date-fns/locale'
import classNames from 'classnames'
import {
  groupByDay,
  NotificationAction,
  NotificationCategory,
  NotificationItem,
  notificationListState,
  notificationPath,
  numberToCall,
} from '@shared/notifications'
import { ModuleTitle } from '@renderer/components/ModuleTitle'
import { Scrollable } from '@renderer/components/Scrollable'
import { EmptyList } from '@renderer/components/EmptyList'
import { SkeletonRow } from '@renderer/components/SkeletonRow'
import { Button } from '@renderer/components/Nethesis'
import { InlineNotification } from '@renderer/components/Nethesis/InlineNotification'
import {
  NotificationError,
  useNotificationCenterContext,
} from '@renderer/hooks/useNotificationCenter'
import { usePhoneIslandEventHandler } from '@renderer/hooks/usePhoneIslandEventHandler'
import { useNethlinkData } from '@renderer/store'
import { AddToPhonebookBox } from '../PhonebookModule/AddToPhonebookBox'
import { usePhonebookModule } from '../PhonebookModule/hook/usePhonebookModule'
import { ActionsMenu } from './ActionsMenu'
import { ConfirmDialog } from './ConfirmDialog'
import { NotificationRow } from './NotificationRow'

const CATEGORIES: { id: NotificationCategory; label: string }[] = [
  { id: 'all', label: 'Notifications.All' },
  { id: 'calls', label: 'Notifications.Calls' },
  { id: 'voicemail', label: 'Notifications.Voicemail' },
  { id: 'ai', label: 'Notifications.AI' },
]

const getDayLabel = (day: string): string => {
  if (day === 'today') return t('Notifications.Today')
  if (day === 'yesterday') return t('Notifications.Yesterday')
  return format(new Date(`${day}T00:00`), 'd MMM yyyy', {
    locale: i18next.languages?.[0] === 'it' ? it : enGB,
  })
}

const ErrorNotice = ({ error }: { error: NotificationError }) => (
  <InlineNotification type='error' title={error.title}>
    {error.description ??
      (error.isNetworkError
        ? t('Notifications.Network error description')
        : t('Notifications.Unknown error description'))}
  </InlineNotification>
)

const NotificationsBox = ({
  showContactForm,
}: {
  showContactForm: () => void
}) => {
  const [notifications] = useNethlinkData('notifications')
  const [unreadNotifications] = useNethlinkData('unreadNotifications')
  const [, setSelectedContact] = usePhonebookModule().selectedContact
  const {
    category,
    selectCategory,
    hasMore,
    isLoadingMore,
    loadMore,
    loadNotifications,
    loadError,
    actionError,
    setRead,
    markAsRead,
    markAllRead,
    remove,
    removeAll,
    deleteMessage,
    copySummary,
  } = useNotificationCenterContext()
  const { callNumber, isCallsEnabled } = usePhoneIslandEventHandler()
  const [isRemovingAll, setIsRemovingAll] = useState(false)
  const [messageToDelete, setMessageToDelete] = useState<NotificationItem>()
  const listRef = useRef<HTMLDivElement>(null)
  const isFocusInList = useRef(false)

  const listState = notificationListState({
    items: notifications,
    hasFailed: !!loadError,
    hasMore,
  })
  const isLoadingNextPage = !!notifications && listState === 'loading'

  useEffect(() => {
    if (isLoadingNextPage && !isLoadingMore) loadMore()
  }, [isLoadingNextPage, isLoadingMore])

  useEffect(() => {
    if (!isFocusInList.current) return
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) listRef.current?.focus()
    })
    return () => clearTimeout(timer)
  }, [notifications])

  const handleAction = (action: NotificationAction, item: NotificationItem) => {
    const number = numberToCall(item.data)
    if (action === 'add_contact') {
      setSelectedContact({ number, company: '' })
      showContactForm()
      return
    }
    const path = notificationPath(item)
    if (action === 'call_back') {
      callNumber(number)
    } else if (path) {
      window.api.openHostPage(path)
    }
    markAsRead(item)
  }

  const renderList = () => {
    if (loadError && listState === 'error') {
      return (
        <div className='flex flex-col items-start gap-3 px-4 pt-4'>
          <ErrorNotice error={loadError} />
          <Button variant='white' size='small' onClick={loadNotifications}>
            {t('Common.Retry')}
          </Button>
        </div>
      )
    }
    if (!notifications || listState === 'loading') {
      return Array.from({ length: 3 }).map((_, idx) => (
        <SkeletonRow key={idx} />
      ))
    }
    if (listState === 'empty') {
      return category === 'all' ? (
        <EmptyList
          icon={faBell}
          text={t('Notifications.No notifications yet')}
        />
      ) : (
        <EmptyList
          icon={faBell}
          text={t('Notifications.No notifications found')}
          subtitle={
            t('Notifications.Try changing your search filters') ?? undefined
          }
          action={
            <Button
              variant='ghost'
              size='small'
              className='gap-2'
              onClick={() => selectCategory('all')}
            >
              <FontAwesomeIcon
                icon={faArrowRotateLeft}
                className='size-4'
                aria-hidden='true'
              />
              {t('Notifications.Reset filters')}
            </Button>
          }
        />
      )
    }
    return (
      <>
        {groupByDay(notifications, new Date()).map(({ day, items }) => (
          <section key={day} className='px-4 pt-3'>
            <h2 className='text-xs font-medium leading-4 text-gray-600 dark:text-gray-400'>
              {getDayLabel(day)}
            </h2>
            <ul>
              {items.map((item) => (
                <li
                  key={item.id}
                  className='border-b border-borderLight last:border-b-0 dark:border-borderDark'
                >
                  <NotificationRow
                    notification={item}
                    isCallsEnabled={isCallsEnabled}
                    onAction={handleAction}
                    onCopy={copySummary}
                    onSetRead={setRead}
                    onRemove={remove}
                    onDeleteMessage={setMessageToDelete}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {hasMore && (
          <div className='px-4 pb-4 pt-1'>
            <Button
              variant='ghost'
              size='small'
              className='-ml-2.5 gap-2'
              aria-disabled={isLoadingMore}
              onClick={loadMore}
            >
              {isLoadingMore && (
                <FontAwesomeIcon
                  icon={faCircleNotch}
                  spin
                  className='size-4'
                  aria-hidden='true'
                />
              )}
              {t('Notifications.Load more')}
            </Button>
          </div>
        )}
      </>
    )
  }

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <ModuleTitle
        title={t('Notifications.Notifications')}
        actionComponent={
          category === 'all' &&
          !!notifications?.length && (
            <ActionsMenu
              items={[
                ...(unreadNotifications
                  ? [
                      {
                        icon: faEnvelopeOpen,
                        label: t('Notifications.Mark all as read'),
                        onClick: markAllRead,
                      },
                    ]
                  : []),
                {
                  icon: faCircleMinus,
                  label: t('Notifications.Remove all'),
                  onClick: () => setIsRemovingAll(true),
                },
              ]}
            />
          )
        }
      />
      <div
        role='group'
        aria-label={t('Notifications.Category') ?? undefined}
        className='flex shrink-0 flex-wrap gap-2 px-4 pt-3'
      >
        {CATEGORIES.map(({ id, label }) => (
          <Button
            key={id}
            variant='ghost'
            size='small'
            aria-pressed={category === id}
            className={classNames(
              category === id
                ? 'bg-elevationL2 dark:bg-elevationL2Dark'
                : 'text-gray-700 dark:text-gray-200',
            )}
            onClick={() => selectCategory(id)}
          >
            {t(label)}
          </Button>
        ))}
      </div>
      {actionError && (
        <div className='shrink-0 px-4 pt-3'>
          <ErrorNotice error={actionError} />
        </div>
      )}
      <Scrollable className='min-h-0 flex-1'>
        <div
          ref={listRef}
          tabIndex={-1}
          className='focus:outline-none'
          onFocus={() => {
            isFocusInList.current = true
          }}
          onBlur={(e) => {
            if (e.target.isConnected) isFocusInList.current = false
          }}
        >
          {renderList()}
        </div>
      </Scrollable>
      {isRemovingAll && (
        <ConfirmDialog
          title={t('Notifications.Remove all notifications')}
          description={t('Notifications.Remove all notifications description')}
          confirmText={t('Notifications.Remove all')}
          onConfirm={removeAll}
          close={() => setIsRemovingAll(false)}
        />
      )}
      {messageToDelete && (
        <ConfirmDialog
          title={t('Notifications.Delete message')}
          description={t('Notifications.Delete message description')}
          confirmText={t('Common.Delete')}
          onConfirm={() => deleteMessage(messageToDelete)}
          close={() => setMessageToDelete(undefined)}
        />
      )}
    </div>
  )
}

export const NotificationsModule = () => {
  const [, setSelectedContact] = usePhonebookModule().selectedContact
  const [isContactFormOpen, setIsContactFormOpen] = useState(false)
  const { selectCategory, clearActionError, loadError, loadNotifications } =
    useNotificationCenterContext()

  useEffect(() => {
    clearActionError()
    if (loadError) loadNotifications()
    return () => {
      clearActionError()
      selectCategory('all')
    }
  }, [])

  return isContactFormOpen ? (
    <AddToPhonebookBox
      close={() => {
        setSelectedContact(undefined)
        setIsContactFormOpen(false)
      }}
    />
  ) : (
    <NotificationsBox showContactForm={() => setIsContactFormOpen(true)} />
  )
}
