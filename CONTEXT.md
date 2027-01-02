# ZwiftBikes

Ranks every Zwift frame and wheelset by how fast it would carry a specific rider over a specific route, segment or race. One context: the same vocabulary holds on the server, in the browser and in the MCP tools.

## Language

**Ride**:
The thing being ranked, together with everything the page knows about it that the rider's stored profile does not: the route or segment, the lap count, whether the Lead-in is left out, whether TT frames are barred, the race's Assigned bike if it has one, the draft the rider chose for this ride alone, and any rider-side substitution the ride itself demands (a sprint segment is ridden at sprint power; a race is ridden in its format's draft). One Ride is what a page hands to the recommendation request, and what the server's pipeline receives from the Ride ranking module, whichever caller asked. A TT-frame bar can come from a Race format the page was told as readily as from a race the page is.
A Ride names its course - which route or which segment - rather than describing it; the course's geometry is the Ride's to know (see Ride-only), and an Applied Ride comes back knowing the course its times were computed over, so nothing that explains a time has to work out afterwards which course the ranking was for. Where the ranking is fetched from is derived from the course, never part of what a page says.
One Ride has two representations, one on each side of the request. `Ride` in `shared/utils/recommendQuery.ts` is what the page knows; a page hands one to `useRecommendRequest` and owns nothing else about the request, and a page's markdown document states the same Ride to rank it the same way. `RecommendRide` is the same Ride resolved against the catalog and ready to be timed: the route to rank against, the laps, the TT-frame rule, and how one combo is timed on it (a segment is entered at speed off a warm-up, a route from its lead-in). The rider-side substitutions never reach the server as part of the Ride; they arrive already applied, as a power figure and the Draft the Ride is timed under.
_Avoid_: context, request options, page config, ride params

**Lead-in**:
The stretch from the start pen to a route's start line, ridden once before the first lap. A route Ride includes it unless the rider has left it out, which only a route page offers, and only on a route that has one: a race is always ridden from its pen, and a segment is never ridden with one. Leaving it out takes away its distance, its climbing and anything on it, and nothing else - the first lap starts at the line exactly as it would after the lead-in.
_Avoid_: lead-in disabled, no lead-in, warm-up, start pen distance

**Draft**:
How a Ride is ridden relative to other riders: alone, in a rotating paceline of a chosen size with an optional climb pace, or in a mass-start bunch. The rider chooses a draft mode and it is kept with their other preferences, but it is not used on a Ride with a Race format. That Ride is ridden in the format's own draft: a team time trial in a paceline of the rider's saved team size, a points or scratch race in a bunch, a Race of Truth solo. The rider can change it for that Ride only, which neither reads nor writes the kept one, and not at all where the format has no draft. Everything timed on one Ride - the Ranking, the "saves vs solo" comparison, the speed chart, the TTT plan - is timed under the same draft, and "the same ride solo" means the same rider, the same power and the same climb pacing with only the draft removed. A draft has no course of its own: what it is worth depends on the course it is applied to, which is the Ride's to know. The draft mode - solo, TTT or race - is the choice itself; the paceline's size and climb pace belong to the TTT choice.
_Avoid_: drafting, draft settings, draft options

**Assigned bike**:
The one frame an organiser prescribes for a race, so the race's ranking is of that frame alone. It belongs to the Ride, never to the rider: every filter that could hide it - the bike category, the bike search, verified-only, the garage and the hiding of Halo frames - is lifted for that Ride without touching the stored preferences, and a Shared view's bike search and category have nothing to change on its page. The frame is timed at the rider's garage stage for it, or their default stage when they don't own it, because Zwift doesn't publish the stage an assigned bike is ridden at; the page says so.
_Avoid_: forced bike, locked bike, prescribed frame, bike lock

**Category group**:
The set of racing categories an organiser runs together over one course, written the way they write it: WTRL's `A/B` and `C/D`, or a single group covering all four. It fixes the route and the lap count, which is what makes it the thing a race page ranks by. It belongs to the race, never to the rider: a rider says which group they are in, and the laps arrive with it rather than being picked. In Fastest bike for every race, one choice covers the whole Season: each race takes the group that shares a category with it, and a race with none is left out. A link carries the chosen group as its Shared view's selection, the way a route's carries a lap count. It is not the bike category (road, TT, gravel), which is a persisted equipment preference and sits a viewport away on the same page.
_Avoid_: category, class, pen, division

**Shared view**:
The values a link to a ranking page carries so that the recipient sees what the sender saw: the bike search, the bike category, the draft mode, and whatever the page ranks by beyond the Ride's identity (the lap count and whether the Lead-in is left out on a route, the category group on a race). A shared view never changes the rider's stored preferences. It lasts for the visit: a category or draft mode a link supplied follows the rider to the next ranking page, and is written into that page's link so a reload reproduces it, until the rider chooses that value through a control (which stores it) or restores their saved one; the bike search and the page's own selection - a route's lap count and Lead-in, a race's Category group - belong to the page and stay behind. On a Ride with a Race format the draft is the page's own selection too: a link sets it for that page alone, a draft an earlier link supplied does not reach it, and it does not follow the rider on. A fresh visit starts from the stored preferences. A view that only shows the defaults has nothing to carry, so its link stays clean.
The URL carries a shared view's non-default values. A page's own selection is made of bounded integers (a lap count, a Category group) or words from a fixed set (the Race format a segment is ridden under, a Lead-in left out); a page may have more than one, and for each the value a clean link omits is the hard default. For the draft that is solo, or the format's own draft on a Ride with a Race format, so a race viewed solo says so in its link. The homepage filters are not a shared view: that page ranks nothing.
_Avoid_: URL state, per-visit knobs, query params, visit override

**Directed search**:
A term typed on a ranking page, which reaches the whole eligible catalog rather than narrowing the rows already on screen. The pool's tidiness rules are lifted for it: the one-row-per-frame cap, the collapsing of Colourways into one row, and the hiding of the purchasable Halo frames - a rider who typed a bike's name is asking for that bike, not for a tidy list. Eligibility itself still applies (category, verification, the garage, compatibility), so a directed search can legitimately find nothing. A race with an Assigned bike offers no search: its only eligible frame is already ranked.
_Avoid_: filter, query, list search, bike filter

**Garage fallback**:
What "my garage only" does when half the garage is empty. Frames and wheels fall back independently: owned frames and no owned wheels ranks the rider's frames against every compatible wheel, the mirror case does the reverse, and an empty garage ranks everything. A restriction the rider cannot see is one they will blame the ranking for, so which of the four cases applies is always stated.
_Avoid_: owned-only filter, garage filter, my bikes

**Ride-only**:
Information that is a property of the Ride alone - the course's elevation, surfaces and mapped occurrences, and the terms the rider chose - so it exists with zero equipment matches and through a results refresh. Equipment-dependent analysis (the speed chart, the TTT plan) is not Ride-only: it describes one ranked setup.
_Avoid_: static content, course info, non-equipment data

**Sector**:
A stretch of a Ride where a TTT paceline is likely to split or slow: a sustained climb, where draft gives almost nothing, or a sustained rough surface, priced as the extra watts the recommended wheels need there over tarmac. A Ride with no sectors flagged is not a Ride with an uninterrupted paceline; the model only flags what it can measure.
_Avoid_: danger, race plan item, hazard

**TTT plan**:
The Ride's sectors in ride order for the recommended setup, with the coverage the model could not analyse disclosed beside them. It exists under TTT drafting only; race drafting models a bunch, not a paceline, and has no plan. The fact row's TTT line and the plan itself read one result.
_Avoid_: race plan, sector list, paceline analysis

**Overlay**:
Content shown over the page the rider is on, without leaving it. When that content also exists as a page of its own (about, profile, garage, report), the overlay is only the plain-click convenience: its opener keeps the page as a real destination, so a modifier-click, a middle-click, a crawler or a bookmark reaches the page, and the page, not the overlay, is what is server-rendered. The equipment drawer is an overlay with no page behind it, so its opener is a button; so are the Standings' lists of the routes an entry is fastest on and of a bike's own numbers. A settings link's import confirmation has no page behind it either; opening the link is what opens it, over whatever page the link points at. Only one overlay is open at a time; an overlay that opens another closes first. An overlay is dismissed the way a rider leaves a page - the browser's back gesture and a swipe in the direction that reverses its entrance, as well as Esc, the close control and the backdrop - and dismissing it leaves the rider on the page it was opened over, at every viewport.
_Avoid_: modal, dialog, slideover, popup

**Applied**:
The rider values and Ride that the results on screen were computed from: weight, height, the power the ride was ridden at, the draft mode, the lap count and the category once made legal for the ride. The controls can run ahead of them - between a lever taking effect and the response that answers it, the live value and the applied value differ - and everything that explains a finish time (the rider strip, the answer, the equipment-dependent analysis) reads the applied value, so a time is never explained by inputs it was not computed from. The applied values catch up exactly when the times do; a failed refresh leaves them where they were.
_Avoid_: current settings, live values, pending values, request inputs

**Applied Ranking**:
The Ranking accepted for display, together with the rider and Ride, Directed search, eligibility restrictions, Garage fallback and supporting information that produced and explain it. Its rows and explanations belong together even while the controls move ahead or a refresh fails; live controls and Ride-only information are not part of it.
_Avoid_: current results, result snapshot, accepted response

**Briefing**:
The part of a Ranking page's course section that the Briefings setting shows or hides: the compare buttons on the Key sections and the Finish, the Finish details and the Setup comparison. A Race briefing is also what a race page calls the whole section, for the selected Category group's course. What the section says about the course itself - the Key sections and the Finish, marked on the profile and listed - shows whatever the setting.
_Avoid_: race plan, prediction

**Key section**:
A stretch of a Ride worth calling out for its gradient, surface, repetition or proximity to the Finish. It need not score points, and calling it out does not predict a split in the bunch. The Course hero marks every pass of it, coloured by the gradient along it, and labels it once, at its last pass. A measured climb lying inside a named climb is called by that climb's name, and on a climb segment's page the climbing is called by the segment's; neither changes which sections there are.
_Avoid_: decisive section, attack point

**Finish**:
The run-in to the end of the Ride, including its final metres, not the run-in to every lap banner. Its description distinguishes the approach from the gradient at the line.
_Avoid_: sprint, predicted finish

**Garage comparison**:
The time difference between the best eligible setup and the best one the rider can field from the Garage under the same rules. Equipment supplied by the event or built into a frame needs no separate ownership; Garage fallback never counts as ownership. It is asked for when the Garage holds anything or the Ride has an Assigned bike, on route, segment and race pages alike, and is told by the Garage panel. It ignores the Directed search. "My garage only" leaves the Garage side as it is and times the other side with every eligible frame at Upgrade stage 5, owned or not: the Ranking on screen is then the Garage's own, and the comparison says what there is to gain on it.
_Avoid_: Briefing comparison, Garage fallback, purchase recommendation

**Gap split**:
The Garage comparison's gap cut into what closing it takes, counted in a fixed order and each timed on top of the one before, so the parts add up to the gap. A change that would not be faster is not made - an upgrade stage can be the slower one, on a flat course above all - so wheels and upgrades are never negative: wheels (the Garage's frame on the quickest wheels it can take), upgrades (that frame at the later of its own stage and the best setup's), then frame (the best setup itself, including its wheels where they are built in). The order matters to the sizes, so it is stated wherever they are. Where the best setup is the Garage's own frame, there is no frame part. The frame part can be negative, when the Garage's frame upgraded would beat the best setup; the others then add up to what the rider would gain on their own best today, which is how it is said.
_Avoid_: breakdown, attribution, savings

**Garage panel**:
The Garage comparison as a ranking page's answer band tells it: the best setup in the Garage, how far behind the fastest it is and its Gap split, or what the Garage lacks to be compared. Where the Recommendation is the Garage's own best ("My garage only"), it shows the fastest setup outside the Garage instead, at the stage it is timed at - which may be the rider's own bike upgraded. Where the Garage already holds the fastest setup, an organiser's included - or its frame and wheels a stage short and no slower - there is no panel. It is Applied Ranking content.
_Avoid_: garage card, upgrade panel

**Target effort**:
One pass of a mapped climb or sprint, a Key section or the Finish that the rider chooses to prioritise when comparing equipment. Its time is measured within the Ride, not as a standalone effort.
_Avoid_: race strategy, decisive section

**Setup comparison**:
A comparison of two eligible setups over the Target effort and the whole Ride, with each setup ridden unchanged from start to finish. It leaves the whole-Ride Ranking intact.
_Avoid_: Garage comparison, bike swap

**Cumulative gap**:
The difference between two setups' elapsed times from the start of the Ride to the same point on the course.
_Avoid_: section gap, gap to the bunch

**Discovery page**:
A page that lists Rides to choose from and ranks nothing: the homepage lists routes, the segments page lists climbs and sprints, the events hub lists the Races still to run across every Season and a season page lists its own. A season page can also show Fastest bike for every race, whose answers come from the Races' own Rankings. When a discovery page has search or filters they belong to the page and are kept in its URL so that returning to it restores them; they are never a Shared view and never touch the rider's stored preferences. The events pages have none. The homepage's sort is kept the same way; its default order puts the routes in upcoming races first, soonest first, then the rest by name. What a discovery page shows about a Ride is its identity and the numbers a rider scans to choose it, not anything a ranking would answer, except where the rider has asked for Fastest bike for every race.
_Avoid_: hub, list page, index page, landing page

**Fastest bike for every race**:
The fastest setup for each Race a Season has still to run, for one rider, worked out when the rider asks for it on the season page. Each entry is rank 1 of that Race's own Ranking, under the same rider, filters and Garage fallback, so it always agrees with the race's page. It is not a Ranking: it orders nothing and compares no setups. What it has answered is kept in the rider's browser until the site changes, so it is asked for once.
_Avoid_: season plan, race plan (which the glossary already rules out for the TTT plan), schedule, calendar

**World page**:
A Discovery page that lists every Ride in one of the game's worlds: its routes, then its climbs and sprints. It is where a world's name leads from wherever the site says it - the homepage, a route page's breadcrumb trail, the heading over its related rides. It lists the whole world at once, with no search or filters and nothing held back for a button to show; the homepage is where a rider narrows the catalog, a world page is where a world is read in full.
_Avoid_: hub, world hub, world landing page, world index

**Ranking page**:
A page that ranks one Ride: a route, a segment or a Race. It reads in the same order on every one: the title with its selection control, the answer, the rider it was timed for, the course (one section: the Fact row, the Course hero, the Key sections and the Briefing), and then the rest of the Ranking results and the analysis of rank 1. A Category group with no catalog route has no answer, so its course section, with only the facts and the race's notes, stays under the title. It is the counterpart of a Discovery page, which lists Rides and ranks none.
_Avoid_: detail page, ride page, results page

**Standings**:
Every bike, or every wheelset, ranked by its mean gap to the fastest over the routes a rider filters to, rather than by its time on one Ride. On each route a bike is timed on its own fastest wheels and measured against the fastest bike of its category - its row in that route's Ranking - and a wheelset is timed on the route's fastest frame that takes wheels and measured against the fastest wheels on it: the Wheel alternatives rank 1 opens. A gap counts as its share of the route's fastest time, so every route weighs the same however long it is. The times are the route pages' own for one of two riders - the default rider, or a race rider (80 kg, 280 W, in a race bunch) the page's "Race rider" switch picks - computed ahead of time for every route at once, which is why they never follow a stored profile, a Garage or a Draft - and the page says so. The Bikes and Wheels pages show them under the homepage's route filters, kept in their URL as a Discovery page's are; they rank equipment rather than Rides, so they are neither a Discovery page nor a Ranking page. Wheels that time identically on every route are listed once, as a route's Wheel alternatives list them. A row's "Fastest on" count opens an Overlay with those routes, each a link to its page; on the Bikes page a bike's name opens an Overlay with its place in the Standings on screen and its frame - its upgrade stages and Garage controls - which is not the Equipment drawer, because a Standings page has no Ranking for that drawer to read.
_Avoid_: leaderboard, overall ranking, aggregate ranking, bike rankings

**Ride statement**:
What a Ranking page says about its Ride on its own, before and regardless of any Ranking: the Ride's name, the question the page asks, its title and descriptions, the words on its share card, the Fact row and its notes, its breadcrumb trail, and on a race page the race's own facts - where the points are, the PowerUps, and whether the organiser's published figures agree with the course. It follows the ride the rider has selected, so it is Ride-only: there with zero matches and through a refresh. The one thing it takes from a Ranking is rank 1's name, for the description. A page and its Twin read one statement, so what one says the other says. A Race format's consequences - which frames are barred, whether there is a draft, and why, in one wording - are part of it wherever a page is told a format. It is not the Course hero (drawn from the same Ride, but a drawing), the TTT line (which describes one ranked setup) or the row of upcoming races (which depends on the day).
_Avoid_: page meta, SEO strings, header data, page copy, head

**Twin**:
The markdown representation of a page, served at the page's own URL to a caller that asks for markdown. It is the page, not a summary of it: whatever the page says about its Ride, its run state and whether it is indexed, the twin says too, on the day it is asked for.
_Avoid_: markdown version, agent view, export

**Season**:
One organiser's run of rounds under a series name, with the dates the rounds span and the organiser's own note on where the season stands. A season page schedules it, round by round, and can show Fastest bike for every race for what is left of it; the events hub gives each season still running a box that says where it stands and what its organiser has yet to announce; its races go into the hub's one list with every other season's, each tagged with its series' short name. A season has been run once every one of its Rounds has been, and a season whose organiser has months still to fill carries those as Rounds with nothing announced, so it stays open until they are run. A run season is not listed and not indexed: the events hub leaves it out and nothing links to it, but its page stays at its URL, says that it has finished and points to the hub.
_Avoid_: series (the name a season runs under, not the season), calendar, event

**Round**:
An organiser's block of Races inside a Season, with its own dates and usually its own name - "Fresh & Fast", "August: Makuri Madness". It is how a season page groups its calendar, and what a series box on the events hub says a rider is in or waiting on. A round is still to come until its first Race is run, ongoing from then until its last one has been, and past after that. A round with no races yet is still to come however long ago it was announced: its dates are all a rider planning a season has to go on. A past round is not listed: it leaves its season page, heading and all. A round is announced once the organiser has published anything of one of its races, a format or a course; a season page lists an announced round under its own heading, a race to a row, and a round with nothing announced as one line under "Not announced yet".
_Avoid_: week (a slot inside a round, which is a Stage where the organiser numbers them so), block, phase

**Race**:
A Ride an organiser has put on a Season's calendar: a date, a format, its Category groups and the rules those fix. A race stays upcoming until its last day has passed, so a week-long stage is upcoming all week; after that it has been run. The first upcoming race in a season is its next race. A race that has been run is not listed anywhere on the events pages. That is decided twice with the same rule: a page is rendered with the server's day (a prerendered page's is its build's), so the served HTML already leaves out what ended before it, and after load the rider's own clock removes what has ended since. Its own page stays at its URL, so a link to it still lands: it says above its title that the race has been run, points to its season's next race and to its route, and is not indexed. A race with no format or no known course is on the schedule but has no page yet, and says so where it is listed. The events hub lists only races with a page, and the other race of such a race's Stage, grouped by when they are run: on now (its window holds today), in the next seven days (it starts on one of the seven days after today), and later; the series boxes under that list name the races it leaves out.
_Avoid_: event (the section's name, not a thing on it), stage (the slot a race is run in, which can hold two)

**Stage**:
One week's slot in a Round, as an organiser that runs week-long races numbers them. It holds one Race, as in ZRacing, or two run over the same days, as in Tour de Zwift: a short race and a long race, each on its own route with its own PowerUps. They are two Races because a rider enters one or the other, so each has its own page and its own Ranking; the stage has neither, and is where the two are listed side by side as one choice. The short race comes first wherever only one can, including as the season's next race. A short and a long race are never Category groups of one race: a rider is put in a group, but picks a length.
_Avoid_: week, event, short version, long version, variant

**Race format**:
The organiser's word for how a race is run - a team time trial, a points race, a scratch race, WTRL's Race of Truth - and the one field every equipment rule is derived from: whether TT frames may be started on, and which draft it is ridden in, if any. A format can travel without the race it belongs to: a ranking page that is not a race page can be told one, and then ranks under those rules, so a scoring sprint opened from a race is ranked as that race is raced. Being told a format is not being told which race; the page carries the rules, never the race's identity. A page told no format is not riding a race, and every frame is legal there - which is a different thing from a race whose format the organiser hasn't published yet, where the rules are unknown and TT frames are assumed barred.
_Avoid_: race type, event format, ride rules, race rules

**Garage**:
The frames and wheels a rider has told the site they own, with an upgrade stage per frame. It lives only in the rider's own browser, like the profile: no account, and nothing is kept on a server. It reaches another device only when the rider carries it there in a Settings code. Ranking pages read it through Garage fallback, and a garage change refreshes what is already on screen rather than starting the list over, because the controls that change it sit on the results themselves. The garage is edited in an Overlay or on its own page; both edit the same thing.
_Avoid_: owned bikes, my bikes, inventory, collection

**Stored settings**:
The rider's Garage, profile and preferences as kept in their browser. A change is saved into what is stored at that moment, so two tabs don't undo each other, and an open tab reads them again when the rider returns to it. What the browser refuses to save lasts for the visit, and the site says so.
_Avoid_: stored rider

**Settings code**:
A rider's Garage, profile and preferences packed into one string (`zb1.…`) they copy on one device and paste on another, or carry as a settings link - the site's address with the code after `#import=`, which never reaches the server. It is the whole payload, not a key to something stored, so nothing is kept anywhere but the two browsers. Importing one always asks first, shows what is coming in, and replaces all three rather than merging them; it is checked by the same rules a stored setting is loaded by, so a code can carry nothing a stored setting couldn't. It holds the rider's weight, height and power, so it is meant for the rider's own devices, not for sharing a setup. Saved somewhere, it is also the rider's backup: pasting it back restores the settings as they were when it was copied, since a code never updates itself.
_Avoid_: export, backup file, sync, share code

**Upgrade stage**:
Where a frame stands on Zwift's five-step upgrade ladder. Stage 0 is the frame as bought, stage 5 is fully upgraded, and each stage is earned by riding it. A frame in the garage is ranked at the stage the rider set; a frame outside it at the stage the profile assumes for unowned frames, which is 5 unless changed and flatters a bike the rider might buy. Wheels have no stages. A frame nobody has bot-tested has no per-stage numbers, so its stage cannot be set.
_Avoid_: level, upgrade level, tier (a frame's price class, a different axis). The API query key `defaultUnownedLevel` and the MCP `upgradeLevel` argument keep the old word on purpose - they are a published contract, not drift.

**Upgrade scheme**:
The ladder a frame's Upgrade stages are earned and gained on: what the rider must do to earn each stage (distance, duration or elevation) crossed with the frame's price tier (entry, mid-range, high-end, or Halo, which upgrades exactly like high-end). Frames on the same scheme follow the same upgrade chart, though a bot-tested frame's own per-stage numbers can stray from it by a second or two. The scheme belongs to the ladder, not the frame: Zwift's Game dictionary gives each scheme one identity and points every frame at it, which is trustworthy once the frame has a real name and not before.
_Avoid_: upgrade level, upgrade category, upgrade path

**Supplement**:
A frame or wheel that is live in Zwift but that the catalog's upstream package has not caught up with, kept by hand until it has. An entry can add equipment the package lacks, or rename equipment the package still names the old way; either way it is matched to the package's record by Zwift's id, so a rider's Garage entry for a frame survives the rename. The same goes for a Host route the Game dictionary gives a segment and the package lacks: that entry names the segment and the route by the package's slugs, and only ever adds the host. And for the Strava segment id a segment is missing, found by hand: that entry names the segment by the package's slug, says how the id was chosen, and its fetched track is committed beside it so a Placement can be measured without a token; the track is trusted only if its length fits the record's, or the length the entry says the segment really measures where the game's label is known to be wrong. And for a Placement in a route's Lead-in that the package does not give: that entry names the route and the segment by the package's slugs, and says which track it was measured on. A route or segment, with its track, can be supplemented too: one the package lacks, or a correction to one it has, taken from the package's next version before it is released. A correction may rename the record, fix its lead-in or Strava segment, or add Host routes and Placements; it never takes one away. When the package ships the same thing, the package wins and the entry is deleted. The one exception is a permanent frame name override, which stays although the package ships the frame; `shared/data/frameSupplement.ts` says which and why.
_Avoid_: patch, override list, extra equipment

**Provisional id**:
The stand-in id a frame carries while Zwift has published no record for it at all. It sits above the range of real Zwift ids, so it can never collide with one, and it is replaced when the real id lands - which costs a rider who owned the frame its Garage entry.
_Avoid_: fake id, temporary id, placeholder id (a placeholder is an unlocalised name, a different gap)

**Game dictionary**:
Zwift's own published record of every frame, wheel, route and segment in the game, and the authority on their names and ids. The catalog's upstream package is generated from it and runs weeks to months behind it, so it is where a rename, a new frame or a real name for a placeholder shows up first. It is consulted to see what is coming, never ranked from: what the site ranks is the catalog. Zwift changes it without notice, including which upgrade scheme a frame sits on.
_Avoid_: Zwift API, Zwift catalog, game data

**Host route**:
A route a segment is ridden on, in one direction: a forward segment and its reverse are different segments, each with its own host routes. A host is known from the catalog or added from the Game dictionary, and adding one never takes a host away. A host is listed on the segment's page whether or not it has a Placement; without one it can only be named, not drawn or timed against.
_Avoid_: parent route, containing route, "on route"

**Placement**:
Where a segment starts and ends on one Host route, in km from the lap start, or from the ride start for a pass in the Lead-in. A route that passes a segment more than once has one placement per pass. A placement is measured, either by the catalog or by matching the segment's track to the route's, never estimated; a host that cannot be measured stays unplaced.
_Avoid_: position, offset, segment km

**Ranking**:
Every eligible setup for a Ride, ordered by the finish time the Applied rider gets on it, fastest first. It is one list, shown whole as a table from rank 1 down: the Recommendation above it is rank 1 shown as the page's answer, and rank 1's own row stays in the table so the fastest and the rest can be read together. The table says how small the gaps are: the Close count is said above it, and each gap is drawn on a scale that is never narrower than ten seconds and does not move when more rows are loaded. A row carries what belongs to a row - the comparison pick, its disclosure and its Wheel alternatives - so those exist once, on the row. A Directed search, a filter change or a Garage change produces a new ranking rather than narrowing this one, and a ranking of a single setup is a recommendation with one row beneath it.
_Avoid_: results list, alternatives list, the field, matches

**Timed field**:
All the setups considered for one Ride, in finish order. The hidden ones are in it too: the Ranking is a part of it, and so is the bike the filters hide.
_Avoid_: pool, window, candidates

**Close count**:
How many frames of the Ranking finish within two seconds of its fastest, the fastest included. It is said above the table, because a column of small gaps does not say how many there are. It counts frames, not rows on screen, so loading more rows never changes it. It is counted over the whole Ranking; where a request reaches its limit of simulations before every close frame is settled it is given as "at least". There is none for a Directed search, an Assigned bike or a single row.
_Avoid_: tie count, near-ties, cluster, field size

**Garage row**:
The rider's fastest setup from their Garage, shown in the Ranking table: the row it is already on is marked, and where it is on none of the rows on screen it has one of its own among them, placed by its time, with no rank and no controls. It is the Garage comparison's setup, on the table's own scale and measured from rank 1; the Garage panel explains the gap. There is none during a Directed search or under "My garage only", where the table does not hold every eligible setup to place it among.
_Avoid_: pinned row, Yours row, own bike row, comparison row

**Colourway**:
The same bike under another name and paint: two frames Zwift sells separately that the model cannot tell apart because they are one frame repainted (the two Canyon Aeroads that share a measurement; Concept Z1 and its golden one). A Ranking lists a bike once, so its Colourways share one row, led by the name the rider owns, otherwise the plainest, with the other names beside it. It is a decision about what is the same bike, not something physics decides: two frames whose estimated numbers happen to match are two bikes and keep two rows. A Directed search lifts it, so every name a rider types finds its own row. The same word covers a wheel sold in several paints, which the Ranking already counts once.
_Avoid_: twin (a Twin is a page's markdown), alias, duplicate, variant, cosmetic re-skin

**Recommendation**:
Rank 1 of the Ranking, shown as the page's answer: the setup, its estimated finish time, the evidence lines that say what the time rests on, with the Garage panel beside or under it, and the paths deeper into it (the Equipment drawer, the Garage, the note on a quicker setup the rules exclude, the Climb trade). It is not a judgement separate from the ranking; whatever the ranking puts first is the recommendation, so anything that reorders the ranking moves the recommendation with it. The controls that belong to a row - comparison, disclosure, Wheel alternatives - are on rank 1's row in the table, not repeated here.
_Avoid_: top combo, hero card, winner, best bike

**Climb time**:
How long one setup takes over one pass of a named climb on a Ride, cut from the same timing that gives its finish time rather than timed on its own. A climb ridden on every lap has one per lap, and a climb in the lead-in has one more.
_Avoid_: climb split (a split is the field breaking up), segment time, KOM time

**Climb trade**:
The note beside the Recommendation that names one setup slower over the whole Ride but quicker over a named climb's last pass, with both numbers, and hands the choice to the rider. It exists only under race drafting, where staying with the bunch is what the times assume and a climb is where a rider loses it. It never reorders the Ranking or changes a finish time. The setups it may name are the frames in the rider's Garage if it holds any, otherwise the ranked rows, and in either case rank 1's own frame on the lighter kind of wheels. It names one setup at most.
_Avoid_: climb check, climb bike, climbing alternative

**Wheel close call**:
The sentence in "Why this bike wins here" saying that rank 1's own wheels and the fastest wheels of the other kind - disc against regular - finish the Ride within a whisker of each other on rank 1's frame, with the gap and the difference in weight. On most road rides they do, which is the news: a disc is rarely the clear win riders expect. It states the fact; the numbers behind any advice about the climbs belong to the Climb trade.
_Avoid_: disc note, wheel tip, disc or regular

**Ranking results**:
Everything a page shows about its Applied Ranking: the Recommendation, the Garage panel, the evidence lines that say what its time rests on, the ranking with its Close count and Garage row, the answer the page's title asks for beneath it, and what all of that looks like while it is refreshing or when nothing matched. It is one thing, shown the same way wherever a ride is ranked, so what a rider learns on a route page is true on a segment or a race page. What a page states on its own is not part of it, even where it is drawn between two parts of it - its header, its selection control, its fact row, its course hero, and the decision of whether there is a ranking to show at all; nor is the analysis of rank 1 that a Ranking page shows beneath them.
_Avoid_: the results column, results section, results area, recommendation block

**Wheel alternatives**:
The wheelsets a frame could be ridden with on the Ride, ranked fastest first under the Applied Ranking's own request, so their times come out of the same pipeline, rider, laps, draft mode and rules as the row that asked. They always include the fastest disc and the fastest regular wheels the frame takes, so any wheel a Wheel close call names can be found on the row. A row's disclosure shows them; the Equipment drawer takes its upgrade curve from the fastest of them. They answer for one Ranking: once that Ranking is replaced they describe nothing on screen and are not shown.
_Avoid_: drill-down, wheel options, wheel list, frame combos

**Equipment drawer**:
The Overlay that shows everything known about one ranked setup: its numbers on the Ride, its physics, its bot-test and route upgrade curves, and its Garage controls. It reads the Applied Ranking on screen and follows its setup through refreshes; when the setup is on no loaded row it says whether the setup lost or was never allowed to start, and keeps the numbers from the last ranking it found the setup in.
_Avoid_: bike drawer, bike detail, slideover, modal

**Rider card**:
The Applied rider on every ranking page, above the course. A rider whose profile was stored when the page loaded gets it folded to one line under the Recommendation and the Garage panel, with "Change rider" opening the levers in place; anyone else gets the whole card beside the Recommendation (after the Garage panel on a phone), and it never folds under their hand. It says the weight, height, power, draft mode, lap count and frame category the times on screen were computed for, whether they are the defaults or the rider's own, and the levers that change them. A lever writes the stored profile once the rider is done with it, so the card, the profile Overlay and the profile page edit one rider; there is no unsaved state to explain. The draft lever is the exception on a Ride with a Race format: it starts from the format's draft, says so, and changes that page only. While a refresh is in flight the card says so and keeps showing the Applied values until the times change. A value a link supplied is marked as the link's, with the way back to the rider's own, or for a race's draft to the format's; a race's draft the rider changed is marked as changed, with the same way back.
_Avoid_: rider strip, adjust effort, slider box, settings panel

**Lever**:
A control on the Rider card or the Profile that changes what the times are computed for. It shows the new value while it is being moved and takes effect once the rider is done: when they let go, or when the arrow keys have been still for a moment. Most levers set one of the rider's own values, which is then stored. Two on the Rider card can instead be about the Ride, and are not: the lap count, and the draft on a Ride with a Race format. A value the rider never set is shown as not set: the team climb pace is the one, and until it is set it follows the rider's normal power. The filters on a Discovery page are not levers: they cut a list and say nothing about the rider.
_Avoid_: rider setting, effort control, slider (that is the widget)

**Fact row**:
The numbers a rider chooses a Ride by, as one plain line on the course section's heading: distance (with the lead-in or the lap count), elevation, laps on a race, climb ratio, or a segment's length and average grade. The Ride-only notes follow beneath it (a segment's timing scope and host routes, the TTT line); the surface shares are the legend under the Course hero. It renders from the Ride alone, so it is there with zero matches and during a refresh, and it carries no badges: classification is text, only status is coloured.
_Avoid_: ride briefing, stats row, header stats, badges

**Course hero**:
The Ride's elevation profile drawn large in the course section, under the answer, in the neutral ink, for the selected lap count with the lead-in once - the Ride as selected, like the Fact row, not the Applied one. Its Key sections are filled by gradient and labelled where they are, the Finish closes it at the right edge, its surfaces are on a strip beneath, and its sprints and other named climbs are named under that; a phone shows numbers in place of the labels, which the Key sections list repeats. On a segment page it draws the segment itself; on a race page the scoring passes are starred. A Ride with no measured profile has no hero, only the facts, the list and a line saying its terrain is approximated. The hero is Ride-only and never waits for a Ranking.
_Avoid_: elevation chart, profile chart, banner, header image

**Silhouette**:
The small, unlabeled drawing of a route or segment's profile that stands for it wherever it is listed: Discovery cards, related rides, race rows and share cards. Every silhouette of one Ride is the same shape, drawn from one geometry, with a floor on its vertical span so a flat route stays visibly flat rather than becoming noise. It is an outline, not the measured profile: every listing draws the same outline, a larger drawing of the same Ride (a share card, the homepage's example) draws it finer, and none of them carries anything a pointer could read off. The measured detail belongs to the Course hero.
_Avoid_: sparkline, thumbnail, mini chart, icon

**Palette**:
The one primary and one neutral scale the whole site is drawn in, shared by both Colour modes: every badge, button, chart and share card takes its colour from a semantic name that resolves into the palette, never from a colour of its own. A palette change is therefore a change to those two scales and to the brand assets that were painted from them, and it leaves no page looking different from the share card that announces it. It is not the light/dark switch; both modes are drawn in the same palette.
_Avoid_: theme, colour scheme, skin, colours (which mode or which scale?)

**Colour mode**:
Light or dark, the rider's choice of ground for the page. The dark mode is the one the site is designed on and the one a first visit gets, whatever the device prefers, until the rider switches; the light mode is the same Palette on a white ground, which is why it takes its own shades of the primary, the status colours and the muted text rather than colours of its own. Both modes are checked whenever a page or the palette changes.
_Avoid_: theme, dark theme, light theme, both themes
