import { app, nativeImage } from 'electron'
import path from 'path'
import { Log } from '@shared/utils/logger'
import { NethLinkController } from '@/classes/controllers/NethLinkController'

let unread = { count: 0, description: '' }

export function showUnreadOverlay() {
  if (process.platform !== 'win32') return
  try {
    const icon = unread.count
      ? nativeImage.createFromPath(
          path.join(__dirname, '../../public/tray/unreadBadge.png'),
        )
      : null
    NethLinkController.instance?.window
      ?.getWindow()
      ?.setOverlayIcon(icon, unread.description)
  } catch (e) {
    Log.warning('cannot show the unread notifications on the taskbar', e)
  }
}

export function updateUnreadBadge(count: number, description = '') {
  unread = { count, description }
  if (process.platform === 'win32') {
    showUnreadOverlay()
  } else {
    app.setBadgeCount(count)
  }
}
