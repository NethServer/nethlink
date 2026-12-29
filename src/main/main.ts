import {
  app,
  Notification,
  ipcMain,
  nativeTheme,
  powerMonitor,
  protocol,
  systemPreferences,
  dialog,
  shell,
  globalShortcut,
  net,
  session,
} from 'electron'
if (process.platform === 'win32') {
  require('win-ca/api')({ inject: '+', save: false })
}
import {
  registerIpcEvents,
  isCallActive,
  disableCommandBarShortcuts,
} from '@/lib/ipcEvents'
import { AccountController } from './classes/controllers'
import { PhoneIslandController } from './classes/controllers/PhoneIslandController'
import { CommandBarController } from './classes/controllers/CommandBarController'
import { ChatIslandController } from './classes/controllers/ChatIslandController'
import { ScreenSharePickerController } from './classes/controllers/ScreenSharePickerController'
import {
  Account,
  AuthAppData,
  AvailableThemes,
  LocalStorageData,
} from '@shared/types'
import { TrayController } from './classes/controllers/TrayController'
import { LoginController } from './classes/controllers/LoginController'
import path, { join, resolve } from 'path'
import { Log } from '@shared/utils/logger'
import { NethLinkController } from './classes/controllers/NethLinkController'
import { SplashScreenController } from './classes/controllers/SplashScreenController'
import { delay, isDev } from '@shared/utils/utils'
import {
  IPC_EVENTS,
  GIT_LATEST_RELEASE_URL,
  GIT_RELEASES_URL,
} from '@shared/constants'
import {
  findUpdate,
  isMacOSBefore13,
  isTestingVersion,
  MACOS_13_REQUIRED_FROM,
  ReleaseInfo,
} from '@shared/utils/version'
import { release as osRelease } from 'os'
import { NetworkController } from './classes/controllers/NetworkController'
import { AppController } from './classes/controllers/AppController'
import {
  getDefaultCommandBarModifier,
  startCommandBarDoubleTapShortcut,
  stopCommandBarDoubleTapShortcut,
} from './lib/commandBarShortcut'
import { store } from './lib/mainStore'
import { updateUnreadBadge } from './lib/unreadBadge'
import fs from 'fs'
import i18next from 'i18next'
import Backend from 'i18next-fs-backend/cjs'
import { uniq } from 'lodash'
import { Registry } from 'rage-edit'
import { useNethVoiceAPI } from '@shared/useNethVoiceAPI'
import { attachVideoGatewayOrigin } from './lib/videoGatewayOrigin'

// get app parameter
const params = process.argv
for (const arg of params) {
  // KEY=value parameters only: switches like --ozone-platform=x11 are not env
  if (!arg.startsWith('-') && arg.includes('=')) {
    const kv: any[] = arg.split('=')
    if (['DEV', 'DEVTOOLS', 'DEBUG'].includes(kv[0])) {
      kv[1] = kv[1] === 'true'
    }
    if (kv[1]) process.env[kv[0]] = kv[1]
  }
}
const multipleInstances = !!process.env['INSTANCE']
process.env['APP_VERSION'] = app.getVersion()
Log.debug('ENV:', process.env)

function startup() {
  app.setName('NethLink')
  app.setAppUserModelId('com.nethesis.nethlink.app') // must match electron-builder appId so Windows notification permissions and taskbar pinning work correctly
  /// LOGGER
  startLogger()
  attachGlobalErrorHandlers()

  // windows
  const gotTheLock = multipleInstances || app.requestSingleInstanceLock()
  Log.info('gotTheLock', gotTheLock)

  if (!gotTheLock) {
    Log.info('Block second instance')
    app.quit()
    return
  } else {
    // I set the app to open at operating system startup
    if (process.env.node_env !== 'development' && !isDev()) {
      app.setLoginItemSettings({
        openAtLogin: true,
      })
    }

    ipcMain.on(
      IPC_EVENTS.LOGIN,
      async (
        e,
        props?: { account?: Account; password?: string; showNethlink: boolean },
      ) => {
        const { password, showNethlink, account } = props || {
          showNethlink: true,
        }
        if (
          LoginController.instance &&
          LoginController.instance.window.isOpen() &&
          password !== undefined &&
          account
        ) {
          Log.info('LOGIN SUCCESS')
          await LoginController.instance.quit()
          await AccountController.instance.saveLoggedAccount(account, password)
        }
        store.saveToDisk()

        // Create app windows only if we actually have a logged account.
        if (store.store.account) {
          createNethLink(showNethlink)
        } else {
          Log.info('LOGIN event ignored: no logged account in store')
        }
      },
    )

    ipcMain.on(IPC_EVENTS.LOGOUT, async (_event) => {
      Log.info('logout from event')

      // Disable Command Bar when not logged in
      try {
        disableCommandBarShortcuts()
        CommandBarController.instance?.hide()
        await CommandBarController.instance?.safeQuit()
      } catch (e) {
        Log.warning('Failed to disable Command Bar on logout:', e)
      }

      ScreenSharePickerController.instance?.cancel()
      await PhoneIslandController.instance.logout()
      await ChatIslandController.instance?.safeQuit()
      NethLinkController.instance.logout()
      AccountController.instance.logout()
      updateUnreadBadge(0)
      await delay(1000)
      TrayController.instance.updateTray({
        enableShowButton: true,
      })
      showLogin()
    })

    ipcMain.on(IPC_EVENTS.RESUME, async (_event) => {
      Log.info('logout after resume event')
      onAppResume()
    })

    getPermissions()
    app.on('browser-window-focus', refreshCameraPermission)

    attachOnReadyProcess()

    attachThemeChangeListener()
    attachPowerMonitor()

    app.dock?.hide()
  }
}

async function startLocalization() {
  const convertPath = (filename): string => {
    const dir = __dirname
    let loadPath = join(`./public/locales/{{lng}}/${filename}.json`)
    if (__dirname.includes('.asar')) {
      loadPath = join(dir, `../renderer/locales/{{lng}}/${filename}.json`)
    }
    return loadPath
  }

  const getI18nLoadPath = (): string => convertPath('translations')

  const fallbackLng = ['en']
  const loadPath = getI18nLoadPath()
  const config: any = {
    backend: {
      debug: isDev(),
      loadPath,
    },
    // the texts go to native notifications and menus, never to HTML
    interpolation: {
      escapeValue: false,
    },
    fallbackLng,
    debug: isDev(),
  }
  const electronDetector: any = {
    type: 'languageDetector',
    async: false,
    init: Function.prototype,
    detect: () => {
      const locale = app.getSystemLocale()
      const locales = uniq([locale!.split('-')[0], ...fallbackLng])
      return locales
    },
    cacheUserLanguage: Function.prototype,
  }

  Log.info(config)
  await i18next.use(Backend).use(electronDetector).init(config)
}
function startLogger() {
  const today = new Date().toISOString().split('T')[0]
  const logFilePath = path.join(
    app.getPath('userData'),
    `./logs/app_${today}_${store.assignedInstanceID}.log`,
  )
  const logOnFile = async (message) => {
    const logDir = path.dirname(logFilePath)
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true })
      fs.appendFile(
        logFilePath,
        `App Version: ${app.getVersion()}\n`,
        (err) => {
          if (err) throw err
        },
      )
    }
    if (!message) {
      // Create new object error to get stack trace
      const error = new Error()
      // Get stack trace as string
      const stack = error.stack
      // Divide stack trace in lines
      const stackLines = stack?.split('\n')
      // Get the line contains function call (the third one)
      const callerLine = stackLines?.[2].split('at ')[1]
      message = callerLine
    }
    fs.appendFile(logFilePath, message + '\n', (err) => {
      if (err) throw err
    })
    isDev() && console.log(message)
  }
  ipcMain.on('log-message', (e, message) => {
    if (message && isDev()) logOnFile(message)
  })
  // Always log PhoneIsland renderer messages (for audio diagnostics in production)
  ipcMain.on('phone-island-log', (_e, message) => {
    if (message) logOnFile(message)
  })

  function deleteLogFile() {
    if (fs.existsSync(logFilePath)) {
      fs.rmSync(logFilePath)
    }
  }
  deleteLogFile()
}

/**
 * Without these the main process swallows any rejection coming from the several fire
 * and forget async flows, which makes issues that only show up on customer machines
 * - a crash during startup leaving the app stuck on the splash screen - invisible in
 * the logs.
 */
function attachGlobalErrorHandlers() {
  process.on('unhandledRejection', (reason) => {
    Log.error('UNHANDLED REJECTION', reason)
  })
  process.on('uncaughtException', (error) => {
    Log.error('UNCAUGHT EXCEPTION', error)
  })
}

function attachOnReadyProcess() {
  new AppController(app)
  new NetworkController()
  new AccountController(app)

  registerIpcEvents()

  let retryAppStart: NodeJS.Timeout | undefined = undefined

  app.whenReady().then(async () => {
    Log.info('APP READY')
    await startLocalization()

    // I create the Tray controller instance - I define to it the function it should execute upon clicking on the icon
    new SplashScreenController()
    new TrayController()
    new ScreenSharePickerController()
    attachVideoGatewayOrigin()
    // WebHID: the windows of the app open HID devices without a chooser, the
    // phone island uses the headsets with call controls (answer, end, mute, hold)
    // and takes only the ones with a telephony collection
    session.defaultSession.setDevicePermissionHandler(
      (details) => details.deviceType === 'hid',
    )

    // I display the splashscreen when the splashscreen component is correctly loaded.
    SplashScreenController.instance.window.addOnBuildListener(() => {
      // On Windows, check if system is locked before starting
      if (process.platform === 'win32') {
        const idleState = powerMonitor.getSystemIdleState(1)
        if (idleState === 'locked') {
          Log.info(
            'Windows is locked, waiting for unlock before starting app...',
          )
          // Wait for unlock-screen event before starting
          powerMonitor.once('unlock-screen', () => {
            Log.info('Windows unlocked, starting app now...')
            setTimeout(() => safeStartApp(0), 1000)
          })
          return
        }
      }
      // Normal flow: start after 1 second
      setTimeout(() => safeStartApp(0), 1000)
    })
    await attachProtocolListeners()

    app.on('activate', (e, isWindowOpen) => {
      Log.info('ACTIVATE WINDOW', e, isWindowOpen)
      if (isWindowOpen) return
      // the Dock icon opens the window of the current state: NethLink when an
      // account is signed in, the login otherwise
      if (store.store?.account) {
        if (!NethLinkController.instance?.window?.isOpen()) {
          NethLinkController.instance?.show()
        }
      } else if (!LoginController.instance?.window?.isOpen()) {
        LoginController.instance?.show()
      }
    })
    SplashScreenController.instance.show()
    app.on('render-process-gone', async (...args) => {
      Log.info('render-process-gone', args)
    })

    if (isDev() && process.env['DEBUG']) {
      const events: string[] = [
        'accessibility-support-changed',
        'activity-was-continued',
        'before-quit',
        'browser-window-blur',
        'browser-window-created',
        'browser-window-focus',
        'certificate-error',
        'child-process-gone',
        'continue-activity',
        'continue-activity-error',
        'did-become-active',
        'gpu-info-update',
        'login',
        'new-window-for-tab',
        'open-file',
        'select-client-certificate',
        'session-created',
        'update-activity-state',
        'web-contents-created',
        'will-continue-activity',
        'will-finish-launching',
        'will-quit',
      ]
      events.forEach((e: any) => {
        app.on(e, (...args) => {
          Log.info(`APP-EVENT ${e}`, args)
        })
      })
    }
  })

  // Track if we're waiting for connection (dialog is shown)
  let waitingForConnection = false

  async function startApp(attempt = 0) {
    let data: LocalStorageData | null = store.store || store.getFromDisk()
    if (!checkData(data)) {
      if (attempt === 0) {
        data = store.getFromDisk()
        store.updateStore(data, 'startApp')
        safeStartApp(++attempt)
        return
      } else {
        await resetApp()
        showLogin()
        SplashScreenController.instance.window.quit(true)
        // once the loading is complete I enable the ability to click on the icon in the tray
        TrayController.instance.updateTray({
          enableShowButton: true,
        })
      }
    } else {
      const isOnline = await checkConnection()
      Log.info('START - START APP, retry:', attempt)
      if (!isOnline) {
        Log.info('START - NO CONNECTION', attempt)
        if (attempt >= 3) {
          // Stop retrying and show the no connection dialog
          Log.info(
            'START - showing no connection dialog, stopping automatic retries',
          )
          waitingForConnection = true
          startConnectionPolling()
          try {
            SplashScreenController.instance.window.emit(
              IPC_EVENTS.SHOW_NO_CONNECTION,
            )
          } catch (e) {
            Log.error(e)
          }
          // Don't continue retrying - wait for user to click Retry or network to come back
          return
        }

        retryAppStart = setTimeout(() => {
          safeStartApp(++attempt)
        }, 1000)
      } else {
        if (retryAppStart) {
          clearTimeout(retryAppStart)
        }
        const auth: AuthAppData | undefined = store.store.auth
        Log.info('START - request permissions')
        await getPermissions()
        if (auth?.isFirstStart !== undefined && !auth?.isFirstStart) {
          Log.info('START - try autologin')
          const isLastUserLogged = await AccountController.instance.autoLogin()
          if (isLastUserLogged) {
            Log.info('START - autologin success')
            ipcMain.emit(IPC_EVENTS.LOGIN, undefined, { showNethlink: true })
          } else {
            Log.info('START - autologin failed')
            store.updateStore(
              {
                auth: {
                  ...store.store.auth!,
                  lastUser: undefined,
                  lastUserCryptPsw: undefined,
                },
                account: undefined,
                theme: 'system',
                connection: store.store.connection || false,
                accountStatus: 'offline',
                isCallsEnabled: false,
                lastDevice: undefined,
              },
              'showLogin',
            )
            showLogin()
          }
        } else {
          await resetApp()
          showLogin()
        }
        SplashScreenController.instance.window.quit(true)
        // once the loading is complete I enable the ability to click on the icon in the tray
        TrayController.instance.updateTray({
          enableShowButton: true,
        })
      }
    }
  }

  /**
   * startApp is always launched in a fire and forget fashion: without this guard an
   * unexpected rejection - a corrupted user data file being the known case - leaves
   * the splash screen up forever, since nothing would ever reach showLogin() nor
   * SplashScreenController.quit(). Degrading to the login window is always better
   * than a frozen "starting application" screen.
   */
  function safeStartApp(attempt = 0) {
    startApp(attempt).catch((error) => {
      Log.error('START - unrecoverable error while starting the app', error)
      try {
        showLogin()
      } catch (e) {
        Log.error('START - unable to show the login window', e)
      }
      try {
        SplashScreenController.instance.window.quit(true)
      } catch (e) {
        Log.error('START - unable to close the splash screen', e)
      }
      try {
        TrayController.instance.updateTray({
          enableShowButton: true,
        })
      } catch (e) {
        Log.error('START - unable to update the tray', e)
      }
    })
  }

  // Polling interval for checking connection when waiting
  let connectionCheckInterval: NodeJS.Timeout | null = null

  // Start polling for connection when dialog is shown
  function startConnectionPolling() {
    if (connectionCheckInterval) return
    connectionCheckInterval = setInterval(async () => {
      if (!waitingForConnection) {
        stopConnectionPolling()
        return
      }
      // Reuse checkConnection which has fallback logic
      const connected = await checkConnection()
      if (connected) {
        Log.info('START - network came back online, retrying automatically')
        waitingForConnection = false
        stopConnectionPolling()
        try {
          SplashScreenController.instance.window.emit(
            IPC_EVENTS.HIDE_NO_CONNECTION,
          )
        } catch (e) {
          // Splash screen might be closed
        }
        safeStartApp(0)
      }
    }, 5000) // Check every 5 seconds
  }

  function stopConnectionPolling() {
    if (connectionCheckInterval) {
      clearInterval(connectionCheckInterval)
      connectionCheckInterval = null
    }
  }

  // Listen for retry connection event from the splash screen
  ipcMain.on(IPC_EVENTS.RETRY_CONNECTION, () => {
    Log.info('START - user requested connection retry')
    waitingForConnection = false
    stopConnectionPolling()
    safeStartApp(0)
  })

  app.on('window-all-closed', () => {
    app.dock?.hide()
  })
  app.on('before-quit', async (e) => {
    e.preventDefault()
    if (retryAppStart) {
      clearTimeout(retryAppStart)
    }

    const account: Account = store.get('account') as Account

    if (account?.data) {
      const ext = account.data.endpoints.extension.find(
        (e) => e.type === 'webrtc',
      )

      if (ext && account.data.default_device?.type !== 'physical') {
        const { NethVoiceAPI } = useNethVoiceAPI(account)
        const res = await NethVoiceAPI.User.default_device(ext)
        Log.info('Reset device', res, ext.type, ext.id)
      } else {
        Log.info('No device to reset')
      }
    } else {
      Log.info('No account logged in, skipping device reset')
    }

    // read shortcut from config and unregister
    Log.info('Unregister all shortcuts')
    await globalShortcut.unregisterAll()

    // Stop uiohook for command bar
    stopCommandBarDoubleTapShortcut()

    // Quit command bar
    if (CommandBarController.instance) {
      await CommandBarController.instance.safeQuit()
    }

    ScreenSharePickerController.instance?.cancel()

    Log.info('APP QUIT CORRECTLY')
    app.exit()
  })
}

async function registryProtocol(protocol: string) {
  const AppName = app.getName()

  await Registry.set(
    `HKCU\\Software\\${AppName}\\Capabilities`,
    'ApplicationName',
    AppName,
  )
  await Registry.set(
    `HKCU\\Software\\${AppName}\\Capabilities`,
    'ApplicationDescription',
    AppName,
  )

  await Registry.set(
    `HKCU\\Software\\${AppName}\\Capabilities\\URLAssociations`,
    protocol,
    `${AppName}.${protocol}`,
  )

  await Registry.set(
    `HKCU\\Software\\Classes\\${AppName}.${protocol}\\DefaultIcon`,
    '',
    process.execPath,
  )

  await Registry.set(
    `HKCU\\Software\\Classes\\${AppName}.${protocol}\\shell\\open\\command`,
    '',
    `"${process.execPath}" "%1"`,
  )

  await Registry.set(
    `HKCU\\Software\\RegisteredApplications`,
    AppName,
    `Software\\${AppName}\\Capabilities`,
  )
}

async function removeRegistryProtocol(protocol: string) {
  const AppName = app.getName()

  await Registry.delete(`HKCU\\Software\\${AppName}`)

  await Registry.delete(`HKCU\\Software\\Classes\\${AppName}.${protocol}`)

  await Registry.delete(`HKCU\\Software\\RegisteredApplications`, AppName)
}

async function attachProtocolListeners() {
  if (process.env.node_env === 'development') {
    // remove so we can register each time as we run the app.
    if (process.platform === 'win32') {
      await removeRegistryProtocol('tel')
      await removeRegistryProtocol('callto')
      await removeRegistryProtocol('nethlink')
    } else {
      app.removeAsDefaultProtocolClient('tel')
      app.removeAsDefaultProtocolClient('callto')
      app.removeAsDefaultProtocolClient('nethlink')
    }
  }
  if (process.platform === 'win32') {
    await registryProtocol('tel')
    await registryProtocol('callto')
    await registryProtocol('nethlink')
  }

  // if we are running a non-packaged version of the app && on windows
  const res: { [protocol: string]: boolean } = {}
  if (process.env.node_env === 'development' && process.argv.length > 2) {
    Log.info('attachProtocolListeners:', process.argv.join('; '))
    // set the path of electron.exe and your app.
    // these two additional parameters are only available on windows.
    res['tel'] = app.setAsDefaultProtocolClient('tel', process.execPath, [
      resolve(process.argv[1]),
    ])
    res['callto'] = app.setAsDefaultProtocolClient('callto', process.execPath, [
      resolve(process.argv[1]),
    ])
    res['nethlink'] = app.setAsDefaultProtocolClient(
      'nethlink',
      process.execPath,
      [resolve(process.argv[1])],
    )
  } else {
    res['tel'] = app.setAsDefaultProtocolClient('tel')
    res['callto'] = app.setAsDefaultProtocolClient('callto')
    res['nethlink'] = app.setAsDefaultProtocolClient('nethlink')
  }
  Log.info('associated protocols:', res)

  app.on(
    'second-instance',
    (event, commandLine, workingDirectory, additionalData) => {
      // Print out data received from the second instance.
      const cmd = commandLine.pop()
      Log.info('SECOND INSTANCE', {
        event,
        commandLine,
        workingDirectory,
        additionalData,
        cmd,
      })
      if (!multipleInstances) {
        if (cmd) {
          const regex = /(\w+):(?:\/\/?)?([^\/?]+(?:\/[^?]*)?(?:\?.*)?)/
          const match = cmd.match(regex)
          if (match) {
            const [protocol, data] = [match[1], match[2]]
            switch (protocol) {
              case 'nethlink':
                handleNethLinkProtocol(data)
                break
              case 'tel':
              case 'callto':
                handleStartCallProtocols(data)
                break
            }
          }
        }
      }
    },
  )

  app.on('open-url', (ev, origin) => {
    handleOpenUrlProtocols(origin)
  })

  // I assign the app as usable for tel and callto protocol response
  protocol.handle('tel', (req) => {
    return handleStartCallProtocols(req.url)
  })
  protocol.handle('callto', (req) => {
    return handleStartCallProtocols(req.url)
  })

  protocol.handle('nethlink', (req) => {
    return handleNethLinkProtocol(req.url)
  })

  function handleOpenUrlProtocols(url: string) {
    const regex = /(\w+):(?:\/\/?)?([^\/?]+(?:\/[^?]*)?(?:\?.*)?)/
    const match = url.match(regex)
    if (match) {
      const [protocol, data] = [match[1], match[2]]
      switch (protocol) {
        case 'nethlink':
          handleNethLinkProtocol(data)
          break
        case 'tel':
        case 'callto':
          handleStartCallProtocols(data)
          break
      }
    }
  }

  function handleStartCallProtocols(url: string): Promise<Response> {
    const regex = /(\+?\*?\d+)/
    const match = url.match(regex)
    if (match) {
      Log.info('HandleProtocol TEL/CALLTO:', match[0])
      PhoneIslandController.instance.call(match[0])
    }
    return new Promise((resolve) => resolve)
  }

  function handleNethLinkProtocol(url: string): Promise<Response> {
    // we have to define the purpose of the nethlink custom protocol
    Log.info('HandleProtocol Nethlink:', url)

    const cleanUrl = url.replace(/^nethlink:\/?\/?/, '')
    const [actionPart, queryString] = cleanUrl.split('?')
    const action = actionPart.toLowerCase().trim().replace(/\/$/, '')
    const params = new URLSearchParams(queryString || '')
    const to = params.get('to')

    Log.info(`[NethLink Protocol] Action: '${action}', To: '${to}'`)

    try {
      switch (action) {
        case 'transfer': {
          if (to) {
            Log.info('Transfer call to:', to)
            PhoneIslandController.instance.callTransfer(to)
          }
          break
        }
        case 'listen': {
          if (to) {
            Log.info('Listen call to:', to)
            PhoneIslandController.instance.listenCall(to)
          }
          break
        }
        case 'intrude': {
          if (to) {
            Log.info('Intrude call to:', to)
            PhoneIslandController.instance.intrudeCall(to)
          }
          break
        }
        case 'video': {
          // callto:// is audio only: the CTI asks for a video call here
          if (to) {
            Log.info('Video call to:', to)
            PhoneIslandController.instance.call(to, true)
          }
          break
        }
        case 'chat': {
          // The chat opens in its own window, not in NethLink.
          ipcMain.emit(
            IPC_EVENTS.CHAT_TO_ISLAND,
            undefined,
            to ? 'chat-island-open' : 'chat-island-new',
            to ? { username: to } : undefined,
          )
          return new Promise((resolve) => resolve)
        }
        default:
          Log.warning('Unknown nethlink action:', action)
      }
      NethLinkController.instance.show()
    } catch (e) {
      Log.error('HandleProtocol Nethlink:', e)
    }
    return new Promise((resolve) => resolve)
  }
}

function attachPowerMonitor() {
  // Define how the nethlink have to manage the power suspend and after the power resume events
  powerMonitor.on('suspend', onAppSuspend)
  powerMonitor.on('resume', onAppResume)
  powerMonitor.on('unlock-screen', onAppResume)
  powerMonitor.on('shutdown', onAppShutdown)
}

async function onAppShutdown() {
  Log.info('APP POWER SHUTDOWN')
  await AppController.safeQuit()
}

async function onAppSuspend() {
  store.saveToDisk()
  Log.info('APP POWER SUSPEND')
}

let isInPowerResume = false
async function onAppResume() {
  Log.info('TRY APP POWER RESUME', { isInPowerResume })
  if (!isInPowerResume) {
    isInPowerResume = true
    const data = store.getFromDisk()
    store.updateStore(data, 'onAppResume')
    Log.info('APP POWER RESUME')
    if (store.store.account && NethLinkController.instance) {
      const autoLoginResult = await AccountController.instance.autoLogin()
      if (autoLoginResult) {
        NethLinkController.instance.window.getWindow()?.reload()
        await delay(500)
        // Don't reload PhoneIsland if there's an active call - this would destroy the call
        const activeCall = isCallActive()
        if (activeCall) {
          Log.info(
            'APP POWER RESUME - Skipping PhoneIsland reload due to active call',
          )
        } else {
          Log.info('APP POWER RESUME - Reloading PhoneIsland (no active call)')
          PhoneIslandController.instance.window.getWindow()?.reload()
        }
      }
    }
    isInPowerResume = false
  }
}

function changeNethlinkTheme() {
  const updatedSystemTheme: AvailableThemes = nativeTheme.shouldUseDarkColors
    ? 'dark'
    : 'light'

  // set nethlink pages theme
  if (store.store) {
    if (
      store.store.account?.theme === 'dark' ||
      store.store.account?.theme === 'light'
    ) {
      store.set('theme', store.store.account?.theme)
    } else {
      store.set('theme', updatedSystemTheme)
    }
  }

  // se tray icon theme based on system settings

  if (process.platform === 'win32') {
    Registry.get(
      `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize`,
      'SystemUsesLightTheme',
    )
      .then((system) => {
        Log.info('THEME CHANGE SYSTEM', system)
        const theme = system === 1 ? 'light' : 'dark'
        TrayController.instance?.changeIconByTheme(theme)
      })
      .catch((e) => {
        Log.error(e)
        TrayController.instance?.changeIconByTheme('dark')
      })
  } else {
    TrayController.instance?.changeIconByTheme(updatedSystemTheme)
  }
  // the menu icons follow the system theme too
  TrayController.instance?.refresh()
}

function attachThemeChangeListener() {
  changeNethlinkTheme()
  nativeTheme.on('updated', () => {
    changeNethlinkTheme()
  })
}
/**
 * CAUTION!! this function will destroy all current persistant data. use it only if absolutely necessary
 */
async function resetApp() {
  const availableAccounts = store.getAvailableFromDisk()
  store.updateStore(
    {
      account: undefined,
      auth: {
        availableAccounts: availableAccounts,
        isFirstStart: Object.keys(availableAccounts).length === 0,
        lastUser: undefined,
        lastUserCryptPsw: undefined,
      },
      theme: 'system',
      connection: true,
      lastDevice: undefined,
      accountStatus: 'offline',
      isCallsEnabled: false,
    },
    'resetApp',
  )
  await delay(100)
  store.saveToDisk()
  await delay(100)
}

let screenPermissionDialogShown = false

async function getPermissions() {
  if (process.platform === 'darwin') {
    // if permission has already been granted I disabled another request to improve performance
    let cameraPermission = true
    const cameraPermissionState =
      systemPreferences.getMediaAccessStatus('camera')
    if (cameraPermissionState !== 'granted') {
      cameraPermission = await systemPreferences.askForMediaAccess('camera')
    }

    let microphonePermission = true
    const microphonePermissionState =
      systemPreferences.getMediaAccessStatus('microphone')
    if (microphonePermissionState !== 'granted') {
      microphonePermission =
        await systemPreferences.askForMediaAccess('microphone')
    }

    let recordScreenPermission = true
    const recordScreenPermissionState =
      systemPreferences.getMediaAccessStatus('screen')
    if (recordScreenPermissionState !== 'granted') {
      recordScreenPermission = false
    }
    // The first call runs before the translations are loaded: the dialog
    // waits for the next one, and it is shown once
    if (
      !recordScreenPermission &&
      i18next.isInitialized &&
      !screenPermissionDialogShown
    ) {
      screenPermissionDialogShown = true
      dialog
        .showMessageBox({
          type: 'warning',
          title:
            i18next.t('Common.Screen share dialog title') || 'Screen share',
          message: i18next.t('Common.Screen share dialog description'),
          buttons: [
            i18next.t('Common.Cancel button') || 'Cancel',
            i18next.t('Common.Open settings button') || 'Open Settings',
          ],
          defaultId: 1,
          cancelId: 0,
        })
        .then((result) => {
          if (result.response === 1) {
            shell.openExternal(
              'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenRecording',
            )
          }
        })
    }

    Log.info('START - acquired permissions:', {
      cameraPermissionState,
      cameraPermission,
      microphonePermissionState,
      microphonePermission,
      recordScreenPermission,
      recordScreenPermissionState,
    })
  }
  refreshCameraPermission()
}

// The renderer shows the video call icon disabled without the camera permission.
// Checked again on window focus, as the user may grant it from the system settings.
function refreshCameraPermission() {
  const cameraPermission =
    process.platform === 'darwin' || process.platform === 'win32'
      ? systemPreferences.getMediaAccessStatus('camera') === 'granted'
      : true
  if (store.get('cameraPermission') !== cameraPermission) {
    store.set('cameraPermission', cameraPermission, true)
  }
}

function showLogin() {
  new LoginController()
  store.saveToDisk()
  setTimeout(() => {
    LoginController.instance.show()
  }, 100)
}

async function createNethLink(show: boolean = true) {
  await delay(500)
  new NethLinkController()
  await delay(250)
  if (show) NethLinkController.instance.show()
  await delay(1000)
  new PhoneIslandController()
  new ChatIslandController()
  if (TrayController.instance) {
    TrayController.instance.checkForUpdates = () => checkForUpdate(true)
  }
  checkForUpdate()
  const account = store.get('account') as Account
  if (account) {
    new CommandBarController()

    // read command bar shortcut from config and set it to app
    Log.info('Command Bar shortcut readed:', account.commandBarShortcut)
    if (account.commandBarShortcut && account.commandBarShortcut?.length > 0) {
      // User has a custom shortcut set
      ipcMain.emit(
        IPC_EVENTS.CHANGE_COMMAND_BAR_SHORTCUT,
        undefined,
        account.commandBarShortcut,
      )
    } else if (account.commandBarShortcut === undefined) {
      // Never set - apply default
      startCommandBarDoubleTapShortcut(getDefaultCommandBarModifier(), () => {
        CommandBarController.instance?.toggle()
      })
    }
    // If commandBarShortcut is '', user explicitly cleared it - don't apply any shortcut

    // read shortcut from config and set it to app
    Log.info('Shortcut readed:', account.shortcut)
    if (account.shortcut && account.shortcut?.length > 0) {
      ipcMain.emit(IPC_EVENTS.CHANGE_SHORTCUT, undefined, account.shortcut)
    }
  }
}

// manual: asked from the tray menu, it says when there is nothing to update
async function checkForUpdate(manual = false) {
  try {
    const currentVersion = app.getVersion()
    Log.info('Current app version:', currentVersion, 'check for updates...')
    // a stable installation only needs the latest stable release, a testing
    // one the last releases, testing ones included
    const releases: ReleaseInfo[] = isTestingVersion(currentVersion)
      ? await NetworkController.instance.get(GIT_RELEASES_URL)
      : [await NetworkController.instance.get(GIT_LATEST_RELEASE_URL)]
    // the releases built with Electron 45 do not start before macOS 13
    const unsupportedFrom = isMacOSBefore13(process.platform, osRelease())
      ? MACOS_13_REQUIRED_FROM
      : undefined
    const found = findUpdate(currentVersion, releases || [], unsupportedFrom)
    if (unsupportedFrom) {
      Log.info(
        `macOS ${process.getSystemVersion()}: releases from ${unsupportedFrom} need macOS 13, not offered`,
      )
    }
    Log.info('Update found:', found?.tag_name || 'none')
    const update = found
      ? { version: found.tag_name.replace(/^v/, ''), url: found.html_url }
      : undefined
    TrayController.instance?.setUpdate(update)
    if (update) {
      NethLinkController.instance?.sendUpdateNotification(update)
    } else if (manual) {
      new Notification({
        title: i18next.t('Tray.Up to date title') as string,
        body: i18next.t('Tray.Up to date description', {
          version: currentVersion,
        }) as string,
      }).show()
    }
  } catch (error: any) {
    Log.warning(
      'Skipping update check after network error',
      error?.message || error,
    )
    // a check asked from the menu always gets an answer
    if (manual) {
      new Notification({
        title: i18next.t('Tray.Update check failed title') as string,
        body: i18next.t('Tray.Update check failed description') as string,
      }).show()
    }
  }
}

function checkData(data: any): boolean {
  const isValid =
    data?.hasOwnProperty('auth') &&
    data?.hasOwnProperty('theme') &&
    data?.hasOwnProperty('connection')
  Log.info('Check if app data is valid:', isValid)
  return isValid
}

const CONNECTIVITY_CHECK_ENDPOINTS = [
  'https://connectivitycheck.gstatic.com/generate_204', // Google's connectivity check
  'https://1.1.1.1/cdn-cgi/trace', // Cloudflare
  'https://cloudflare.com/cdn-cgi/trace', // Cloudflare alternative
]

async function checkConnection() {
  // Quick check using Electron's built-in net.isOnline()
  if (!net.isOnline()) {
    Log.debug('checkConnection: net.isOnline() returned false')
    if (store.store.connection !== false) {
      ipcMain.emit(IPC_EVENTS.UPDATE_CONNECTION_STATE, undefined, false)
    }
    return false
  }

  // Try connectivity check endpoints with fallbacks
  let connected = false
  for (const endpoint of CONNECTIVITY_CHECK_ENDPOINTS) {
    connected = await NetworkController.instance.head(endpoint, 3000)
    if (connected) {
      Log.debug('checkConnection: succeeded with', endpoint)
      break
    }
    Log.debug('checkConnection: failed with', endpoint, 'trying next...')
  }

  Log.debug('checkConnection:', {
    connected,
    connection: store.store.connection,
  })
  if (connected !== store.store.connection) {
    ipcMain.emit(IPC_EVENTS.UPDATE_CONNECTION_STATE, undefined, connected)
  }
  return connected
}

function relaunchOnXWayland(): boolean {
  if (
    process.platform !== 'linux' ||
    app.commandLine.getSwitchValue('ozone-platform') !== 'wayland' ||
    process.argv.some((arg) => arg.startsWith('--ozone-platform'))
  ) {
    return false
  }
  app.relaunch({
    execPath: process.env['APPIMAGE'] || process.execPath,
    args: ['--ozone-platform=x11', ...process.argv.slice(1)],
  })
  app.exit(0)
  return true
}

// BEGIN APP
if (!relaunchOnXWayland()) startup()
