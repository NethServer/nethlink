import { useEffect } from 'react'
import {
  installFakeHeadset,
  FakeHeadsetButton,
  FakeHeadsetController,
  FakeHeadsetProfile,
} from '@nethesis/phone-island'
import { PHONE_ISLAND_EVENTS } from '@shared/constants'
import { isDev } from '@shared/utils/utils'
import { eventDispatch } from './eventDispatch'

// the dev tools window drives the fake headset of the phone island window through this channel
export const FAKE_HEADSET_CHANNEL = 'nethlink-fake-headset'
export type FakeHeadsetCommand =
  | { type: 'plug'; profile: FakeHeadsetProfile }
  | { type: 'unplug' }
  | { type: 'press'; button: FakeHeadsetButton }
  | { type: 'query' }
export type FakeHeadsetStatus = {
  type: 'status'
  profile: FakeHeadsetProfile | null
  leds: { offHook: boolean; ring: boolean; mute: boolean; hold: boolean } | null
  // names of the headsets the phone island is using
  used: string[]
}

/**
 * Development only: a headset that exists only in memory, plugged into the phone
 * island from the dev tools window, to try the call controls without hardware.
 */
export function useFakeHeadset() {
  useEffect(() => {
    if (!isDev()) return
    const channel = new BroadcastChannel(FAKE_HEADSET_CHANNEL)
    // installed at the first plug: until then navigator.hid is untouched
    let fake: FakeHeadsetController | null = null
    let used: string[] = []

    const publish = () => {
      channel.postMessage({
        type: 'status',
        profile: fake?.headset?.profile ?? null,
        leds: fake?.headset ? { ...fake.headset.leds } : null,
        used,
      } satisfies FakeHeadsetStatus)
    }
    const onHeadsetChanged = (e: Event) => {
      used = ((e as CustomEvent).detail?.devices ?? []).map(
        (d: { name: string }) => d.name,
      )
      publish()
    }
    window.addEventListener(
      PHONE_ISLAND_EVENTS['phone-island-headset-changed'],
      onHeadsetChanged,
    )

    channel.onmessage = ({ data }: { data: FakeHeadsetCommand }) => {
      if (data.type === 'plug') {
        if (!fake) {
          fake = installFakeHeadset()
          fake.onChange = publish
        }
        fake.plug(data.profile)
        // the phone island reads the replaced navigator.hid when asked for a headset
        eventDispatch(PHONE_ISLAND_EVENTS['phone-island-headset-connect'])
      } else if (data.type === 'unplug') {
        fake?.unplug()
      } else if (data.type === 'press') {
        fake?.press(data.button)
      }
      publish()
    }

    return () => {
      window.removeEventListener(
        PHONE_ISLAND_EVENTS['phone-island-headset-changed'],
        onHeadsetChanged,
      )
      fake?.unplug()
      channel.close()
    }
  }, [])
}
