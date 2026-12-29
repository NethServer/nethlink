import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { faEllipsisVertical } from '@fortawesome/free-solid-svg-icons'
import { t } from 'i18next'
import classNames from 'classnames'
import { useTheme } from '@renderer/theme/Context'

export interface ActionsMenuItem {
  icon: IconDefinition
  label: string
  onClick: () => void
}

export interface ActionsMenuProps {
  items: ActionsMenuItem[]
  describedBy?: string
}

export const ActionsMenu = ({ items, describedBy }: ActionsMenuProps) => {
  const { button: theme } = useTheme().theme

  return (
    <Menu>
      <MenuButton
        aria-label={t('Notifications.More actions') ?? undefined}
        aria-describedby={describedBy}
        className={classNames(
          theme.base,
          theme.ghost,
          theme.rounded.base,
          'size-8 shrink-0',
        )}
      >
        <FontAwesomeIcon
          icon={faEllipsisVertical}
          className='size-4'
          aria-hidden='true'
        />
      </MenuButton>
      <MenuItems
        anchor='bottom end'
        className='z-[110] min-w-52 rounded-lg border border-borderLight bg-white py-1 shadow-lg [--anchor-gap:4px] focus:outline-none dark:border-borderDark dark:bg-gray-950'
      >
        {items.map(({ icon, label, onClick }) => (
          <MenuItem key={label}>
            <button
              type='button'
              className='flex w-full items-center gap-3 px-4 py-2 text-left text-sm text-titleLight data-[focus]:bg-hoverLight dark:text-titleDark dark:data-[focus]:bg-hoverDark'
              onClick={onClick}
            >
              <FontAwesomeIcon
                icon={icon}
                className='size-4'
                aria-hidden='true'
              />
              {label}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  )
}
