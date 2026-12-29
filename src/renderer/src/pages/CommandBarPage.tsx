import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IPC_EVENTS } from '@shared/constants'
import { useSharedState } from '@renderer/store'
import { useTranslation } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faPhone,
  faMessage,
  faMagnifyingGlass,
  faXmark,
} from '@fortawesome/free-solid-svg-icons'
import classNames from 'classnames'
import { parseThemeToClassName } from '@renderer/utils'
import { useLoggedNethVoiceAPI } from '@renderer/hooks/useLoggedNethVoiceAPI'
import {
  AvatarType,
  OperatorsType,
  SearchCallData,
  SearchData,
  StatusTypes,
} from '@shared/types'
import {
  cleanRegex,
  getIsPhoneNumber,
  sortByProperty,
} from '@renderer/lib/utils'
import { debouncer } from '@shared/utils/utils'
import { Avatar, Button } from '@renderer/components/Nethesis'
import { CustomThemedTooltip } from '@renderer/components/Nethesis/CustomThemedTooltip'

// Window = 500x80 initial. Border is faked via outer bg + p-[1px].
// Outer div: bg = border color, p-[1px], rounded-xl → 500x80
// Inner div: bg = content color, rounded-[11px] → 498x78 content area
// The 1px gap between outer and inner IS the visible border.
const INPUT_HEIGHT = 80
const RESULT_ROW_HEIGHT = 56
const DROPDOWN_PADDING = 8
const SEPARATOR_HEIGHT = 1
const MAX_VISIBLE_RESULTS = 5
const WINDOW_WIDTH = 500
const MIN_SEARCH_LENGTH = 3
const DEBOUNCE_MS = 250
const CACHE_TTL_MS = 30_000 // Re-fetch operators/avatars only if older than 30s

function mapContact(contact: SearchData): SearchData {
  const hasName = contact?.name && contact?.name !== '-'
  return {
    ...contact,
    kind: hasName ? 'person' : 'company',
    displayName: hasName ? contact.name : contact?.company,
    contacts:
      contact.contacts && typeof contact.contacts === 'string'
        ? JSON.parse(contact.contacts)
        : contact.contacts,
  }
}

const PHONE_KEYS: { key: keyof SearchData; labelKey: string }[] = [
  { key: 'extension', labelKey: 'Phonebook.Extension' },
  { key: 'cellphone', labelKey: 'Phonebook.Mobile phone' },
  { key: 'homephone', labelKey: 'Phonebook.Home phone' },
  { key: 'workphone', labelKey: 'Phonebook.Work phone' },
]

function getContactNumbers(
  contact: SearchData,
): { number: string; labelKey: string }[] {
  const numbers: { number: string; labelKey: string }[] = []
  for (const { key, labelKey } of PHONE_KEYS) {
    if (contact[key]) {
      numbers.push({ number: contact[key] as string, labelKey })
    }
  }
  return numbers
}

export function CommandBarPage() {
  const { t } = useTranslation()
  const [theme] = useSharedState('theme')
  const { NethVoiceAPI } = useLoggedNethVoiceAPI()
  const [searchText, setSearchText] = useState('')
  const [searchResults, setSearchResults] = useState<SearchData[]>([])
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const [isLoading, setIsLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLUListElement>(null)
  const searchIdRef = useRef(0)
  const operatorsRef = useRef<OperatorsType | null>(null)
  const avatarsRef = useRef<AvatarType | null>(null)
  const lastFetchRef = useRef(0) // Timestamp of last successful operators/avatars fetch
  const [operatorVersion, setOperatorVersion] = useState(0) // Bumped when operators data changes, triggers useMemo
  // Chat window status: operators can be chatted with while it is online.
  const [chatStatus, setChatStatus] = useState<string>()
  const canChat = chatStatus === 'online'

  const isPhoneNumber =
    searchText.trim().length > 0 && getIsPhoneNumber(searchText.trim())

  // Local operator search — same logic as SearchNumberBox.getFoundedOperators()
  // operatorsRef is fetched once on SHOW_COMMAND_BAR via User.all_endpoints()
  // operatorVersion triggers re-computation when fresh data arrives
  const matchingOperators = useMemo(() => {
    const trimmed = searchText.trim()
    if (trimmed.length < MIN_SEARCH_LENGTH || !operatorsRef.current) return []
    const cleanQuery = trimmed.replace(cleanRegex, '')
    if (!cleanQuery) return []

    const queryRegex = new RegExp(cleanQuery, 'i')
    const results = Object.values(operatorsRef.current).filter((op: any) => {
      return (
        (op.name && queryRegex.test(op.name.replace(cleanRegex, ''))) ||
        (op.endpoints?.mainextension?.[0]?.id &&
          queryRegex.test(op.endpoints.mainextension[0].id))
      )
    })
    results.sort(sortByProperty('name'))

    return results.map((op: any) => ({
      type: 'contact' as const,
      contact: {
        displayName: op.name,
        kind: 'person' as const,
        extension: op.endpoints?.mainextension?.[0]?.id || '',
        isOperator: true,
      } as SearchData,
      username: op.username as string,
      mainPresence: op.mainPresence as StatusTypes,
    }))
  }, [searchText, operatorVersion])

  // Merge: operators first (deduped by extension), then phonebook results expanded per phone number
  const allItems = useMemo(() => {
    const operatorExtensions = new Set(
      matchingOperators.map((o) => o.contact.extension),
    )
    const filteredPhonebook = searchResults.filter((c) => {
      if (c.extension && operatorExtensions.has(c.extension)) return false
      return true
    })

    const items: {
      type: 'call' | 'contact'
      contact?: SearchData
      number?: string
      numberLabel?: string
      username?: string
      mainPresence?: StatusTypes
    }[] = []

    if (isPhoneNumber && searchText.trim().length > 0) {
      items.push({ type: 'call', number: searchText.trim() })
    }
    matchingOperators.forEach((op) => items.push(op))
    filteredPhonebook.forEach((contact) => {
      const numbers = getContactNumbers(contact)
      if (numbers.length === 0) {
        items.push({ type: 'contact', contact })
      } else {
        numbers.forEach(({ number, labelKey }) => {
          items.push({
            type: 'contact',
            contact,
            number,
            numberLabel: labelKey,
          })
        })
      }
    })

    return items
  }, [matchingOperators, searchResults, isPhoneNumber, searchText])

  const showDropdown = allItems.length > 0

  const resizeWindow = useCallback((itemCount: number) => {
    const visibleCount = Math.min(itemCount, MAX_VISIBLE_RESULTS)
    const height =
      itemCount > 0
        ? INPUT_HEIGHT +
          SEPARATOR_HEIGHT +
          visibleCount * RESULT_ROW_HEIGHT +
          DROPDOWN_PADDING
        : INPUT_HEIGHT
    window.electron.send(IPC_EVENTS.COMMAND_BAR_RESIZE, {
      width: WINDOW_WIDTH,
      height,
    })
  }, [])

  useEffect(() => {
    resizeWindow(allItems.length)
  }, [allItems.length, resizeWindow])

  const doSearch = useCallback(
    async (query: string) => {
      const currentId = ++searchIdRef.current
      const trimmed = query.trim()

      if (trimmed.length < MIN_SEARCH_LENGTH) {
        setSearchResults([])
        // Compute locally to avoid stale closure over render-scoped isPhoneNumber
        const isPhone = trimmed.length > 0 && getIsPhoneNumber(trimmed)
        setSelectedIndex(isPhone ? 0 : -1)
        return
      }

      setIsLoading(true)
      try {
        const result: SearchCallData =
          await NethVoiceAPI.Phonebook.search(trimmed)
        if (currentId !== searchIdRef.current) return

        const mapped = result.rows
          .map((c) => mapContact(c))
          .filter((c) => c.displayName && c.displayName !== '')
          .sort(sortByProperty('displayName'))

        setSearchResults(mapped)
        setSelectedIndex(0)
      } catch {
        if (currentId === searchIdRef.current) {
          setSearchResults([])
        }
      } finally {
        if (currentId === searchIdRef.current) {
          setIsLoading(false)
        }
      }
    },
    [NethVoiceAPI],
  )

  useEffect(() => {
    window.electron.receive(IPC_EVENTS.CHAT_FROM_ISLAND, (name, detail) => {
      if (name === 'chat-island-status') setChatStatus(detail?.status)
    })
    window.electron.send(IPC_EVENTS.CHAT_TO_ISLAND, 'chat-sync')
    return () => window.electron.removeAllListeners(IPC_EVENTS.CHAT_FROM_ISLAND)
  }, [])

  useEffect(() => {
    window.electron.receive(IPC_EVENTS.SHOW_COMMAND_BAR, () => {
      setSearchText('')
      setSearchResults([])
      setSelectedIndex(-1)
      setIsLoading(false)
      searchIdRef.current++

      // Fetch operators and avatars only if cache is stale (older than CACHE_TTL_MS)
      const now = Date.now()
      if (now - lastFetchRef.current > CACHE_TTL_MS) {
        const fetchId = now
        lastFetchRef.current = now

        Promise.all([
          NethVoiceAPI.User.all_endpoints(),
          NethVoiceAPI.User.all_avatars(),
        ])
          .then(([endpoints, avatars]: [OperatorsType, AvatarType]) => {
            // Discard if a newer fetch was started
            if (lastFetchRef.current !== fetchId) return
            operatorsRef.current = endpoints
            avatarsRef.current = avatars
            setOperatorVersion((v) => v + 1)
          })
          .catch(() => {})
      }

      const focusInput = (attempt = 0) => {
        inputRef.current?.focus()
        if (attempt < 3 && document.activeElement !== inputRef.current) {
          setTimeout(() => focusInput(attempt + 1), 50)
        }
      }
      setTimeout(() => focusInput(), 50)
    })

    return () => {
      window.electron.removeAllListeners(IPC_EVENTS.SHOW_COMMAND_BAR)
    }
  }, [NethVoiceAPI])

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value
    setSearchText(value)
    setSelectedIndex(-1)

    debouncer(
      'command-bar-search',
      () => {
        doSearch(value)
      },
      DEBOUNCE_MS,
    )
  }

  const handleCall = useCallback(
    (number?: string) => {
      const callNumber = number || searchText.trim()
      if (!callNumber) return

      const prefixMatch = callNumber.match(/^[*#+]+/)
      const prefix = prefixMatch ? prefixMatch[0] : ''
      const sanitized = callNumber.replace(/[^\d]/g, '')
      const finalNumber = prefix + sanitized

      if (/^([*#+]?)(\d{2,})$/.test(finalNumber)) {
        window.electron.send(IPC_EVENTS.EMIT_START_CALL, finalNumber)
        window.electron.send(IPC_EVENTS.HIDE_COMMAND_BAR)
      }
    },
    [searchText],
  )

  const handleChat = useCallback((username?: string) => {
    if (!username) return
    window.electron.send(IPC_EVENTS.CHAT_TO_ISLAND, 'chat-island-open', {
      username,
    })
    window.electron.send(IPC_EVENTS.HIDE_COMMAND_BAR)
  }, [])

  // The selected operator, when there is one to chat with.
  const chatTarget =
    canChat && selectedIndex >= 0
      ? allItems[selectedIndex]?.contact?.isOperator
        ? allItems[selectedIndex]?.username
        : undefined
      : undefined

  const handleCallSelected = useCallback(() => {
    if (selectedIndex >= 0 && selectedIndex < allItems.length) {
      const item = allItems[selectedIndex]
      if (item.type === 'call') {
        handleCall(item.number)
      } else if (item.type === 'contact' && item.contact) {
        const num = item.number || getContactNumbers(item.contact)[0]?.number
        if (num) {
          handleCall(num)
        }
      }
    } else if (isPhoneNumber) {
      handleCall(searchText.trim())
    }
  }, [selectedIndex, allItems, handleCall, isPhoneNumber, searchText])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      window.electron.send(IPC_EVENTS.HIDE_COMMAND_BAR)
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (allItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % allItems.length)
      }
      return
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (allItems.length > 0) {
        setSelectedIndex(
          (prev) => (prev - 1 + allItems.length) % allItems.length,
        )
      }
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      // Ctrl/Cmd+Enter chats with the selected operator, Enter calls.
      if (e.ctrlKey || e.metaKey) {
        if (chatTarget) handleChat(chatTarget)
      } else handleCallSelected()
      return
    }
  }

  const handleClear = () => {
    setSearchText('')
    setSearchResults([])
    setSelectedIndex(-1)
    searchIdRef.current++
    inputRef.current?.focus()
  }

  useEffect(() => {
    if (selectedIndex >= 0 && resultsRef.current) {
      const el = resultsRef.current.querySelectorAll('[role=option]')[
        selectedIndex
      ] as HTMLElement
      if (el) {
        el.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [selectedIndex])

  const themeClass = parseThemeToClassName(theme)

  // Call button enabled when there's any text (same as original behavior)
  const hasText = searchText.trim().length > 0

  const listboxId = 'command-bar-results'
  const optionId = (index: number) => `command-bar-option-${index}`
  const optionClassName = (isSelected: boolean) =>
    classNames(
      'flex h-14 cursor-pointer items-center gap-3 px-4',
      isSelected && 'bg-hoverLight dark:bg-hoverDark',
    )

  return (
    <div
      className={classNames(
        themeClass,
        'font-Poppins h-screen overflow-hidden',
      )}
    >
      <CustomThemedTooltip id='tooltip-command-chat' place='left' />
      <CustomThemedTooltip id='tooltip-command-clear' place='bottom' />
      {/* Outer = border color bg + 1px padding. Inner = content bg. The gap IS the border. */}
      <div className='w-full rounded-xl bg-borderLight p-px dark:bg-borderDark'>
        <div className='overflow-hidden rounded-[11px] bg-bgLight dark:bg-bgDark'>
          {/* Input row: 78px so that 78 + 2 * 1px border = INPUT_HEIGHT (80px) */}
          <div className='flex h-[78px] items-center gap-3 px-4'>
            <div className='relative flex-1'>
              <div className='pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3'>
                <FontAwesomeIcon
                  icon={faMagnifyingGlass}
                  className='size-4 text-gray-600 dark:text-gray-400'
                  aria-hidden='true'
                />
              </div>
              {/* a combobox: the arrows move in the results, Enter calls */}
              <input
                ref={inputRef}
                type='text'
                role='combobox'
                aria-expanded={showDropdown}
                aria-controls={listboxId}
                aria-autocomplete='list'
                aria-activedescendant={
                  showDropdown && selectedIndex >= 0
                    ? optionId(selectedIndex)
                    : undefined
                }
                aria-label={t('CommandBar.Search placeholder') ?? undefined}
                value={searchText}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                placeholder={t('CommandBar.Search placeholder') || ''}
                className={classNames(
                  'w-full rounded-lg border bg-bgInput py-2 pl-10 pr-3 text-sm dark:bg-bgInputDark',
                  'text-titleLight dark:text-titleDark',
                  'border-gray-300 dark:border-gray-500',
                  'focus:border-primaryRing focus:outline-hidden focus:ring-2 focus:ring-primaryRing dark:focus:border-primaryDark dark:focus:ring-primaryDark',
                  'placeholder:text-gray-400 dark:placeholder:text-gray-500',
                )}
                autoFocus
              />
            </div>

            {searchText && (
              <Button
                variant='ghost'
                size='small'
                className='p-2'
                aria-label={t('Common.Clear search') ?? undefined}
                data-tooltip-id='tooltip-command-clear'
                data-tooltip-content={t('Common.Clear search') ?? undefined}
                onClick={handleClear}
              >
                <FontAwesomeIcon
                  icon={faXmark}
                  className='size-4 text-gray-600 dark:text-gray-400'
                  aria-hidden='true'
                />
              </Button>
            )}

            <Button
              variant='primary'
              className='gap-2'
              disabled={!hasText}
              onClick={() => handleCallSelected()}
            >
              <FontAwesomeIcon
                icon={faPhone}
                className='size-4'
                aria-hidden='true'
              />
              {t('CommandBar.Call')}
            </Button>
          </div>

          {/* Dropdown results */}
          {showDropdown && (
            <>
              <div className='mx-4 border-t border-borderLight dark:border-borderDark' />
              {/* max-h-72: MAX_VISIBLE_RESULTS * RESULT_ROW_HEIGHT + DROPDOWN_PADDING = 288px */}
              <ul
                ref={resultsRef}
                id={listboxId}
                role='listbox'
                aria-label={t('CommandBar.Search results') ?? undefined}
                className='max-h-72 overflow-y-auto'
              >
                {allItems.map((item, index) => {
                  const isSelected = index === selectedIndex
                  if (item.type === 'call') {
                    return (
                      <li
                        key={`call-${item.number}`}
                        id={optionId(index)}
                        role='option'
                        aria-selected={isSelected}
                        className={optionClassName(isSelected)}
                        onClick={() => handleCall(item.number)}
                        onMouseEnter={() => setSelectedIndex(index)}
                      >
                        <span className='flex size-8 shrink-0 items-center justify-center'>
                          <FontAwesomeIcon
                            icon={faPhone}
                            className='size-4 text-gray-600 dark:text-gray-400'
                            aria-hidden='true'
                          />
                        </span>
                        <span className='min-w-0 truncate text-sm font-medium text-titleLight dark:text-titleDark'>
                          {t('Operators.Call number', { number: item.number })}
                        </span>
                      </li>
                    )
                  }

                  const contact = item.contact!
                  const rowNumber =
                    item.number || getContactNumbers(contact)[0]?.number || ''
                  const isOperator = !!contact.isOperator
                  const avatarSrc =
                    isOperator && item.username
                      ? avatarsRef.current?.[item.username] || ''
                      : ''
                  return (
                    <li
                      key={`contact-${contact.id}-${rowNumber}-${index}`}
                      id={optionId(index)}
                      role='option'
                      aria-selected={isSelected}
                      className={optionClassName(isSelected)}
                      onClick={() => {
                        if (rowNumber) handleCall(rowNumber)
                      }}
                      onMouseEnter={() => setSelectedIndex(index)}
                    >
                      <Avatar
                        size='small'
                        src={avatarSrc || undefined}
                        status={isOperator ? item.mainPresence : undefined}
                        placeholderType={
                          isOperator
                            ? 'operator'
                            : contact.kind === 'company'
                              ? 'company'
                              : 'person'
                        }
                      />
                      <div className='flex min-w-0 flex-1 flex-col'>
                        <span className='truncate text-sm font-medium text-titleLight dark:text-titleDark'>
                          {contact.displayName}
                        </span>
                        {rowNumber && (
                          <span className='truncate text-sm text-gray-600 dark:text-gray-400'>
                            {rowNumber}
                            {item.numberLabel && (
                              <>
                                <span aria-hidden='true'> · </span>
                                {t(item.numberLabel)}
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      {isOperator && canChat && item.username && (
                        // reachable with Ctrl/Cmd+Enter from the search field
                        <Button
                          variant='ghost'
                          size='small'
                          tabIndex={-1}
                          className='p-2'
                          aria-label={t('CommandBar.Chat hint') ?? undefined}
                          data-tooltip-id='tooltip-command-chat'
                          data-tooltip-content={
                            t('CommandBar.Chat hint') ?? undefined
                          }
                          onClick={(e) => {
                            e.stopPropagation()
                            handleChat(item.username)
                          }}
                        >
                          <FontAwesomeIcon
                            icon={faMessage}
                            className='size-4'
                            aria-hidden='true'
                          />
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
