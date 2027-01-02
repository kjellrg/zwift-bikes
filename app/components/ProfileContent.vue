<script setup lang="ts">
import type { BikeCategory } from '../../shared/types/catalog'
import { BIKE_CATEGORY_FILTERS } from '#shared/types/catalog'
import { SETTINGS_REFUSED_MESSAGE, type BriefingVisibility } from '../utils/storedSettings'

// Shared by `ProfileModal.vue` (in-app UX) and `pages/profile.vue` (the
// deep-linkable copy). Keep this component free of modal-specific markup so
// both hosts can style their own heading/container - and free of
// `useRobotsRule`, which sets a site-global robots rule plus an X-Robots-Tag
// header and would mark whatever page the modal happens to be open on as
// noindex. That call stays on `pages/profile.vue`.

const { weightKg, powerW, defaultUnownedLevel, savedDraftMode, tttClimbWkg, setDefaultUnownedLevel, setDraftMode } = useRiderProfile()
const { weight, height, power, sprintPower, riders, climbPace } = useRiderLevers()
// Bike category is a display filter rather than a rider attribute, so it
// lives in `usePreferences` alongside the other filters - but it's set here,
// because it's a default the rider picks once, not a per-route toggle.
// The two "Default ..." selects show the SAVED value, not the ref: the ref
// can hold a value a link supplied for the visit, and this page edits the
// default. Choosing here moves both, which also ends the link's override.
const { savedBikeCategory, showUpcomingRaces, showBriefings, setBikeCategory, setShowUpcomingRaces, setShowBriefings } = usePreferences()
const settingsRefused = useSettingsRefused()

const defaultUnownedLevelOptions = [0, 1, 2, 3, 4, 5].map(level => ({ label: level === 0 ? 'Stage 0 (stock, just unlocked)' : `Stage ${level}`, value: level }))
const bikeCategoryOptions: { label: string, value: BikeCategory | 'all' }[] = BIKE_CATEGORY_FILTERS
  .map(value => ({ label: value === 'all' ? 'All categories' : BIKE_CATEGORY_LABELS[value], value }))
const briefingOptions: { label: string, value: BriefingVisibility }[] = [
  { label: 'Races and routes', value: 'all' },
  { label: 'Races only', value: 'races' },
  { label: 'Off', value: 'off' }
]
// A select's button is only as wide as the chosen label, and its dropdown
// copies that width, cutting off longer options. Let the dropdown grow, from
// the button's left edge.
const selectContent = { align: 'start' } as const
const selectUi = { content: 'min-w-fit' }
// Derived from the committed value, not the moving one - the readout is a
// profile fact and should match what route pages will actually rank with.
const powerWkg = computed(() => powerW.value / weightKg.value)

// Every control here is named by its own `aria-label` - the names the browser
// journeys resolve it by - and every visible label is tied to the control it
// sits above, which it was not before. How depends on the control:
//
// - A `USelectMenu` puts its `id` on the trigger button, so `for`/`id` is a
//   real label association and clicking the label focuses the control.
// - A slider puts its `id` on the track, not on the thumb that carries
//   `role="slider"`, so `for` would point at nothing labelable. Its label is
//   the live readout ("Rider weight: 82 kg"), which it forwards to the thumb
//   as `aria-describedby` - one of the few attributes it does forward. The
//   value is then announced with the control instead of being stranded text
//   beside it, and `aria-label` stays the name (passing `aria-labelledby`
//   would replace it with the readout, value and all).
const weightLabelId = useId()
const heightLabelId = useId()
const powerLabelId = useId()
const sprintPowerLabelId = useId()
const unownedStageId = useId()
const bikeCategoryId = useId()
const draftModeId = useId()
const showBriefingsId = useId()
const tttRidersLabelId = useId()
const tttClimbLabelId = useId()
</script>

<template>
  <div class="space-y-6">
    <!-- A live region, so a refused save is announced where the notice changes. -->
    <div role="status">
      <SiteNotice
        v-if="settingsRefused"
        tone="warning"
      >
        <p>{{ SETTINGS_REFUSED_MESSAGE }}</p>
      </SiteNotice>
      <SiteNotice
        v-else
        title="Stored on this device only"
      >
        <p>Your profile is saved in this browser's local storage – there's no account system. To use it on another device or browser, copy a settings code at the bottom of this page.</p>
      </SiteNotice>
    </div>

    <div class="divide-y divide-default border-y border-default [&>*]:py-5">
      <div class="[&>*]:max-w-md">
        <label
          :id="weightLabelId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Rider weight: {{ weight.shown }} kg</label>
        <LeverSlider
          :lever="weight"
          aria-label="Rider weight in kilograms"
          :aria-describedby="weightLabelId"
        />
        <div class="mt-1 flex justify-between text-xs text-muted">
          <span>{{ weight.min }} kg</span><span>{{ weight.max }} kg</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          Weight drives gravity on climbs and, with height, the drag estimate. Changing it keeps your power in watts – only the derived W/kg moves.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :id="heightLabelId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Rider height: {{ height.shown }} cm</label>
        <LeverSlider
          :lever="height"
          aria-label="Rider height in centimetres"
          :aria-describedby="heightLabelId"
        />
        <div class="mt-1 flex justify-between text-xs text-muted">
          <span>{{ height.min }} cm</span><span>{{ height.max }} cm</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          Height affects the aerodynamic drag estimate used by the physics model.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :id="powerLabelId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Race power (FTP): {{ power.shown }} W</label>
        <LeverSlider
          :lever="power"
          aria-label="Race power in watts"
          :aria-describedby="powerLabelId"
        />
        <div class="mt-1 flex justify-between text-xs text-muted">
          <span>{{ power.min }} W</span><span>{{ power.max }} W</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          The sustained power recommendations are ranked at. It is the same stored value as the Power slider on route, segment and event pages – change it in either place and both move.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :id="sprintPowerLabelId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Sprint power: {{ sprintPower.shown }} W</label>
        <LeverSlider
          :lever="sprintPower"
          aria-label="Sprint power in watts"
          :aria-describedby="sprintPowerLabelId"
        />
        <div class="mt-1 flex justify-between text-xs text-muted">
          <span>{{ sprintPower.min }} W</span><span>{{ sprintPower.max }} W</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          What you can hold for a short all-out effort. Sprint segment pages rank with this instead of your race power – the two are stored separately, so cranking one never drags the other along.
        </p>
      </div>

      <div>
        <p class="text-sm font-medium text-highlighted">
          W/kg at race power
        </p>
        <p class="text-3xl font-semibold font-timing text-highlighted">
          {{ powerWkg.toFixed(2) }} W/kg
        </p>
        <p class="mt-1.5 text-sm text-toned">
          {{ powerW }} W ÷ {{ weightKg }} kg. Dialling power on a route page updates it here too.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :for="unownedStageId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Assumed upgrade stage for bikes you don't own</label>
        <USelectMenu
          :id="unownedStageId"
          :model-value="defaultUnownedLevel"
          value-key="value"
          :items="defaultUnownedLevelOptions"
          :search-input="false"
          :content="selectContent"
          :ui="selectUi"
          aria-label="Assumed upgrade stage for bikes you don't own"
          @update:model-value="(level: number) => setDefaultUnownedLevel(level)"
        />
        <p class="mt-1.5 text-sm text-toned">
          Your garage bikes use their actual upgrade stage; other bikes use this assumed stage.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :for="bikeCategoryId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Default bike category</label>
        <USelectMenu
          :id="bikeCategoryId"
          :model-value="savedBikeCategory"
          value-key="value"
          :items="bikeCategoryOptions"
          :search-input="false"
          :content="selectContent"
          :ui="selectUi"
          aria-label="Default bike category"
          @update:model-value="(value: BikeCategory | 'all') => setBikeCategory(value)"
        />
        <p class="mt-1.5 text-sm text-toned">
          Which category route and segment pages rank by. Standard is the default: TT bikes are usually fastest outright, but they're restricted in a lot of group rides and races. Whichever you pick, pages still tell you when a bike outside it would be faster.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <div class="flex items-center gap-2">
          <USwitch
            :model-value="showUpcomingRaces"
            aria-label="Show upcoming races"
            @update:model-value="(value: boolean) => setShowUpcomingRaces(value)"
          />
          <span class="text-sm font-medium text-highlighted">Show upcoming races</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          Surfaces the next race on the homepage, lists routes in upcoming races first there, and adds a "featured in upcoming races" note on route pages. The Events calendar itself stays in the menu either way.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :for="showBriefingsId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Show briefings</label>
        <USelectMenu
          :id="showBriefingsId"
          :model-value="showBriefings"
          value-key="value"
          :items="briefingOptions"
          :search-input="false"
          :content="selectContent"
          :ui="selectUi"
          aria-label="Show briefings"
          @update:model-value="(value: BriefingVisibility) => setShowBriefings(value)"
        />
        <p class="mt-1.5 text-sm text-toned">
          Which pages show Compare setups and the finish details. Unless you choose otherwise, races only. Rankings are not affected.
        </p>
      </div>

      <div class="[&>*]:max-w-md">
        <label
          :for="draftModeId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Default draft mode</label>
        <USelectMenu
          :id="draftModeId"
          :model-value="savedDraftMode"
          value-key="value"
          :items="DRAFT_MODE_OPTIONS"
          :search-input="false"
          :content="selectContent"
          :ui="selectUi"
          aria-label="Default draft mode"
          @update:model-value="(value: string) => setDraftMode(value === 'ttt' || value === 'race' ? value : 'solo')"
        />
        <p class="mt-1.5 text-sm text-toned">
          Used on routes, and on segments not ridden as a race. A race uses its own format's draft instead. You can change it on the race's page, except in a Race of Truth, which has no draft.
        </p>
        <p class="mt-1.5 text-sm text-toned">
          TTT (Team Time Trial) models a rotating paceline. Your W/kg still means your own average over a full rotation – you push well above it while pulling on the front and sit below it in the wheels – and the group moves at the speed that combined effort produces, which is a lot faster than riding alone at the same effort.
        </p>
        <p class="mt-1.5 text-sm text-toned">
          Race models a mass-start bunch, using one draft benefit measured from thirteen real race fields rather than a pack model – so it needs no extra settings. Your W/kg still means your own average for the race (average power, not normalised), and what you get is a typical mid-pack finish time, not a winning one.
        </p>
      </div>

      <div
        v-if="savedDraftMode === 'ttt'"
        class="[&>*]:max-w-md"
      >
        <label
          :id="tttRidersLabelId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >TTT riders: {{ riders.shown }}</label>
        <LeverSlider
          :lever="riders"
          aria-label="Riders in the paceline"
          :aria-describedby="tttRidersLabelId"
        />
        <div class="mt-1 flex justify-between text-xs text-muted">
          <span>{{ riders.min }} riders</span><span>{{ riders.max }} riders</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          How many riders rotate in the paceline. Per-position draft stops improving past the 4th wheel, but team size keeps mattering: in a bigger team you spend a smaller share of the time on the front, which is where all the cost is.
        </p>
      </div>

      <div
        v-if="savedDraftMode === 'ttt'"
        class="[&>*]:max-w-md"
      >
        <label
          :id="tttClimbLabelId"
          class="mb-1.5 block text-sm font-medium text-highlighted"
        >Team climb pace: {{ climbPace.wkg.toFixed(1) }} W/kg{{ climbPace.notSet ? ' (not set – your normal power)' : '' }}</label>
        <LeverSlider
          :lever="climbPace"
          aria-label="Team climb pace in watts per kilogram"
          :aria-describedby="tttClimbLabelId"
        />
        <div class="mt-1 flex justify-between text-xs text-muted">
          <span>{{ climbPace.min }} W/kg</span><span>{{ climbPace.max }} W/kg</span>
        </div>
        <p class="mt-1.5 text-sm text-toned">
          What the team averages on stretches slow enough that the rotation stops (roughly 2.5+ minutes below ~21 km/h), where drafting gives almost nothing. <template v-if="tttClimbWkg === undefined">
            Untouched, so climbs are ridden at your normal power – the slider starts there.
          </template><template v-else>
            Set independently of your FTP: changing your power above won't move it. <button
              type="button"
              class="text-primary underline"
              @click="climbPace.clear()"
            >
              Go back to using my normal power
            </button>.
          </template>
        </p>
      </div>
    </div>

    <SettingsTransfer />
  </div>
</template>
