import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useCompanionStore } from './companion'

describe('companion store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('has her on the phone only while she is put away here', () => {
    const companion = useCompanionStore()
    companion.remote = {}
    expect(companion).toMatchObject({ onRemote: false, present: true })

    companion.shown = false
    expect(companion).toMatchObject({ onRemote: true, present: true })

    companion.remote = undefined
    expect(companion).toMatchObject({ onRemote: false, present: false })
  })

  it('answers where the owner asked, and sounds everything else where she is', () => {
    const companion = useCompanionStore()
    companion.noteRemoteMessage('from-phone')

    expect(companion.soundsRemotely('from-phone')).toBe(true)
    expect(companion.soundsRemotely('own-talk')).toBe(false)

    companion.shown = false
    companion.remote = {}
    expect(companion.soundsRemotely('own-talk')).toBe(true)

    // The phone went out of reach. Its answer still does not sound on the computer.
    companion.remote = undefined
    expect(companion.soundsRemotely('from-phone')).toBe(true)
    expect(companion.soundsRemotely('own-talk')).toBe(false)
  })
})
