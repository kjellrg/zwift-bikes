import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { decodeSettings, encodeSettings, readStoredSettings, SettingsCodeError, settingsCodeFromHash, SETTINGS_STORAGE_KEYS, summarizeSettings, writeStoredSettings, type SettingsSnapshot } from './settingsTransfer'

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
  wheels: { 'zipp-404': true },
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
})

describe('settings storage', () => {
  it('replaces every record, clearing sections the code has none of', () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEYS.profile]: '{"weightKg":90}', unrelated: 'kept' })
    writeStoredSettings(storage, { ...snapshot, profile: null })
    expect(storage.items.has(SETTINGS_STORAGE_KEYS.profile)).toBe(false)
    expect(storage.items.get('unrelated')).toBe('kept')
    expect(readStoredSettings(storage)).toEqual({ ...snapshot, profile: null })
  })

  it('reads corrupt or non-object records as absent', () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEYS.garage]: '{broken', [SETTINGS_STORAGE_KEYS.wheels]: '[1]' })
    expect(readStoredSettings(storage)).toEqual({ garage: null, wheels: null, preferences: null, profile: null })
  })
})

describe('settings links and summaries', () => {
  it('reads the code from an #import= fragment only', () => {
    expect(settingsCodeFromHash('#import=zb1.abc-_')).toBe('zb1.abc-_')
    expect(settingsCodeFromHash('#section')).toBeUndefined()
    expect(settingsCodeFromHash('')).toBeUndefined()
  })

  it('counts only entries the garage loader would keep', () => {
    expect(summarizeSettings({ ...snapshot, garage: { 1: 2, 2: 'x' }, wheels: { a: true, b: false } })).toEqual({
      frames: 1,
      wheels: 1,
      profile: { weightKg: 72, powerW: 280 },
      hasPreferences: true
    })
  })
})
