<script setup lang="ts">
import type { BikeCategory } from '../../shared/types/catalog'
import type { RaceFormat } from '../../shared/utils/events'
import type { DraftMode } from '../../shared/utils/physics/draft'
import { BIKE_CATEGORY_FILTERS } from '#shared/types/catalog'
import { clampTttClimbWkg, TTT_MAX_CLIMB_WKG, TTT_MAX_RIDERS, TTT_MIN_CLIMB_WKG, TTT_MIN_RIDERS } from '#shared/utils/physics/draft'
import { POWER_W_RANGE, SPRINT_POWER_W_RANGE } from '#shared/utils/riderBounds'
import type { AppliedRiderInputs, AssignedBike } from '../utils/recommendRequest'
import { SETTINGS_REFUSED_MESSAGE } from '../utils/storedSettings'
import { draftChoiceFor, pageDraftMode, type DraftChoice } from '../utils/sharedView'

/**
 * The Rider card (see `CONTEXT.md`): the Applied rider on every ranking page,
 * and every lever that moves a time. Beside the Recommendation, or folded to
 * one line under it for a rider whose profile was stored (see `useRiderFold`).
 *
 * Two readings of one rider, on purpose. The summary line at the top (the
 * `Rider` group) is the APPLIED rider - what the times on screen were
 * computed for - and it lags a moved lever until the response lands, under
 * the card's own "updating" line, so a time is never explained by inputs it
 * was not computed from. The levers below are live: each writes the stored
 * profile through `useRiderProfile`'s setters once the rider is done with it
 * (see `SettledSlider`), never per step, so this card, the
 * profile Overlay and the profile page edit one rider and there is nothing
 * to save separately. `useRecommendRequest` refetches from its one watcher
 * on the serialised query, so the card needs no wiring to the page.
 *
 * What the page knows and the rider does not is a prop: whether this ride
 * is ridden at sprint power, whether its format fixes the draft or bars TT
 * frames (and why), and whether its lap count is the rider's to pick or the
 * Ride's. A fixed value is shown as fixed, with the reason, rather than as a
 * control that would change nothing.
 *
 * The draft is the one lever that does not always write the profile. On a ride
 * told a Race format it starts from the format's draft and edits the page's
 * own choice (`v-model:draft-choice`), so the stored draft mode is neither
 * shown nor changed there.
 *
 * The pending-slider values are seeded in `onMounted`, after the composables'
 * own hooks have read storage: a stored profile with a different power but no
 * committed team climb pace seeds the climb slider from the stored power, not
 * the default.
 */
const props = withDefaults(defineProps<{
  /** Whether the card starts as one line, its levers behind "Change rider" - see `useRiderFold`. */
  folded?: boolean
  /** The rider the results on screen were ranked for - `useRecommendRequest().appliedInputs`. */
  rider: AppliedRiderInputs
  /** Whether the times on screen are being recomputed. */
  refreshing: boolean
  /** Whether the ride has a climb long enough for the team climb pace to matter - see `detectLongClimbBlocks`. */
  hasLongClimb?: boolean
  /** Whether the power lever edits the rider's separate sprint power, as on a sprint segment. */
  sprintPower?: boolean
  /** Why the ride is ridden with no draft, when its format says so; the draft is then fixed at solo. */
  draftLocked?: string
  /** The Race format the ride is told; absent on a ride told none, whose draft is the rider's stored mode. */
  raceFormat?: RaceFormat
  /** Why TT frames are barred on this ride, when they are; the category lever then offers everything else. */
  ttBarred?: string
  /** The frame the organiser assigns, when it does; it then replaces the category lever outright. */
  assignedBike?: AssignedBike
  /** The lap counts the rider may pick, on a route; `v-model:laps` holds the pick. */
  lapOptions?: { label: string, value: number }[]
  /** The lap count the Ride fixes and why - a race group's laps, a segment timed once. */
  fixedLaps?: { label: string, reason: string }
  /** The route's lead-in in km, on a route page: the switch to leave it out is offered only when there is one. */
  leadInKm?: number
  /** The lap count the times on screen were computed for - `appliedRide.laps`; absent on a segment, ridden once. */
  appliedLaps?: number
}>(), { hasLongClimb: true, sprintPower: false })

const open = ref(false)
/** The one line: the levers are hidden, never unmounted, so a pending slider keeps its value. */
const closed = computed(() => props.folded && !open.value)
const leversId = useId()

const laps = defineModel<number>('laps')
/** What replaces the format's draft on this page, and who chose it; undefined while they ride the format's own. */
const draftChoice = defineModel<DraftChoice | undefined>('draftChoice')
/** Whether the Ride starts with the route's lead-in; the rider leaves it out, never the other way round by default. */
const includeLeadIn = defineModel<boolean>('includeLeadIn', { default: true })
// Some lead-ins are a few metres to the line, which one decimal of a km would call 0.0.
const leadInLabel = computed(() => {
  const km = props.leadInKm ?? 0
  return `Include ${km < 0.1 ? `${Math.max(1, Math.round(km * 1000))} m` : `${km.toFixed(1)} km`} lead-in`
})

const {
  weightKg, heightCm, powerW, sprintPowerW, draftMode, draftModeFromLink, tttRiders, tttClimbWkg, hasStoredProfile,
  setWeightKg, setPowerW, setSprintPowerW, setHeightCm, setDraftMode, restoreDraftMode, setTttRiders, setTttClimbWkg
} = useRiderProfile()
const { bikeCategory, categoryFromLink, setBikeCategory, restoreBikeCategory } = usePreferences()
const { openProfile } = useOverlays()
const settingsRefused = useSettingsRefused()

const activePowerW = computed(() => props.sprintPower ? sprintPowerW.value : powerW.value)
const powerRange = computed(() => props.sprintPower ? SPRINT_POWER_W_RANGE : POWER_W_RANGE)

const pendingWeightKg = ref(weightKg.value)
const pendingHeightCm = ref(heightCm.value)
const pendingPowerW = ref(activePowerW.value)
// Seeded from the rider's normal power (in W/kg, and always `powerW` - a
// sprint page's wattage is the wrong quantity for a sustained climb), then
// left alone: moving the power lever never drags the team's climb pace with
// it. Until it is committed the profile keeps it `undefined` and the query
// omits it, which is what makes "not set" mean "ride the climbs at your
// normal power". Clamped into the slider's range so a strong rider's thumb
// does not jump on first touch.
const seedClimbWkg = () => tttClimbWkg.value ?? clampTttClimbWkg(powerW.value / weightKg.value) ?? TTT_MIN_CLIMB_WKG
const pendingClimbWkg = ref(seedClimbWkg())
const pendingRiders = ref(tttRiders.value)

onMounted(() => {
  pendingWeightKg.value = weightKg.value
  pendingHeightCm.value = heightCm.value
  pendingPowerW.value = activePowerW.value
  pendingRiders.value = tttRiders.value
  pendingClimbWkg.value = seedClimbWkg()
})

// Power is stored in watts, so committing weight leaves the wattage where it
// is - only the derived W/kg readout moves.
const commitWeight = () => setWeightKg(pendingWeightKg.value)
const commitHeight = () => setHeightCm(pendingHeightCm.value)
const commitPower = () => props.sprintPower ? setSprintPowerW(pendingPowerW.value) : setPowerW(pendingPowerW.value)
const commitClimbWkg = () => setTttClimbWkg(pendingClimbWkg.value)
const commitRiders = () => setTttRiders(pendingRiders.value)
watch(weightKg, value => pendingWeightKg.value = value)
watch(heightCm, value => pendingHeightCm.value = value)
watch(activePowerW, value => pendingPowerW.value = value)
watch(tttRiders, value => pendingRiders.value = value)
watch(tttClimbWkg, (value) => {
  if (value !== undefined) pendingClimbWkg.value = value
})

// What the draft lever shows: the draft the ranking is asked for, by the
// request's own rule.
const liveDraftMode = computed(() => pageDraftMode(draftMode.value, props.raceFormat, draftChoice.value))
function commitDraftMode(value: DraftMode) {
  if (!props.raceFormat) setDraftMode(value)
  else draftChoice.value = draftChoiceFor(props.raceFormat, value, false)
}
/** The pill beside a draft that is not the race format's, or not the rider's saved one, and the way back; one per place the card names the draft. */
const draftMarker = computed(() => {
  if (props.draftLocked) return undefined
  if (props.raceFormat) {
    return draftChoice.value
      ? { label: draftChoice.value.fromLink ? undefined : 'changed', restoreLabel: 'Restore the race format\'s draft', restore: () => { draftChoice.value = undefined } }
      : undefined
  }
  return draftModeFromLink.value
    ? { label: undefined, restoreLabel: 'Restore my saved draft mode', restore: restoreDraftMode }
    : undefined
})

// The category lever lists every value the ride can honour: a ride that bars
// TT frames drops the option rather than offering a category the ranking
// would refuse, and a stored `tt` reads as "All categories" here without
// being written back - the same substitution `rideCategory` makes on the
// request side.
const categoryOptions = computed(() => BIKE_CATEGORY_FILTERS
  .filter(value => !(props.ttBarred && value === 'tt'))
  .map(value => ({ label: value === 'all' ? 'All categories' : BIKE_CATEGORY_LABELS[value], value })))
const displayCategory = computed(() => props.ttBarred && bikeCategory.value === 'tt' ? 'all' : bikeCategory.value)

const appliedLine = computed(() => {
  const rider = props.rider
  return {
    body: `${rider.weightKg} kg · ${rider.heightCm} cm`,
    power: `${rider.powerW} W`,
    wkg: `${(rider.powerW / rider.weightKg).toFixed(2)} W/kg${props.sprintPower ? ', sprint' : ''}`,
    draft: DRAFT_MODE_LABELS[rider.draftMode],
    laps: props.appliedLaps === undefined ? 'once' : `${props.appliedLaps} lap${props.appliedLaps === 1 ? '' : 's'}`,
    category: props.assignedBike?.name ?? (rider.category === 'all' ? 'All categories' : BIKE_CATEGORY_LABELS[rider.category])
  }
})

const ids = { weight: useId(), height: useId(), power: useId(), draft: useId(), laps: useId(), category: useId() }
</script>

<template>
  <aside
    aria-labelledby="rider-card-heading"
    class="min-w-0 self-start rounded-xl border border-default bg-elevated shadow-card"
    :class="closed ? 'px-4 py-3' : 'p-5'"
  >
    <!-- The header block: the heading, the Applied rider - what the times
         on screen were computed for - and, until a profile is saved, the
         note that every time is the default rider's. Folded, it is the whole
         card. -->
    <div :class="closed ? 'flex flex-wrap items-center gap-x-4 gap-y-2' : 'border-b border-default pb-4'">
      <div
        class="flex items-baseline justify-between gap-3"
        :class="{ 'w-full': !closed }"
      >
        <h2
          id="rider-card-heading"
          class="text-sm font-semibold text-muted"
        >
          {{ closed ? 'Timed for' : 'Timed for this rider' }}
        </h2>
        <!-- A real href for deep links and modifier-clicks; a plain click
             opens the profile Overlay over the page - see `useOverlays`. -->
        <a
          v-if="!closed"
          href="/profile"
          aria-haspopup="dialog"
          class="text-sm text-primary hover:underline"
          @click="openProfile"
        >{{ hasStoredProfile ? 'Edit profile' : 'Set your profile' }}</a>
      </div>
      <p
        role="group"
        aria-label="Rider"
        class="flex min-w-0 flex-wrap items-center gap-x-1.5 text-md text-highlighted"
        :class="{ 'mt-2': !closed }"
      >
        <span>{{ appliedLine.body }}</span><span aria-hidden="true">·</span>
        <span>{{ appliedLine.power }} <span class="text-sm text-muted">({{ appliedLine.wkg }})</span></span><span aria-hidden="true">·</span>
        <span class="inline-flex items-center gap-1">{{ appliedLine.draft }}<FromLinkMarker
          v-if="draftMarker"
          :label="draftMarker.label"
          :restore-label="draftMarker.restoreLabel"
          @restore="draftMarker.restore"
        /></span><span aria-hidden="true">·</span>
        <span>{{ appliedLine.laps }}</span><span aria-hidden="true">·</span>
        <span>{{ appliedLine.category }}</span>
      </p>
      <p
        v-if="folded"
        class="text-xs text-muted"
        :class="{ 'w-full': !closed }"
        role="status"
      >
        <template v-if="closed && refreshing">
          <UIcon
            name="i-lucide-loader-circle"
            class="mr-1 size-3.5 animate-spin align-text-bottom"
          />Updating the times…
        </template>
      </p>
      <UButton
        v-if="folded"
        color="neutral"
        variant="ghost"
        icon="i-lucide-sliders-horizontal"
        class="text-primary"
        :class="closed ? 'ms-auto' : 'mt-2 -ml-2.5'"
        :aria-expanded="open"
        :aria-controls="leversId"
        @click="open = !open"
      >
        {{ open ? 'Hide rider settings' : 'Change rider' }}
      </UButton>
      <!-- Until a profile is saved every time on the page is the default
           rider's - said in the one status colour for it, or a first visit
           reads as a prediction about the visitor. -->
      <p
        v-if="!hasStoredProfile"
        class="mt-1.5 text-sm text-warning"
      >
        Default rider. Set yours and every time on the site updates.
      </p>
      <!-- Folded, the line that says where the rider is stored is hidden with
           the levers, and a bike added from a row below can still be refused.
           Empty, it takes no room, and stays a region that can announce. -->
      <p
        v-if="closed"
        :class="settingsRefused ? 'w-full text-xs text-warning' : 'sr-only'"
        role="status"
      >
        {{ settingsRefused ? SETTINGS_REFUSED_MESSAGE : '' }}
      </p>
    </div>

    <div
      v-show="!closed"
      :id="leversId"
    >
      <div
        class="mt-4 grid grid-cols-2 gap-x-5 gap-y-4"
        :class="{ 'lg:grid-cols-3': folded }"
      >
        <div>
          <div class="flex items-baseline justify-between gap-x-2">
            <label
              :for="ids.weight"
              class="text-xs text-muted"
            >Weight</label>
            <p class="text-md font-semibold font-heading text-highlighted">
              {{ pendingWeightKg }} <span class="text-sm font-normal text-muted">kg</span>
            </p>
          </div>
          <SettledSlider
            :id="ids.weight"
            :model-value="pendingWeightKg"
            :min="40"
            :max="130"
            :step="1"
            size="sm"
            class="mt-2"
            aria-label="Rider weight in kilograms"
            @update:model-value="(value: number | number[] | undefined) => { pendingWeightKg = sliderValue(value, pendingWeightKg) }"
            @commit="commitWeight"
          />
        </div>
        <div>
          <div class="flex items-baseline justify-between gap-x-2">
            <label
              :for="ids.power"
              class="text-xs text-muted"
            >{{ sprintPower ? 'Sprint power' : 'Sustained power' }}</label>
            <p class="text-md font-semibold font-heading text-highlighted">
              {{ pendingPowerW }} <span class="text-sm font-normal text-muted">W</span>
            </p>
          </div>
          <SettledSlider
            :id="ids.power"
            :model-value="pendingPowerW"
            :min="powerRange.min"
            :max="powerRange.max"
            :step="powerRange.step"
            size="sm"
            class="mt-2"
            aria-label="Rider power in watts"
            @update:model-value="(value: number | number[] | undefined) => { pendingPowerW = sliderValue(value, pendingPowerW) }"
            @commit="commitPower"
          />
        </div>
        <div>
          <div class="flex items-baseline justify-between gap-x-2">
            <label
              :for="ids.height"
              class="text-xs text-muted"
            >Height</label>
            <p class="text-md font-semibold font-heading text-highlighted">
              {{ pendingHeightCm }} <span class="text-sm font-normal text-muted">cm</span>
            </p>
          </div>
          <SettledSlider
            :id="ids.height"
            :model-value="pendingHeightCm"
            :min="100"
            :max="220"
            :step="1"
            size="sm"
            class="mt-2"
            aria-label="Rider height"
            @update:model-value="(value: number | number[] | undefined) => { pendingHeightCm = sliderValue(value, pendingHeightCm) }"
            @commit="commitHeight"
          />
        </div>
        <div>
          <div class="flex items-center gap-1.5">
            <label
              :for="ids.draft"
              class="text-xs text-muted"
            >Draft</label>
            <FromLinkMarker
              v-if="draftMarker"
              :label="draftMarker.label"
              :restore-label="draftMarker.restoreLabel"
              @restore="draftMarker.restore"
            />
          </div>
          <p
            v-if="draftLocked"
            class="mt-1 text-md text-highlighted"
          >
            Solo <span class="block text-xs text-muted">{{ draftLocked }}</span>
          </p>
          <USelectMenu
            v-else
            :id="ids.draft"
            :model-value="liveDraftMode"
            value-key="value"
            :items="DRAFT_MODE_OPTIONS"
            :search-input="false"
            class="mt-1 w-full"
            aria-label="Draft mode"
            @update:model-value="(value: string) => commitDraftMode(value === 'ttt' || value === 'race' ? value : 'solo')"
          />
          <p
            v-if="raceFormat && !draftLocked"
            class="mt-1 text-xs text-muted"
          >
            {{ draftChoice ? 'For this page only' : 'Set by the race format' }}
          </p>
        </div>
        <!-- Laps and Frames take the card's whole width on a phone: half of
             it is narrower than "Standard (Road)" and the select's chevron. -->
        <div class="max-sm:col-span-2">
          <label
            :for="ids.laps"
            class="block text-xs text-muted"
          >Laps</label>
          <USelectMenu
            v-if="!fixedLaps && lapOptions && lapOptions.length > 1"
            :id="ids.laps"
            v-model="laps"
            value-key="value"
            :items="lapOptions"
            :search-input="false"
            class="mt-1 w-full"
            aria-label="Laps"
          />
          <!-- A lap count that is not the rider's to pick is the same field,
               the same height and shape, disabled, with the reason as its hint. -->
          <template v-else>
            <UInput
              :id="ids.laps"
              :model-value="fixedLaps?.label ?? '1 lap'"
              disabled
              readonly
              class="mt-1 w-full"
              aria-label="Laps"
            />
            <p class="mt-1 text-xs text-muted">
              {{ fixedLaps?.reason ?? 'This route is ridden once' }}
            </p>
          </template>
          <USwitch
            v-if="leadInKm && leadInKm > 0"
            v-model="includeLeadIn"
            size="xs"
            :label="leadInLabel"
            :ui="{ label: 'text-muted' }"
            class="mt-2"
          />
        </div>
        <div
          v-if="assignedBike"
          class="max-sm:col-span-2"
        >
          <p class="text-xs text-muted">
            Frames
          </p>
          <p class="mt-1 text-sm font-medium text-highlighted">
            {{ assignedBike.name }}
          </p>
          <p class="mt-1 text-xs text-muted">
            Assigned by the organiser
          </p>
        </div>
        <div
          v-else
          class="max-sm:col-span-2"
        >
          <div class="flex items-center gap-1.5">
            <label
              :for="ids.category"
              class="text-xs text-muted"
            >Frames</label>
            <FromLinkMarker
              v-if="categoryFromLink"
              restore-label="Restore my saved category"
              @restore="restoreBikeCategory"
            />
          </div>
          <USelect
            :id="ids.category"
            :model-value="displayCategory"
            :items="categoryOptions"
            value-key="value"
            class="mt-1 w-full"
            aria-label="Bike category"
            @update:model-value="(value: BikeCategory | 'all') => setBikeCategory(value)"
          />
          <p
            v-if="ttBarred"
            class="mt-1 text-xs text-muted"
          >
            {{ ttBarred }}
          </p>
        </div>
      </div>

      <!-- The paceline's own levers, only under TTT drafting; race drafting
           has none by design (one field-calibrated constant), so it gets the
           two things a rider has to know instead. -->
      <div
        v-if="liveDraftMode === 'ttt'"
        class="mt-4 grid grid-cols-2 gap-x-5 gap-y-4 border-t border-default pt-4"
      >
        <div>
          <p class="text-xs text-muted">
            Riders in the paceline
          </p>
          <p class="text-xl font-semibold font-heading text-highlighted">
            {{ pendingRiders }}
          </p>
          <SettledSlider
            :model-value="pendingRiders"
            :min="TTT_MIN_RIDERS"
            :max="TTT_MAX_RIDERS"
            :step="1"
            size="sm"
            class="mt-2"
            aria-label="Number of riders in the paceline"
            @update:model-value="(value: number | number[] | undefined) => { pendingRiders = sliderValue(value, pendingRiders) }"
            @commit="commitRiders"
          />
        </div>
        <div v-if="hasLongClimb">
          <p class="text-xs text-muted">
            Team pace on long climbs
          </p>
          <p class="text-xl font-semibold font-heading text-highlighted">
            {{ pendingClimbWkg.toFixed(1) }} <span class="text-sm font-normal text-muted">W/kg · {{ Math.round(pendingClimbWkg * pendingWeightKg) }} W</span>
          </p>
          <SettledSlider
            :model-value="pendingClimbWkg"
            :min="TTT_MIN_CLIMB_WKG"
            :max="TTT_MAX_CLIMB_WKG"
            :step="0.1"
            size="sm"
            class="mt-2"
            aria-label="Team average power on long climbs in watts per kilogram"
            @update:model-value="(value: number | number[] | undefined) => { pendingClimbWkg = sliderValue(value, pendingClimbWkg) }"
            @commit="commitClimbWkg"
          />
        </div>
        <p class="col-span-2 text-xs text-muted">
          Your power stays your average over a full rotation; the team moves at the speed that combined effort produces.
        </p>
      </div>
      <p
        v-else-if="liveDraftMode === 'race'"
        class="mt-4 border-t border-default pt-4 text-xs text-muted"
      >
        Assumes a typical mid-pack draft. Your W/kg is still your own race average.
      </p>

      <p
        class="mt-4 flex flex-wrap items-center gap-x-1.5 text-xs text-muted"
        role="status"
      >
        <UIcon
          v-if="refreshing"
          name="i-lucide-loader-circle"
          class="size-3.5 animate-spin"
        />
        <span
          v-else
          class="size-1.5 rounded-full bg-primary"
          aria-hidden="true"
        />
        {{ refreshing ? 'Updating the times…' : 'Times update when you let go' }}
        <span
          v-if="settingsRefused"
          class="text-warning"
        >{{ SETTINGS_REFUSED_MESSAGE }}</span>
        <span
          v-else
          class="ml-1.5"
        >{{ hasStoredProfile ? 'Stored in this browser only' : 'Set your profile to keep these in this browser' }}</span>
      </p>
    </div>
  </aside>
</template>
