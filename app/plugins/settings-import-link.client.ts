/**
 * Opens a `#import=zb1.…` settings link in the import Overlay
 * (`useOverlays().openSettingsImport`). It never applies on its own - a link
 * anyone can send must not silently overwrite a rider's garage and profile.
 *
 * The code is read when this plugin runs, and acted on only once the app is
 * ready. A prerendered page - the homepage a settings link points at is one -
 * hydrates under its payload's path: when the address differs from it, if
 * only by a fragment, Nuxt's router plugin replaces the URL with the bare
 * path at `app:created` and puts the full one back at
 * `app:suspense:resolve`. Read at `app:mounted`, the hash is simply missing;
 * and the restore goes through `history.replaceState`, which fires no
 * `hashchange`. Reading before `app:created` and waiting past the restore
 * (`onNuxtReady`) is what works on a prerendered page and a rendered one
 * alike. The dev server prerenders nothing, so it can't show the difference.
 *
 * The fragment is stripped before the Overlay opens, so the code neither
 * lingers in the address bar nor lands in the history entry the Overlay
 * pushes, and a reload doesn't prompt again. It goes through the router
 * rather than `history.replaceState`: vue-router has already recorded the
 * hash in its own state and current location, and would otherwise keep the
 * code there and copy it into the next entry it pushes. `hashchange` covers
 * a link opened on the page the rider is already on, which the browser
 * treats as the same document. A client plugin, like `overlay-history`,
 * because the listener wants to exist exactly once for the life of the app.
 */
import { settingsCodeFromHash } from '../utils/settingsTransfer'

export default defineNuxtPlugin(() => {
  const router = useRouter()
  const { openSettingsImport } = useOverlays()

  /**
   * Strips the fragment through the router, then asks for confirmation; a
   * hash with no code is ignored. `force`, because the router may not know
   * about the hash yet: a link pasted into an open tab is a same-document
   * navigation whose `popstate` vue-router is still resolving when
   * `hashchange` arrives, so `currentRoute` has no hash and a plain replace to
   * the bare path counts as a duplicate and writes nothing - the code stayed
   * in the address bar, the Overlay's history entry and the URL `reload()`
   * reloads after confirming, which prompted again. Forced, it always writes
   * the bare URL, and cancels the pending navigation instead of losing to it.
   */
  async function stripAndConfirm(code: string | undefined) {
    if (!code) return
    const { path, query } = router.currentRoute.value
    await router.replace({ path, query, hash: '', force: true })
    openSettingsImport(code)
  }

  const initialCode = settingsCodeFromHash(window.location.hash)
  onNuxtReady(() => stripAndConfirm(initialCode))
  window.addEventListener('hashchange', () => stripAndConfirm(settingsCodeFromHash(window.location.hash)))
})
