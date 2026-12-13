/**
 * Settings transfer: moves a rider's garage, profile and preferences to
 * another browser as one code you can paste (or a `#import=` link carrying it),
 * with no server involved - everything stays in the two browsers.
 *
 * The code is `zb1.` + base64url(deflate-raw(JSON envelope)). Decoding runs
 * every section through the same parsers the composables load with
 * (`storedSettings.ts`), plus the garage's renamed-wheel migration, so what
 * the confirmation shows is exactly what gets written and later loaded.
 */
import { migrateWheelsetKeys } from '#shared/data/wheelSupplement'
import { browserStorage, isRecord, parseGarage, parseGarageWheels, parsePreferences, parseProfile, parseStoredJson, readStoredItem, SETTINGS_STORAGE_KEYS, type StorageLike, type StoredGarage, type StoredGarageWheels, type StoredPreferences, type StoredProfile } from './storedSettings'

type Section = keyof typeof SETTINGS_STORAGE_KEYS
const SECTIONS = Object.keys(SETTINGS_STORAGE_KEYS) as Section[]

/** One validated record per section; `null` when there is none, which an import clears back to defaults. */
export interface SettingsSnapshot {
  garage: StoredGarage | null
  wheels: StoredGarageWheels | null
  preferences: StoredPreferences | null
  profile: StoredProfile | null
}

const CODE_PREFIX = 'zb1.'
const ENVELOPE_VERSION = 1
/** The `#import=` fragment a settings link carries. */
const LINK_PARAM = 'import'

// A real code is a few hundred bytes. The caps keep a hostile link from
// becoming a decompression bomb that freezes the tab of whoever opens it.
const MAX_CODE_LENGTH = 32 * 1024
const MAX_DECODED_BYTES = 256 * 1024

export class SettingsCodeError extends Error {}

function toSnapshot(sections: Record<Section, unknown>): SettingsSnapshot {
  const { garage, wheels, preferences, profile } = sections
  return {
    garage: isRecord(garage) ? parseGarage(garage) : null,
    wheels: isRecord(wheels) ? { ...migrateWheelsetKeys(parseGarageWheels(wheels)) } : null,
    preferences: isRecord(preferences) ? parsePreferences(preferences) : null,
    profile: isRecord(profile) ? parseProfile(profile) : null
  }
}

/** This browser's settings; unavailable storage reads as none, like a load. */
export function readStoredSettings(storage: () => StorageLike = browserStorage): SettingsSnapshot {
  return toSnapshot(Object.fromEntries(SECTIONS.map(section =>
    [section, parseStoredJson(readStoredItem(SETTINGS_STORAGE_KEYS[section], storage))])) as Record<Section, unknown>)
}

/**
 * Replaces all four records; a section the snapshot has as `null` is cleared
 * back to defaults. Throws when storage is unavailable, so the caller can say
 * so instead of reloading as if it had worked.
 */
export function writeStoredSettings(snapshot: SettingsSnapshot, storage: () => StorageLike = browserStorage) {
  const target = storage()
  for (const section of SECTIONS) {
    const value = snapshot[section]
    if (value === null) target.removeItem(SETTINGS_STORAGE_KEYS[section])
    else target.setItem(SETTINGS_STORAGE_KEYS[section], JSON.stringify(value))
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

async function inflateCapped(compressed: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_DECODED_BYTES) {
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

export async function encodeSettings(snapshot: SettingsSnapshot): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify({ v: ENVELOPE_VERSION, ...snapshot }))
  const compressed = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
  return CODE_PREFIX + toBase64Url(new Uint8Array(compressed))
}

/**
 * Throws `SettingsCodeError` with a rider-facing message for anything that
 * isn't a valid code, so a bad code never reaches storage. A valid one comes
 * back validated field by field, invalid fields dropped and numbers clamped.
 */
export async function decodeSettings(code: string): Promise<SettingsSnapshot> {
  const trimmed = code.trim()
  if (!trimmed.startsWith(CODE_PREFIX)) {
    if (/^zb\d+\./.test(trimmed)) throw new SettingsCodeError('This code was made by a newer version of the site. Reload the page and try again.')
    throw new SettingsCodeError(`That isn't a ZwiftBikes settings code - it should start with "${CODE_PREFIX}".`)
  }
  if (trimmed.length > MAX_CODE_LENGTH) throw new SettingsCodeError('The code is far larger than any real settings code.')

  let envelope: unknown
  try {
    const json = await inflateCapped(fromBase64Url(trimmed.slice(CODE_PREFIX.length)))
    envelope = JSON.parse(new TextDecoder().decode(json))
  } catch (error) {
    if (error instanceof SettingsCodeError) throw error
    throw new SettingsCodeError('The code is damaged or incomplete - copy it again in full.')
  }

  if (!isRecord(envelope) || envelope.v !== ENVELOPE_VERSION
    || SECTIONS.some(section => envelope[section] !== null && !isRecord(envelope[section]))) {
    throw new SettingsCodeError('The code is damaged or from an unsupported version.')
  }
  return toSnapshot(envelope as Record<Section, unknown>)
}

/** A settings link to `origin`'s homepage carrying `code`; the fragment never reaches the server. */
export function settingsLink(origin: string, code: string): string {
  return `${origin}/#${LINK_PARAM}=${code}`
}

/** Pulls a code out of a `#import=` fragment, or `undefined` when the hash carries none. */
export function settingsCodeFromHash(hash: string): string | undefined {
  const code = new URLSearchParams(hash.replace(/^#/, '')).get(LINK_PARAM)
  return code || undefined
}
