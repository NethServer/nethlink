import { ClassNames } from '@renderer/utils'
import { ReactNode } from 'react'
type NumberCallerProps = {
  number: number | string
  children: JSX.Element | JSX.Element[] | ReactNode | ReactNode[]
  disabled: boolean
  className?: string
}
export const NumberCaller = ({
  number,
  children,
  disabled,
  className,
  ...args
}: NumberCallerProps) => {
  return disabled ? (
    <span className={ClassNames(className, 'font-normal cursor-not-allowed')}>
      {children}
    </span>
  ) : (
    <a
      href={`callto://${('' + number).replace(/ /g, '')}`}
      className={ClassNames(
        className,
        'font-normal dark:focus:outline-hidden dark:focus:ring-2 focus:outline-hidden focus:ring-2 dark:ring-offset-1 ring-offset-1 dark:ring-offset-slate-900 ring-offset-slate-50 focus:ring-primaryRing dark:focus:ring-primaryRingDark rounded-md',
      )}
      {...args}
    >
      {children}
    </a>
  )
}
