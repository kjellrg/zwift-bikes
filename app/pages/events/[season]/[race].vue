<script setup lang="ts">
import type { EventSeasonWithRoutes } from '../../../../shared/types/events'
import type { Ride } from '../../../utils/recommendRequest'
import type { DraftChoice } from '../../../utils/sharedView'
import { courseFacts } from '#shared/utils/courseFacts'
import { raceRide, raceStatement } from '#shared/utils/rideStatement'
import { briefingMarkers } from '../../../utils/briefingMarkers'

/**
 * One race. Everything a route page can't know - the date, the lap count for
 * the rider's Category group, the equipment rules, where the points are -
 * is the race's Ride statement (`raceStatement`), and the ranking goes
 * through `useRankingPage`, the same module the route and segment pages hand
 * a Ride to, so they can't drift in behaviour. This page's script is its
 * selection, the draft the rider chose for this race and the wiring.
 */
const route = useRoute()
const seasonSlug = computed(() => route.params.season as string)
const raceSlug = computed(() => route.params.race as string)

const season = getSeasonBySlug(seasonSlug.value)
const found = season ? getRaceBySlug(seasonSlug.value, raceSlug.value) : undefined
if (!season || !found || !isRacePublishable(found)) {
  throw createError({ statusCode: 404, statusMessage: 'Race not found', fatal: true })
}
// A race with a page has a format: the equipment rules are derived from it.
const race = found

// A/B and C/D routinely race the same route over a different number of laps,
// which changes the distance, the climbing and therefore the ranking - so the
// group is the page's primary control, not a footnote. A Category group (see
// `CONTEXT.md`) is the race's, never the rider's: the laps come with it.
const categoryGroupIndex = ref(0)

/**
 * The draft the rider, or a link, chose for this race, in place of the one its format is
 * raced in. The page's own: never stored, and gone on the next page.
 */
const draftChoice = ref<DraftChoice>()

/**
 * The Ride: this group's course and lap count, plus the rules a race has and
 * a route page doesn't - see `raceRide` - and the rider's draft for it.
 *
 * `useRecommendRequest` makes the rider's stored settings race-legal from
 * them - a rider whose stored category is `tt` is ranked across all legal
 * categories where TT frames are outlawed (matching the "All categories" the
 * hidden-TT select shows them). The draft is the race's, not the rider's
 * stored one: a bunch, a TTT paceline, or solo where WTRL turns drafting off
 * (see `rideDraftMode`). Neither stored preference is touched.
 *
 * A group with no catalog route is no Ride at all, so nothing is requested
 * and nothing is ranked - the page still shows that group's published figures.
 */
const { showBriefing, linkPending, reveal } = useSetupComparison('race', () => `${seasonSlug.value}/${raceSlug.value}`)
const ride = computed<Ride | undefined>(() => {
  const raced = raceRide(season.slug, race, categoryGroupIndex.value)
  return raced && { ...raced, draftMode: draftChoice.value?.mode, ...(showBriefing.value ? { briefing: true } : {}) }
})
// The SELECTED group's course, which follows the selector the moment it
// moves and is absent for a group with no catalog route; the course the
// ranking on screen was computed over is the Applied Ranking's, looked up by
// the request under the same key once it has landed - see `useCourse`.
// Declared before the ranking page module, whose statement is built from it.
const { ready: courseReady, course: routeInfo } = useCourse(() => ride.value?.course)
// The selected group's Ride resolved against its course: the Course hero
// draws it and the Ride statement's Fact row and scoring rows read it.
const liveRide = useResolvedRide(() => ride.value, () => routeInfo.value)
const briefingFacts = computed(() => showBriefing.value && liveRide.value ? courseFacts(liveRide.value) : undefined)
const { show: showCourseTab } = useCourseAnalysisTab()
// Left out where the finish headline already is this window's figure.
const last300 = computed(() => {
  const finish = briefingFacts.value?.finish
  if (!finish || finish.headlineWindowM === 300) return undefined
  const found = finish.windows.find(window => window.lengthM === 300)
  return found?.gradePercent !== undefined ? found.text : undefined
})

/**
 * Whether this Race has been run is decided on the day the page is rendered
 * on and then on the rider's own clock - see `useToday`. A run race keeps its
 * page, so a link a rider shared still lands, but the page says so above its
 * title, in the words its markdown twin uses too (`runRaceNotice`), and
 * points to the season's next race and to the route.
 */
const today = useToday()

/**
 * The race's choices as tiles under the heading: its Stage's short and long
 * race, where it has both, or its Category groups, where there is more than
 * one. The drawings and worlds are the season endpoint's, the same rows the
 * season page draws, cut to these races so the payload carries two races at
 * most and not a calendar. The calendar module's own entries stand in while
 * that is pending or has failed, so the choice never depends on a fetch.
 */
const calendarStage = stageRaces(getRoundForRace(season, race)?.races ?? [], race)
const hasOtherRace = calendarStage.length > 1
const hasGroups = race.categories.length > 1
const stageData = useAsyncData(
  `race-stage-${seasonSlug.value}-${raceSlug.value}`,
  async () => {
    if (!hasOtherRace && !hasGroups) return null
    const { rounds } = await $fetch<EventSeasonWithRoutes>(`/api/events/${season.slug}`)
    const slugs = hasOtherRace ? calendarStage.map(entry => entry.slug) : [race.slug]
    return rounds.flatMap(round => round.races).filter(entry => slugs.includes(entry.slug))
  }
)
const stage = computed(() => stageTiles(stageData.data.value?.length ? stageRaces(stageData.data.value, stageData.data.value[0]!) : calendarStage, season.slug))
const groups = computed(() => groupTiles(stageData.data.value?.find(entry => entry.slug === race.slug) ?? race, season.slug))
const selectGroup = (key: string) => {
  categoryGroupIndex.value = groups.value.findIndex(tile => tile.key === key)
}

const siteConfig = useSiteConfig()
// Everything this page shows about its Ranking - see `useRankingPage` - and
// everything it says about its Ride on its own, in its Ride statement. The
// module reads the Applied Ranking's course and the Applied laps throughout,
// so on this page - the one whose Ride's own identity moves - nothing
// explains the times on screen with the group the selector has just moved
// to.
const rankingPage = useRankingPage({
  ride: () => ride.value,
  key: `recommend-race-${seasonSlug.value}-${raceSlug.value}`,
  // A race's description names no setup, so the statement takes no answer.
  statement: () => raceStatement({ season, race, groupIndex: categoryGroupIndex.value, resolvedRide: liveRide.value, today: today.value, siteUrl: siteConfig.url })
})
const { tttPlan, bikeSearch, bikeSearchDebounced } = rankingPage
// A race always has a statement: it is the race's own, with or without a course.
const statement = computed(() => rankingPage.statement.value!)

const briefingTitle = computed(() => [
  'Race briefing',
  ...(hasGroups ? [`Group ${statement.value.groupLabel}`] : []),
  statement.value.fixedLaps.label
].join(' · '))
// The results announcement, which a group with no catalog route renders
// above its own notice, where the body would have it.
const { resultsAnnouncement } = rankingPage.request
// Fired together: the recommendation doesn't depend on the lookup resolving first.
await Promise.all([courseReady, rankingPage.ready, stageData])

// `?group=1&bike=tarmac&category=tt&draft=ttt` - see `useSharedView`. The
// group is the one knob a race link carries beyond the Ride's identity: it
// changes the course and the lap count, and it is an index, so the first
// group is the value a clean link omits. Laps are deliberately NOT carried -
// they come with the group, from the organiser, and are never the rider's to
// pick here. The draft is this race's alone, so a clean link omits the
// format's own and `?draft=solo` is written on a bunch race. A race with an Assigned bike carries no `bike` or `category`
// either: they could not change its ranking.
useSharedView(
  { bikeSearch, bikeSearchDebounced },
  { key: 'group', value: categoryGroupIndex, min: 0, max: () => race.categories.length - 1 },
  { filtersLocked: Boolean(race.assignedBike), formatDraft: { format: () => race.format, choice: draftChoice } }
)

// Runtime site flags: with the events section hidden, this page swaps its
// content for the unavailable notice post-mount - the prerendered HTML
// always carries the content (server/middleware/site-flags-gate.ts gates
// the section's data endpoints meanwhile).
const { eventsVisible, eventsNotice, load: loadSiteFlags } = useSiteFlags()
onMounted(() => loadSiteFlags())

useSeoMeta({
  title: () => statement.value.title,
  description: () => statement.value.description,
  ogTitle: () => statement.value.ogTitle,
  ogDescription: () => statement.value.ogDescription
})

if (statement.value.hasRun) {
  // Decided on the server's day, so the rule is in the served HTML and the
  // X-Robots-Tag header, which is where a crawler reads it: the module owns
  // the one robots tag and does not change it after load. A race
  // run on the server's day is off the prerender list (`getIndexedRaces`), so
  // its page is rendered by the server on the real day. A race run since the
  // last build is still served prerendered and indexable until the next one,
  // and its notice appears after load from the rider's clock meanwhile. Its
  // links are still followed: they are where a rider should go next.
  useRobotsRule('noindex, follow')
}

// Issue #59: a generated card replaces the old hotlinked world minimap.
// Snapshotted once at setup - the build-time prerender pass (zeroRuntime
// never re-renders) - so the combo is the DEFAULT rider profile's, matching
// what the prerendered page shows: the first Category group's rank 1, and
// its course as its Silhouette, for its lap count with the lead-in once. See
// `RankingPageShareCard`. A run race has no card of its own (its page is not
// prerendered, so the image would never be built) and shares the site's
// (`app.vue`); its title and description are still the race's.
const shareCard = statement.value.shareCard
if (shareCard) {
  const { frameName, wheelName, silhouette } = rankingPage.shareCard.value
  defineOgImage('EventCard', {
    ...shareCard.props,
    frameName: shareCard.namesSetup ? frameName : undefined,
    wheelName: shareCard.namesSetup ? wheelName : undefined,
    profile: silhouette
  }, { alt: shareCard.alt })
}
</script>

<template>
  <EventsUnavailableNotice
    v-if="!eventsVisible"
    :notice="eventsNotice"
  />
  <UContainer
    v-else
    class="pb-8"
  >
    <!-- Above the title, so a rider who followed an old link reads it before
         anything else. Served in the HTML when the race was run before the
         page was rendered, and drawn after load when it has been run since. -->
    <section
      v-if="statement.runNotice"
      aria-label="This race has been run"
      class="mt-5 sm:mt-8"
    >
      <SiteNotice :title="statement.runNotice.title">
        <p>
          {{ statement.runNotice.ranOn }}
        </p>
        <p>
          {{ statement.runNotice.next.lead }}
          <NuxtLink
            :to="statement.runNotice.next.to"
            class="font-medium text-highlighted underline decoration-rule-strong"
          >{{ statement.runNotice.next.label }}</NuxtLink>
        </p>
        <p v-if="statement.runNotice.route">
          {{ statement.runNotice.route.lead }}
          <NuxtLink
            :to="statement.runNotice.route.to"
            class="font-medium text-highlighted underline decoration-rule-strong"
          >{{ statement.runNotice.route.label }}</NuxtLink>
        </p>
      </SiteNotice>
    </section>
    <RideHeading
      :crumbs="statement.heading.crumbs"
      :name="statement.heading.name"
    >
      <!-- The Category group is the race's one selection, in the header so
           choosing a group redraws the Fact row and the course before the
           answer is read. Laps are not offered: they come with the group. -->
      <div
        v-if="hasGroups"
        role="group"
        aria-labelledby="race-group-label"
        class="mt-6 max-w-3xl"
      >
        <p
          id="race-group-label"
          class="mb-2 text-sm text-muted"
        >
          Your race group
        </p>
        <RaceTiles
          :tiles="groups"
          :current="groups[categoryGroupIndex]?.key"
          current-label="Selected"
          selectable
          @select="selectGroup"
        />
      </div>
      <nav
        v-if="hasOtherRace"
        :aria-label="`${stageName(race)} races`"
        class="mt-6 max-w-3xl"
      >
        <RaceTiles
          :tiles="stage"
          :current="race.slug"
        />
      </nav>
    </RideHeading>

    <RideFactRow
      :facts="statement.facts"
      :surface="statement.surface"
    >
      <li v-if="statement.coverageNote">
        {{ statement.coverageNote }}
      </li>
      <li>{{ statement.rules.alert }}</li>
      <li v-if="statement.assignedBikeLine">
        {{ statement.assignedBikeLine }}
      </li>
      <li v-if="statement.rules.soloNote">
        {{ statement.rules.soloNote }}
      </li>
      <li v-if="statement.officialFiguresNote">
        {{ statement.officialFiguresNote }}
      </li>
      <TttFactLine
        v-if="tttPlan"
        :plan="tttPlan"
      />
    </RideFactRow>

    <CourseHero
      v-if="liveRide"
      :ride="liveRide"
      :name="statement.routeName"
      :scoring-slugs="statement.scoring.starredSlugs"
      :markers="briefingMarkers(briefingFacts)"
    />

    <section
      v-if="briefingFacts"
      aria-label="Finish and scoring summary"
      class="mt-2 flex flex-wrap items-center gap-x-4 text-sm text-toned"
    >
      <p>
        <span class="font-medium text-highlighted">Finish:</span> {{ briefingFacts.finish.headline }}
      </p>
      <p v-if="last300">
        {{ last300 }}
      </p>
      <template v-if="statement.scoring.shown">
        <p class="w-full">
          <span class="font-medium text-highlighted">Scoring:</span> {{ statement.scoring.locations }}
        </p>
        <button
          type="button"
          class="min-h-11 cursor-pointer underline decoration-rule-strong hover:text-highlighted"
          @click="showCourseTab('scoring')"
        >
          Full scoring details
        </button>
      </template>
    </section>

    <template v-if="!ride">
      <RecommendDataNotice class="mt-6" />
      <p
        class="sr-only"
        role="status"
        aria-live="polite"
      >
        {{ resultsAnnouncement }}
      </p>
      <SiteNotice
        class="mt-8"
        :title="`${statement.routeName} isn't in the public route catalog`"
      >
        <p>
          {{ season.organizer }} runs {{ statement.groupLabel }} on an event-exclusive route we have no data for, so there is no distance, elevation or surface to simulate against – and a ranking computed from a guess would be worse than none. The published figures above are {{ season.organizer }}'s own.<template v-if="hasGroups">
            Pick another race group above to see recommendations for the routes we do have.
          </template>
        </p>
      </SiteNotice>
      <!-- Everything the organiser published that needs no catalog route. -->
      <section
        v-if="statement.scoring.shown"
        class="mt-10"
        aria-labelledby="race-scoring-heading"
      >
        <h2
          id="race-scoring-heading"
          class="mb-3 text-2xl font-semibold font-heading text-highlighted"
        >
          Where the points are
        </h2>
        <RaceScoringSegments
          :rows="statement.scoring.rows"
          :order-note="statement.scoring.orderNote"
          :tbd="statement.scoring.tbd"
          :organizer="season.organizer"
          :group-label="statement.groupLabel"
          :rules="statement.rules"
        />
      </section>
    </template>

    <template v-else>
      <RankingPageBody :page="rankingPage">
        <template
          v-if="briefingFacts || linkPending"
          #briefing
        >
          <BriefingCard
            v-if="briefingFacts && ride"
            :title="briefingTitle"
            :ride="ride"
            :facts="briefingFacts"
            :request="rankingPage.request"
            :scoring="statement.scoring.shown"
          />
          <SharedComparisonPrompt
            v-else
            @show="reveal"
          />
        </template>

        <template #rider="card">
          <RiderCard
            v-model:draft-choice="draftChoice"
            :rider="card.rider"
            :refreshing="card.refreshing"
            :has-long-climb="card.hasLongClimb"
            :draft-locked="card.draftLocked"
            :race-format="card.raceFormat"
            :tt-barred="card.ttBarred"
            :assigned-bike="card.assignedBike"
            :fixed-laps="statement.fixedLaps"
            :applied-laps="card.appliedLaps"
          />
        </template>

        <template #report-link="{ reportLine }">
          <ReportDataLink
            :item="statement.reportItem"
            :ride="reportLine"
          />
        </template>

        <!-- Only when there is something to score: a scratch race scores
             nothing along the way, and the tab exists exactly when this does. -->
        <template
          v-if="statement.scoring.shown"
          #scoring
        >
          <RaceScoringSegments
            :rows="statement.scoring.rows"
            :order-note="statement.scoring.orderNote"
            :tbd="statement.scoring.tbd"
            :organizer="season.organizer"
            :group-label="statement.groupLabel"
            :rules="statement.rules"
          />
        </template>
      </RankingPageBody>

      <p
        v-if="routeInfo"
        class="mt-8 text-sm text-muted"
      >
        Racing a different number of laps, or riding this route outside the event?
        <NuxtLink
          :to="`/routes/${routeInfo.slug}`"
          class="text-toned underline decoration-rule-strong hover:text-highlighted"
        >Fastest bike for {{ routeInfo.name }}</NuxtLink>.
        <!-- The route page knows nothing of this race, so it ranks the TT
             frames this race bars. Better said than silently contradicted. -->
        <template v-if="statement.rules.ttFramesBarred">
          It ranks every bike in the game, TT frames included – this race's rule is the race's, not the route's.
        </template>
      </p>
    </template>

    <!-- The organiser's own context - the PowerUps, how the race plays
         out, where its rules live - after the answer rather than in the
         Fact row, which shares a phone's first screen with the time. -->
    <section
      v-if="race.note || statement.powerupsLine || statement.coursesDiffer || race.sourceUrl || season.organizerUrl"
      class="mt-16"
      aria-labelledby="race-note-heading"
    >
      <h2
        id="race-note-heading"
        class="text-2xl font-semibold font-heading text-highlighted"
      >
        {{ race.note ? 'How this race tends to play out' : 'About this race' }}
      </h2>
      <p
        v-if="race.note"
        class="mt-3 max-w-[72ch] text-toned"
      >
        {{ race.note }}
      </p>
      <!-- Curated fact only: absent powerup data renders no line at all. -->
      <p
        v-if="statement.powerupsLine"
        class="mt-3 text-toned"
      >
        {{ statement.powerupsLine }}
      </p>
      <!-- Each Category group's course, readable at a glance without moving the selector. -->
      <div
        v-if="statement.coursesDiffer"
        class="mt-4 overflow-x-auto"
      >
        <table class="w-full border-collapse text-sm">
          <caption class="sr-only">
            {{ statement.groupsCaption }}
          </caption>
          <thead>
            <tr class="border-b border-accented text-left text-xs text-muted">
              <th
                scope="col"
                class="px-2 py-2 font-medium"
              >
                Group
              </th>
              <th
                scope="col"
                class="px-2 py-2 font-medium"
              >
                Course
              </th>
              <th
                scope="col"
                class="px-2 py-2 text-right font-medium"
              >
                Laps
              </th>
              <th
                scope="col"
                class="px-2 py-2 text-right font-medium"
              >
                Distance
              </th>
              <th
                scope="col"
                class="px-2 py-2 text-right font-medium"
              >
                Elevation
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="group in statement.groups"
              :key="group.label"
              class="border-b border-default"
            >
              <td class="px-2 py-2 whitespace-nowrap font-medium text-highlighted">
                {{ group.label }}
              </td>
              <td class="px-2 py-2">
                {{ group.routeName }}
              </td>
              <td class="px-2 py-2 text-right">
                {{ group.laps }}
              </td>
              <td class="px-2 py-2 text-right whitespace-nowrap">
                {{ group.distance }}
              </td>
              <td class="px-2 py-2 text-right whitespace-nowrap">
                {{ group.elevation }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-if="isFromZwiftInsider(race)"
        class="mt-3 text-sm text-muted"
      >
        Race details from
        <a
          :href="race.sourceUrl"
          target="_blank"
          rel="noopener"
          class="text-toned underline decoration-rule-strong hover:text-highlighted"
        >ZwiftInsider</a>. Signup, full rules and results live with
        <a
          v-if="season.organizerUrl"
          :href="season.organizerUrl"
          target="_blank"
          rel="noopener"
          class="text-toned underline decoration-rule-strong hover:text-highlighted"
        >{{ season.organizer }}</a><template v-else>
          {{ season.organizer }}
        </template>; we rank the bikes.
      </p>
      <p
        v-else-if="race.sourceUrl || season.organizerUrl"
        class="mt-3 text-sm text-muted"
      >
        <a
          :href="race.sourceUrl ?? season.organizerUrl"
          target="_blank"
          rel="noopener"
          class="text-toned underline decoration-rule-strong hover:text-highlighted"
        >Official event info</a> – signup, full rules and results live with {{ season.organizer }}; we rank the bikes.
      </p>
    </section>

    <EventsDisclaimer
      class="mt-10"
      :organizer="season.organizer"
      :organizer-url="season.organizerUrl"
    />
  </UContainer>
</template>
