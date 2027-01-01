# ZwiftBikes

[![Checks](https://github.com/kjellrg/zwift-bikes/actions/workflows/checks.yml/badge.svg)](https://github.com/kjellrg/zwift-bikes/actions/workflows/checks.yml)
[![License: MIT](https://img.shields.io/github/license/kjellrg/zwift-bikes)](LICENSE)
[![Website](https://img.shields.io/website?url=https%3A%2F%2Fzwiftbikes.com&label=zwiftbikes.com)](https://zwiftbikes.com)

**[zwiftbikes.com](https://zwiftbikes.com)** — pick a [Zwift](https://www.zwift.com/)
route, tell it your weight and power, and it ranks every bike frame and
wheelset by how fast it would get *you* to the finish. When Zwift ships new
frames or wheels, we aim to add them as soon as possible.

This is a hobby project, built and run in spare time by fellow cyclists and
Zwifters, for the fun of it. Bug reports, data corrections and pull requests
are all very welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

![A route page: the route's elevation profile with its surfaces and named climbs, and beneath it the fastest frame and wheels with their estimated finish time beside the rider they were timed for](docs/assets/screenshots/bikes-light.png#gh-light-mode-only)
![A route page: the route's elevation profile with its surfaces and named climbs, and beneath it the fastest frame and wheels with their estimated finish time beside the rider they were timed for](docs/assets/screenshots/bikes-dark.png#gh-dark-mode-only)

*The heart of the site: any route draws its own profile and tells you its
fastest frame + wheelset with an estimated finish time, for the rider in the
card beside it - move a slider and every time follows. Beneath it, every
other setup is ranked by how far behind it finishes, and says whether its
numbers are backed by verified test data or an estimate.*

## What it does

- **Find the fastest bike for any route.** Every route gets a ranked list of
  frame + wheelset combos with an estimated finish time for your weight and
  power. The rankings aim to reflect how equipment actually behaves in-game —
  which often differs from real-world cycling.
- **Compare bikes and wheels across routes.** The Bikes and Wheels pages
  rank every frame and wheelset by how far behind the fastest it finishes
  on average over the routes you pick - every route, one world, only the
  mountainous ones - using the homepage's route filters. See
  [docs/standings.md](docs/standings.md).
- **Explore routes and segments.** See each route's surface breakdown
  (road / gravel / cobbles), climb profile and lap info — and get
  recommendations scoped to a single climb or sprint, not just the whole
  route.
- **Ride what you own.** Keep a Garage of your bikes, wheels and frame
  upgrade levels, and filter recommendations down to it — or to "verified
  only" results backed by real test data rather than estimates. The top of
  each ranking page says how far the best you own is behind the fastest,
  counting only parts in your Garage; assigned frames and built-in wheels need
  no entry.
- **Read the course at a glance.** Route, race and segment pages draw the
  elevation profile with up to three key sections filled and labelled where
  they are, coloured by gradient (2–4%, 4–6%, 6–8% and over 8%), and the
  finish at the right edge; a list repeats them, with every pass. Finish grades
  and sections are only stated where the course data supports them, so some are
  missing or marked unavailable.
- **Get a briefing for a route or race.** A briefing adds the finish in detail
  and a compare button on each key section and on the finish. **Show
  briefings** on the Profile page sets where it appears: races only (the
  default), races and routes, or off. The profile and its labels show either
  way.
- **Compare two setups on one effort.** Open **Compare setups** in a briefing
  and pick a climb, sprint, key section or the final 1 km, 500 m or 300 m. It
  starts with the fastest setup over the whole ride against the fastest on
  that effort, and you can change either. Finding that setup times every
  eligible one in your browser: on a very long ride this can take a minute or
  more, with progress shown and a way to cancel. It shows what the choice gains on
  the effort and over the whole ride, stretch by stretch. The page link keeps
  the effort and any setups you chose, never your settings or times; the
  recipient's own profile and rules apply. These are modelled times for one
  rider from the start, not a prediction of staying in the bunch, scoring
  points or winning.
- **Browse race events** on the events calendar — a hand-picked selection of
  race series (not every event on Zwift), with bike recommendations for each
  event's route. A race page's briefing follows your race group's course and
  laps.
- **Get the fastest bike for every race in a season.** One press on a season
  page lists your fastest setup and estimated time for each race still to run,
  says how few frames cover them, and copies the lot as text.
- **Set a rider profile once** (weight, height, sustained power) and every estimate uses
  it. It's stored only in your browser — nothing is sent to a server. To move
  your profile, garage and preferences to another browser, copy a settings code
  (or link) from the Profile page and paste it there. Saved somewhere, the
  same code is also a backup you can paste back if your browser's data is
  cleared.
- **Ask an assistant instead.** The site talks to LLM clients directly over
  [MCP](docs/mcp-server.md), and every route, segment and race page also
  answers in plain markdown to anything that asks for it — see
  [Markdown for agents](docs/markdown-for-agents.md).

![The speed-by-surface chart for a route: the fastest setup's simulated speed over a faint elevation backdrop, with the surface strip beneath](docs/assets/screenshots/terrain-light.png#gh-light-mode-only)
![The speed-by-surface chart for a route: the fastest setup's simulated speed over a faint elevation backdrop, with the surface strip beneath](docs/assets/screenshots/terrain-dark.png#gh-dark-mode-only)

*Each route's speed-by-surface chart: your estimated speed over the elevation
profile, where the surface changes, and what each surface costs you in watts.*

## Where the numbers come from

- Aero/climb performance and rolling-resistance (Crr) figures are sourced
  from [ZwiftInsider](https://zwiftinsider.com/) bot-test data where
  available (marked "bot-tested" in the UI); everything else
  falls back to a labeled heuristic estimate. Huge thanks to the ZwiftInsider
  team — their painstaking, publicly shared bot testing of nearly every
  frame, wheel and Crr surface value in the game is what makes this app's
  numbers possible at all, and their articles are just a genuinely great
  read on their own if you're into the game's mechanics.
- Catalog data (routes, frames, wheels, segments) comes from the
  [`zwift-data`](https://www.npmjs.com/package/zwift-data) npm package.
- Route surface percentages (gravel/cobble %) are an app-computed estimate,
  not official Zwift data. Which *worlds* are known to contain gravel/cobble
  sections at all is cross-checked against community-mapped surface data
  adapted from [zwiftmap](https://github.com/andipaetzold/zwiftmap) (MIT
  licensed — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

## Using it from an assistant or a script

- **MCP server** — `https://zwiftbikes.com/api/mcp`, streamable HTTP, access
  gated at the edge. It is no longer open to the public, to keep usage within
  our hosting plan limits. Email `contact [at] zwiftbikes.com`
  to request free access, subject to availability and overall usage.
  Once approved, set a rider profile, then ask for a route or a segment.
  Details and design notes in [docs/mcp-server.md](docs/mcp-server.md).
- **Markdown** — every route, segment and race page (plus the homepage, the
  segments index and the World pages that list them) returns markdown instead of HTML when the request sends
  `Accept: text/markdown`, and
  [`/llms.txt`](https://zwiftbikes.com/llms.txt) indexes the whole catalog.
  See [docs/markdown-for-agents.md](docs/markdown-for-agents.md).
- **JSON** — `GET /api/recommend/{routeSlug}?weightKg=&heightCm=&powerW=`,
  plus `/api/routes`, `/api/segments`, `/api/bikes` and `/api/wheelsets`,
  and the precomputed standings at `/api/standings/bikes` and
  `/api/standings/wheels`.

  ```bash
  curl -H 'Accept: text/markdown' https://zwiftbikes.com/routes/hilly-route
  ```

## Development

ZwiftBikes is a [Nuxt](https://nuxt.com/) app, so the usual commands apply:

```bash
npm install        # install dependencies
npm run dev        # dev server on http://localhost:3000
npm run typecheck  # TypeScript checks
npm run lint       # add -- --fix to auto-fix
npm test           # vitest unit suite
npm run test:browser  # Playwright journeys through the dev server, see tests/browser/README.md
npm run build      # production build; npm run preview to serve it locally
```

## Reporting bugs and wrong data

Use the **Report an issue** link in the footer of any page (or the "something
here look wrong?" link under each results list) — it prefills the report for
you and opens it as a GitHub issue (preferred) or an email. Corrections to
frame, wheel or route numbers need a source (a ZwiftInsider speed test, an
official changelog, another published test) — the numbers here trace back to
measurements, not impressions.

Security issues go to
[private vulnerability reporting](https://github.com/kjellrg/zwift-bikes/security/advisories/new)
instead — see [SECURITY.md](SECURITY.md). Full reporting details and
maintainer guidelines live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Not affiliated

ZwiftBikes is an unofficial fan project. It is not affiliated with, endorsed
by, or sponsored by Zwift, Inc. — Zwift is a trademark of Zwift, Inc. It is
likewise not affiliated with ZwiftInsider, `zwift-data`, or zwiftmap; their
publicly shared data is used with attribution and gratitude. The code is
open source under the MIT license ([LICENSE](LICENSE)).
