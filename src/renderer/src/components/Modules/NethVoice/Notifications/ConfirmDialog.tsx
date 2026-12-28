import { useRef, useState } from 'react'
import { DialogTitle } from '@headlessui/react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCircleNotch,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons'
import { t } from 'i18next'
import { Modal } from '@renderer/components'
import { Button } from '@renderer/components/Nethesis'
import { useSharedState } from '@renderer/store'
import { parseThemeToClassName } from '@renderer/utils'

export interface ConfirmDialogProps {
  title: string
  description: string
  confirmText: string
  onConfirm: () => Promise<void>
  close: () => void
}

export const ConfirmDialog = ({
  title,
  description,
  confirmText,
  onConfirm,
  close,
}: ConfirmDialogProps) => {
  const [theme] = useSharedState('theme')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [isPending, setIsPending] = useState(false)

  const confirm = async () => {
    if (isPending) return
    setIsPending(true)
    await onConfirm()
    close()
  }

  return (
    <Modal
      show={true}
      focus={cancelRef}
      onClose={close}
      themeMode={parseThemeToClassName(theme)}
      className='font-Poppins'
    >
      <Modal.Content>
        <div className='mx-auto flex size-12 shrink-0 items-center justify-center rounded-full bg-bgAmberLight dark:bg-bgAmberDark sm:mx-0'>
          <FontAwesomeIcon
            icon={faTriangleExclamation}
            className='size-6 text-iconAmberLight dark:text-iconAmberDark'
            aria-hidden='true'
          />
        </div>
        <div className='mt-3 text-center sm:ml-4 sm:mt-0 sm:text-left'>
          <DialogTitle className='text-lg font-medium leading-7 text-titleLight dark:text-titleDark'>
            {title}
          </DialogTitle>
          <p className='mt-3 break-words text-sm font-normal leading-5 text-gray-700 dark:text-gray-200'>
            {description}
          </p>
        </div>
      </Modal.Content>
      <Modal.Actions>
        <Button
          variant='danger'
          className='gap-2'
          aria-disabled={isPending}
          onClick={confirm}
        >
          {isPending && (
            <FontAwesomeIcon
              icon={faCircleNotch}
              spin
              className='size-4'
              aria-hidden='true'
            />
          )}
          {confirmText}
        </Button>
        <Button variant='ghost' onClick={close} ref={cancelRef}>
          {t('Common.Cancel')}
        </Button>
      </Modal.Actions>
    </Modal>
  )
}
