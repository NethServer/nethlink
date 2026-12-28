import { AccountController } from '@/classes/controllers'
import { LoginController } from '@/classes/controllers/LoginController'
import { PhoneIslandController } from '@/classes/controllers/PhoneIslandController'
import { CommandBarController } from '@/classes/controllers/CommandBarController'
import { ScreenSharePickerController } from '@/classes/controllers/ScreenSharePickerController'
import { ChatIslandController } from '@/classes/controllers/ChatIslandController'
import { IPC_EVENTS } from '@shared/constants'
import {
  alertSettingsOf,
  alertTarget,
  isSystemAlertDue,
  KnownNotificationAlertSettings,
  KnownNotificationSupport,
  mergeAlertSettings,
  NotificationAlertTexts,
  NotificationEventTypes,
  NotificationItem,
  NotificationSupport,
  rememberAlertedId,
  supportOf,
} from '@shared/notifications'
import { Account, OnDraggingWindow, PAGES } from '@shared/types'
import {
  BrowserWindow,
  app,
  ipcMain,
  net,
  screen,
  shell,
  globalShortcut,
  clipboard,
  Notification,
  NotificationConstructorOptions,
} from 'electron'
import { Log } from '@shared/utils/logger'
import { NethLinkController } from '@/classes/controllers/NethLinkController'
import { AppController } from '@/classes/controllers/AppController'
import { TrayController } from '@/classes/controllers/TrayController'
import { store } from './mainStore'
import { updateUnreadBadge } from './unreadBadge'
import { debouncer, getAccountUID, getPageFromQuery } from '@shared/utils/utils'
import { NetworkController } from '@/classes/controllers/NetworkController'
import { useLogin } from '@shared/useLogin'
import { PhoneIslandWindow } from '@/classes/windows'
import { ClientRequest, get } from 'http'
import os from 'os'
import {
  CommandBarDoubleTapModifier,
  getDefaultCommandBarModifier,
  startCommandBarDoubleTapShortcut,
  stopCommandBarDoubleTapShortcut,
} from './commandBarShortcut'

const { keyboard, Key } = require('@nut-tree-fork/nut-js')

// Global flag to ensure audio warm-up runs only once per app session
let hasRunAudioWarmup = false

// Global flag to track if there's an active call (prevents PhoneIsland reload during calls)
let hasActiveCall = false

// Export function to check active call state from other modules
export function isCallActive(): boolean {
  return hasActiveCall
}

// Set when the SIP settings changed during a call: the PhoneIsland reload is deferred to the call end
let isPhoneIslandReloadPending = false

// Minimum interval between two server config checks triggered by PhoneIsland connection errors
const SERVER_CONFIG_CHECK_MIN_INTERVAL = 10_000
let lastServerConfigCheck = 0

let knownNotificationSupport: KnownNotificationSupport | undefined
let knownNotificationAlertSettings: KnownNotificationAlertSettings | undefined
const alertedNotificationIds = new Set<number>()

/**
 * Reload the PhoneIsland so that it registers again with the current SIP host/port.
 * When a call is active the reload is deferred to the call end, since it would drop the call.
 */
function reloadPhoneIslandForSipChange(trigger: string) {
  if (isCallActive()) {
    Log.info(
      `SIP config changed (${trigger}) but a call is active - PhoneIsland reload deferred to call end`,
    )
    isPhoneIslandReloadPending = true
    return
  }
  isPhoneIslandReloadPending = false
  Log.info(`SIP config changed (${trigger}) - reloading PhoneIsland`)
  PhoneIslandController.instance?.window?.getWindow()?.reload()
}

function onSyncEmitter<T>(
  channel: IPC_EVENTS,
  asyncCallback: (...args: any[]) => Promise<T>,
): void {
  ipcMain.on(channel, async (event, ...args) => {
    let syncResponse = [undefined, undefined] as [
      T | undefined,
      Error | undefined,
    ]
    try {
      const response = await asyncCallback(...args)
      syncResponse = [response, undefined]
    } catch (e: unknown) {
      let error = new Error()
      if (typeof e === 'object') {
        error = e as Error
      } else if (typeof e === 'string') {
        error.message = e
      } else {
        error.message = 'Unknown error'
      }
      syncResponse = [undefined, error]
    }
    event.returnValue = syncResponse
  })
}
export function once(event: IPC_EVENTS, callback: () => void) {
  ipcMain.once(event, () => {
    callback()
  })
}

function isUserLoggedIn(): boolean {
  return !!store.store.account
}

const shownNotifications = new Set<Notification>()
// 'close' is not emitted on every platform: keep only the last ones
const MAX_SHOWN_NOTIFICATIONS = 20
// events a notification click can send to the NethLink window
const NOTIFICATION_CLICK_EVENTS: string[] = [IPC_EVENTS.OPEN_CHANGE_PASSWORD]

function buildHostUrl(host: string, path: string): string {
  return new URL(path, `https://${host}`).toString()
}

function showNotification(
  title: string,
  options: NotificationConstructorOptions,
  onClick: () => void,
) {
  const notification = new Notification({
    title,
    ...options,
  })

  // keep a reference until it is dismissed: a collected notification
  // loses its click handler
  shownNotifications.add(notification)
  if (shownNotifications.size > MAX_SHOWN_NOTIFICATIONS) {
    shownNotifications.delete(shownNotifications.values().next().value!)
  }
  notification.on('close', () => shownNotifications.delete(notification))
  notification.on('click', () => {
    shownNotifications.delete(notification)
    onClick()
  })

  notification.show()
}

function openAlertedNotification(
  notification: NotificationItem,
  accountUID: string,
) {
  const account = store.store.account
  if (!account || getAccountUID(account) !== accountUID) {
    return
  }
  try {
    const nethLink = NethLinkController.instance
    const target = alertTarget(notification, account.data?.mainPresence)
    if (target.kind === 'page') {
      shell.openExternal(buildHostUrl(account.host, target.path))
      nethLink.window.emit(IPC_EVENTS.READ_NOTIFICATION, notification.id)
    } else if (target.kind === 'call') {
      PhoneIslandController.instance.call(target.number)
      nethLink.window.emit(IPC_EVENTS.READ_NOTIFICATION, notification.id)
    } else {
      nethLink.show()
      nethLink.window.emit(IPC_EVENTS.OPEN_NOTIFICATIONS)
    }
  } catch (e) {
    Log.error(e)
  }
}

function alertNotification(
  event: NotificationEventTypes,
  texts?: NotificationAlertTexts,
) {
  const account = store.store.account
  if (!account || !event.notification || !texts) {
    return
  }
  const accountUID = getAccountUID(account)
  if (texts.accountUID !== accountUID) {
    return
  }
  const settings = alertSettingsOf(knownNotificationAlertSettings, accountUID)
  if (
    !isSystemAlertDue({
      event,
      support: supportOf(knownNotificationSupport, accountUID),
      settings,
      alertedIds: alertedNotificationIds,
      now: new Date(),
    })
  ) {
    return
  }

  const { notification } = event
  rememberAlertedId(alertedNotificationIds, notification.id)
  showNotification(
    texts.title,
    {
      body: settings.preferences.hide_details ? texts.hiddenBody : texts.body,
      icon: './icons/Nethlink-logo.svg',
      silent: false,
    },
    () => openAlertedNotification(notification, accountUID),
  )
}

// Keep exactly one Command Bar shortcut active at a time.
let activeCommandBarAccelerator: string | undefined
let activeCommandBarLastTrigger = 0

export function disableCommandBarShortcuts() {
  stopCommandBarDoubleTapShortcut()

  if (activeCommandBarAccelerator) {
    try {
      globalShortcut.unregister(activeCommandBarAccelerator)
    } catch (e) {
      Log.warning('Failed to unregister active Command Bar shortcut:', e)
    }
  }

  activeCommandBarAccelerator = undefined
  activeCommandBarLastTrigger = 0
}

export function registerIpcEvents() {
  let draggingWindows: OnDraggingWindow = {}

  onSyncEmitter(IPC_EVENTS.GET_LOCALE, async () => {
    return app.getLocale()
  })

  ipcMain.on(
    IPC_EVENTS.EMIT_START_CALL,
    async (_event, phoneNumber, video?: boolean) => {
      PhoneIslandController.instance.call(phoneNumber, video)
    },
  )

  ipcMain.on(IPC_EVENTS.START_CALL_BY_URL, async (_event, url, urlType) => {
    function triggerError(e, request: ClientRequest | undefined = undefined) {
      Log.error(urlType, e)
      try {
        // only a failed call has to close the phone island: a failed mute,
        // hold or dtmf on a call in progress must not hang it up
        if (!urlType || urlType === 'call') {
          PhoneIslandController.instance.window.emit(IPC_EVENTS.END_CALL)
        }
        NethLinkController.instance.window.emit(
          IPC_EVENTS.RESPONSE_START_CALL_BY_URL,
          false,
        )
      } catch (e) {
        Log.error(e)
      } finally {
        request && request.destroy()
      }
    }
    try {
      const request = get(
        url,
        {
          timeout: 3000,
        },
        (res) => {
          const statusCode = res.statusCode ?? 0
          const isSuccess =
            (statusCode >= 200 && statusCode < 300) || statusCode === 302
          if (!isSuccess) {
            triggerError(new Error(`status error: ${statusCode}`), request)
            return
          }
          NethLinkController.instance.window.emit(
            IPC_EVENTS.RESPONSE_START_CALL_BY_URL,
            true,
          )
          PhoneIslandController.instance.window.show()
          Log.debug('START_CALL_BY_URL', urlType, url, statusCode)
        },
      )

      request.on('error', (e) => {
        triggerError(e, request)
      })
    } catch (e) {
      triggerError(e)
    }
  })

  ipcMain.on(IPC_EVENTS.UPDATE_SHARED_STATE, (_, newState, page, selector) => {
    const windows = BrowserWindow.getAllWindows()
    store.updateStore(newState, `${page}[${selector}]`)
    windows.forEach((win) => {
      const targetPage = win.webContents.getTitle()
      try {
        if (page !== targetPage) {
          win.webContents.send(IPC_EVENTS.SHARED_STATE_UPDATED, newState, page)
        }
      } catch (e) {
        Log.error(`Data origin: ${page}, target: ${targetPage}`, e)
      }
    })
  })

  ipcMain.on(IPC_EVENTS.START_DRAG, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) {
      const cursorPosition = screen.getCursorScreenPoint()
      const startMousePosition = { x: cursorPosition.x, y: cursorPosition.y }
      const [x, y] = window.getPosition()
      const startWindowPosition = {
        x,
        y,
      }
      if (window.title === PAGES.CHATISLAND)
        ChatIslandController.instance?.startDrag()
      if (!draggingWindows?.hasOwnProperty(window.title)) {
        const interval: number = setInterval(() => {
          updateWindowPosition(window)
        }, 1000 / 300) as unknown as number // => 300 frames per seconds
        draggingWindows = {
          ...draggingWindows,
          [window.title]: {
            interval,
            startMousePosition,
            startWindowPosition,
          },
        }
      }
    }
  })

  ipcMain.on(IPC_EVENTS.STOP_DRAG, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window && draggingWindows?.hasOwnProperty(window.title)) {
      const draggingWindow = draggingWindows[window.title]
      clearInterval(draggingWindow.interval)
      delete draggingWindows[window.title]
      const cursorPosition = screen.getCursorScreenPoint()
      const deltaX = cursorPosition.x - draggingWindow.startMousePosition.x
      const deltaY = cursorPosition.y - draggingWindow.startMousePosition.y
      // A click on a head is not a move: the window stays where it grew from.
      if (window.title === PAGES.CHATISLAND)
        ChatIslandController.instance?.stopDrag(
          Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3,
        )
      if (window.title === PAGES.PHONEISLAND) {
        const bounds = window.getBounds()
        Log.info(
          `PhoneIsland dragged from (${draggingWindow.startWindowPosition.x}, ${draggingWindow.startWindowPosition.y}) to (${bounds.x}, ${bounds.y})`,
        )
      }
      if (Math.abs(deltaX) <= 3 && Math.abs(deltaY) <= 3) {
        debouncer(
          IPC_EVENTS.ENABLE_CLICK,
          () => {
            event.sender.send(IPC_EVENTS.ENABLE_CLICK)
          },
          100,
        )
      }
    }
  })

  function updateWindowPosition(window: Electron.BrowserWindow) {
    try {
      const draggingWindow = draggingWindows[window.title]
      if (draggingWindow) {
        const cursorPosition = screen.getCursorScreenPoint()
        const deltaX = cursorPosition.x - draggingWindow.startMousePosition.x
        const deltaY = cursorPosition.y - draggingWindow.startMousePosition.y
        if (deltaX !== 0 || deltaY !== 0) {
          const newX = draggingWindow.startWindowPosition.x + deltaX
          const newY = draggingWindow.startWindowPosition.y + deltaY
          if (window.title === PAGES.PHONEISLAND) {
            const { width, height } = PhoneIslandWindow.currentSize
            window.setBounds(
              {
                x: newX,
                y: newY,
                width,
                height,
              },
              false,
            )
          } else if (window.title === PAGES.CHATISLAND) {
            // Follows the cursor across screens; the drop puts it back inside the dock's one.
            ChatIslandController.instance?.dragTo(newX, newY)
          } else {
            const [w, h] = window.getContentSize()
            window.setBounds(
              {
                x: newX,
                y: newY,
                width: w,
                height: h,
              },
              false,
            )
          }
        }
      }
    } catch (e) {
      // Runs on every drag frame: swallow silently rather than flood the log.
    }
  }

  ipcMain.on(IPC_EVENTS.UPDATE_CONNECTION_STATE, (_, isOnline) => {
    if (store.store) {
      Log.info('Update connection state:', isOnline)
      store.set('connection', isOnline)
      if (!store.store.account) {
        store.saveToDisk()
      }
    }
  })

  ipcMain.on(IPC_EVENTS.REQUEST_SHARED_STATE, (event) => {
    const page = getPageFromQuery(event?.sender?.getTitle())
    event.sender.send(IPC_EVENTS.SHARED_STATE_UPDATED, store.store, page)
  })

  ipcMain.on(IPC_EVENTS.CLOSE_NETH_LINK, async (event) => {
    AppController.safeQuit()
  })

  ipcMain.on(IPC_EVENTS.OPEN_HOST_PAGE, async (_, path) => {
    const account = store.store.account
    shell.openExternal(buildHostUrl(account!.host, path))
  })

  ipcMain.on(IPC_EVENTS.OPEN_EXTERNAL_PAGE, async (event, path) => {
    shell.openExternal(path)
  })

  ipcMain.on(
    IPC_EVENTS.SEND_NOTIFICATION,
    async (_, title, options, openPath, clickEvent) => {
      showNotification(title, options, () => {
        const account = store.store.account
        if (
          clickEvent &&
          NOTIFICATION_CLICK_EVENTS.includes(clickEvent) &&
          account
        ) {
          NethLinkController.instance.show()
          NethLinkController.instance.window.emit(clickEvent)
        } else if (openPath && account?.host) {
          shell.openExternal(buildHostUrl(account.host, openPath))
        }
      })
    },
  )

  ipcMain.on(IPC_EVENTS.COPY_TO_CLIPBOARD, async (_, text) => {
    try {
      await clipboard.writeText(text)
    } catch (e) {
      Log.warning('cannot copy to the clipboard', e)
    }
  })

  // Chat island window: size, and island events between it and NethLink.
  ipcMain.on(IPC_EVENTS.CHAT_ISLAND_RESIZE, (_, size) => {
    ChatIslandController.instance?.resize(size)
  })
  // Clicks go through the window's transparent parts, to whatever is under it.
  ipcMain.on(IPC_EVENTS.CHAT_ISLAND_MOUSE, (_, through: boolean) => {
    ChatIslandController.instance?.clickThrough(through)
  })
  ipcMain.on(IPC_EVENTS.CHAT_TO_ISLAND, (_, name, detail) => {
    try {
      ChatIslandController.instance?.window.emit(
        IPC_EVENTS.CHAT_TO_ISLAND,
        name,
        detail,
      )
      if (name === 'chat-island-open' || name === 'chat-island-new') {
        ChatIslandController.instance?.focus()
      }
    } catch (e) {
      Log.warning('chat island unreachable:', e)
    }
  })
  ipcMain.on(IPC_EVENTS.CHAT_FROM_ISLAND, (_, name, detail) => {
    try {
      NethLinkController.instance?.window.emit(
        IPC_EVENTS.CHAT_FROM_ISLAND,
        name,
        detail,
      )
    } catch (e) {
      Log.warning('nethlink unreachable:', e)
    }
    // The command bar only needs to know whether the chat is there.
    if (name === 'chat-island-status') {
      try {
        CommandBarController.instance?.window.emit(
          IPC_EVENTS.CHAT_FROM_ISLAND,
          name,
          detail,
        )
      } catch (e) {
        Log.warning('command bar unreachable:', e)
      }
    }
  })

  ipcMain.on(IPC_EVENTS.PHONE_ISLAND_RESIZE, (_, size) => {
    PhoneIslandController.instance.resize(size)
  })
  ipcMain.on(IPC_EVENTS.LOGIN_WINDOW_RESIZE, (_, h) => {
    LoginController.instance.resize(h)
  })

  ipcMain.on(IPC_EVENTS.CHANGE_DEFAULT_DEVICE, (_, ext, force) => {
    PhoneIslandController.instance.updateDefaultDevice(ext, force ?? false)
  })

  ipcMain.on(IPC_EVENTS.DELETE_ACCOUNT, (_, account: Account) => {
    Log.info('DELETE ACCOUNT', account)
    const accountUID = getAccountUID(account)
    const newStore = Object.assign({}, store.store)
    delete newStore.auth!.availableAccounts[accountUID]
    store.set('auth', newStore.auth, true)
    store.updateStore(newStore, 'delete account')
    store.saveToDisk(true)
  })

  ipcMain.on(IPC_EVENTS.CHANGE_THEME, (_, theme) => {
    AccountController.instance.updateTheme(theme)
    // the theme items of the tray menu
    TrayController.instance?.refresh()
  })

  ipcMain.on(IPC_EVENTS.PHONE_ISLAND_READY, () => {
    Log.info('PhoneIsland is ready to receive events')
    const account = store.get('account') as Account

    setTimeout(() => {
      // Include flag to indicate if audio warmup should run
      // Only run warmup if: not already run AND main device is NOT physical (i.e., nethlink or webrtc)
      const deviceType = account.data?.default_device?.type
      const isNethLinkDevice = deviceType !== 'physical'
      const shouldRunWarmup = !hasRunAudioWarmup && isNethLinkDevice
      if (shouldRunWarmup) {
        hasRunAudioWarmup = true
      }
      Log.info('Send CHANGE_PREFERRED_DEVICES event with', {
        preferredDevices: account.preferredDevices,
        shouldRunWarmup,
        deviceType,
      })
      AccountController.instance.updatePreferredDevice(account.preferredDevices)
      PhoneIslandController.instance.window.emit(
        IPC_EVENTS.CHANGE_PREFERRED_DEVICES,
        {
          ...account.preferredDevices,
          shouldRunWarmup,
        },
      )
    }, 250)
  })

  ipcMain.on(IPC_EVENTS.CHANGE_PREFERRED_DEVICES, (_, devices) => {
    Log.info('Received CHANGE_PREFERRED_DEVICES in ipcEvents:', devices)
    AccountController.instance.updatePreferredDevice(devices)
    PhoneIslandController.instance.window.emit(
      IPC_EVENTS.CHANGE_PREFERRED_DEVICES,
      devices,
    )
  })

  ipcMain.on(IPC_EVENTS.CHANGE_RINGTONE_SETTINGS, (_, settings) => {
    Log.info('Received CHANGE_RINGTONE_SETTINGS in ipcEvents:', settings)
    PhoneIslandController.instance.window.emit(
      IPC_EVENTS.CHANGE_RINGTONE_SETTINGS,
      settings,
    )
  })

  ipcMain.on(IPC_EVENTS.CHANGE_HEADSET_CONTROL, (_, enabled: boolean) => {
    PhoneIslandController.instance.window.emit(
      IPC_EVENTS.CHANGE_HEADSET_CONTROL,
      enabled,
    )
  })

  ipcMain.on(IPC_EVENTS.PLAY_RINGTONE_PREVIEW, (_, audioData) => {
    PhoneIslandController.instance.window.emit(
      IPC_EVENTS.PLAY_RINGTONE_PREVIEW,
      audioData,
    )
  })

  ipcMain.on(IPC_EVENTS.STOP_RINGTONE_PREVIEW, () => {
    PhoneIslandController.instance.window.emit(IPC_EVENTS.STOP_RINGTONE_PREVIEW)
  })

  ipcMain.on(IPC_EVENTS.AUDIO_PLAYER_CLOSED, () => {
    // Broadcast to all windows
    BrowserWindow.getAllWindows().forEach((window) => {
      window.webContents.send(IPC_EVENTS.AUDIO_PLAYER_CLOSED)
    })
  })

  // Track currently registered call shortcut to handle race conditions
  // (renderer may update store via UPDATE_SHARED_STATE before CHANGE_SHORTCUT is processed)
  let registeredCallShortcut: string | undefined = undefined

  ipcMain.on(IPC_EVENTS.CHANGE_SHORTCUT, async (_, combo) => {
    // Use tracked shortcut if available, otherwise fall back to store
    const previousCombo =
      registeredCallShortcut || store.store.account?.shortcut
    if (previousCombo) {
      try {
        globalShortcut.unregister(previousCombo)
        Log.info('Unregistered previous call shortcut:', previousCombo)
      } catch (e) {
        Log.warning('Failed to unregister previous call shortcut:', e)
      }
    }
    registeredCallShortcut = undefined

    AccountController.instance.updateShortcut(combo)

    if (!combo || combo.length === 0) {
      Log.info('Call shortcut cleared')
      return
    }

    try {
      const registered = globalShortcut.register(combo, async () => {
        // get selected text content
        const isMac = os.platform() === 'darwin'
        const isLinux = os.platform() === 'linux'
        const modifierKey = isMac ? Key.LeftSuper : Key.LeftControl
        keyboard.config.autoDelayMs = 50
        await keyboard.pressKey(modifierKey)
        await keyboard.pressKey(Key.C)
        await keyboard.releaseKey(Key.C)
        await keyboard.releaseKey(modifierKey)
        await new Promise((resolve) => setTimeout(resolve, 100))

        // trim spaces
        let selectedText = await (isLinux
          ? clipboard.selection.readText()
          : clipboard.readText())
        if (typeof selectedText !== 'string') return
        selectedText = selectedText.trim()

        // remove spaces between text
        const prefixMatch = selectedText.match(/^[*#+]+/)
        const prefix = prefixMatch ? prefixMatch[0] : ''
        const sanitized = selectedText.replace(/[^\d]/g, '')
        const number = prefix + sanitized

        // check is a valid number
        const isValidNumber = /^([*#+]?)(\d{2,})$/.test(number)
        if (isValidNumber) {
          Log.info('Shortcut call to:', number)
          PhoneIslandController.instance.call(number)
        } else {
          Log.info('Selected text is not a valid number:', selectedText)
        }
      })
      if (registered) {
        registeredCallShortcut = combo
        Log.info('Call shortcut registered:', combo)
      } else {
        Log.warning('Failed to register call shortcut:', combo)
      }
    } catch (e) {
      Log.warning('Failed to register call shortcut:', e)
    }
  })

  ipcMain.on(IPC_EVENTS.GET_NETHVOICE_CONFIG, async (e, account) => {
    // I import the config file of this host to take the information about SIP_host and port only if I am on demo-leopard I have to take them static
    const { parseConfig } = useLogin()
    const config: string = await NetworkController.instance.get(
      `https://${account.host}/config/config.production.js`,
    )
    account = parseConfig(account, config)
    e.reply(IPC_EVENTS.SET_NETHVOICE_CONFIG, account)
  })

  ipcMain.on(IPC_EVENTS.GET_HOST_CONFIG, async (e, host: string) => {
    // read the authentication capabilities of the host before asking credentials
    const { parseHostConfig } = useLogin()
    try {
      const config: string = await NetworkController.instance.get(
        `https://${host}/config/config.production.js`,
      )
      e.reply(IPC_EVENTS.SET_HOST_CONFIG, {
        hostConfig: parseHostConfig(config),
      })
    } catch (error: any) {
      e.reply(IPC_EVENTS.SET_HOST_CONFIG, {
        error: error?.message || 'unreachable host',
      })
    }
  })

  ipcMain.on(
    IPC_EVENTS.SSO_LOGIN,
    (event, payload: { host: string; url: string }) => {
      // Single Sign-On: run the SAML dance in a dedicated browser window, then
      // mint the JWT on the forwardAuth-guarded endpoint using the window session
      // cookies. The persistent partition keeps the IdP session across logins.
      const { host, url } = payload
      const win = new BrowserWindow({
        width: 520,
        height: 660,
        autoHideMenuBar: true,
        webPreferences: {
          partition: 'persist:sso',
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      })
      let settled = false
      const settle = (token?: string, error?: string) => {
        if (settled) return
        settled = true
        event.reply(IPC_EVENTS.SSO_LOGIN_RESULT, { token, error })
        if (!win.isDestroyed()) win.destroy()
      }
      const mint = () => {
        const request = net.request({
          url: `https://${host}/api/sso-login`,
          method: 'POST',
          session: win.webContents.session,
          useSessionCookies: true,
        })
        request.setHeader('Content-Type', 'application/json')
        request.on('response', (response) => {
          let body = ''
          response.on('data', (chunk) => (body += chunk))
          response.on('end', () => {
            try {
              const token = JSON.parse(body).token
              if (response.statusCode === 200 && token) settle(token)
              // authenticated on the IdP but the mint was rejected: a 401/403
              // means the user is not enabled on this CTI
              else if (
                response.statusCode === 401 ||
                response.statusCode === 403
              )
                settle(undefined, 'SSO_USER_NOT_ENABLED')
              else
                settle(
                  undefined,
                  `SSO login failed with status ${response.statusCode}`,
                )
            } catch {
              settle(undefined, 'SSO login failed: invalid response')
            }
          })
        })
        request.on('error', (error) => settle(undefined, error.message))
        request.end('{}')
      }
      // the SSO flow ends with a redirect to https://<host>/?ssologin=1: the
      // session cookie is already set, mint the token instead of loading the app
      const checkUrl = (e: Electron.Event, newUrl: string) => {
        try {
          const u = new URL(newUrl)
          if (u.hostname === host && u.searchParams.has('ssologin')) {
            e.preventDefault()
            mint()
          }
        } catch (err) {
          Log.warning('SSO login: unparsable navigation url', newUrl)
        }
      }
      win.webContents.on('will-redirect', checkUrl)
      win.webContents.on('will-navigate', checkUrl)
      win.on('closed', () => settle(undefined, 'SSO window closed'))
      win.loadURL(url)
    },
  )

  ipcMain.on(IPC_EVENTS.EMIT_QUEUE_UPDATE, (_, queue) => {
    try {
      NethLinkController.instance.window.emit(
        IPC_EVENTS.EMIT_QUEUE_UPDATE,
        queue,
      )
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(IPC_EVENTS.EMIT_QUEUE_MEMBER_UPDATE, (_, member) => {
    try {
      NethLinkController.instance.window.emit(
        IPC_EVENTS.EMIT_QUEUE_MEMBER_UPDATE,
        member,
      )
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(IPC_EVENTS.EMIT_CALL_ACTIVE, (_) => {
    if (!hasActiveCall) {
      Log.info(
        'Call active (started or answered) - setting hasActiveCall = true',
      )
      hasActiveCall = true
    }
    ScreenSharePickerController.instance?.prewarm()
  })

  ipcMain.on(IPC_EVENTS.EMIT_CALL_END, (_) => {
    Log.info('Call ended - setting hasActiveCall = false')
    hasActiveCall = false
    ScreenSharePickerController.instance?.cancel()
    if (isPhoneIslandReloadPending) {
      // give the PhoneIsland the time to close the call UI before reloading it
      setTimeout(() => {
        if (isPhoneIslandReloadPending) {
          reloadPhoneIslandForSipChange('call ended')
        }
      }, 1000)
    }
    try {
      NethLinkController.instance.window.emit(IPC_EVENTS.EMIT_CALL_END)
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(IPC_EVENTS.EMIT_MAIN_PRESENCE_UPDATE, (_, mainPresence) => {
    try {
      NethLinkController.instance.window.emit(
        IPC_EVENTS.EMIT_MAIN_PRESENCE_UPDATE,
        mainPresence,
      )
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(IPC_EVENTS.EMIT_PARKING_UPDATE, (_) => {
    try {
      NethLinkController.instance.window.emit(IPC_EVENTS.EMIT_PARKING_UPDATE)
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(
    IPC_EVENTS.EMIT_NOTIFICATION,
    (_, event: NotificationEventTypes, texts?: NotificationAlertTexts) => {
      try {
        alertNotification(event, texts)
      } catch (e) {
        Log.error(e)
      }
      try {
        NethLinkController.instance.window.emit(
          IPC_EVENTS.EMIT_NOTIFICATION,
          event,
        )
      } catch (e) {
        Log.error(e)
      }
    },
  )

  ipcMain.on(
    IPC_EVENTS.UPDATE_NOTIFICATION_ALERT_SETTINGS,
    (_, settings: KnownNotificationAlertSettings) => {
      knownNotificationAlertSettings = mergeAlertSettings(
        knownNotificationAlertSettings,
        settings,
      )
    },
  )

  ipcMain.on(
    IPC_EVENTS.UPDATE_UNREAD_NOTIFICATIONS,
    (_, count: number, description: string) => {
      if (isUserLoggedIn()) updateUnreadBadge(count, description)
    },
  )

  ipcMain.on(IPC_EVENTS.EMIT_SOCKET_AUTHORIZED, (_) => {
    try {
      NethLinkController.instance.window.emit(IPC_EVENTS.EMIT_SOCKET_AUTHORIZED)
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(
    IPC_EVENTS.UPDATE_NOTIFICATION_SUPPORT,
    (_, accountUID: string, support: NotificationSupport) => {
      knownNotificationSupport = { accountUID, support }
    },
  )

  ipcMain.on(
    IPC_EVENTS.GET_NOTIFICATION_SUPPORT,
    (event, accountUID?: string) => {
      event.returnValue = supportOf(knownNotificationSupport, accountUID)
    },
  )

  ipcMain.on(IPC_EVENTS.LOGOUT, () => {
    knownNotificationSupport = undefined
    knownNotificationAlertSettings = undefined
    alertedNotificationIds.clear()
    updateUnreadBadge(0)
  })

  ipcMain.on(
    IPC_EVENTS.EMIT_SUMMARY_READY,
    (event, title, options, openPath) => {
      const account = store.store.account
      const support = supportOf(
        knownNotificationSupport,
        account && getAccountUID(account),
      )
      if (support !== 'supported') {
        ipcMain.emit(
          IPC_EVENTS.SEND_NOTIFICATION,
          event,
          title,
          options,
          openPath,
        )
      }
    },
  )

  // the password was changed: keep the stored one in sync for the auto login
  ipcMain.on(IPC_EVENTS.UPDATE_PASSWORD, async (_, password: string) => {
    try {
      const account = store.store.account
      if (!account || !password) {
        return
      }
      // saveLoggedAccount logs out when it cannot encrypt: the session is
      // still valid, keep it and let the user sign in again when needed
      if (!(await AccountController.instance.waitForSafeStorage())) {
        Log.warning(
          'password update: encryption not available, password not stored',
        )
        return
      }
      await AccountController.instance.saveLoggedAccount(account, password)
    } catch (e) {
      Log.error('during password update', e)
    }
  })

  ipcMain.on(IPC_EVENTS.UPDATE_ACCOUNT, (_) => {
    try {
      NethLinkController.instance.window.emit(IPC_EVENTS.UPDATE_ACCOUNT)
    } catch (e) {
      Log.error(e)
    }
  })

  ipcMain.on(IPC_EVENTS.RECONNECT_SOCKET, async () => {
    try {
      const previous = {
        sipHost: store.store.account?.sipHost,
        sipPort: store.store.account?.sipPort,
      }
      // autoLogin refreshes the SIP settings from the server config too
      await AccountController.instance.autoLogin()
      NethLinkController.instance.window.emit(IPC_EVENTS.RECONNECT_SOCKET)
      const account = store.store.account
      if (
        account &&
        (account.sipHost !== previous.sipHost ||
          account.sipPort !== previous.sipPort)
      ) {
        reloadPhoneIslandForSipChange('socket reconnected')
      }
    } catch (e) {
      Log.error('SOCKET Reconnection error on logout', e)
    }
  })

  ipcMain.on(IPC_EVENTS.CHECK_SERVER_CONFIG, async () => {
    // A PhoneIsland WebRTC failure may be caused by SIP settings changed on the server (e.g. NethVoice
    // update while NethLink is running): re-read them and reload the PhoneIsland if they changed.
    const now = Date.now()
    if (now - lastServerConfigCheck < SERVER_CONFIG_CHECK_MIN_INTERVAL) {
      return
    }
    lastServerConfigCheck = now
    try {
      const changed =
        await AccountController.instance.syncLoggedAccountServerConfig()
      if (changed) {
        reloadPhoneIslandForSipChange('webrtc down')
      }
    } catch (e) {
      Log.error('CHECK_SERVER_CONFIG error', e)
    }
  })

  ipcMain.on(IPC_EVENTS.FULLSCREEN_ENTER, () => {
    try {
      PhoneIslandController.instance.window.getWindow()?.setFullScreen(true)
    } catch (e) {
      Log.error('ENTER FULLSCREEN error ', e)
    }
  })
  ipcMain.on(IPC_EVENTS.FULLSCREEN_EXIT, () => {
    try {
      PhoneIslandController.instance.window.getWindow()?.setFullScreen(false)
    } catch (e) {
      Log.error('EXIT FULLSCREEN error ', e)
    }
  })
  ipcMain.on(IPC_EVENTS.URL_OPEN, (_, data) => {
    try {
      PhoneIslandController.instance.window.emit(IPC_EVENTS.URL_OPEN, data)
    } catch (e) {
      Log.error('URL PARAM error', e)
    }
  })

  ipcMain.on(IPC_EVENTS.HIDE_COMMAND_BAR, () => {
    try {
      CommandBarController.instance?.hide()
    } catch (e) {
      Log.error('HIDE_COMMAND_BAR error', e)
    }
  })

  ipcMain.on(
    IPC_EVENTS.COMMAND_BAR_RESIZE,
    (_, size: { width: number; height: number }) => {
      try {
        CommandBarController.instance?.resize(size)
      } catch (e) {
        Log.error('COMMAND_BAR_RESIZE error', e)
      }
    },
  )

  ipcMain.on(IPC_EVENTS.CHANGE_COMMAND_BAR_SHORTCUT, async (_, combo) => {
    if (!isUserLoggedIn()) {
      disableCommandBarShortcuts()
      return
    }

    const rawCombo = typeof combo === 'string' ? combo.trim() : ''
    const normalizedCombo = rawCombo.replace(/AltGraph/g, 'AltGr')

    const toggle = () => {
      try {
        if (!isUserLoggedIn()) return
        CommandBarController.instance?.toggle()
      } catch (e) {
        Log.error('TOGGLE_COMMAND_BAR error', e)
      }
    }

    const allowedSoloModifiers: CommandBarDoubleTapModifier[] = [
      'Ctrl',
      'Alt',
      'AltGr',
      'Cmd',
    ]
    const isSoloModifier = (
      value: string,
    ): value is CommandBarDoubleTapModifier =>
      allowedSoloModifiers.includes(value as CommandBarDoubleTapModifier)

    const isOnlyModifiersButMultiple = (value: string) => {
      const parts = value
        .split('+')
        .map((p) => p.trim())
        .filter(Boolean)
      return parts.length > 1 && parts.every((p) => isSoloModifier(p))
    }

    const applyDefault = () => {
      disableCommandBarShortcuts()
      startCommandBarDoubleTapShortcut(getDefaultCommandBarModifier(), toggle)
    }

    const clearCurrent = () => {
      disableCommandBarShortcuts()
    }

    // Snapshot current persisted value so we can restore on failure.
    // Preserve distinction: undefined = never set, '' = explicitly cleared
    const persistedCombo = store.store.account?.commandBarShortcut?.trim()

    clearCurrent()

    // Clear => disable shortcut completely
    if (!normalizedCombo) {
      AccountController.instance.updateCommandBarShortcut('')
      Log.info('Command Bar shortcut cleared: shortcut disabled')
      return
    }

    // Reject modifier-only combos with multiple modifiers (e.g. Ctrl+Alt)
    if (isOnlyModifiersButMultiple(normalizedCombo)) {
      Log.warning(
        'Invalid Command Bar shortcut (multiple modifiers only):',
        normalizedCombo,
      )
      AccountController.instance.updateCommandBarShortcut('')
      applyDefault()
      return
    }

    // Modifier-only => use double-tap uiohook
    if (isSoloModifier(normalizedCombo)) {
      startCommandBarDoubleTapShortcut(normalizedCombo, toggle)
      AccountController.instance.updateCommandBarShortcut(normalizedCombo)
      Log.info('Command Bar shortcut changed (double-tap):', normalizedCombo)
      return
    }

    // Key combo => use Electron globalShortcut but require double-press.
    // Electron triggers the callback on single press; we gate it to double within threshold.
    let registered = false
    try {
      registered = globalShortcut.register(normalizedCombo, () => {
        const now = Date.now()
        if (now - activeCommandBarLastTrigger < 400) {
          activeCommandBarLastTrigger = 0
          toggle()
        } else {
          activeCommandBarLastTrigger = now
        }
      })
    } catch (e) {
      Log.warning('Failed to register Command Bar shortcut:', e)
      registered = false
    }

    if (registered) {
      activeCommandBarAccelerator = normalizedCombo
      activeCommandBarLastTrigger = 0
      AccountController.instance.updateCommandBarShortcut(normalizedCombo)
      Log.info('Command Bar shortcut changed (double-press):', normalizedCombo)
      return
    }

    // Registration failed => restore persisted combo or default
    Log.warning('Failed to register Command Bar shortcut:', normalizedCombo)
    if (persistedCombo && persistedCombo.length > 0) {
      // User had a custom shortcut - try to restore it
      if (isSoloModifier(persistedCombo)) {
        startCommandBarDoubleTapShortcut(persistedCombo, toggle)
      } else {
        try {
          const restored = globalShortcut.register(persistedCombo, () => {
            const now = Date.now()
            if (now - activeCommandBarLastTrigger < 400) {
              activeCommandBarLastTrigger = 0
              toggle()
            } else {
              activeCommandBarLastTrigger = now
            }
          })
          if (restored) {
            activeCommandBarAccelerator = persistedCombo
          } else {
            applyDefault()
          }
        } catch (e) {
          Log.warning('Failed to restore previous Command Bar shortcut:', e)
          applyDefault()
        }
      }
    } else if (persistedCombo === undefined) {
      // Never set - apply default
      applyDefault()
    }
    // If persistedCombo is '', user explicitly cleared it - don't apply any shortcut
  })
}
