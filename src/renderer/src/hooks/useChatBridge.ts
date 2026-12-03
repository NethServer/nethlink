import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useNethlinkData } from '@renderer/store'
import { IPC_EVENTS } from '@shared/constants'
import { contactsFromOperators } from '@nethesis/chat-island'

/** Opens a conversation, or the new chat panel, in the chat window. */
export const openChat = (username?: string) =>
  window.electron.send(
    IPC_EVENTS.CHAT_TO_ISLAND,
    username ? 'chat-island-open' : 'chat-island-new',
    username ? { username } : undefined,
  )

/** Whether a colleague has the chat too (everyone while the island has not said). */
export function useCanChatWith() {
  const [chatUsers] = useNethlinkData('chatUsers')
  const set = useMemo(
    () => (chatUsers ? new Set(chatUsers) : null),
    [chatUsers],
  )
  return useCallback(
    (username?: string): username is string =>
      !!username && (!set || set.has(username)),
    [set],
  )
}

/** Island state for NethLink, and the operators for the island. */
export function useChatBridge(username?: string) {
  const [chatStatus, setChatStatus] = useNethlinkData('chatStatus')
  const [, setChatUnread] = useNethlinkData('chatUnread')
  const [, setChatConversations] = useNethlinkData('chatConversations')
  const [, setChatUsers] = useNethlinkData('chatUsers')
  const [operators] = useNethlinkData('operators')
  const up = !!chatStatus

  useEffect(() => {
    window.electron.receive(IPC_EVENTS.CHAT_FROM_ISLAND, (name, detail) => {
      if (name === 'chat-island-status') setChatStatus(detail?.status)
      if (name === 'chat-island-unread') setChatUnread(detail?.total ?? 0)
      if (name === 'chat-island-conversations')
        setChatConversations(detail?.conversations ?? [])
      if (name === 'chat-island-chat-users' && Array.isArray(detail?.users))
        setChatUsers(detail.users)
    })
    // The chat window may be up already: ask for its state.
    window.electron.send(IPC_EVENTS.CHAT_TO_ISLAND, 'chat-sync')
    return () => window.electron.removeAllListeners(IPC_EVENTS.CHAT_FROM_ISLAND)
  }, [])

  // Names, avatars, presence and number; sent again once the island is up.
  // Avatars travel only when they change: a presence update leaves them out and the island keeps its own.
  const sentAvatars = useRef<string>()
  useEffect(() => {
    if (!up) {
      sentAvatars.current = undefined
      return
    }
    const contacts = contactsFromOperators(
      operators?.operators as any,
      operators?.avatars as any,
      username || '',
      operators?.extensions as any,
    )
    if (!contacts.length) return
    // Compared by content: the shared state may hand over a new object with the same avatars.
    const key = Object.entries(operators?.avatars || {})
      .map(([u, a]) => `${u}:${String(a).length}:${String(a).slice(-16)}`)
      .join('|')
    const withAvatars = sentAvatars.current !== key
    sentAvatars.current = key
    window.electron.send(IPC_EVENTS.CHAT_TO_ISLAND, 'chat-island-contacts', {
      contacts: withAvatars
        ? contacts
        : contacts.map(({ avatar: _avatar, ...c }) => c),
    })
  }, [operators, username, up])
}
