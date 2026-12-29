import { FilterTypes, MENU_ELEMENT, NEW_ACCOUNT } from './constants'
import type {
  NotificationItem as NotificationCenterItem,
  NotificationPreferences,
  NotificationSupport,
} from './notifications'

export type AvailableThemes = 'system' | 'light' | 'dark'
export type AvailableDevices = 'nethlink' | 'physical' | 'webrtc'

export type PhoneIslandPosition = {
  x: number
  y: number
  width?: number
  height?: number
  displayId?: number
  displayScaleFactor?: number
  displayBounds?: Pick<Electron.Rectangle, 'x' | 'y' | 'width' | 'height'>
  workArea?: Pick<Electron.Rectangle, 'x' | 'y' | 'width' | 'height'>
}

export enum PAGES {
  SPLASHSCREEN = 'splashscreenpage',
  LOGIN = 'Login',
  PHONEISLAND = 'phoneislandpage',
  NETHLINK = 'NethLink',
  DEVTOOLS = 'devtoolspage',
  COMMANDBAR = 'commandbarpage',
  CHATISLAND = 'chatislandpage',
  SCREENSHAREPICKER = 'screensharepickerpage',
}

export type StateType<T> = [T | undefined, (value: T | undefined) => void]

export type Account = {
  username: string
  accessToken?: string
  jwtToken?: string // New JWT token field
  lastAccess?: string
  host: string
  theme: AvailableThemes
  phoneIslandPosition?: PhoneIslandPosition
  nethlinkBounds?: Electron.Rectangle
  companyName?: string
  companyUrl?: string
  sipPort?: string
  sipHost?: string
  voiceEndpoint?: string
  numeric_timezone?: string
  timezone?: string

  data?: AccountData
  shortcut?: string
  commandBarShortcut?: string
  preferredDevices?: PreferredDevices
  authenticationMethod?: AuthenticationMethod
}

// Pluggable authentication methods; 'saml2' and 'oidc' share the same SSO flow.
export type AuthenticationMethod = 'password' | 'saml2' | 'oidc'

export const isSsoMethod = (method?: AuthenticationMethod | string): boolean =>
  method === 'saml2' || method === 'oidc'

// authentication capabilities read from the host config/config.production.js
export type HostConfig = {
  authenticationMethod: AuthenticationMethod
  ssoLoginUrl: string
  ssoButtonLabel: string
  ssoIdpName: string
  ssoIdpLogo: string
}

export type PreferredDevices = {
  audioInput: string
  audioOutput: string
  videoInput: string
}

export type LoginData = {
  host: string
  username?: string
  password?: string
}

export type PhoneIslandConfig = {
  hostname: string
  username: string
  authToken: string
  sipExten: string
  sipSecret: string
  sipHost: string
  sipPort: string
}

export type BaseAccountData = {
  name: string
  username: string
  mainPresence: StatusTypes
  presence: StatusTypes
  presenceOnBusy: StatusTypes
  presenceOnUnavailable: StatusTypes
  recallOnBusy: string
  notes?: string
  endpoints: {
    email: BaseEndpoint[]
    jabber: Jabber[]
    extension: Extension[]
    cellphone: BaseEndpoint[]
    voicemail: BaseEndpoint[]
    mainextension: BaseEndpoint[]
  }
}
export type AccountData = BaseAccountData & {
  profile: {
    id: string
    name: string
    macro_permissions: {
      [macro_permission_name: string]: {
        value: boolean
        permissions: {
          [permission_name: string]: {
            id: string
            name: string
            value: boolean
          }
        }
      }
    }
    outbound_routes_permissions: OutboundRoutePermission[]
  }
  default_device: Extension
  call_summary_enabled?: boolean
  call_transcription_enabled?: boolean
  voicemail_transcription_enabled?: boolean
  settings: UserSettings
  mainextension?: string
}

export type BaseEndpoint = {
  id: string
  description?: string
}

export type Jabber = {
  server: string
} & BaseEndpoint

export type Extension = {
  type: string
  secret: string
  username: string
  actions: object
  proxy_port: string | null
} & BaseEndpoint

export type OutboundRoutePermission = {
  route_id: string
  name: string
  permission: boolean
}
export type UserSettings = {
  desktop_notifications: boolean
  open_ccard: 'enabled' | 'disabled'
  chat_notifications: boolean
  call_summary_notifications?: boolean
  avatar?: string
}

export type MultipleResponse<T> = {
  count: number
  rows: T[]
}
export type HistoryCallData = MultipleResponse<CallData>
export type SearchCallData = MultipleResponse<SearchData>

export type SearchData = {
  isOperator: boolean
  kind: 'person' | 'company'
  contacts?: any
  displayName: string
  cellphone: string
  company: string
  extension: string
  fax: string
  homecity: string
  homecountry: string
  homeemail: string
  homephone: string
  homepob: string
  homepostalcode: string
  homeprovince: string
  homestreet: string
  id: number
  name: string
  notes: string
  owner_id: string
  source: string
  speeddial_num: string
  title: string
  type: string
  url: string
  username?: string
  workcity: string
  workcountry: string
  workemail: string
  workphone: string
  workpob: string
  workpostalcode: string
  workprovince: string
  workstreet: string
  firstname?: string
  lastname?: string
  job?: string
  facebook?: string
  instagram?: string
  linkedin?: string
  workphone2?: string
  cellphone2?: string
  otherphone?: string
  otheremail?: string
}
export type CallData = {
  time?: number
  channel?: string
  dstchannel?: string
  uniqueid?: string
  linkedid?: string
  userfield?: string
  duration?: number
  billsec?: number
  disposition?: string
  dcontext?: string
  lastapp?: string
  recordingfile?: string
  cnum?: string
  cnam?: string
  ccompany?: string
  src?: string
  dst?: string
  dst_cnam?: string
  dst_ccompany?: string
  clid?: string
  direction?: string
  queue?: string
}

export type LastCallData = CallData & {
  username: string
  hasNotification: boolean
}

export type StatusTypes =
  | 'available'
  | 'online'
  | 'dnd'
  | 'voicemail'
  | 'cellphone'
  | 'callforward'
  | 'busy'
  | 'incoming'
  | 'ringing'
  | 'offline'

export type ContactType = {
  id?: string | number
  owner_id?: string
  type?: string
  shared_groups?: string[]
  homeemail?: string
  workemail?: string
  homephone?: string
  workphone?: string
  cellphone?: string
  fax?: string
  title?: string
  company?: string
  notes?: string
  name?: string
  homestreet?: string
  homepob?: string
  homecity?: string
  homeprovince?: string
  homepostalcode?: string
  homecountry?: string
  workstreet?: string
  workpob?: string
  workcity?: string
  workprovince?: string
  workpostalcode?: string
  workcountry?: string
  url?: string
  extension?: string
  speeddial_num?: string
  source?: string
  privacy?: string
  favorite?: boolean
  selectedPrefNum?: string
  kind?: string
  firstname?: string
  lastname?: string
  job?: string
  facebook?: string
  instagram?: string
  linkedin?: string
  workphone2?: string
  cellphone2?: string
  otherphone?: string
  otheremail?: string
}

export type ParkingType = {
  name: string
  parking: string
  timeout: number // time in seconds
  parkedCaller: any
}

export type NewContactType = {
  name: string
  privacy?: string
  shared_groups?: string[]
  favorite?: boolean
  selectedPrefNum?: string
  setInput?: string
  type?: string
  speeddial_num?: string
  company?: string
  note?: string
  notes?: string
}

export type NewSpeedDialType = {
  name: string
  privacy?: string
  shared_groups?: string[]
  favorite?: boolean
  selectedPrefNum?: string
  setInput?: string
  type?: string
  speeddial_num?: string
  note?: string
  notes?: string
}

export type OperatorData = {
  userEndpoints: UserEndpointsType
  extensions: ExtensionsType
  operators: OperatorsType
  groups: GroupsType
  avatars: AvatarType
}

export type UserEndpointsType = {
  [username: string]: BaseAccountData & {
    avatarBase64?: string
  }
}

export type OperatorsType = {
  [username: string]: BaseAccountData
}

export type GroupsType = {
  [groupName: string]: {
    users: string[] // contains the usernames
  }
}

export type ExtensionsType = {
  [phoneNumber: string]: {
    ip: string
    cf: string
    mac: string
    cfb: string
    cfu: string
    dnd: boolean
    cfVm: string
    port: string
    name: string
    cfbVm: string
    cfuVm: string
    exten: string
    codecs: string[]
    status: StatusTypes
    context: string
    chanType: string
    username: string
    sipuseragent: string
    conversations: object
  }
}

export type AvatarType = {
  [username: string]: string // if present there is base64
}

export type ParkingsType = {
  [parkId: string]: ParkingType
}

export type QueueMemberType = {
  callsTakenCount: number
  lastCallTimestamp: number
  lastPausedInReason: string
  lastPausedInTimestamp: number
  lastPausedOutTimestamp: number
  loggedIn: boolean
  member: string
  name: string
  paused: boolean
  queue: string
  // a static member is always in the queue, only a dynamic one can sign in and out
  type: 'static' | 'dynamic' | string
}

export type QueueWaitingCallerType = {
  name: string
  num: string
  position: string | number
  queue: string
  // when the caller entered the queue, in milliseconds
  waitingTime: number
}

export type QueueType = {
  name: string
  queue: string
  members: {
    [member: string]: QueueMemberType
  }
  avgHoldTime: string
  avgTalkTime: string
  serviceLevelPercentage: string
  serviceLevelTimePeriod: string
  waitingCallers: {
    [channel: string]: QueueWaitingCallerType
  }
}

export type QueuesType = {
  [queueId: string]: QueueType
}

export type PageType = {
  query: string
  page: keyof typeof PAGES | 'main'
  props: {
    page: keyof typeof PAGES | 'main'
  }
}

export type Size = { w: number; h: number }

export type ScreenShareSource = {
  id: string
  name: string
  type: 'screen' | 'window'
  thumbnail: string
  appIcon?: string
}

export type Device = {
  type: AvailableDevices
  id: string
  status?: StatusTypes
}

export type LocalStorageData = {
  account?: Account
  auth?: AuthAppData
  device?: Device
  page?: PageType
  theme?: AvailableThemes
  connection?: boolean
  notifications?: NotificationData
  lostCallNotifications?: CallData[]
  lastDevice?: Device
  isCallsEnabled: boolean
  accountStatus: StatusTypes
  shortcut?: string
  availableRingtones?: RingtoneType[]
  cameraPermission?: boolean
  headset?: HeadsetStatus
}

// headsets with call controls, as the phone island reports them
export type HeadsetStatus = {
  supported: boolean
  enabled: boolean
  devices: { name: string; vendorId: number; productId: number }[]
}

export type OnDraggingWindow = {
  [key: string]: DraggingWindow
}

export type DraggingWindow = {
  interval: number
  startMousePosition: { x: number; y: number }
  startWindowPosition: { x: number; y: number }
}

export type LoginPageData = {
  selectedAccount?: Account | typeof NEW_ACCOUNT
  isLoading: boolean
  windowHeight?: number
  showTwoFactor: boolean
  showPasswordChange: boolean
  loginStep: 'host' | 'credentials'
  hostConfig?: HostConfig
}

export type AuthAppData = {
  lastUser?: string
  lastUserCryptPsw?: Buffer
  isFirstStart: boolean
  availableAccounts: {
    [accountUID: string]: Account
  }
}
export type RingtoneType = {
  name: string
  base64: string
}

export type NethLinkPageData = {
  selectedSidebarMenu: MENU_ELEMENT
  operators?: OperatorData
  queues?: QueuesType
  parkings?: ParkingType[]
  lastCalls?: CallData[]
  speeddials?: ContactType[]
  missedCalls?: CallData[]
  showPhonebookSearchModule?: boolean
  isForwardDialogOpen?: boolean
  isShortcutDialogOpen?: boolean
  isCommandBarShortcutDialogOpen?: boolean
  isDeviceDialogOpen?: boolean
  isIncomingCallsDialogOpen?: boolean
  isNotificationsDialogOpen?: boolean
  isChangePasswordDialogOpen?: boolean
  showAddContactModule?: boolean
  speeddialsModule?: SpeedDialModuleData
  phonebookSearchModule?: PhonebookSearchModuleData
  phonebookModule?: PhonebookModuleData
  chatStatus?: string
  chatUnread?: number
  chatConversations?: ChatConversation[]
  // Operators whose profile has the chat, from the island; undefined: not known, everyone.
  chatUsers?: string[]
  notifications?: NotificationCenterItem[]
  unreadNotifications?: number
  notificationSupport?: NotificationSupport
  notificationPreferences?: NotificationPreferences
}

// One row of the chat-island-conversations event.
export type ChatConversation = {
  peer: string
  kind: 'chat' | 'group'
  name: string
  avatar?: string
  online: boolean
  inactive?: boolean
  nochat?: boolean // in the CTI without the chat in their profile: read-only
  owner?: boolean
  unread: number
  members?: string[]
  guests?: Record<string, string> // set when the group is open to people outside the PBX
  locked?: boolean // that group's link no longer lets anyone in (made private or expired)
  last?: { body: string; ts: number; mine: boolean; nick?: string }
}

export type SpeedDialModuleData = {
  selectedSpeedDial?: ContactType
  selectedFavourite?: ContactType
  favouriteOrder?: FilterTypes
}

export type PhonebookSearchModuleData = {
  searchText?: string | null
}

export type PhonebookModuleData = {
  selectedContact?: SelectedContact
}

export type SelectedContact = {
  number?: string
  company?: string
}

export type NotificationData = {
  system: {
    update: NotificationItem
  }
}

export type NotificationItem = {
  message: string
  // the newer release found, such as 1.6.2 or 1.6.2-testing.1
  version?: string
}

export type PhoneIslandData = {
  view: PhoneIslandView | null
  activeAlerts: {
    [alertName: string]: boolean
  }
  isOpen: boolean
  isActionExpanded: boolean
  isListen: boolean
  currentCall: {
    accepted: boolean
    transferring: boolean
    incoming: boolean
    outgoing: boolean
  }
}
export type sizeInformationType = {
  width: string
  height: string
  top?: string
  bottom?: string
  left?: string
  right?: string
  bottomTranscription?: string
}

export type PhoneIslandSizes = {
  sizes: sizeInformationType
}

export enum PhoneIslandView {
  CALL = 'call',
  KEYPAD = 'keypad',
  TRANSFER = 'transfer',
  PLAYER = 'player',
  RECORDER = 'recorder',
  PHISICAL_PHONE_RECORDER = 'physicalPhoneRecorder',
}

export type PasswordPolicy = {
  expiration: {
    enforced: boolean
    max_age: number
    min_age: number
  }
  strength: {
    enforced: boolean
    history_length: number
    password_min_length: number
    complexity_check: boolean
  }
}

export type PasswordInfo = {
  // password management is available (user portal configured)
  enabled: boolean
  // null when the password never expires or the info is not known yet
  expiration: string | null
  expired: boolean
  policy: PasswordPolicy | null
  // null until the middleware reads the info after the login
  updated_at: string | null
  // true while the middleware reads the info again after a login
  refreshing?: boolean
}
