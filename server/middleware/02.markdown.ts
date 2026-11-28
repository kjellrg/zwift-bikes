import { eventsRenderDay } from '../../shared/utils/events'
import { isWorkerFirstPath, markdownDocumentFor } from '../utils/markdown/documents'
import { estimateTokens, MARKDOWN_CONTENT_TYPE, prefersMarkdown } from '../utils/markdown/negotiate'
import { getSiteFlags } from '../utils/siteFlags'

/**
 * Markdown content negotiation: a request for a ranking page that sends
 * `Accept: text/markdown` gets that page as markdown, at the same URL, and
 * everything else gets the HTML it always got.
 *
 * ## Why this middleware also serves the HTML
 *
 * Every page with a markdown twin is prerendered, and Cloudflare's asset
 * layer answers a prerendered page BEFORE the Worker runs (see
 * public/_headers) - which would make the `Accept` header unobservable from
 * here. So wrangler.jsonc routes those paths to the Worker first
 * (`assets.run_worker_first`, kept honest against
 * `MARKDOWN_WORKER_FIRST_RULES` by `documents.test.ts`), and this middleware
 * hands every request that did not ask for markdown straight back to the
 * asset binding.
 *
 * That passthrough is the whole cost of the feature on the HTML path: one
 * binding call, no SSR, no re-render, the same bytes as before. Letting the
 * request fall into Nitro instead would re-render the page the prerendering
 * exists to avoid (~1.7s TTFB against ~0.2s - see `nitro.prerender` in
 * nuxt.config.ts).
 *
 * An asset MISS deliberately falls through to Nitro rather than returning
 * the asset layer's bare 404: `/routes/does-not-exist` has no prerendered
 * file, and the styled Nuxt error page behind it is what a rider should get.
 * The same fall-through covers every environment with no assets binding at
 * all - `nuxt dev`, vitest, the prerender crawl - so negotiation works in
 * dev and only the passthrough is production-shaped.
 *
 * ## Ordering, and the two gates this middleware answers for
 *
 * `01.` runs it after `00.security-headers.ts`, so a passed-through page
 * carries the security headers twice over: the asset worker applies
 * `public/_headers` to a binding fetch just as it does to a direct one
 * (undocumented by Cloudflare, measured against wrangler's asset worker),
 * and `sendWebResponse` adds the asset response's headers ON TOP of what is
 * already set on the event rather than clearing it. Same values from both
 * sides, so the page is covered whichever of the two ever changes.
 *
 * It runs AFTER `01.rate-limit.ts` and BEFORE `site-flags-gate.ts`, and
 * returning a response here means the latter never runs. The two gates are
 * handled differently:
 *
 * **Rate limiting IS applied to this traffic, by `01.rate-limit.ts`.**
 * Rendering a ranking document runs the recommend pipeline behind a page
 * URL, so it needs a budget, and that middleware is ordered ahead of this
 * one precisely so it can take one before this one answers. It reaches for
 * the same resolver and the same `Accept` test used here, because the path
 * alone cannot tell an agent from a reader: the HTML at these URLs is free.
 * The budget is not at the zone because matching a header in a
 * rate-limiting rule needs Advanced Rate Limiting - full reasoning there.
 *
 * **The recommend kill switch IS applied**, by the Ride ranking module the
 * documents rank through in process (`server/utils/rankRide.ts`, issue
 * #290): the flags are read here on the real request and handed to the
 * document with the event, as `mcp.post.ts` does for the MCP tools, because
 * `site-flags-gate.ts` only guards the endpoints and a document never
 * passes it. This does mean a paused ranking diverges from the prerendered
 * HTML at the same URL, which still shows the ranking it was built with -
 * accepted on purpose. The switch exists to stop LIVE computation during an
 * incident, and the markdown is the only one of the two representations
 * doing any.
 */

/**
 * The one method of the assets binding this uses, hand-declared for the same
 * reason `01.rate-limit.ts` and `siteFlags.ts` declare theirs: pulling in
 * `@cloudflare/workers-types` for it would drag that package's ambient
 * globals into a codebase typed against Node everywhere else.
 */
interface AssetsBinding {
  fetch(request: Request): Promise<Response>
}

interface CloudflareContext {
  env?: { ASSETS?: AssetsBinding }
  /** The original inbound `Request`, which the asset binding resolves by URL. */
  request?: Request
}

export default defineEventHandler(async (event) => {
  // The prerender crawl renders these same pages through this same app. It
  // asks for HTML and there is no asset binding to pass it back to, so the
  // only thing this middleware could do during a build is get in the way.
  if (import.meta.prerender) return

  // Only a read of a page can have a markdown representation. Without this
  // a POST to a page URL would be answered with a document instead of
  // reaching Nitro, which is what refuses it today.
  if (event.method !== 'GET' && event.method !== 'HEAD') return

  const path = event.path.split('?')[0] ?? ''
  // Keyed on the ROUTING rules, not on whether a twin exists: `/events/*`
  // has to be a prefix to reach a race page, so it also sweeps in season
  // pages, and those arrive here needing the passthrough just as much.
  if (!isWorkerFirstPath(path)) return

  const render = markdownDocumentFor(path)
  const cloudflare = event.context.cloudflare as CloudflareContext | undefined

  // `Vary` on the HTML too, not only on the markdown: without it a shared
  // cache holding one representation would serve it to callers who asked for
  // the other. Only where a twin actually exists, though - telling caches to
  // split a page that never varies just fragments the cache. Appended rather
  // than set, so a `Vary` the asset layer or a later handler adds survives.
  if (render) appendResponseHeader(event, 'Vary', 'Accept')

  if (!render || !prefersMarkdown(getRequestHeader(event, 'accept'))) {
    // `nuxt dev` is excluded rather than left to the binding check below.
    // The cloudflare-dev emulation DOES expose an `ASSETS` binding, but it
    // is a wrangler proxy whose `request` is a Node-realm `Request` it
    // cannot read ("Invalid URL"), and there is no `.output/public` behind
    // it to serve from in the first place - dev renders these pages, which
    // is the correct answer here anyway.
    const assets = import.meta.dev ? undefined : cloudflare?.env?.ASSETS
    const request = cloudflare?.request
    if (!assets || !request) return
    const response = await assets.fetch(request)
    return response.status === 404 ? undefined : response
  }

  const { killSwitches } = await getSiteFlags(event)

  const origin = getRequestURL(event).origin
  // The canonical is built from the CONFIGURED site URL and never from the
  // host that served the render - the rule `useCanonicalUrl` documents at
  // length, and for the same reason: a preview Worker or a workers.dev host
  // must not nominate itself as the canonical copy of a page. Every other
  // link in the document stays on `origin`, the way the HTML's own links
  // are relative.
  //
  // Read from `runtimeConfig.siteUrl` rather than `getSiteConfig(event)`:
  // nuxt-site-config resolves its stack in a plugin that has not run by the
  // time a middleware does, and the composable returns an empty stack there
  // (it warns about exactly this in dev). nuxt.config.ts feeds both from one
  // literal, so they cannot drift.
  const siteUrl = useRuntimeConfig(event).siteUrl.replace(/\/+$/, '')
  // The real day, since a twin is never prerendered: a race's twin decides by
  // it whether its race has been run, as its page does. On the dev server
  // `EVENTS_TODAY` pins it, read the way `useToday` reads it for the pages,
  // so a browser journey can ask for the twin of a race run on the pinned
  // day. `import.meta.dev` compiles the pin out of a production build.
  const today = eventsRenderDay(import.meta.dev ? process.env.EVENTS_TODAY : undefined)
  const query = new URLSearchParams(event.path.split('?')[1])
  const { markdown, noindex } = await render({ origin, siteUrl, killSwitches, today, query: key => query.get(key) ?? undefined, event })

  setResponseHeaders(event, {
    'Content-Type': MARKDOWN_CONTENT_TYPE,
    'Vary': 'Accept',
    // What this document costs a model's context, so an agent can decide
    // whether to fetch the rest of the site before it does. An estimate, and
    // named exactly as Cloudflare's own edge conversion names it, so a
    // caller written against that feature reads ours without special-casing.
    'x-markdown-tokens': String(estimateTokens(markdown)),
    // The HTML page is the canonical document. Sent as a header because a
    // markdown body has nowhere to put a `<link rel="canonical">`, and an
    // agent that indexes this needs to attribute it to the URL a person
    // would be sent to.
    'Link': `<${siteUrl}${path}>; rel="canonical"`,
    // Only when the document says its page is noindex - a run race's, whose
    // page sends the same rule - so every other twin's headers are what they
    // always were. `follow`, as the page's: its links are where to go next.
    ...(noindex ? { 'X-Robots-Tag': 'noindex, follow' } : {})
  })
  return markdown
})
