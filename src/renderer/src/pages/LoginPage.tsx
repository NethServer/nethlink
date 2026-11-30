import { Account } from '@shared/types'
import classNames from 'classnames'
import { MutableRefObject, useEffect, useRef, useState } from 'react'
import darkHeader from '../assets/nethlinkDarkHeader.svg'
import lightHeader from '../assets/nethlinkLightHeader.svg'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faArrowLeft as ArrowIcon } from '@fortawesome/free-solid-svg-icons'
import { t } from 'i18next'
import { Button } from '@renderer/components/Nethesis'

import './LoginPage.css'
import { useLoginPageData, useSharedState } from '@renderer/store'
import {
  AvailableAccountList,
  LoginForm,
} from '@renderer/components/pageComponents'
import { IPC_EVENTS, LoginPageSize, NEW_ACCOUNT } from '@shared/constants'
import { AvailableAccountDeleteDialog } from '@renderer/components/pageComponents/login/AvailableAccountDeleteDialog'

export interface LoginPageProps {
  themeMode: string
  handleRefreshConnection: () => void
}

const LOGIN_PAGE_VERTICAL_PADDING = 112

export function LoginPage({
  themeMode,
  handleRefreshConnection,
}: LoginPageProps) {
  const loginWindowRef = useRef() as MutableRefObject<HTMLDivElement>
  const contentRef = useRef<HTMLDivElement>(null)
  const [auth] = useSharedState('auth')
  const [selectedAccount, setSelectedAccount] =
    useLoginPageData('selectedAccount')
  const [windowHeight, setWindowHeight] = useLoginPageData('windowHeight')
  const [showTwoFactor, setShowTwoFactor] = useLoginPageData('showTwoFactor')
  const [showPasswordChange] = useLoginPageData('showPasswordChange')
  const [loginStep, setLoginStep] = useLoginPageData('loginStep')
  const [, setHostConfig] = useLoginPageData('hostConfig')
  const [deleteDialogOpen, setDeleteDialogOpen] = useState<boolean>(false)
  const [deleteDialogAccount, setDeleteDialogAccount] = useState<
    Account | undefined
  >(undefined)

  useEffect(() => {
    if (windowHeight) {
      window.api.resizeLoginWindow(windowHeight ?? LoginPageSize.h)
    }
  }, [windowHeight])

  useEffect(() => {
    const content = contentRef.current
    if (!content) {
      return
    }
    const observer = new ResizeObserver(() =>
      setWindowHeight(content.offsetHeight + LOGIN_PAGE_VERTICAL_PADDING),
    )
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  const isSavedAccount = !!selectedAccount && selectedAccount !== NEW_ACCOUNT

  const goBack = () => {
    if (showTwoFactor) {
      setShowTwoFactor(false)
    } else if (!isSavedAccount && loginStep === 'credentials') {
      setLoginStep('host')
      setHostConfig(undefined)
    } else {
      setSelectedAccount(undefined)
      setLoginStep('host')
      setHostConfig(undefined)
    }
  }

  const handleDeleteAccount = (account: Account) => {
    setDeleteDialogOpen(true)
    setDeleteDialogAccount(() => ({ ...account }))
  }

  const handleDeleteConfirmation = (account: Account | undefined) => {
    if (account) {
      window.electron.send(IPC_EVENTS.DELETE_ACCOUNT, account)
    }
    setDeleteDialogOpen(false)
    setTimeout(() => {
      setDeleteDialogAccount(() => undefined)
    }, 250)
  }

  return (
    <div
      className='draggableAnchor hide-scrollbar relative h-screen w-screen bg-bgLight px-10 py-14 text-sm dark:bg-bgDark'
      ref={loginWindowRef}
    >
      <div className={classNames('noDraggableAnchor', 'h-full w-full')}>
        <div ref={contentRef}>
          <img
            src={themeMode === 'dark' ? darkHeader : lightHeader}
            alt='NethLink'
            className='mx-auto h-12'
          />
          {auth && (
            <>
              {!showPasswordChange &&
                ((Object.keys(auth.availableAccounts).length > 0 &&
                  selectedAccount) ||
                  (!isSavedAccount && loginStep === 'credentials')) && (
                  <Button
                    variant='tertiary'
                    size='small'
                    className='-ml-2.5 mt-6 gap-2'
                    onClick={goBack}
                  >
                    <FontAwesomeIcon
                      icon={ArrowIcon}
                      className='size-4'
                      aria-hidden='true'
                    />
                    {t('Login.Back')}
                  </Button>
                )}
              {auth.isFirstStart ||
              selectedAccount ||
              showTwoFactor ||
              Object.keys(auth.availableAccounts).length === 0 ? (
                <LoginForm handleRefreshConnection={handleRefreshConnection} />
              ) : (
                <AvailableAccountList
                  handleDeleteAccount={handleDeleteAccount}
                />
              )}
            </>
          )}
        </div>
      </div>
      <AvailableAccountDeleteDialog
        isOpen={deleteDialogOpen}
        close={() => {
          handleDeleteConfirmation(undefined)
        }}
        account={deleteDialogAccount}
        onDelete={() => {
          handleDeleteConfirmation(deleteDialogAccount)
        }}
      />
    </div>
  )
}
