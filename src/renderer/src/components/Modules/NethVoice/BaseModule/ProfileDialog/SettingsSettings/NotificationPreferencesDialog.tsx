import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { DialogTitle } from '@headlessui/react'
import { t } from 'i18next'
import classNames from 'classnames'
import {
  NotificationPreferences,
  NotificationType,
  mergePreferences,
  quietHoursErrors,
} from '@shared/notifications'
import { Modal } from '@renderer/components/Modal'
import { Button, TextInput } from '@renderer/components/Nethesis'
import { InlineNotification } from '@renderer/components/Nethesis/InlineNotification'
import { useAccount } from '@renderer/hooks/useAccount'
import { useNotificationCenterContext } from '@renderer/hooks/useNotificationCenter'
import { getNotificationTitle } from '@renderer/lib/notifications'
import { useNethlinkData, useSharedState } from '@renderer/store'
import { parseThemeToClassName, sendNotification } from '@renderer/utils'

const CALL_TYPES: NotificationType[] = ['missed_call', 'voicemail']
const AI_TYPES: NotificationType[] = ['summary_ready', 'transcription_ready']

const PreferenceSwitch = ({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: string
  description?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) => {
  const id = useId()
  const descriptionId = useId()

  return (
    <div className='flex items-start gap-4'>
      <button
        id={id}
        type='button'
        role='switch'
        aria-checked={checked}
        aria-describedby={description ? descriptionId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={classNames(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ease-out',
          'focus:outline-none focus:ring-2 focus:ring-primaryRing focus:ring-offset-2 focus:ring-offset-elevationL1 dark:focus:ring-primaryRingDark dark:focus:ring-offset-bgDark',
          'disabled:cursor-not-allowed disabled:opacity-50',
          checked
            ? 'bg-productPrimaryNethlinkActive dark:bg-productPrimaryNethlinkActiveDark'
            : 'bg-surfaceToggleBackgroundDisabled dark:bg-surfaceToggleBackgroundDisabledDark',
        )}
      >
        <span
          aria-hidden='true'
          className={classNames(
            'block size-5 rounded-full bg-white shadow-lightXs transition-transform duration-200 ease-out',
            checked ? 'translate-x-5' : 'translate-x-0',
          )}
        />
      </button>
      <div className='flex min-w-0 flex-col gap-1 pt-0.5'>
        <label
          htmlFor={id}
          className={classNames(
            'text-sm leading-5 text-textSecondaryNeutral dark:text-textSecondaryNeutralDark',
            disabled ? 'cursor-not-allowed' : 'cursor-pointer',
          )}
        >
          {label}
        </label>
        {description && (
          <p
            id={descriptionId}
            className='text-sm leading-5 text-gray-600 dark:text-gray-400'
          >
            {description}
          </p>
        )}
      </div>
    </div>
  )
}

export function NotificationPreferencesDialog() {
  const [, setIsNotificationsDialogOpen] = useNethlinkData(
    'isNotificationsDialogOpen',
  )
  const { loadPreferences, savePreferences } = useNotificationCenterContext()
  const [account] = useSharedState('account')
  const [theme] = useSharedState('theme')
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const startRef = useRef<HTMLInputElement>(null)
  const endRef = useRef<HTMLInputElement>(null)
  const { updateAccountData } = useAccount()
  const [saved, setSaved] = useState<NotificationPreferences>()
  const [preferences, setPreferences] = useState<NotificationPreferences>()
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [isSaving, setIsSaving] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const startId = useId()
  const endId = useId()
  const isMounted = useRef(true)

  const isCallSummaryEnabled = account?.data?.call_summary_enabled === true
  const types = isCallSummaryEnabled ? [...CALL_TYPES, ...AI_TYPES] : CALL_TYPES
  const quietErrors = preferences
    ? quietHoursErrors(preferences.quiet_hours)
    : {}
  const hasStartError = isSubmitted && !!quietErrors.start
  const hasEndError = isSubmitted && !!quietErrors.end

  async function load() {
    setLoadStatus('loading')
    try {
      const current = await loadPreferences()
      if (!isMounted.current) return
      setSaved(current)
      setPreferences(current)
      setLoadStatus('ready')
    } catch (e) {
      if (isMounted.current) setLoadStatus('error')
    }
  }

  useEffect(() => {
    isMounted.current = true
    load()
    return () => {
      isMounted.current = false
    }
  }, [])

  const update = (changes: Partial<NotificationPreferences>) =>
    setPreferences((p) => p && { ...p, ...changes })

  const updateType = (
    type: NotificationType,
    changes: Partial<{ enabled: boolean; alert: boolean }>,
  ) =>
    setPreferences(
      (p) =>
        p && {
          ...p,
          types: { ...p.types, [type]: { ...p.types[type], ...changes } },
        },
    )

  const updateQuietHours = (
    changes: Partial<NotificationPreferences['quiet_hours']>,
  ) =>
    setPreferences(
      (p) => p && { ...p, quiet_hours: { ...p.quiet_hours, ...changes } },
    )

  const close = () => setIsNotificationsDialogOpen(false)

  const focusInvalidQuietHours = (
    errors: ReturnType<typeof quietHoursErrors>,
  ) => {
    if (!errors.start && !errors.end) return false
    const invalidField = errors.start ? startRef : endRef
    invalidField.current?.focus()
    return true
  }

  async function handleSubmit(e) {
    e.preventDefault()
    e.stopPropagation()
    if (isSaving || !preferences || !saved) return

    setIsSubmitted(true)
    if (focusInvalidQuietHours(quietErrors)) return

    setIsSaving(true)
    try {
      const latest = await loadPreferences()
      const merged = mergePreferences(saved, preferences, latest)
      const mergedErrors = quietHoursErrors(merged.quiet_hours)
      if (mergedErrors.start || mergedErrors.end) {
        if (!isMounted.current) return
        flushSync(() => {
          setSaved(latest)
          setPreferences(merged)
        })
        focusInvalidQuietHours(mergedErrors)
        return
      }
      await savePreferences(merged)
      const isSummaryEnabled = merged.types.summary_ready.enabled
      if (
        isCallSummaryEnabled &&
        isSummaryEnabled !== saved.types.summary_ready.enabled
      ) {
        updateAccountData().catch(() => undefined)
      }
      close()
    } catch (error) {
      sendNotification(
        t('Common.Warning'),
        t('Notifications.Cannot save notification preferences'),
      )
    } finally {
      if (isMounted.current) setIsSaving(false)
    }
  }

  return (
    <Modal
      show={true}
      focus={cancelButtonRef}
      onClose={close}
      themeMode={parseThemeToClassName(theme)}
    >
      <form
        noValidate
        onSubmit={handleSubmit}
        className='flex max-h-[calc(100vh-2rem)] w-96 max-w-full flex-col gap-6 p-6 text-textPrimaryNeutral dark:text-textPrimaryNeutralDark'
      >
        <div className='flex flex-col gap-2'>
          <DialogTitle className='text-lg font-medium leading-7'>
            {t('Settings.Notifications')}
          </DialogTitle>
          <div className='space-y-1 text-sm leading-5 text-gray-600 dark:text-gray-400'>
            <p>{t('Settings.NotificationsDescription')}</p>
            <p>{t('Settings.NotificationsScopeDescription')}</p>
          </div>
        </div>
        <div className='-mx-6 -my-1 flex min-h-0 flex-col gap-6 overflow-y-auto px-6 py-1'>
          {loadStatus === 'loading' &&
            Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className='flex animate-pulse flex-col gap-3'>
                <div className='h-4 w-40 rounded bg-surfaceSkeleton dark:bg-surfaceSkeletonDark' />
                <div className='h-6 w-11 rounded-full bg-surfaceSkeleton dark:bg-surfaceSkeletonDark' />
              </div>
            ))}
          {loadStatus === 'error' && (
            <div className='flex flex-col items-start gap-3'>
              <InlineNotification
                type='error'
                title={t(
                  'Notifications.Cannot retrieve notification preferences',
                )}
              >
                {t('Notifications.Unknown error description')}
              </InlineNotification>
              <Button variant='white' size='small' onClick={load} type='button'>
                {t('Common.Retry')}
              </Button>
            </div>
          )}
          {preferences && loadStatus === 'ready' && (
            <>
              {types.map((type) => {
                const { enabled, alert } = preferences.types[type]
                return (
                  <fieldset key={type} className='flex flex-col gap-3'>
                    <legend className='mb-3 text-sm font-medium leading-5 text-textSecondaryNeutral dark:text-textSecondaryNeutralDark'>
                      {getNotificationTitle(type)}
                    </legend>
                    <PreferenceSwitch
                      label={t('Notifications.Enable')}
                      checked={enabled}
                      onChange={(value) => updateType(type, { enabled: value })}
                    />
                    <PreferenceSwitch
                      label={t('Notifications.System notification')}
                      checked={alert}
                      disabled={!enabled}
                      onChange={(value) => updateType(type, { alert: value })}
                    />
                    {type === 'missed_call' && (
                      <>
                        <PreferenceSwitch
                          label={t('Notifications.Group calls')}
                          checked={preferences.missed_call_groups}
                          disabled={!enabled}
                          onChange={(value) =>
                            update({ missed_call_groups: value })
                          }
                        />
                        <PreferenceSwitch
                          label={t('Notifications.Queue calls')}
                          checked={preferences.missed_call_queues}
                          disabled={!enabled}
                          onChange={(value) =>
                            update({ missed_call_queues: value })
                          }
                        />
                      </>
                    )}
                  </fieldset>
                )
              })}
              <fieldset className='flex flex-col gap-3'>
                <legend className='mb-3 text-sm font-medium leading-5 text-textSecondaryNeutral dark:text-textSecondaryNeutralDark'>
                  {t('Notifications.System notifications')}
                </legend>
                <PreferenceSwitch
                  label={t('Notifications.Hide details')}
                  description={
                    t('Notifications.Hide details description') ?? undefined
                  }
                  checked={preferences.hide_details}
                  onChange={(value) => update({ hide_details: value })}
                />
                <PreferenceSwitch
                  label={t('Notifications.Mute in do not disturb')}
                  checked={preferences.mute_in_dnd}
                  onChange={(value) => update({ mute_in_dnd: value })}
                />
                <PreferenceSwitch
                  label={t('Notifications.Quiet hours')}
                  description={
                    t('Notifications.Quiet hours description') ?? undefined
                  }
                  checked={preferences.quiet_hours.enabled}
                  onChange={(value) => updateQuietHours({ enabled: value })}
                />
                {preferences.quiet_hours.enabled && (
                  <div className='flex gap-4'>
                    <TextInput
                      ref={startRef}
                      id={startId}
                      type='time'
                      label={t('Notifications.Start time') ?? undefined}
                      value={preferences.quiet_hours.start}
                      error={hasStartError}
                      aria-invalid={hasStartError}
                      helper={
                        hasStartError
                          ? (t('Notifications.Enter a start time') ?? undefined)
                          : undefined
                      }
                      onChange={(e) =>
                        updateQuietHours({ start: e.target.value })
                      }
                    />
                    <TextInput
                      ref={endRef}
                      id={endId}
                      type='time'
                      label={t('Notifications.End time') ?? undefined}
                      value={preferences.quiet_hours.end}
                      error={hasEndError}
                      aria-invalid={hasEndError}
                      helper={
                        hasEndError
                          ? (t(
                              quietErrors.end === 'same'
                                ? 'Notifications.Enter a different end time'
                                : 'Notifications.Enter an end time',
                            ) ?? undefined)
                          : undefined
                      }
                      onChange={(e) =>
                        updateQuietHours({ end: e.target.value })
                      }
                    />
                  </div>
                )}
              </fieldset>
            </>
          )}
        </div>
        <div className='flex justify-end gap-3'>
          <Button
            ref={cancelButtonRef}
            type='button'
            variant='white'
            onClick={close}
          >
            {t('Common.Cancel')}
          </Button>
          <Button type='submit' disabled={isSaving || loadStatus !== 'ready'}>
            {t('Common.Save')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
