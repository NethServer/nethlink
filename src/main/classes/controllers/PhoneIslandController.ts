import { PhoneIslandWindow } from '../windows'
import { IPC_EVENTS } from '@shared/constants'
import { Log } from '@shared/utils/logger'
import { AccountController } from './AccountController'
import { once } from '@/lib/ipcEvents'
import { screen } from 'electron'
import { Extension, PhoneIslandPosition, Size } from '@shared/types'

const TOAST_MARGIN = 8

export class PhoneIslandController {
  static instance: PhoneIslandController
  window: PhoneIslandWindow
  isToastShown = false
  private lastVisibleBounds: Electron.Rectangle | undefined

  private isValidVisibleBounds(
    bounds: Electron.Rectangle | undefined,
  ): bounds is Electron.Rectangle {
    return !!bounds && bounds.width > 1 && bounds.height > 1
  }

  private rememberVisibleBounds(bounds: Electron.Rectangle | undefined) {
    if (this.isValidVisibleBounds(bounds)) {
      this.lastVisibleBounds = { ...bounds }
    }
  }

  private getPersistableBounds(
    bounds: Electron.Rectangle | undefined,
  ): Electron.Rectangle | undefined {
    if (this.isValidVisibleBounds(bounds)) {
      return bounds
    }

    return this.lastVisibleBounds ? { ...this.lastVisibleBounds } : undefined
  }

  private getBoundsForSize(
    bounds: Electron.Rectangle,
    size: Size,
  ): Electron.Rectangle {
    return {
      x: bounds.x,
      y: bounds.y,
      width: size.w,
      height: size.h,
    }
  }

  private areBoundsEqual(
    left: Electron.Rectangle,
    right: Electron.Rectangle,
  ): boolean {
    return (
      left.x === right.x &&
      left.y === right.y &&
      left.width === right.width &&
      left.height === right.height
    )
  }

  private buildSavedPosition(bounds: Electron.Rectangle): PhoneIslandPosition {
    const display = screen.getDisplayMatching(bounds)

    return {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      displayId: display.id,
      displayScaleFactor: display.scaleFactor,
      displayBounds: {
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
      },
      workArea: {
        x: display.workArea.x,
        y: display.workArea.y,
        width: display.workArea.width,
        height: display.workArea.height,
      },
    }
  }

  private savePhoneIslandPosition(bounds: Electron.Rectangle) {
    this.rememberVisibleBounds(bounds)
    AccountController.instance.setAccountPhoneIslandPosition(
      this.buildSavedPosition(bounds),
    )
  }

  private isRectInsideWorkArea(
    bounds: Electron.Rectangle,
    workArea: Electron.Rectangle,
  ): boolean {
    return (
      bounds.x >= workArea.x &&
      bounds.y >= workArea.y &&
      bounds.x + bounds.width <= workArea.x + workArea.width &&
      bounds.y + bounds.height <= workArea.y + workArea.height
    )
  }

  private clampBoundsToDisplay(
    bounds: Electron.Rectangle,
    display: Electron.Display,
  ): Electron.Rectangle {
    const { workArea } = display
    const width = Math.min(bounds.width, workArea.width)
    const height = Math.min(bounds.height, workArea.height)
    const maxX = workArea.x + workArea.width - width
    const maxY = workArea.y + workArea.height - height

    return {
      x: Math.min(Math.max(bounds.x, workArea.x), maxX),
      y: Math.min(Math.max(bounds.y, workArea.y), maxY),
      width,
      height,
    }
  }

  private getPrimaryDisplayBounds(size: Size): Electron.Rectangle {
    const primaryDisplay = screen.getPrimaryDisplay()
    const width = Math.min(size.w, primaryDisplay.workArea.width)
    const height = Math.min(size.h, primaryDisplay.workArea.height)

    return {
      x:
        primaryDisplay.workArea.x +
        Math.round((primaryDisplay.workArea.width - width) / 2),
      y:
        primaryDisplay.workArea.y +
        Math.round((primaryDisplay.workArea.height - height) / 2),
      width,
      height,
    }
  }

  private hasDisplayContextChanged(
    savedPosition: PhoneIslandPosition,
    display: Electron.Display,
  ): boolean {
    if (
      savedPosition.displayScaleFactor !== undefined &&
      Math.abs(savedPosition.displayScaleFactor - display.scaleFactor) > 0.01
    ) {
      return true
    }

    if (savedPosition.workArea) {
      const { workArea } = savedPosition
      return (
        workArea.x !== display.workArea.x ||
        workArea.y !== display.workArea.y ||
        workArea.width !== display.workArea.width ||
        workArea.height !== display.workArea.height
      )
    }

    return false
  }

  private resolveWindowsBounds(size: Size): Electron.Rectangle {
    const savedPosition =
      AccountController.instance.getAccountPhoneIslandPosition()

    if (!savedPosition) {
      const primaryBounds = this.getPrimaryDisplayBounds(size)
      Log.info(
        `PhoneIsland no saved Windows position, fallback to primary display (${primaryBounds.x}, ${primaryBounds.y})`,
      )
      return primaryBounds
    }

    const displays = screen.getAllDisplays()
    const savedBounds: Electron.Rectangle = {
      x: savedPosition.x,
      y: savedPosition.y,
      width: size.w,
      height: size.h,
    }

    const displayFromId =
      savedPosition.displayId !== undefined
        ? displays.find((display) => display.id === savedPosition.displayId)
        : undefined

    if (displayFromId) {
      if (this.hasDisplayContextChanged(savedPosition, displayFromId)) {
        const primaryBounds = this.getPrimaryDisplayBounds(size)
        Log.info(
          'PhoneIsland saved Windows display context changed, fallback to primary display',
          {
            savedPosition,
            displayId: displayFromId.id,
            currentScaleFactor: displayFromId.scaleFactor,
            currentWorkArea: displayFromId.workArea,
            fallbackBounds: primaryBounds,
          },
        )
        return primaryBounds
      }

      const clampedBounds = this.clampBoundsToDisplay(
        savedBounds,
        displayFromId,
      )
      Log.info('PhoneIsland restored on saved Windows display', {
        savedPosition,
        displayId: displayFromId.id,
        restoredBounds: clampedBounds,
      })
      return clampedBounds
    }

    const displayMatchingBounds = displays.find((display) =>
      this.isRectInsideWorkArea(savedBounds, display.workArea),
    )
    if (displayMatchingBounds) {
      const clampedBounds = this.clampBoundsToDisplay(
        savedBounds,
        displayMatchingBounds,
      )
      Log.info('PhoneIsland restored from legacy Windows position', {
        savedPosition,
        displayId: displayMatchingBounds.id,
        restoredBounds: clampedBounds,
      })
      return clampedBounds
    }

    const primaryBounds = this.getPrimaryDisplayBounds(size)
    Log.info(
      'PhoneIsland saved Windows position is invalid, fallback to primary display',
      {
        savedPosition,
        displays: displays.map((display) => ({
          id: display.id,
          scaleFactor: display.scaleFactor,
          workArea: display.workArea,
        })),
        fallbackBounds: primaryBounds,
      },
    )
    return primaryBounds
  }

  constructor() {
    PhoneIslandController.instance = this
    this.window = new PhoneIslandWindow()
  }

  private getToastBounds(size: Size): Electron.Rectangle {
    const { workArea } = screen.getPrimaryDisplay()
    const width = Math.min(size.w, workArea.width)
    const height = Math.min(size.h, workArea.height)
    return {
      x: workArea.x + workArea.width - width - TOAST_MARGIN,
      y:
        process.platform === 'win32'
          ? workArea.y + workArea.height - height - TOAST_MARGIN
          : workArea.y + TOAST_MARGIN,
      width,
      height,
    }
  }

  private isCenterOnDisplay(bounds: Electron.Rectangle): boolean {
    const centerX = bounds.x + bounds.width / 2
    const centerY = bounds.y + bounds.height / 2
    return screen
      .getAllDisplays()
      .some(
        ({ bounds: display }) =>
          centerX >= display.x &&
          centerX < display.x + display.width &&
          centerY >= display.y &&
          centerY < display.y + display.height,
      )
  }

  private getIslandBounds(size: Size): Electron.Rectangle {
    return this.lastVisibleBounds &&
      this.isCenterOnDisplay(this.lastVisibleBounds)
      ? this.getBoundsForSize(this.lastVisibleBounds, size)
      : this.resolveWindowsBounds(size)
  }

  private resizeToast(window: Electron.BrowserWindow, size: Size) {
    const { w, h, mode } = size
    const isHidden = w <= 0 || h <= 0
    if (mode === 'toast' && !isHidden) {
      const currentBounds = window.getBounds()
      if (
        !this.isToastShown &&
        window.isVisible() &&
        this.isValidVisibleBounds(currentBounds)
      ) {
        this.savePhoneIslandPosition(currentBounds)
      }
      const toastBounds = this.getToastBounds(size)
      this.isToastShown = true
      window.setBounds(toastBounds, false)
      PhoneIslandWindow.currentSize = { width: w, height: h }
      if (!window.isVisible()) {
        window.showInactive()
        window.setAlwaysOnTop(true, 'screen-saver')
        Log.info(
          `PhoneIsland toast shown at (${toastBounds.x}, ${toastBounds.y}) size ${toastBounds.width}x${toastBounds.height}`,
        )
      }
      return
    }
    this.isToastShown = false
    if (isHidden) {
      const current = window.getBounds()
      window.hide()
      window.setBounds(
        this.getIslandBounds({ w: current.width, h: current.height }),
        false,
      )
      Log.info('PhoneIsland toast hidden')
      return
    }
    const islandBounds = this.getIslandBounds(size)
    window.setBounds(islandBounds, false)
    PhoneIslandWindow.currentSize = { width: w, height: h }
    if (!window.isVisible()) {
      window.show()
      window.setAlwaysOnTop(true, 'screen-saver')
    }
    this.rememberVisibleBounds(islandBounds)
    Log.info(
      `PhoneIsland moved from the toast to (${islandBounds.x}, ${islandBounds.y}) size ${islandBounds.width}x${islandBounds.height}`,
    )
  }

  resize(size: Size) {
    try {
      const { w, h } = size
      const window = this.window.getWindow()
      if (window && (size.mode === 'toast' || this.isToastShown)) {
        this.resizeToast(window, size)
        return
      }
      if (window) {
        const bounds = window.getBounds()
        this.rememberVisibleBounds(bounds)
        // A zero side means closed: hide instead of resizing. At call end the PhoneIsland
        // can send 0x40 (0x0 plus the back call offset), which would otherwise leave an
        // empty, click-blocking window until the next 0x0.
        const isHidden = w <= 0 || h <= 0
        const nextBounds = this.getBoundsForSize(bounds, size)

        if (!isHidden && !this.areBoundsEqual(bounds, nextBounds)) {
          window.setBounds(nextBounds, false)
          PhoneIslandWindow.currentSize = { width: w, height: h }
          this.rememberVisibleBounds(window.getBounds())
        }
        if (isHidden) {
          const persistableBounds = this.getPersistableBounds(bounds)
          if (persistableBounds) {
            this.savePhoneIslandPosition(persistableBounds)
          }
          window.hide()
          const hiddenFrom = persistableBounds || bounds
          Log.info(
            `PhoneIsland resize to ${w}x${h} -> hidden from (${hiddenFrom.x}, ${hiddenFrom.y})`,
          )
        } else {
          if (!window.isVisible()) {
            if (process.platform === 'win32') {
              const restoredBounds = this.resolveWindowsBounds(size)
              window.setBounds(restoredBounds, false)
              this.rememberVisibleBounds(restoredBounds)
            }
            window.show()
            window.setAlwaysOnTop(true, 'screen-saver')
            const finalBounds = window.getBounds()
            this.rememberVisibleBounds(finalBounds)
            Log.info(
              `PhoneIsland shown via resize at position (${finalBounds.x}, ${finalBounds.y}) size ${finalBounds.width}x${finalBounds.height}`,
            )
          }
        }
      }
    } catch (e) {
      Log.warning('error during resizing PhoneIslandWindow:', e)
    }
  }

  logout() {
    return new Promise<void>((resolve, reject) => {
      try {
        this.window.emit(IPC_EVENTS.LOGOUT)
        once(IPC_EVENTS.LOGOUT_COMPLETED, async () => {
          await this.window.quit(true)
          resolve()
        })
      } catch (e) {
        Log.error('during emitting logout event to the PhoneIslandWindow:', e)
        reject()
      }
    })
  }

  call(number: string, video: boolean = false) {
    try {
      this.window.emit(IPC_EVENTS.START_CALL, number, video)
    } catch (e) {
      Log.error(`Unable to call ${number}`)
    }
  }

  callTransfer(to: string) {
    Log.info('Tranfer to', to)
    this.window.emit(IPC_EVENTS.TRANSFER_CALL, to)
  }

  intrudeCall(to: string) {
    Log.info('Intrude to', to)
    this.window.emit(IPC_EVENTS.INTRUDE_CALL, to)
  }

  listenCall(to: string) {
    Log.info('Listen to', to)
    this.window.emit(IPC_EVENTS.LISTEN_CALL, to)
  }

  updateDefaultDevice(ext: Extension, force: boolean) {
    try {
      this.window.emit(IPC_EVENTS.CHANGE_DEFAULT_DEVICE, ext, force)
    } catch (e) {
      Log.warning(
        'error during emitting updateDefaultDevice event to the PhoneIslandWindow:',
        e,
      )
    }
  }

  async safeQuit() {
    await this.logout()
  }
}
