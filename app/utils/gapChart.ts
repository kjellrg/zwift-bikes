/**
 * The geometry of a Setup comparison's gap chart: the stretch on show, and
 * where its line, elevation, ticks and labels go. `x` and `y` are in the
 * SVG's units; the HTML laid over the SVG is placed in percentages of it, so
 * the two agree whatever size the chart is drawn at.
 */

import { effortWindow, signedSeconds } from '#shared/utils/setupGap'
import { profileElevationAt, SILHOUETTE_MIN_SPAN_M } from '#shared/utils/silhouette'

export const CHART_WIDTH = 1000
export const CHART_HEIGHT = 200

const PROFILE_TOP = 16
const PROFILE_BOTTOM = 80
const PROFILE_FLOOR = 8
const GAP_TOP = 96
const GAP_BOTTOM = 192
const GAP_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600]
const KM_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100]
/** The least percentage of the chart an effort's name needs beside its shading. */
const LABEL_MIN_ROOM = 35

const fromTop = (y: number) => `${y / CHART_HEIGHT * 100}%`

/** The effort's name: beside its shading on the roomier side, else inside it. `from` and `to` are percentages. */
function effortLabel(name: string, from: number, to: number, zoomed: boolean): { text: string, style: Record<string, string> } {
  const after = 100 - to
  // Zoomed, the shading is wide enough to hold it.
  if (zoomed || Math.max(from, after) < LABEL_MIN_ROOM) return { text: name, style: { left: `${from}%`, maxWidth: `${to - from}%` } }
  return from >= after
    ? { text: `${name} →`, style: { right: `${100 - from}%`, maxWidth: `${from}%` } }
    : { text: `← ${name}`, style: { left: `${to}%`, maxWidth: `${after}%` } }
}

export function gapChart(
  gapPoints: readonly { atM: number, gapSec: number }[],
  effort: { name: string, fromM: number, toM: number },
  profile: readonly { distanceM: number, elevationM: number }[] | undefined,
  zoomed: boolean
) {
  const totalM = gapPoints.at(-1)!.atM
  const view = zoomed ? effortWindow(effort, totalM) : { fromM: 0, toM: totalM }
  const spanM = view.toM - view.fromM
  const percent = (atM: number) => (atM - view.fromM) / spanM * 100
  const x = (atM: number) => (percent(atM) * CHART_WIDTH / 100).toFixed(1)
  const points = gapPoints.filter(point => point.atM >= view.fromM - 0.5 && point.atM <= view.toM + 0.5)

  const gaps = points.map(point => point.gapSec)
  // The whole Ride is read against level terms; a zoom, against its own gaps.
  const low = Math.min(...gaps, ...(zoomed ? [] : [0]))
  const high = Math.max(...gaps, ...(zoomed ? [] : [0]))
  const step = GAP_STEPS.find(size => (high - low) / size <= 2.5) ?? GAP_STEPS.at(-1)!
  const bottom = Math.floor(low / step + 1e-6)
  const top = Math.max(bottom + 1, Math.ceil(high / step - 1e-6))
  const y = (gapSec: number) => GAP_BOTTOM - (gapSec / step - bottom) / (top - bottom) * (GAP_BOTTOM - GAP_TOP)
  const yTicks = Array.from({ length: top - bottom + 1 }, (_, i) => (bottom + i) * step)
    .map(gapSec => ({ label: signedSeconds(gapSec, true), y: y(gapSec), top: fromTop(y(gapSec)) }))

  const toKm = view.toM / 1000
  const kmStep = KM_STEPS.find(size => spanM / 1000 / size <= 6) ?? KM_STEPS.at(-1)!
  const firstTick = Math.ceil(view.fromM / 1000 / kmStep)
  const ticks = Array.from({ length: Math.floor(toKm / kmStep) - firstTick + 1 }, (_, i) => Number(((firstTick + i) * kmStep).toFixed(1)))
    .map(at => ({ at, percent: percent(at * 1000) }))
    // Clear of the edges when zoomed; of the total at the end of a whole Ride.
    .filter(tick => zoomed ? tick.percent > 6 && tick.percent < 94 : tick.percent < 88)
  // A phone has room for every other tick, and none close to the total.
  const xTicks = ticks.map((tick, i) => ({ label: `${tick.at} km`, percent: tick.percent, wideOnly: i % 2 === 1 || (!zoomed && tick.percent > 80) }))
  if (!zoomed) xTicks.push({ label: `${Number(toKm.toFixed(1))} km`, percent: 100, wideOnly: false })

  const gapAt = (atM: number) => points.reduce((best, point) => Math.abs(point.atM - atM) < Math.abs(best.atM - atM) ? point : best).gapSec
  const dot = (atM: number) => ({ left: `${percent(atM)}%`, top: fromTop(y(gapAt(atM))) })
  const end = { label: signedSeconds(gapAt(view.toM), true), top: dot(view.toM).top }

  let area: string | undefined
  if (profile?.length) {
    const [startM, endM] = [profile[0]!.distanceM, profile.at(-1)!.distanceM]
    const atEdge = (atM: number) => ({ distanceM: atM, elevationM: profileElevationAt(profile, Math.min(endM, Math.max(startM, atM))) })
    const road = [atEdge(view.fromM), ...profile.filter(point => point.distanceM > view.fromM && point.distanceM < view.toM), atEdge(view.toM)]
    const heights = road.map(point => point.elevationM)
    const floorM = Math.min(...heights)
    const riseM = Math.max(Math.max(...heights) - floorM, SILHOUETTE_MIN_SPAN_M)
    // The floor keeps flat road at the lowest point on show visible.
    const outline = road.map(point => `${x(point.distanceM)},${(PROFILE_BOTTOM - PROFILE_FLOOR - (point.elevationM - floorM) / riseM * (PROFILE_BOTTOM - PROFILE_FLOOR - PROFILE_TOP)).toFixed(1)}`).join(' L')
    area = `M0,${PROFILE_BOTTOM} L${outline} L${CHART_WIDTH},${PROFILE_BOTTOM} Z`
  }

  return {
    view,
    area,
    line: `M${points.map(point => `${x(point.atM)},${y(point.gapSec).toFixed(1)}`).join(' L')}`,
    targetX: x(effort.fromM),
    targetWidth: ((effort.toM - effort.fromM) / spanM * CHART_WIDTH).toFixed(1),
    yTicks,
    xTicks,
    dots: [dot(effort.fromM), dot(effort.toM), dot(view.toM)],
    end,
    effortLabel: effortLabel(effort.name, percent(effort.fromM), percent(effort.toM), zoomed)
  }
}
