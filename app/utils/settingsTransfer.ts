/**
 * Settings transfer: moves a rider's garage, profile and preferences to
 * another browser as one code you can paste (or a `#import=` link carrying it),
 * with no server involved - everything stays in the two browsers.
 *
 * The code is `zb1.` + base64url(deflate-raw(JSON envelope)). It carries the
 * four localStorage records exactly as stored, and import writes them back
 * as-is and reloads, so each composable's own `load()` validates, clamps and
 * migrates them (renamed wheel keys, legacy W/kg power) - the same path a
 * stored record always takes, rather than a second copy of those rules here.
 */

/** The localStorage keys the composables persist to; the single source for both. */
export const SETTINGS_STORAGE_KEYS = {
  garage: 'zwift-bikes:garage',
  wheels: 'zwift-bikes:garage-wheels',
  preferences: 'zwift-bikes:preferences',
  profile: 'zwift-bikes:rider-profile'
} as const

type Section = keyof typeof SETTINGS_STORAGE_KEYS
const SECTIONS = Object.keys(SETTINGS_STORAGE_KEYS) as Section[]

/** One stored record per section; `null` when the browser has never saved one. */
export type SettingsSnapshot = Record<Section, Record<string, unknown> | null>

export const SETTINGS_CODE_PREFIX = 'zb1.'
const ENVELOPE_VERSION = 1
/** The `#import=` fragment a settings link carries. */
export const SETTINGS_LINK_PARAM = 'import'

// A real code is ~1-2 KB. The caps keep a hostile link from becoming a
// decompression bomb that freezes the tab of whoever opens it.
const MAX_CODE_LENGTH = 32 * 1024
const MAX_DECODED_BYTES = 256 * 1024

export class SettingsCodeError extends Error {}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function readStoredSettings(storage: StorageLike): SettingsSnapshot {
  const read = (key: string) => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(key) ?? 'null')
      return isRecord(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  return Object.fromEntries(SECTIONS.map(section => [section, read(SETTINGS_STORAGE_KEYS[section])])) as SettingsSnapshot
}

/** Replaces all four records; a section the code has as `null` is cleared back to defaults. */
export function writeStoredSettings(storage: StorageLike, snapshot: SettingsSnapshot) {
  for (const section of SECTIONS) {
    const value = snapshot[section]
    if (value === null) storage.removeItem(SETTINGS_STORAGE_KEYS[section])
    else storage.setItem(SETTINGS_STORAGE_KEYS[section], JSON.stringify(value))
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[\w-]*$/.test(text)) throw new SettingsCodeError('The code contains characters a settings code never has.')
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}

async function readCapped(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new SettingsCodeError('The code is far larger than any real settings code.')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

const streamOf = (bytes: Uint8Array) => new Blob([bytes as BlobPart]).stream()

export async function encodeSettings(snapshot: SettingsSnapshot): Promise<string> {
  const json = JSON.stringify({ v: ENVELOPE_VERSION, ...snapshot })
  const compressed = await readCapped(streamOf(new TextEncoder().encode(json)).pipeThrough(new CompressionStream('deflate-raw')), Infinity)
  return SETTINGS_CODE_PREFIX + toBase64Url(compressed)
}

/** Throws `SettingsCodeError` with a rider-facing message for anything that isn't a valid code. */
export async function decodeSettings(code: string): Promise<SettingsSnapshot> {
  const trimmed = code.trim()
  if (!trimmed.startsWith(SETTINGS_CODE_PREFIX)) {
    if (/^zb\d+\./.test(trimmed)) throw new SettingsCodeError('This code was made by a newer version of the site. Reload the page and try again.')
    throw new SettingsCodeError('That isn\'t a ZwiftBikes settings code - it should start with "zb1.".')
  }
  if (trimmed.length > MAX_CODE_LENGTH) throw new SettingsCodeError('The code is far larger than any real settings code.')

  let envelope: unknown
  try {
    const compressed = fromBase64Url(trimmed.slice(SETTINGS_CODE_PREFIX.length))
    const json = await readCapped(streamOf(compressed).pipeThrough(new DecompressionStream('deflate-raw')), MAX_DECODED_BYTES)
    envelope = JSON.parse(new TextDecoder().decode(json))
  } catch (error) {
    if (error instanceof SettingsCodeError) throw error
    throw new SettingsCodeError('The code is damaged or incomplete - copy it again in full.')
  }

  if (!isRecord(envelope) || envelope.v !== ENVELOPE_VERSION) {
    throw new SettingsCodeError('The code is damaged or from an unsupported version.')
  }
  const snapshot = {} as SettingsSnapshot
  for (const section of SECTIONS) {
    const value = envelope[section]
    if (value !== null && !isRecord(value)) throw new SettingsCodeError('The code is damaged or from an unsupported version.')
    snapshot[section] = value
  }
  return snapshot
}

/** Pulls a code out of a `#import=` fragment, or `undefined` when the hash carries none. */
export function settingsCodeFromHash(hash: string): string | undefined {
  const code = new URLSearchParams(hash.replace(/^#/, '')).get(SETTINGS_LINK_PARAM)
  return code || undefined
}

export interface SettingsSummary {
  frames: number
  wheels: number
  profile?: { weightKg?: number, powerW?: number }
  hasPreferences: boolean
}

/** What a confirmation shows before a code replaces this browser's settings. */
export function summarizeSettings(snapshot: SettingsSnapshot): SettingsSummary {
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined
  return {
    frames: Object.values(snapshot.garage ?? {}).filter(value => typeof value === 'number').length,
    wheels: Object.values(snapshot.wheels ?? {}).filter(value => value === true).length,
    profile: snapshot.profile ? { weightKg: number(snapshot.profile.weightKg), powerW: number(snapshot.profile.powerW) } : undefined,
    hasPreferences: snapshot.preferences !== null
  }
}
