import { useEffect, useRef, useState } from 'react'
import {
  FAKE_HEADSET_CHANNEL,
  FakeHeadsetCommand,
  FakeHeadsetStatus,
} from '@renderer/hooks/useFakeHeadset'

/**
 * Development only: plugs a fake headset into the phone island window and
 * presses its buttons. Shows the leds the app writes to it.
 */
export function FakeHeadsetPanel() {
  const channel = useRef<BroadcastChannel | null>(null)
  const [status, setStatus] = useState<FakeHeadsetStatus | null>(null)

  useEffect(() => {
    const c = new BroadcastChannel(FAKE_HEADSET_CHANNEL)
    channel.current = c
    c.onmessage = ({ data }) => {
      if (data?.type === 'status') setStatus(data)
    }
    c.postMessage({ type: 'query' } satisfies FakeHeadsetCommand)
    return () => c.close()
  }, [])

  const send = (command: FakeHeadsetCommand) =>
    channel.current?.postMessage(command)

  const button =
    'px-2 py-1 rounded-sm bg-gray-50 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-40'
  const led = (label: string, on?: boolean) => (
    <span
      className={`px-1 rounded-sm ${on ? 'bg-green-600 text-white' : 'bg-gray-300 dark:bg-gray-700'}`}
    >
      {label}
    </span>
  )
  const plugged = Boolean(status?.profile)

  return (
    <div className='flex flex-col gap-2 px-2 text-xs text-gray-900 dark:text-gray-100'>
      <span className='font-medium'>Fake headset</span>
      <div className='flex flex-row gap-1'>
        <button
          className={button}
          onClick={() => send({ type: 'plug', profile: 'absolute' })}
        >
          Plug (absolute)
        </button>
        <button
          className={button}
          onClick={() => send({ type: 'plug', profile: 'relative' })}
        >
          Plug (relative)
        </button>
        <button
          className={button}
          disabled={!plugged}
          onClick={() => send({ type: 'unplug' })}
        >
          Unplug
        </button>
      </div>
      <div className='flex flex-row gap-1'>
        {(['hook', 'mute', 'flash', 'reject'] as const).map((b) => (
          <button
            key={b}
            className={button}
            disabled={!plugged}
            onClick={() => send({ type: 'press', button: b })}
          >
            {b}
          </button>
        ))}
      </div>
      <div className='flex flex-row gap-1 items-center'>
        <span className='w-12'>leds</span>
        {led('off-hook', status?.leds?.offHook)}
        {led('ring', status?.leds?.ring)}
        {led('mute', status?.leds?.mute)}
        {led('hold', status?.leds?.hold)}
      </div>
      <span>
        {plugged
          ? `${status?.profile} hook switch · ${
              status?.used.length
                ? 'used by the phone island'
                : 'not used (controls turned off?)'
            }`
          : 'not plugged'}
      </span>
    </div>
  )
}
