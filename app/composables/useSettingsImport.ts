import { decodeSettings, SettingsCodeError, writeStoredSettings, type SettingsSnapshot } from '../utils/settingsTransfer'

/**
 * Reads a settings code into a validated snapshot for the confirmation, then
 * applies it once the rider confirms. Shared by the Profile's paste box and
 * the `#import=` link Overlay. Plain refs rather than `useState`: each
 * confirmation is its own, and a code pasted in one must not show in the other.
 */
export function useSettingsImport() {
  const snapshot = ref<SettingsSnapshot>()
  const error = ref<string>()
  // Decoding is async; a read that a newer read or a reset overtook must not land.
  let generation = 0

  function reset() {
    generation++
    snapshot.value = undefined
    error.value = undefined
  }

  async function read(code: string) {
    reset()
    const current = generation
    try {
      const decoded = await decodeSettings(code)
      if (current === generation) snapshot.value = decoded
    } catch (cause) {
      if (current === generation) error.value = cause instanceof SettingsCodeError ? cause.message : 'That code couldn\'t be read.'
    }
  }

  /**
   * Writes, then reloads: every composable reads storage once per app
   * lifetime, so a reload is what picks the new records up. Storage that
   * refuses the write (private mode, blocked site data) is said so, rather
   * than reloading into the old settings as if the import had worked.
   */
  function apply() {
    if (!snapshot.value) return
    try {
      writeStoredSettings(snapshot.value)
    } catch {
      error.value = 'This browser won\'t let the site save settings – check that it isn\'t blocking site data.'
      return
    }
    window.location.reload()
  }

  return { snapshot, error, read, reset, apply }
}
