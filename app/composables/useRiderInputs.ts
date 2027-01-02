import type { RiderInputs } from '../utils/recommendRequest'

/**
 * The stored state a recommend request is built from, gathered in one place:
 * the rider's profile, filter preferences and garage. A ranking page and
 * Fastest bike for every race both build their requests from this, which is
 * what makes them the same request for the same race.
 */
export function useRiderInputs(search: () => string = () => '') {
  const { owned, ownedWheels } = useGarage()
  const { weightKg, heightCm, powerW, sprintPowerW, defaultUnownedLevel, draftMode, tttRiders, tttClimbWkg } = useRiderProfile()
  const { verifiedOnly, myBikesOnly, bikeCategory, includeHaloBikes } = usePreferences()

  const inputs = computed<RiderInputs>(() => ({
    weightKg: weightKg.value,
    heightCm: heightCm.value,
    powerW: powerW.value,
    sprintPowerW: sprintPowerW.value,
    defaultUnownedLevel: defaultUnownedLevel.value,
    draftMode: draftMode.value,
    tttRiders: tttRiders.value,
    tttClimbWkg: tttClimbWkg.value,
    verifiedOnly: verifiedOnly.value,
    myBikesOnly: myBikesOnly.value,
    bikeCategory: bikeCategory.value,
    includeHaloBikes: includeHaloBikes.value,
    owned: owned.value,
    ownedWheels: ownedWheels.value,
    search: search()
  }))

  return { inputs }
}
