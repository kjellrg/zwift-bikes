# Browser journeys

End-to-end checks through the real app with [Playwright](https://playwright.dev/):
a spec drives the dev server in Chromium and asserts what a rider or a crawler
sees - layout order, real finish times against the API response, server-rendered
HTML - never component internals.

```sh
npm run test:browser              # starts `nuxt dev` on port 3010, or reuses one already there
npm run test:browser -- --project=desktop
npm run test:browser -- --ui      # Playwright's UI mode, needs a display
```

Chromium is installed once with `npx playwright install chromium`. The suite is
not part of `npm test` and does not run in CI yet: a cold dev server compiles a
route page in ~20 s and each recommend request takes seconds, so it runs one
worker. On a small machine run it on its own, not alongside `npm run typecheck`
or `npm run build`.

A check gets 10 s (`expect.timeout`) and a test 90 s, so that a failure costs
seconds. What keeps a cold compile out of those limits is `warmup.ts`, which
loads one page of each kind before the first test; a new kind of page belongs on
its list. `rider-settings.spec.ts` gives one poll 60 s of its own, and the
season page journeys in `event-discovery.spec.ts` give Fastest bike for every
race 60 s to rank a whole season.

`playwright.config.ts` starts the dev server with three settings. A server
already on the port is reused as it is, without any of them:

- `EVENTS_TODAY` pins the day the events pages, and the homepage's route order,
  are rendered on (below).
- `NUXT_SITE_INDEXABLE=true`, or the dev server marks every page
  `noindex, nofollow` over the page's own robots rule.
- `DEVTOOLS_DISABLED=true` turns Nuxt devtools off (`nuxt.config.ts`): it adds a
  hidden `role="dialog"` to every page, which a check that an Overlay has closed
  then finds.

Every test gets a fresh browser context, so localStorage starts empty - the
rider is the composable default (75 kg, 175 cm, 225 W, solo) unless a test
seeds storage itself. Waits are for real signals (hydration, a recommend
response, the results region leaving `aria-busy`), never sleeps: every spec
imports them from `support.ts`, which owns the waits and the one helper that
seeds a rider profile before a page reads it - locators stay in the spec that
uses them, except in the layout assertions every ranking page shares. A response is stubbed only where the failure itself is what is
under test - one recommend journey, the failed refreshes in
`applied-ranking.spec.ts` and `wheel-alternatives.spec.ts` (a ranking that
cannot be brought up to date is the whole subject of both), the aborted
refetch in `segment-discovery.spec.ts`,
and the failed season calendar in `event-discovery.spec.ts` (which closes two doors: the API
and the route's extracted payload, which Nuxt would otherwise answer that
navigation from), and the 429 in the same spec's season page journey, since
a real throttle would leave the rest of the run throttled too; a stub is never
used to make a real journey faster. The one other stub is `site-flags.spec.ts`, which answers
`/api/site-flags` by hand: the flags live in Workers KV and the dev server
only ever serves the defaults, so a hidden section or a message of the day
cannot be seen any other way. `garage.spec.ts` also holds a search's request
back before letting the dev server answer it, since a late answer is what that
journey is about. `visit` waits for a ranking page's results;
`visitPage` is for the pages without one (the discovery pages, events,
profile).

`not-found.spec.ts` is the one spec that imports nothing from `support.ts`: it
reads wrong URLs through the request context, sending the headers curl, an
agent and a browser really send (Nitro picks JSON or HTML by them), plus one
load with JavaScript off, which has no hydration to wait for.

Two journeys need a page to change under an open Overlay, which no rider
gesture reaches since #239 - an open Overlay covers every link, and back now
closes the Overlay instead of navigating. `navigateUnderOverlay` in
`support.ts` asks the app's own router for what a link would have done, and is
the only place any spec reaches past the page into the app. The touch drag
that dismisses an Overlay is dispatched as real `Touch` objects in
`overlay-dismissal.spec.ts`: Playwright's touchscreen can tap and nothing
else, and the gesture on a real phone is a by-hand check the suite cannot
discharge.

The events pages list only what is still to be run, and a race page says so
once its race has been run, decided on the server's day and then, after load,
on the browser's own clock (`useToday`). Neither is the real date in this
suite. `playwright.config.ts` sets `EVENTS_TODAY` to
`EVENTS_SERVER_DAY` from `support.ts`, which pins the day the server renders on
(a dev-server-only setting: a production build compiles it out), and
`event-discovery.spec.ts`, `race-has-been-run.spec.ts`,
`race-recommendation.spec.ts`, `accessibility.spec.ts`'s scans of the
events pages, and the journeys in `route-discovery.spec.ts` and
`site-flags.spec.ts` that depend on which races are ahead pin the browser's clock with
`page.clock.setFixedTime` to that day or a later one before navigating. The
first two, and `route-discovery.spec.ts`'s hydration check, check the served
day first (`servedEventsDay`) and stop with a
message if a dev server already on the port was started without it. `setFixedTime` rather than
`clock.install`: only `Date` has to be deterministic here, and freezing the
timers with it would leave the app's own scheduling waiting for a tick the
test never grants.

The pinned day does not pin the calendar: the events specs read the real one in
`shared/data/events/`, which grows. So that it can:

- **Find a race's row by the link to its page**
  (`a[href="/events/…/round-1-week-2"]`, `raceRow` in
  `event-discovery.spec.ts`) or inside its Round's section (`section#round-1`).
  "Week 2" and "Stage 3" each name a race in more than one round.
- **Check order, grouping and that run races are gone**, and check an exact
  count only where the count is the point.
- **The homepage's default order** is checked against the first few routes of
  the published calendar, written out twice in `route-discovery.spec.ts`: for
  the server's day (`NEXT_RACE_ROUTES`) and for 22 December 2026. A race added
  in between them, or a route corrected, means updating the list it falls in.
- A state the calendar cannot be relied on to hold belongs in a unit test with
  made-up data (`shared/utils/events.test.ts`, `runRaceNotice.test.ts`,
  `app/utils/eventsHub.test.ts`). Some journeys still lean on something that
  has yet to be published: the routes of WTRL's round 4, and the Ring Leader
  route that Tour de Zwift's long stage 5 is run on. A failure in one of those
  after either arrives is the calendar moving, not the site breaking.

Failure traces and screenshots land in `test-results/`, which is gitignored:
screenshots are local evidence, not fixtures, and none are committed.

`accessibility.spec.ts` is the one spec that asserts no journey: it runs
[axe-core](https://github.com/dequelabs/axe-core) over one page of every
kind and over each Overlay, dark then light, on both projects, against the
WCAG 2.0 A/AA and 2.1 AA rules only. A critical or serious violation fails
the test; a moderate or minor one is annotated on the test and printed as an
`[axe]` line for the maintainer to weigh. The dev server's devtools widget and
error overlay are excluded from the scan, since neither ships.

## Long runs on a memory-constrained machine

`nuxt dev` gets slower the longer a run goes on, and it is the dev server that
degrades, not the tests. Measured on the dev box: mobile journeys that finish in
5.9 s and 7.9 s early in a run take 34.4 s and 20.4 s late in a long one, and a
journey that passes in 8.8 s on its own can sit past the test timeout in a
full two-project run. The failure always looks the same - `page.waitForResponse`
or `ready()` timing out, never a wrong value - and the same test passes on its own
seconds later, so a single timeout of that shape is not evidence of a regression.

What keeps a long run honest:

- **Run one project at a time** (`--project=desktop`, then `--project=mobile`),
  restarting `nuxt dev` between them. Two projects back to back is where the
  degradation shows, and a restart costs less than a timed-out test.
- **Split a full run by spec file** when even one project is shaky, and never run
  the suite next to `npm run typecheck`, `npm run build` or a second dev server.
- **Confirm before believing a failure.** Re-run the failing test alone, then its
  whole file, then its project. A real regression fails at every level; a harness
  timeout only fails in the long run. Read the timings of the tests around it -
  inflation across the run is the tell.
- **Prefer waiting on real signals.** Every wait in `support.ts` is for hydration,
  a response or `aria-busy`; a sleep tuned to a fast run is what turns
  degradation into a false failure.

On a large machine the opposite holds, and a full run splits well: run
`--shard=1/4` to `--shard=4/4` at once, each from its own copy of the repository
with its own `PLAYWRIGHT_PORT`. A copy is needed per shard because Nuxt allows
one dev server per folder.
