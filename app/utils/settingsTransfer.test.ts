import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodeSettings, encodeSettings, readStoredSettings, SettingsCodeError, settingsCodeFromHash, settingsLink, writeStoredSettings, type SettingsSnapshot } from './settingsTransfer'
import { SETTINGS_STORAGE_KEYS } from './storedSettings'

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  }
}

const snapshot: SettingsSnapshot = {
  garage: { 101: 3, 202: 0 },
  wheels: { 'Zipp 404': true },
  preferences: { bikeCategory: 'tt', verifiedOnly: true },
  profile: { weightKg: 72, heightCm: 180, powerW: 280 }
}

const codeFor = (envelope: unknown) => `zb1.${deflateRawSync(JSON.stringify(envelope)).toString('base64url')}`

describe('settings transfer codes', () => {
  it('round-trips a snapshot through a code', async () => {
    const code = await encodeSettings(snapshot)
    expect(code).toMatch(/^zb1\.[\w-]+$/)
    await expect(decodeSettings(code)).resolves.toEqual(snapshot)
  })

  it('ignores surrounding whitespace from a paste', async () => {
    await expect(decodeSettings(`  ${await encodeSettings(snapshot)}\n`)).resolves.toEqual(snapshot)
  })

  it('rejects anything that is not a zb1 code', async () => {
    await expect(decodeSettings('hello')).rejects.toThrow(/should start with "zb1."/)
    await expect(decodeSettings('zb2.abc')).rejects.toThrow(/newer version/)
  })

  it('rejects damaged codes', async () => {
    const code = await encodeSettings(snapshot)
    await expect(decodeSettings(code.slice(0, code.length / 2))).rejects.toThrow(SettingsCodeError)
    await expect(decodeSettings('zb1.not+base64url')).rejects.toThrow(SettingsCodeError)
    await expect(decodeSettings(codeFor({ ...snapshot, v: 2 }))).rejects.toThrow(/unsupported version/)
    await expect(decodeSettings(codeFor({ ...snapshot, v: 1, garage: [1, 2] }))).rejects.toThrow(/unsupported version/)
    await expect(decodeSettings(codeFor({ v: 1, garage: {} }))).rejects.toThrow(/unsupported version/)
  })

  it('refuses a code that inflates far beyond any real settings', async () => {
    const bomb = codeFor({ v: 1, garage: { padding: 'x'.repeat(1024 * 1024) }, wheels: null, preferences: null, profile: null })
    expect(bomb.length).toBeLessThan(4096)
    await expect(decodeSettings(bomb)).rejects.toThrow(/far larger/)
  })

  it('validates every field by the rules the stored settings load with', async () => {
    const decoded = await decodeSettings(codeFor({
      v: 1,
      garage: { 101: 9, 202: -1, 303: 'x', 404: 2.4 },
      wheels: { 'Shimano C36': true, 'Zipp 404': false },
      preferences: { bikeCategory: 'spaceship', verifiedOnly: 'yes', allColumns: true },
      profile: { weightKg: 500, heightCm: 50, wkg: 4, sprintPowerW: 99999, draftMode: 'drafty', tttRiders: 1, tttClimbWkg: -2 }
    }))
    expect(decoded).toEqual({
      garage: { 101: 5, 202: 0, 404: 2 },
      wheels: { 'Shimano DURA-ACE C36': true },
      preferences: { allColumns: true },
      // Legacy W/kg power converts at the clamped weight, then clamps to the slider's range.
      profile: { weightKg: 130, heightCm: 100, powerW: 500, sprintPowerW: 1500, tttRiders: 2 }
    })
  })
})

describe('settings storage', () => {
  it('replaces every record, clearing sections the code has none of', () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEYS.profile]: '{"weightKg":90}', unrelated: 'kept' })
    writeStoredSettings({ ...snapshot, profile: null }, () => storage)
    expect(storage.items.has(SETTINGS_STORAGE_KEYS.profile)).toBe(false)
    expect(storage.items.get('unrelated')).toBe('kept')
    expect(readStoredSettings(() => storage)).toEqual({ ...snapshot, profile: null })
  })

  it('reads corrupt or non-object records as absent', () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEYS.garage]: '{broken', [SETTINGS_STORAGE_KEYS.wheels]: '[1]' })
    expect(readStoredSettings(() => storage)).toEqual({ garage: null, wheels: null, preferences: null, profile: null })
  })

  it('reads blocked storage as no settings, and refuses to write to it', () => {
    const blocked = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    }
    expect(readStoredSettings(blocked)).toEqual({ garage: null, wheels: null, preferences: null, profile: null })
    expect(() => writeStoredSettings(snapshot, blocked)).toThrow()
  })
})

describe('settings links', () => {
  it('carries a code in a link that reads back to the same code', async () => {
    const code = await encodeSettings(snapshot)
    const link = new URL(settingsLink('https://zwiftbikes.example', code))
    expect(link.pathname).toBe('/')
    expect(settingsCodeFromHash(link.hash)).toBe(code)
  })

  it('reads the code from an #import= fragment only', () => {
    expect(settingsCodeFromHash('#import=zb1.abc-_')).toBe('zb1.abc-_')
    expect(settingsCodeFromHash('#section')).toBeUndefined()
    expect(settingsCodeFromHash('')).toBeUndefined()
  })
})
