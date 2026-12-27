# MCP server

The app exposes its route catalog and its bike-ranking pipeline over the
[Model Context Protocol](https://modelcontextprotocol.io), so an LLM client can
answer "which bike is fastest for me on this route?" directly.

**Access is closed to the public** to keep usage within our hosting plan
limits. Email `contact [at] zwiftbikes.com` to request
access. Access is free and will be granted subject to availability and overall
usage. Request access before configuring a client; the production endpoint is
gated at the edge.

- **Endpoint:** `POST https://zwiftbikes.com/api/mcp`
- **Transport:** Streamable HTTP, JSON responses only (no SSE)
- **Auth:** enforced at the Cloudflare edge, in front of the Worker - the
  data behind it is the same public, read-only data the website serves

## Why this shape

**It is an adapter, not a second implementation.** The two recommend tools
rank through the Ride ranking module,
[`server/utils/rankRide.ts`](../server/utils/rankRide.ts), in process - the
same module the recommend endpoints are the HTTP adapter of. They ask in the
API's own terms: the tool builds the recommend query, parses it with the
endpoint's own schema (so validation, defaults and clamps are the endpoint's),
and hands the module the resolved route or segment. So they share the site's
ranking, its cache entries and its kill switch. The recommend orchestration is
subtle - search must see the full candidate pool before any capping, and the
reachable window is re-ordered by real simulated time before pagination (see
the comments in
[`server/utils/recommendPipeline.ts`](../server/utils/recommendPipeline.ts))
- and a second copy of that sequencing would drift. The catalog tools
(`list_*`, `get_route`) reach the same HTTP endpoints the web app uses, via
Nitro's in-process `$fetch`, so a filter added to one of those is inherited
for free.

**Responses are plain JSON, never an SSE stream.** The MCP spec permits a
server to answer a POST with a single JSON-RPC message instead of opening a
stream, and that is what this deployment needs: the site runs on Cloudflare
Workers, whose request-scoped, freely evicted isolates are a poor host for
long-lived streaming connections. Nothing is given up - every tool is a synchronous read over a
catalog baked into the bundle, so there is no progress to stream and no
server-initiated message to deliver. `GET /api/mcp` therefore answers `405`,
which clients read as "POST only".

**No SDK dependency.** The three JSON-RPC methods that matter (`initialize`,
`tools/list`, `tools/call`) are handled directly in
[`server/utils/mcp/protocol.ts`](../server/utils/mcp/protocol.ts). Taking
`@modelcontextprotocol/sdk` would have meant bypassing its default transport
anyway, to get the non-streaming behaviour above, in a project with nine
runtime dependencies.

## The rider profile

Finish-time prediction is the whole point of this app, and every predicted time
scales directly with the rider's weight, height and sustained power. Without
them the pipeline can only fall back to an abstract 0-100 score, which is a
much coarser signal. So the profile-dependent tools do not quietly degrade:
called with no profile, `recommend_for_route` and `recommend_for_segment`
return an `isError` result telling the model to ask the user for the three
values rather than returning score-ranked results that look like predictions.

There are two ways to supply it:

1. **`set_rider_profile` once per session.** The values are held against the
   MCP session id and reused by every later call.
2. **Inline `weightKg` / `heightCm` / `wkg`** on each recommend call, which
   overrides the stored profile.

Sessions live in the memory of whichever Cloudflare Workers isolate served the
request. Isolates cold-start and are evicted freely, share no memory with each
other, and consecutive requests routinely land on different isolates - or
different points of presence entirely. So the server does not answer a
well-formed session id it merely hasn't seen with the spec's unknown-id `404`:
the next isolate simply adopts the id as its own (`adoptSession` in
[`server/utils/mcp/session.ts`](../server/utils/mcp/session.ts)) - before
adoption existed, the `404` fired on nearly every claude.ai request and the
client just looped on re-initialize. What adoption cannot carry across is the
stored rider profile, so a stored profile is a convenience, never a guarantee:
a profile-dependent call landing on a fresh isolate is told to supply the
values again. That is why option 2 exists - a client that never
wants to depend on server-side state can ignore `set_rider_profile` entirely.

Validation bounds are deliberately identical to the ones the HTTP endpoints use
to decide a profile is usable - `RIDER_BOUNDS` in
[`shared/utils/riderBounds.ts`](../shared/utils/riderBounds.ts) (weight 30-200
kg, height 100-220 cm, 0.3-15 W/kg) - so the two can never disagree about what
counts as a valid profile.

A valid profile can still be one the physics cannot ride: a rider whose power
does not hold a route's grade stalls in the simulator, and the recommend
endpoints answer that with a `422` ("Rider cannot finish this route at this
power") rather than a time. The MCP recommend tools answer the same stall with
an `isError` result in the same words, followed by the simulator's account of
where the rider stopped - "Rider cannot finish this route at this power: Rider
(75 kg, 225 W) stalled on a 25.0% grade at 1234 m of 5000 m." (an illustrative
message; the numbers are made up) - for a route and a segment alike, as the
site does. (At today's catalog and bounds no accepted profile actually stalls:
the steepest grade is about 20%, which even 0.3 W/kg holds.)

## Tools

| Tool | Purpose |
| --- | --- |
| `set_rider_profile` | Store weight/height/W-per-kg for the session |
| `get_rider_profile` | Read it back, so the model doesn't re-ask |
| `list_routes` | Search routes; resolves a route name to the slug the recommend tools need |
| `get_route` | One route's distance, lead-in, lappability, named climbs and surface mix |
| `list_segments` | Search the named climbs and sprints that can be ranked on their own |
| `list_bikes` | Search the frame catalog with categories and scores |
| `list_wheelsets` | Search the wheelset catalog with rolling-resistance classes |
| `recommend_for_route` | Rank frame + wheelset combos by predicted finish time over a whole route |
| `recommend_for_segment` | Same, for a single climb or sprint, simulated after a flat run-up |

Both recommend tools take `upgradeLevel` (a whole 0-5; anything in between is
rounded to the nearest stage, and the response header reports the stage
actually used), defaulting to
`DEFAULT_UNOWNED_LEVEL` (5, fully upgraded) - the same constant
`useRiderProfile` and the endpoints read, so all three surfaces assume the same
stage. That matters more than a display detail: frames upgrade along different
per-stage schemes, so the assumed stage changes *which frame wins*, not just
the times. On Road to Sky, stage 0 puts the Tarmac SL9 on top and stage 5 puts
the Aethos S-Works there. Pass `upgradeLevel: 0` for bikes as they come out of
the drop shop.

`recommend_for_route` also takes `includeLeadIn` (boolean, default `true`). A
route Ride starts from the pen and rides the route's lead-in once before the
first lap; `includeLeadIn: false` ranks the laps alone, with the lead-in's
distance, climbing and any climb or sprint on it taken away and nothing else
changed. Its tool description tells the model to set it only when the user
explicitly asks to leave the lead-in out. The header's totals then read
`(lead-in left out)` instead of `(lead-in included)`. A route that has none
reads `(no lead-in)` whatever the parameter says, since it does nothing there. `get_route` is
unchanged. The HTTP endpoint takes the same choice as `includeLeadIn=false`.

Both recommend tools also take `draftMode` (`solo` | `ttt` | `race`), `tttRiders`
(2-8, default 8) and `tttClimbWkg` (optional). The default `solo` is a lone rider
with no draft - exactly how ZwiftInsider's bot tests ride, and byte-identical
to requests from before the option existed. `ttt` models a rotating Team Time
Trial paceline: the profile's `wkg` still means the rider's **own average over
a full rotation**, and the group rides at the speed that combined effort
produces (~1.38x a solo rider's power for an 8-rider team on the flat).
`tttClimbWkg` optionally paces long climbs - stretches slow enough that the
rotation stops, lasting 2.5 estimated minutes or more - at a separate team
climb W/kg. The response's `physics.ttt` block
carries the rider count, the rider's own watts, their pull and last-wheel
watts, and - on the first page - a simulated "saves X vs riding this alone at
the same effort" comparison, which the tools surface as an assumption line in
the header. See `shared/utils/physics/draft.ts` for the Pack Dynamics 4.1 data
behind it.

`race` models a mass-start bunch - any points or scratch race, group ride or
crit - and takes **no parameters of its own**, because it is one draft saving
calibrated against thirteen real ZwiftPower race fields rather than a pack model
(see [race-drafting.md](race-drafting.md)). Two things a model relaying it needs
to get right: the profile's `wkg` still means the rider's own **mechanical
average** power for the race, not their normalised power (feeding NP in
overstates the prediction by roughly 2%), and what comes back is a **typical
mid-pack** finish time, not a winning, breakaway or off-the-front one - a real
bunch spreads about ±1-2% around it. The response's `physics.race` block carries
the applied saving, the rider's own watts and the same "saves X vs riding solo"
comparison, again surfaced as a header assumption line.

Both recommend tools also take `raceFormat` (`ttt` | `points` | `scratch` |
`rot`), which is the whole of issue #225: without it a race was ranked against
the whole catalog, and the answer could name a bike the rider is not allowed to
start on. Omitting it means "not a race", which is a real answer and the
default. The four values are the same enum the site's own event data uses, and
the rules come from the same two derivations (`ttBikesAllowed` /
`draftingAllowed` in `shared/utils/events.ts`) the race and segment pages call —
`points`, `scratch` and WTRL's `rot` all bar TT frames; `ttt` is the one format
where Zwift enables them and gives them draft.

Two things about it a model must not get wrong, which is why the header states
both rather than leaving them to be inferred:

- **The format wins over `draftMode`.** A Race of Truth has no draft at all, so
  it is always ranked solo and a `ttt` or `race` mode passed alongside it is
  overridden. The header says when that happened: an override a model cannot
  see is one it will confidently misreport.
- **`raceFormat` does NOT imply a `draftMode`.** The website does make that leap:
  a race page ranks in its format's draft (`rideDraftMode`), so the same race
  asked for here without a `draftMode` comes back with slower, solo times. The
  tools leave the draft to the caller, because a rider asking which bike to take
  to a race may well want the solo baseline. Pass `draftMode: "ttt"` with a
  `ttt` format, or `draftMode: "race"` with `points` or `scratch`, to match the
  race page.

An unknown value is rejected with a message naming the four, rather than
ignored: `raceFormat` is translated into a legality filter and a draft mode
rather than forwarded, so a typo has no endpoint to 400 on it. So is
`category: "tt"` alongside a format that bars TT frames — "no TT bike is fast
enough" and "TT bikes are illegal here" are different answers, and an empty
table would leave a model to guess which one it got. (The website substitutes
rather than refusing, because there the category is a stored preference the
rider never chose for this race; here both arrived in one call.)

Event awareness - looking a race up on the calendar and reading its format off
it - is deliberately not part of this (issue #241). A model that knows what the
user is racing passes the format; it does not have to know which race.

They return at most 9 combos per call - the same cap the HTTP endpoint
enforces - with `offset` for paging, and **one row per bike**, paired with
that frame's fastest wheelset for the route. A frame Zwift sells in several
paints (its Colourways) is one row, the other paints named beside it in the
Frame cell. The web UI can afford to show a
frame's top few wheelsets side by side; in a chat answer those extra rows push
distinct *bikes* off the page, which is what was actually asked about. The cap
is applied after ranking (via `maxWheelsetsPerFrame`, which the endpoints now
accept) so it only narrows what is displayed, and is skipped entirely while
searching - a directed search should always be able to surface any real combo.

Times and gaps are formatted by `shared/utils/duration.ts`, the same code the
rider-facing pages use. Gaps keep two decimals below a minute: combos are
routinely separated by hundredths of a second, and rounding those to whole
seconds collapses genuinely different bikes onto one label (issue #61).
Absolute times stay rounded to the second, because hundredths on an hour-long
ride are noise.

Every ranked row carries a `measured` / `estimated` flag, mirroring the
"bot-tested" mark in the web UI. This is not decoration: `measured` means the
frame's or wheel's performance was solved from real ZwiftInsider bot-test data,
and `estimated` means it came from a name/style heuristic. A model relaying a
prediction to a rider needs to be able to say which it has, so the distinction
is a table column rather than a footnote, and a combo is reported at the
confidence of its weaker half.

## Verified by default

`verifiedOnly` defaults to **true** on both recommend tools, matching what
`usePreferences` has always defaulted to in the web UI. A finish time built on
a name/style heuristic is a much weaker claim than one built on a bot test, and
presenting the two identically overstates what is known.

The cost is not evenly distributed, because the measured data is not:

| Category | Measured frames |
| --- | --- |
| tt | 24 / 25 |
| standard | 95 / 108 |
| gravel | **0 / 18** |
| funbike | **0 / 14** |
| handbike | 0 / 1 |

**No gravel or fun frame has bot-test data at all**, so the default removes
both categories outright. Since Zwift only lets gravel frames take
gravel/mountain wheels, that takes the entire off-road branch of the answer
with it. Filtering also has a real accuracy cost where it bites: on Road to
Sky the fastest verified bike is ~35 s slower than the fastest known bike, so
the default trades some predicted speed for a claim that can actually be
defended.

Two things keep that from becoming a silent wrong answer:

- Every verified-filtered response says so, and says how to widen.
- If the filter empties the result, the tools return an **error** naming
  `verifiedOnly: false` as the retry rather than an empty table - a bare "no
  results" would read as "no such bike exists" and end the model's attempt.

The HTTP endpoints default the same way (`verifiedOnly !== 'false'`), so an
unspecified call means verified everywhere. The rider-facing pages send the
flag explicitly in both directions rather than relying on omission, so the
endpoint default and the composable default cannot drift apart unnoticed.

## Connecting a client

Claude Desktop / Claude Code, via `mcp-remote`:

```json
{
  "mcpServers": {
    "zwift-bikes": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://zwiftbikes.com/api/mcp"]
    }
  }
}
```

Any client with native remote-MCP support can point at the URL directly.

Against a local `npm run dev`:

```sh
curl -s localhost:3000/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Known limits

- **No garage.** The website's "only show bikes I own" filter is backed by
  `localStorage`, which an MCP server has no access to, so the tools always
  rank the full catalog. `search` narrows to a named frame or wheelset, which
  covers "how fast would my bike be?".
- **Rate limiting is best-effort, and `/api/mcp` is outside it.** The
  endpoint is gated at the edge, so the budget in
  `server/middleware/01.rate-limit.ts` deliberately skips it; what that
  middleware meters is `/api/recommend/**` and the markdown pages, per
  client IP. Note the recommend tools rank in process and never request
  `/api/recommend/**`, so an authenticated MCP client is not metered
  by the Worker at all - the edge is the only thing standing in front of it. Where the budget does apply, past it a request gets a 429
  with a `Retry-After` header; counting is done by the Workers rate limiting
  binding (`ratelimits` in wrangler.jsonc), per Cloudflare location and
  eventually consistent, so the effective global ceiling is looser than the
  configured number.
- **Sessions are best-effort**, for the reasons above.
- **The recommend kill switch applies.** When `killSwitches.recommend` is
  set in the runtime site flags (see `docs/site-flags.md`), the two
  recommend tools answer with an `isError` result - the maintenance message
  the website's API returns, followed by "Try again later." - without ranking
  anything. The Ride ranking module checks the switch, not the tools, so no
  in-process call can skip it; a call the tool would refuse anyway (no
  profile, an unknown slug, a bad argument) gets that refusal first.
- **Request bodies are capped at 16 KB** (`MCP_MAX_BODY_BYTES` in
  `server/utils/mcp/protocol.ts`); a larger one gets a 413 with a JSON-RPC
  error. The largest legitimate message is well under 2 KB.
- **Internal failures are not echoed.** A bug in a tool answers with a
  generic JSON-RPC internal error; the message and stack go to Workers Logs
  as an `mcp-tool-error` line. Tool-level failures the model can act on (a
  missing profile, an unknown slug, bad arguments, a rider who cannot finish
  the Ride, a paused ranking) still come back as `isError` results with their
  full text.
