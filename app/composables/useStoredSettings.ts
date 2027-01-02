import { readSettings, saveSettings, type SettingsChanges, type SettingsSection, type SettingsValues, type Waiting } from '../utils/storedSettings'

/** Changes the browser has refused to store, for as long as the app lives. */
const useWaitingSettings = () => useState<Waiting>('settings-waiting', () => ({}))

/**
 * One section of the Stored settings in the app's state: `show` puts what is
 * read on the screen, and `save` stores what the rider changed. The rules for
 * both are in `storedSettings.ts`.
 */
export function useStoredSection<S extends SettingsSection>(
  section: S,
  show: (values: SettingsValues[S], stored: boolean) => void
) {
  const waiting = useWaitingSettings()
  const loaded = useState<Partial<Record<SettingsSection, true>>>('settings-loaded', () => ({}))

  /** Once per app: the first caller wins. */
  function load() {
    if (!import.meta.client || loaded.value[section]) return
    loaded.value[section] = true
    const read = readSettings(section, waiting.value[section])
    if (read) show(read.values, read.stored)
  }

  /** Stores these fields or keys, and whatever is still waiting from before. */
  function save(changes: SettingsChanges) {
    if (!import.meta.client) return
    waiting.value = saveSettings({ ...waiting.value, [section]: { ...waiting.value[section], ...changes } })
  }

  return { load, save }
}
