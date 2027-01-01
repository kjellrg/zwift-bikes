# Maintaining the Race Calendar

## In one sentence

The event pages are driven entirely by hand-curated JSON files under `shared/data/events/` — adding a race is answering the scaffolder's prompts (or editing one file) and letting the validator check it, and everything else (pages, prerendering, sitemap, navigation, homepage teaser and route order, route-page cross-links) follows automatically.

## Why this is hand-curated

There is no API for any of it. WTRL publishes the Zwift Racing League calendar on its own site, Zwift announces each month's ZRacing theme, and ZwiftInsider writes both up in detail. All of it is prose intended for humans. So every field in a season file is typed in from those sources, every race carries a `sourceUrl` pointing back at where its details came from, and every season lists its `sources` with the date each was last checked.

That makes the failure mode worth naming up front, because it isn't a crash. **A wrong entry renders perfectly while being quietly wrong.** A mistyped route slug just 404s. A wrong lap count produces a believable distance, a believable finish time, and a bike recommendation computed over the wrong geometry — and nothing in a typecheck will notice. That is what the zod schema and `scripts/events/validate-events.mjs` exist to catch, in two layers:

1. **Schema** (`shared/utils/events.ts`): every season file is zod-parsed once at module init. Wrong types, unknown fields (the objects are strict — typos in field names fail), invalid powerup names, malformed dates and slugs all throw with the season slug and JSON path in the message. Because `nuxt.config.ts` imports this module for the prerender list, broken data cannot survive to a built site.
2. **Validator** (`scripts/events/validate-events.mjs`): everything zod can't know — route slugs against zwift-data, lap counts against the route's `lap` flag, published figures against this site's own computed totals, scoring-segment slugs against the segment catalog, dates against round ranges.

## Where things live

| Path | What it is |
|---|---|
| `shared/data/events/*.json` | The seasons themselves — the only files you edit to add or update races |
| `shared/data/events/index.ts` | The registry: one explicit import per season file |
| `shared/utils/events.ts` | The zod schema (field docs live here as comments), inferred types, and accessors (`getSeasons`, `getPublishableRaces`, `getIndexedRaces`, `ttBikesAllowed`, …) |
| `shared/types/events.ts` | The API-response join types (`EventSeasonWithRoutes`, …) |
| `scripts/events/validate-events.mjs` | The validator — `npm run validate:events`, and the first step of `npm run build` |
| `scripts/events/add-race.mjs` | Interactive scaffolder — `npm run events:add` |
| `scripts/events/find-route.mjs` | Slug lookup — `npm run events:find-route -- "makuri"` (add `--segments` for scoring segments) |
| `app/pages/events/` | The three page types (hub, season, race) |
| `server/api/events/[season].get.ts` | Joins races to route data for the season calendar, each race with its primary route's Silhouette, and each Category group with its own route's where a race has several |

## The leaf-module rule

Nothing reachable from `shared/utils/events.ts` may import `shared/utils/catalog` — that module pulls in `routeSurfaces.generated.json` (~2 MB), and the events module is imported client-side by the pages and at config time by `nuxt.config.ts`. Races reference routes **by slug string only**; the join to real route data happens server-side in `server/api/events/[season].get.ts`. If you add a helper to the events module and it needs route data, it's in the wrong place.

## Category groups: the shape of the data

The single most important thing to know is that **a race is not one course**. Organisers publish per-category details that differ in two ways:

- **Different lap counts on the same route** — ZRL R1 Week 2 is Innsbruckring, 4 laps for A/B and 3 for C/D.
- **Genuinely different routes** — R1 Week 3 puts A/B on Makuri 40 and C/D on Urumaze.

So the route, the lap count and the published figures all live on a **category group**, not on the race. When every category rides the same thing, that's a single group — and the race page then shows no category selector and no comparison table, because there's nothing to compare.

Two ways to say who a group is for:

- `cats` — lettered categories, e.g. `["A", "B"]`. ZRL. One group of all four is shown as "All categories".
- `label` — a display string for series that don't use lettered categories. ZRacing 2026 entries are racing-score ranges (Women-Only, Range 1, Range 2, Advanced), all riding the same course: one group, `"cats": []`, `"label": "All categories"`.

Every group needs one or the other (schema-enforced).

### Riding a point-to-point route more than once

A point-to-point route is ridden once. Where an organiser rides one more than once as a custom event distance (ZRL 2026/27 Round 3 Week 4 is 16.0 km on Bologna's 8.05 km time trial), set `"repeatsRoute": true` on the group beside its `laps`. The allowance is that race's alone. Its pages rank and total the route over those laps, and its ranking requests name the race (`race=<seasonSlug>/<raceSlug>` on `/api/recommend/{routeSlug}`), which the server looks up in the calendar before it allows them. The route's own page, its markdown twin and the MCP tools stay at one lap. The flag is an error on a lap route or with `"laps": 1`.

## Stages with a short and a long race

Tour de Zwift runs two races in every week-long stage, a short one and a long one. They are modelled as **two races**, not as one race with two category groups:

- They are on different routes with different PowerUps, and `powerups` belongs to the race. A group could not say "none" for one half.
- A category group is something a rider is *put in*; a length is something a rider *picks*. The race page's group selector asks the wrong question here.
- Each gets its own page, title, share card and link, so "Stage 1 long race" is something a rider can search for and share.

The cost is that the URLs (`stage-1-short`, `stage-1-long`) are public, so folding the two back into one race later would need redirects.

A pair is two races with the same `round` and `week`, one with `"length": "short"` and one with `"length": "long"`, over the same dates. Nothing else links them. `stageRaces` and `groupByStage` in `shared/utils/events.ts` read it back, and the short race comes first wherever only one can (the next race, the homepage teaser). The hub and the season page draw the pair as one `RaceTileCard`, and both race pages link the two through a compact switch (`StageSwitch`) beside the title, under it on a phone, each half showing its course's shape and distance. If only one of the two can be ranked, the other's half has no link, says "No ranking yet", and the reason why stands under the switch.

Leave `length` out for a race that is alone in its week, as in ZRL and ZRacing.

The same tiles draw every other race on those pages (`RaceCard`): one across the line, or, where it has several Category groups, one for each group (`RaceTileCard`), which on the race page are the control that picks the group.

## What the format decides

The format is not decoration — it is the whole equipment rule, and three helpers in `shared/utils/events.ts` read it:

| Format | TT frames (`ttBikesAllowed`) | Draft (`draftingAllowed`, `formatDraftMode`) | Scored by |
|---|---|---|---|
| `ttt` | legal, and they draft | yes, as a paceline | team time |
| `points` | disabled by Zwift | yes, mass start | FAL/FTS at segments |
| `scratch` | disabled by Zwift | yes, mass start | finishing order |
| `rot` | **banned by WTRL** | **off** | FAL/FTS at segments |

`rot` is WTRL's Race of Truth, new for 2026/27. It is the one format where drafting is off, which is normally the TT bike's whole argument — and WTRL bans TT frames from it anyway, so the two rules are genuinely independent and each needs its own helper. A Race of Truth is therefore ranked solo, whatever draft the rider asks for.

Every other format is ranked in its own draft (`formatDraftMode`): a `ttt` in a paceline, `points` and `scratch` in a race bunch. The rider's saved draft mode is neither used nor changed there; they can pick another draft for that race only. `rideDraftMode` in `shared/utils/recommendQuery.ts` is the one place that decides it, for the race page, a segment page told a format, the homepage's next-race card, the share cards and the markdown twins.

Adding a format means extending `raceFormatSchema` *and* `RACE_FORMAT_LABELS`/`RACE_FORMAT_COLORS` in `app/utils/labels.ts` — both are `Record<RaceFormat, …>`, so the compiler names every spot you missed — plus `FORMATS` in the scaffolder.

## Assigned Bikes

Set race-level `assignedBike` to `{ "frameId": 3754284507, "name": "Cannondale R4000 Roller Blade" }` when the organiser prescribes a bike. Use the catalog's exact ID and name; the events validator checks both, and rejects a TT frame in a format that bars TT bikes. The race page and its markdown twin rank only this frame. They lift every filter that could hide it (category, search, verified-only, garage-only and Halo visibility) without changing stored preferences, and a shared link's `?bike=` and `?category=` are ignored and dropped from the URL. Equipment search and filters are hidden on the race page. Fixed-wheel frames keep their built-in wheels through the normal pipeline.

Zwift doesn't publish the upgrade stage an assigned bike is ridden at. The page times it at the rider's garage stage for that frame, or their default stage when they don't own it, and says so on the page.

## Race briefing

A race page's course section follows the selected group's mapped route and
organiser laps. The race's `note` ("How this race tends to play out") and its
PowerUps line sit in it, under the profile. Keep organiser advice in the notes
and every scoring segment in the scoring list: the Key sections are course
highlights, not a scoring schedule. An unmapped group has the notes but no
profile or Key sections. A positioned climb can still appear when the
elevation samples near the line are too sparse for a finish grade.

In Profile, **Show briefings** controls the compare buttons, **Finish
details** and **Compare setups** together: races only (default), races and
routes, or off. The profile's marks and the Key sections list always show.

**Compare setups** follows the ranking's rules, filters, search and Garage (including
its fallback to all equipment when the Garage has none), not the Garage panel's
ownership test below. Its times are modelled, not a prediction of a race result.

## Garage panel

The Garage panel at the top of every route, segment and race page compares the
fastest setup with the best in the Garage. It shows whether or not briefings do,
and is left out where the Garage already holds the fastest setup; the recommend
endpoints answer its comparison when asked with `compareGarage=true`.
With **My garage only** on, the Garage side keeps the rider's upgrade stages
and the other side times every eligible frame at stage 5.

Both equipment choices follow the group's rules. Unlike the ranking's
Garage fallback, the comparison requires ownership of every selectable
part, even when the rider has saved no wheels. Assigned frames and built-in
wheels need no Garage entry.

## Powerups

`powerups` is a race-level field with three meaningful states, and the distinction is rendered, so keep it honest:

| In the JSON | Meaning | On the page |
|---|---|---|
| field absent | organiser hasn't published powerup rules | **nothing at all** — no placeholder |
| `{ "allowed": [] }` | explicitly no powerups | a "No powerups" badge |
| `{ "allowed": ["feather", "ghost"] }` | the restricted set | one badge per powerup |

Valid names: `feather`, `aero`, `draft`, `ghost`, `anvil`, `steamroller`, `burrito` (schema-enforced). `note` carries placement detail as published ("PowerUps are disabled in TTTs").

Where one Category group gets a different **set** of PowerUps from the rest, give that group its own `powerups`, of the same shape: it replaces the race's for that group, on its tile, on the race page with the group selected and in the markdown twin (`groupPowerups`). ZRL R2 Week 2's C/D get Feather alone. The same set at different percentages is still one set: say the percentages in the race's `note`.

## Field notes

- **`sourceUrl`**: the page the race's details were taken from. The race page links it as "Official event info", except when it is a ZwiftInsider page (`isFromZwiftInsider`): the race page then credits ZwiftInsider for the race details and links the organiser beside it.
- **`note` vs `curatorNote`**: `note` is the rider-facing tactical text — it is what keeps a race page from being a template with a route name swapped in. `curatorNote` is for future curators (mapping reasoning, source quirks, documented divergences) and never renders. They exist at season, race, group and scoring-segment level.
- **A season's `description` and `note`**: the `description` says what the series is, in a sentence or two, and is the text under the season page's title and on its share card. It does not describe the page ("every race day and route in one calendar"), which the page says for itself. The `note` is the "Season status" box at the top of the season page, and it holds **only what is still true and still ahead of the rider**: a week that splits the field, a race that can't be ranked, which rounds are still to be announced. Nothing about races that have been run: the page no longer lists them, so a note that walks through week 1, or points at last month's stages "below", points at nothing. Reread it whenever a round starts or ends, and cut whatever the calendar has overtaken.
- **`seriesTag`** (required, per season): the series as a rider says it, short enough to go in front of a race's name — `ZRL`, `ZRacing`. The events hub lists every season's races in one list and tags each row with it, builds its headline, page title and meta description from the tags of the series on the calendar ("The fastest bike for ZRL, ZRacing and TdZ races"), and names each series box's "Full ZRL schedule" link with it. The schema fails without one, and the validator fails when two seasons of one series disagree on it or two series share one.
- **`date` / `endDate`**: single-day races (ZRL) set only `date`. Week-long stages (ZRacing) set both; a race has been run once `endDate ?? date` is behind today (`hasBeenRun`, in UTC days), and the pages display the window as a range.
- **`officialDistanceKm` / `officialElevationM`**: exactly as the organiser publishes them, display-only. The physics runs on the route's own geometry. When the two differ by 0.15 km or 5 m or more (`officialFiguresDiffer` in the race's Ride statement) the race page and its markdown twin show both, the race tiles and rows show the organiser's, and the validator warns by the same rule; the group's `curatorNote` should explain why.

  **Always check the published distance against ours, and treat a divergence on an `eventOnly` route as our bug until proved otherwise.** For most routes Zwift's own `leadInDistance` is right and the organiser is quoting the lap; for some event-only routes it is a placeholder and the organiser is right. Zwift published 85 m of lead-in for Urumaze and Mech Isle Mayhem while the real pens are ~2 km out, which made every prediction on those routes ~7% fast and cost a week of chasing an imaginary rolling-resistance problem (`docs/race-drafting.md` §5); Zwift corrected those figures itself in October 2026 (zwift-data 2.1). Corrections live in [`shared/data/routeEventLeadIns.ts`](../shared/data/routeEventLeadIns.ts), one entry per route with its source (empty at the time of writing, since those three left); the default is always what zwift-data ships. Nineteen event-only cycling routes (zwift-data 2.3) still carry sub-200 m lead-ins that nobody has checked against a published event distance.
- **Scoring segments** (`falSegments` / `ftsSegments`): names exactly as published. Set `slug` **only when this site has a page for that segment** — the validator errors on a slug with no page (it would render a 404 link) and prints a note when an unlinked name gains a page. `scoringSegmentsTbd: true` means "checked the source, not published yet" — distinct from an empty list, which asserts the organiser lists none.
- **Race slugs** are stable within a season and deliberately route-free (organisers have swapped routes after publishing). Conventions per series — `round-{r}-week-{w}` for ZRL, `{month}-stage-{w}` for ZRacing, `stage-{w}-{length}` for Tour de Zwift — are generated by the scaffolder and checked as a warning. ZRacing's month qualifier is not decoration: rounds are months and slugs are unique per season, so `stage-1` can only belong to one month of the year. August 2026's four un-prefixed slugs predate the second month and are grandfathered in the validator rather than renamed into 404s. `raceDisplayName()` derives the heading ("Round 1 Week 3" / "Stage 2") from the slug, and `raceNameInRound()` the shorter name a season page's row uses under its round's heading ("Week 3" / "Stage 2").

## The publish gate

A race only gets a page once **all** of these hold: a `format` (the equipment rules derive from it — see below), a non-empty `categories`, and **at least one** group whose `routeSlug` the catalog resolves. Only one group needs a resolvable route: ZRL sometimes runs a group on an unlisted "exclusive" route — that group is still listed with its published figures and an explanation, rather than the whole race disappearing over it. When *no* group resolves (R1 Week 6, once WTRL moved both halves of the field onto the exclusive route) the race drops back to a TBC calendar row; the entry keeps its data and the page returns the moment the route ships.

Until then the race appears on the season calendar as a TBC row — riders plan around dates long before routes are announced — but gets **no page, no prerendered HTML and no sitemap entry**. A round in which nothing at all is announced yet (no race has a format or a category group) is listed as one line instead, under "Not announced yet", with its race count and dates (`groupRoundsByAnnouncement`); once any of its races is announced, the round gets its heading back and a row per race. Two dozen date-and-placeholder pages is the pattern search engines treat as doorway pages.

Enforced in one place — `isRacePublishable()` — which the sitemap, the prerender list, the race page's own 404 check, the homepage teaser and route order, and the route-page cross-links all read, so none of them can drift.

## Adding a race

```bash
npm run events:add
```

The scaffolder walks season → round → dates → format → category groups → powerups → note/source, generates the slug, writes the entry in schema field order, stamps `updatedAt`, and runs the validator. Its route picker shows distance, elevation, lead-in and the `lap` flag inline, so a laps>1 mistake on a point-to-point route is caught at entry: it asks whether the organiser really repeats the route, sets `repeatsRoute` if so, and stops otherwise. It doesn't ask for a group's own PowerUps; add those by hand.

Doing it by hand instead: find slugs with `npm run events:find-route -- "name"` (zwift-data's spelling is authoritative, not the organiser's prose), edit the season file, bump `updatedAt` (it drives the sitemap's `lastmod` — never let it claim a change that didn't happen), then `npm run validate:events`.

## The events hub

`app/pages/events/index.vue` lists **races, not seasons**: every race still to run that has a page, across every season, in one list by date, tagged with its `seriesTag`. It groups them on now (the race's window holds today), next 7 days (it starts on one of the seven days after today, so a race exactly a week out is in it) and later, in UTC days, each group with its count and an empty group left out (`raceWhen` in `shared/utils/events.ts`, `hubRaceGroups` in `app/utils/eventsHub.ts`). The groups go by the same two clocks as everything else: the served HTML by the build's day, then the rider's own after load. The line under each row's date ("ends Sun", "starts Mon", "in 5 days", `relativeRaceDay`) is drawn after load only, since it is true on one day alone. The rows' route data and Silhouettes come from `/api/events/[season]` for each season still running on the render day, the endpoint a season page reads; a season is a few KB of payload.

Under the list, one box per season still running (`seriesStatusLines`) says where it stands, straight from the calendar: the round a rider is in and when it ends (or, between rounds, when the next starts), naming any of its races we can't rank or the organiser hasn't announced — a race without a page is what the list leaves out — then the next round and whether its routes are out, or that nothing after the calendar's last day is announced yet. A race with a format and a named course but no page (`isOnUnknownCourse`) is on a course that isn't in our route data, and the box says so in those words, as the race's row on the season page does: usually a series' own exclusive route, but it could be a public one our catalog lacks. Nothing on the hub needs editing when a round starts or ends; the season's `note` does (above).

## Fastest bike for every race

A season page can answer for all its races at once, when the rider presses "Find my bikes". Each race still to run is sent exactly the request its own page sends (`raceRide`, then `buildRecommendQuery` with an empty search), so the two always agree. `app/utils/seasonBikes.ts` holds the rules (which races, which category group, what covers the season, the copied text) and `app/composables/useSeasonBikes.ts` sends the requests: at most three at a time, stopping on a 429 until its `Retry-After` has passed, since the recommend endpoints allow 30 requests a minute.

Answers are kept in the browser under `zwift-bikes:season-bikes` (`app/utils/seasonBikesStore.ts`), by request, less whatever cannot change its rank 1 (`answerKey`), so only a question never answered before is sent. They are dropped when the site is built from another commit (`runtimeConfig.public.buildSha`), which is what a change to the equipment data or the physics is. A build without `BUILD_SHA`, such as the dev server, never drops them.

## Retiring races and seasons

| Flag | Season calendar | Race page | Sitemap / prerender |
|---|---|---|---|
| `hidden: true` on a race | row disappears | 404s | dropped |
| `hidden: true` on a season | its races and series box leave the hub; season page 404s | all 404 | all dropped |
| (nothing — race just gets run) | row disappears here and on the hub, and its round with its last race; a season with none left loses its hub box | stays up at the same URL, noindex, with a "This race has been run" notice | dropped |
| (nothing — season just gets run) | season page stays up at the same URL, noindex, saying every race has been run and pointing to the hub; no ItemList | as for a run race | season page dropped |

A race that has been run needs no flag: the events pages list only what is still to be run, and decide it twice by the same rule. The server renders with its own day - for a prerendered page, the build's - so the served HTML already leaves out everything that ended before the build, which runs daily just after midnight UTC (see below); after load the rider's own clock (`useToday` in `app/composables/`) removes whatever has ended since.

A run race's own page neither 404s nor redirects, so links riders shared still land. Above its title it says the race has been run and links to the season's next race (`nextRaceToRun`; once no race is left, its next round with nothing announced yet, and the events hub once the season has nothing left) and to the primary route's page, and the ranking below works as before. The site stops promoting it: `getIndexedRaces(today)` is every race page less the races run by `today`, and it is what the sitemap and the prerender list read, both on the build's day. Off the prerender list, the page is rendered by the server on the real day, which is what puts `noindex, follow` in its served HTML and its `X-Robots-Tag` header. Production is rebuilt and redeployed every day at 00:17 UTC, not only on a push to main: a scheduled run of `.github/workflows/cloudflare-deploy.yml`, the same checks, build and deploy as a push, which can also be started by hand from the Actions tab. So soon after midnight UTC, a race run the day before is gone from the prerendered listings, the prerender list and the sitemap. A race run since that build stays prerendered, indexable and in the sitemap until the next one, a day at most; meanwhile the rider's clock draws its notice after load. If run races start lingering, check that the scheduled run is still enabled and passing: GitHub turns schedules off in a public repo after 60 days without activity. It has no share card of its own: cards are only generated for prerendered pages, so it falls back to the site's own card (`app.vue`) rather than an `og:image` whose image was never built. Its markdown twin (`Accept: text/markdown`) says the same notice above its title and carries the same `X-Robots-Tag`, decided on the real day it is asked for - see [markdown-for-agents.md](markdown-for-agents.md).

A season follows the same rule once every one of its rounds has been run (`seasonHasBeenRun`; a round with no races keeps it open). Its page stays at its URL, and keeps saying that every race this season has been run and pointing to the events hub, but `getIndexedSeasons(today)` - every visible season less the ones run by `today`, the list the sitemap and the prerender list read for season pages - leaves it out, so the server renders it on the real day with `noindex, follow` in its HTML and its `X-Robots-Tag` header. It carries its breadcrumb structured data and no ItemList, and, like a run race's page, the site's own share card. Nothing links to it any more except the season crumb on its own run race pages.

`hidden` retires a page without deleting its data — the entry stays in the file as a record. Note that hiding an already-indexed race starts returning 404s for a URL search engines know; that's the intended outcome for genuinely obsolete pages, but it isn't free. The validator still validates hidden entries: `hidden` is a display decision, not a way to smuggle broken data past the build.

## Adding a season or a new series

1. Create `shared/data/events/<series>-<season>.json` and add one import line to `shared/data/events/index.ts`.
2. A new series needs: `seriesSlug`/`seriesName`/`organizer` (+ `organizerUrl` — we link back to the organiser prominently; the disclaimer, the series box on the hub and the race pages' link to the organiser all use it), a short `seriesTag` (below), a slug convention entry in the scaffolder and validator if it has one, and a decision on categories (lettered categories vs `label` groups).
3. ZRacing is modelled as **one season per calendar year**, each month a round (`number` = month number, `name` = "August: Makuri Madness"), weekly stages as races with `endDate`. Keep the round name as `<Month>: <theme>`: the hub's series box reads a name of that shape as a monthly round, so it says "September's stages, … run until Sun 4 Oct" rather than "Round 9". The months of the year Zwift hasn't themed yet are rounds too, named by the month alone (`"October"`), dated to the month and with no races: a round with no races is still to come, so the season stays open until December is run, the season page lists them under "Not announced yet" and the hub says "Zwift hasn't announced October's theme yet" (a month alone is the name the hub reads as "not themed", so keep it bare). Rounds may not overlap, so a month's round starts the day after the previous month's last stage when that runs into it. When Zwift publishes the theme, it joins the name (`"October: <theme>"`), the stages go in, and the round takes their dates.
4. Tour de Zwift is **one season per year with one round**, which has no `name`. Zwift calls it neither a round nor by a number, so a one-round season without a round name is never called "Round 1" on the site (`hasUnnamedOnlyRound`): the season page heads its list "Stages", and the hub's box says "Runs until …".
5. Check the race-format enum covers the series' formats; extend it if not — see "What the format decides" above for everything a new format has to touch.

## The validator's rules

Errors (build-blocking): unknown/duplicate race slugs or paths; `race.round` disagreeing with its round; dates outside the round's range; `endDate` before `date` or past the round's end; overlapping race windows within a round, except a stage's short and long race, which must share the same dates; two races of one length in a stage; a `routeSlug` zwift-data doesn't have; laps > 1 on a point-to-point route without `repeatsRoute`, and `repeatsRoute` on a lap route or with 1 lap; a scoring-segment slug with no segment page; a category listed in two groups; non-ascending dates within a round; a group with neither route slug nor route name; an `assignedBike` whose frame ID and name don't match one catalog frame, or a TT frame assigned in a format that bars TT bikes.

Warnings: slug off the series convention; a short or long race with no other race in its stage; route name not matching the slug's route (mis-mapping signature); missing `routeName`; published figures the race page shows beside its own totals (0.15 km or 5 m off, the page's own rule), noting whether a `curatorNote` documents the divergence; a race with lettered categories not covering A–D; a points race or Race of Truth with no scoring segments and no `scoringSegmentsTbd`; missing `note` or `sourceUrl` on a publishable race.

On request only: `npm run validate:events -- --notes` also checks what each `note` claims about climbing versus aerodynamics against the physics (`scripts/events/check-race-notes.mjs`). A language model, Jev from typesafe.ai, reads the claim: a lighter setup pays off, aerodynamics win, or neither. Code simulates a full aero build and a lightweight build over every category group's course for the default rider, under the race's own rules. A confident claim the faster build contradicts is a warning, and every raw reading is printed beside its time gap. It needs `TYPESAFE_API_KEY` and the network, which is why the build never passes the flag; without either it prints one "skipped" line and changes nothing. Run it after writing a note, and after any change to the physics or the speed data. A close call reads as uncertain and is left alone, as it should be.

Everything the schema enforces (types, enums, strict fields, cats-or-label) fails before the validator's own checks even run.
