import type { ComboScore } from '../../shared/types/catalog'
import type { RecommendRequestState } from './useRecommendRequest'
import { garagePanel } from '../utils/garagePanel'

/** What the Garage panel says about the Applied Ranking; undefined where it has no place. */
export function useGaragePanel(request: RecommendRequestState, combo: () => ComboScore | undefined) {
  const { recommendData, appliedRide, appliedRestrictions, isFirstLoad, isRefreshing, isOutdated, refreshFailed } = request
  const { owned, ownedWheels } = useGarage()

  return computed(() => {
    const recommended = combo()
    return garagePanel({
      comparison: recommendData.value?.briefingComparison,
      recommended: recommended && {
        frameId: recommended.frame.id,
        wheelKey: recommended.frame.hasFixedWheels ? undefined : recommended.wheelset?.key,
        finishTimeSec: recommended.finishTimeSec,
        upgradeStage: recommended.frame.upgradeCurve ? recommended.frame.level : undefined
      },
      garageOnly: appliedRestrictions.value.myBikesOnly,
      hasEquipment: Object.keys(owned.value).length > 0 || Object.keys(ownedWheels.value).length > 0,
      assigned: Boolean(appliedRide.value?.assignedBike),
      waiting: isFirstLoad.value || isRefreshing.value || (!refreshFailed.value && isOutdated.value)
    })
  })
}
