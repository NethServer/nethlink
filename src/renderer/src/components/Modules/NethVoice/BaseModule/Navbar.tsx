import { Avatar } from '../../../Nethesis/Avatar'

import { useAccount } from '@renderer/hooks/useAccount'
import { debouncer } from '@shared/utils/utils'
import { useNethlinkData, useSharedState } from '@renderer/store'
import { useState } from 'react'
import classNames from 'classnames'
import { t } from 'i18next'
import { PresenceBadge } from './ProfileDialog/PresenceSettings/PresenceBadge'
import { SearchBox } from '../SearchResults/SearchBox'
import { ProfileDialog } from './ProfileDialog'
import { PresenceForwardDialog } from './ProfileDialog/PresenceSettings/PresenceForwardDialog'
import { SettingsShortcutDialog } from './ProfileDialog/SettingsSettings/SettingsShortcutDialog'
import { SettingsCommandBarShortcutDialog } from './ProfileDialog/SettingsSettings/SettingsCommandBarShortcutDialog'
import { SettingsDeviceDialog } from './ProfileDialog/SettingsSettings/SettingsDevicesDialog'
import { SettingsIncomingCallsDialog } from './ProfileDialog/SettingsSettings/SettingsIncomingCallsDialog'
import { SettingsNotificationsDialog } from './ProfileDialog/SettingsSettings/SettingsNotificationsDialog'
import { SettingsChangePasswordDialog } from './ProfileDialog/SettingsSettings/SettingsChangePasswordDialog'

export interface NavbarProps {
  onClickAccount: () => void
}

export function Navbar({ onClickAccount }: NavbarProps): JSX.Element {
  const { status } = useAccount()
  const [account] = useSharedState('account')
  const [operators] = useNethlinkData('operators')
  const [isForwardDialogOpen] = useNethlinkData('isForwardDialogOpen')
  const [isShortcutDialogOpen] = useNethlinkData('isShortcutDialogOpen')
  const [isCommandBarShortcutDialogOpen] = useNethlinkData(
    'isCommandBarShortcutDialogOpen',
  )
  const [isDeviceDialogOpen] = useNethlinkData('isDeviceDialogOpen')
  const [isIncomingCallsDialogOpen] = useNethlinkData(
    'isIncomingCallsDialogOpen',
  )
  const [isNotificationsDialogOpen] = useNethlinkData(
    'isNotificationsDialogOpen',
  )
  const [isChangePasswordDialogOpen] = useNethlinkData(
    'isChangePasswordDialogOpen',
  )
  const [notificationSupport] = useNethlinkData('notificationSupport')
  const canSetNotifications =
    account?.data?.call_summary_enabled === true ||
    notificationSupport === 'supported'

  const [isProfileDialogOpen, setIsProfileDialogOpen] = useState(false)

  if (!account) return <></>

  return (
    <>
      <div className='flex flex-row items-center justify-between gap-4 px-4 pt-2'>
        <SearchBox />
        <div className='flex shrink-0 flex-row items-center gap-2'>
          <PresenceBadge className={classNames()} />

          <button
            type='button'
            aria-label={t('TopBar.Open user menu') ?? undefined}
            aria-expanded={isProfileDialogOpen}
            className='rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primaryRing focus-visible:ring-offset-2 focus-visible:ring-offset-bgLight dark:focus-visible:ring-primaryRingDark dark:focus-visible:ring-offset-bgDark'
            onClick={() => {
              setIsProfileDialogOpen((p) => !p)
              debouncer('reload_me', onClickAccount, 1000)
            }}
          >
            <Avatar
              size='small'
              status={status}
              src={operators?.avatars?.[account.username] || undefined}
              placeholderType='operator'
            />
          </button>
        </div>
      </div>
      {isForwardDialogOpen && <PresenceForwardDialog />}
      {isShortcutDialogOpen && <SettingsShortcutDialog />}
      {isCommandBarShortcutDialogOpen && <SettingsCommandBarShortcutDialog />}
      {isDeviceDialogOpen && <SettingsDeviceDialog />}
      {isIncomingCallsDialogOpen && <SettingsIncomingCallsDialog />}
      {canSetNotifications && isNotificationsDialogOpen && (
        <SettingsNotificationsDialog />
      )}
      {isChangePasswordDialogOpen && <SettingsChangePasswordDialog />}
      <ProfileDialog
        isOpen={isProfileDialogOpen}
        onClose={() => setIsProfileDialogOpen(false)}
      />
    </>
  )
}
