import { deflateRawSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useSettingsImport } from './useSettingsImport'
import { SETTINGS_STORAGE_KEYS } from '../utils/storedSettings'

const codeFor = (envelope: unknown) => `zb1.${deflateRawSync(JSON.stringify(envelope)).toString('base64url')}`
const validCode = codeFor({ v: 1, garage: { 101: 3 }, wheels: null, preferences: null, profile: { weightKg: 68 } })
const existing = { [SETTINGS_STORAGE_KEYS.profile]: '{"weightKg":90}' }

let items: Map<string, string>
let reload: ReturnType<typeof vi.fn>

function useStorage(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  vi.stubGlobal('localStorage', storage)
}

beforeEach(() => {
  items = new Map(Object.entries(existing))
  reload = vi.fn()
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('window', { location: { reload } })
  useStorage({
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: key => void items.delete(key)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useSettingsImport', () => {
  it('writes nothing and keeps the page when the code is bad', async () => {
    const { snapshot, error, read, apply } = useSettingsImport()
    for (const bad of ['garbage', 'zb1.AAAA', codeFor({ v: 2 })]) {
      await read(bad)
      expect(snapshot.value).toBeUndefined()
      expect(error.value).toBeTruthy()
      apply()
    }
    expect(Object.fromEntries(items)).toEqual(existing)
    expect(reload).not.toHaveBeenCalled()
  })

  it('replaces the settings and reloads once a good code is confirmed', async () => {
    const { read, apply } = useSettingsImport()
    await read(validCode)
    apply()
    expect(Object.fromEntries(items)).toEqual({
      [SETTINGS_STORAGE_KEYS.garage]: '{"101":3}',
      [SETTINGS_STORAGE_KEYS.profile]: '{"weightKg":68}'
    })
    expect(reload).toHaveBeenCalledOnce()
  })

  it('says so instead of reloading when the browser refuses to store', async () => {
    useStorage({
      getItem: () => null,
      setItem: () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      },
      removeItem: () => {}
    })
    const { error, read, apply } = useSettingsImport()
    await read(validCode)
    apply()
    expect(error.value).toMatch(/won't let the site save/)
    expect(reload).not.toHaveBeenCalled()
  })

  it('drops a read that a reset overtook', async () => {
    const { snapshot, read, reset } = useSettingsImport()
    const pending = read(validCode)
    reset()
    await pending
    expect(snapshot.value).toBeUndefined()
  })
})
