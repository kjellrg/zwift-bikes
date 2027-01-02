import { readSettings, saveSettings, type SettingsChanges, type SettingsSection, type SettingsValues, type Waiting } from '../utils/storedSettings'

/** Changes the browser has refused to store, for as long as the app lives. */
const useWaitingSettings = () => useState<Waiting>('settings-waiting', () => ({}))

/**
 * One section of the Stored settings in the app's state: `show` puts what is
 * read on the screen, and `save` stores what the rider changed. The rules for
 * both are in `storedSettings.ts`.
 *
 * Calling this is what loads the section, so nothing that uses a setting has
 * to ask for it. A served page is prerendered for the default rider, so while
 * it hydrates the read waits for the mount; later it happens at once. A
 * component that copies the values into its own state in `onMounted` has to
 * register that hook after its call, so it runs after the read.
 */
export function useStoredSection<S extends SettingsSection>(
  section: S,
  show: (values: SettingsValues[S], stored: boolean) => void
) {
  const waiting = useWaitingSettings()
  const loaded = useState<Partial<Record<SettingsSection, true>>>('settings-loaded', () => ({}))

  /**
   * Once per app: the first caller wins. A repeat read would undo a value a
   * link set for the visit (see `useSharedView`).
   */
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

  // Registered by every caller, not only the first: children mount before
  // their parents, and a child must find the values in place.
  if (import.meta.client) {
    if (useNuxtApp().isHydrating) onMounted(load)
    else load()
  }

  return { save }
}
