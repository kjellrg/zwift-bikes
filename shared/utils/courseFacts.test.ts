import { describe, expect, it } from 'vitest'
import type { RouteClimb, RouteWithMeta, SurfaceSegment } from '../types/catalog'
import { courseFacts } from './courseFacts'
import { finishLabel } from './courseFinish'
import { passText, toGoText } from './courseKeySections'
import { rideForRoute } from './recommendRide'

/** `[distance m, elevation m]` pairs. */
type Points = [number, number][]

interface Course {
  lapKm: number
  profile?: Points
  leadInKm?: number
  leadInProfile?: Points
  climbs?: RouteClimb[]
  surfaces?: SurfaceSegment[]
}

const profile = (points?: Points) => points?.map(([distanceM, elevationM]) => ({ distanceM, elevationM }))

/** A profile sampled every `stepM`, so that no window is coarse unless a test says so. */
function dense(points: Points, stepM = 50): Points {
  const out: Points = [points[0]!]
  for (let i = 1; i < points.length; i++) {
    const [fromM, fromE] = points[i - 1]!
    const [toM, toE] = points[i]!
    for (let d = fromM + stepM; d < toM; d += stepM) out.push([d, fromE + (toE - fromE) * (d - fromM) / (toM - fromM)])
    out.push([toM, toE])
  }
  return out
}

function facts(course: Course, laps = 1, includeLeadIn = true) {
  const route = {
    slug: 'fixture',
    distance: course.lapKm,
    elevation: 0,
    lap: true,
    leadInDistance: course.leadInKm ?? 0,
    leadInElevation: 0,
    terrain: { climbs: course.climbs ?? [], sprints: [], elevationProfile: profile(course.profile), leadInElevationProfile: profile(course.leadInProfile) },
    surface: { composition: { tarmac: 100 }, segments: course.surfaces }
  } as unknown as RouteWithMeta
  return courseFacts(rideForRoute(route, laps, false, includeLeadIn))
}

const grades = (result: ReturnType<typeof facts>) => result.finish.windows.map(w => w.gradePercent === undefined ? w.unavailable : Math.round(w.gradePercent * 100) / 100)

describe('Finish', () => {
  it('gives signed average grades over the last 1 km, 500 m, 300 m and 100 m, describing the approach apart from the line', () => {
    const result = facts({ lapKm: 2, profile: dense([[0, 10], [1900, 10], [2000, 14]]) })

    expect(grades(result)).toEqual([0.4, 0.8, 1.33, 4])
    expect(finishLabel(result.finish)).toMatchObject({ name: 'Uphill finish', detail: 'Flat approach' })
    expect(result.finish.headlineWindowM).toBeUndefined()
    expect(result.finish.windows.map(w => w.text)).toEqual(['Last 1 km: +0.4%', 'Last 500 m: +0.8%', 'Last 300 m: +1.3%', 'Last 100 m: +4%'])
  })

  it.each([
    [1.99, 'flat'],
    [2, 'uphill'],
    [2.01, 'uphill'],
    [-1.99, 'flat'],
    [-2, 'downhill'],
    [-2.01, 'downhill']
  ])('calls %s% at the line and on the approach %s', (percent, shape) => {
    const result = facts({ lapKm: 1, profile: dense([[0, 0], [900, 9 * percent], [1000, 10 * percent]]) })

    expect(result.finish.line?.shape).toBe(shape)
    expect(result.finish.approach?.shape).toBe(shape)
  })

  // A grade is never finer than its samples: no gap may be wider than the window.
  it.each([
    [1000, 999, 3],
    [1000, 1000, 3],
    [1000, 1001, 'coarse-samples'],
    [500, 499, 2.99],
    [500, 500, 3],
    [500, 501, 'coarse-samples'],
    [300, 299, 2.99],
    [300, 300, 3],
    [300, 301, 'coarse-samples'],
    [100, 99, 2.97],
    [100, 100, 3],
    [100, 101, 'coarse-samples']
  ])('resolves the last %s m across a %s m sample gap: %s', (windowM, gapM, expected) => {
    const i = [1000, 500, 300, 100].indexOf(windowM)
    const result = facts({ lapKm: 2, profile: [...dense([[0, 0], [2000 - gapM, 0]]), [2000, gapM * 0.03]] })

    expect(grades(result)[i]).toBe(expected)
  })

  it('holds the sample gap around an interpolated window start to the same limit', () => {
    const around = (gapM: number) => facts({ lapKm: 2, profile: [...dense([[0, 0], [999 - gapM / 2, 0]]), ...dense([[999 + gapM / 2, 0], [2000, 0]])] })

    expect(grades(around(1000))[0]).toBe(0)
    expect(grades(around(1002))[0]).toBe('coarse-samples')
  })

  it('names the longest detail it can when the last 100 m is too coarse', () => {
    const result = facts({ lapKm: 2, profile: [...dense([[0, 0], [1800, 0]]), [2000, 9]] })

    expect(result.finish.line).toMatchObject({ spanM: 300, shape: 'uphill' })
    expect(finishLabel(result.finish)).toEqual({ name: 'Finish', detail: 'Last 300 m: +3%' })
    expect(result.finish.headlineWindowM).toBe(300)
    expect(result.finish.windows[3]!.text).toBe('Last 100 m: unavailable (elevation samples are too far apart)')
  })

  it('does not extrapolate to a line the profile stops short of', () => {
    const result = facts({ lapKm: 2, profile: dense([[0, 0], [1950, 0]]) })

    expect(grades(result)).toEqual(['not-measured', 'not-measured', 'not-measured', 'not-measured'])
    expect(finishLabel(result.finish)).toEqual({ name: 'Finish', detail: 'Gradient not measured' })
    expect(result.finish.headlineWindowM).toBeUndefined()
    expect(result.finish.line).toBeUndefined()
  })

  it('gives no window longer than the Ride', () => {
    const result = facts({ lapKm: 0.4, profile: dense([[0, 0], [400, 0]]) })

    expect(grades(result)).toEqual(['ride-too-short', 'ride-too-short', 0, 0])
    expect(result.finish.spanM).toBe(400)
  })

  it('crosses lap boundaries for the last 5 km of a short lap, without inventing an earlier lap', () => {
    const lap: Course = { lapKm: 2, profile: dense([[0, 0], [1000, 20], [2000, 0]]) }
    const [stretch] = facts(lap, 3).finish.profile

    expect(facts(lap, 3).finish.spanM).toBe(5000)
    expect(stretch![0]).toEqual({ toGoM: 5000, elevationM: 20 })
    expect(stretch!.at(-1)).toEqual({ toGoM: 0, elevationM: 0 })
    expect(facts(lap, 2).finish.spanM).toBe(4000)
  })

  it('leaves an unmeasured Lead-in as missing data, and drops it from a Ride that leaves it out', () => {
    const lap: Course = { lapKm: 0.6, leadInKm: 0.6, profile: dense([[0, 0], [600, 6]]) }

    expect(grades(facts(lap))[0]).toBe('not-measured')
    expect(facts(lap).finish.profile[0]![0]!.toGoM).toBe(600)
    expect(grades(facts(lap, 1, false))[0]).toBe('ride-too-short')
    expect(grades(facts({ ...lap, leadInProfile: dense([[0, 0], [600, 6]]) }))[0]).toBe(1)
  })

  it('says nothing about elevation from aggregate or named-climb data', () => {
    const result = facts({ lapKm: 20, climbs: [climb('KOM', 18, 20, 5)] })

    expect(finishLabel(result.finish)).toEqual({ name: 'Finish', detail: 'Gradient not measured' })
    expect(result.finish.profile).toEqual([])
  })
})

function climb(name: string, fromKm: number, toKm: number, grade: number): RouteClimb {
  return { name, slug: name.toLowerCase().replaceAll(' ', '-'), fromKm, toKm, lengthKm: toKm - fromKm, elevationM: (toKm - fromKm) * 10 * grade, avgGradePercent: grade, perLap: true }
}

const summary = (result: ReturnType<typeof facts>) => result.keySections.map(s => [s.number, s.kind, s.passes.map(passText)])
const toGo = (result: ReturnType<typeof facts>) => result.keySections.map(s => Math.round(s.distanceToGoM))

describe('Key sections', () => {
  it('stands a named climb on its published facts and groups its passes', () => {
    const result = facts({ lapKm: 10, climbs: [climb('Box Hill', 6.9, 7.9, 4)] }, 3)

    expect(summary(result)).toEqual([[1, 'climb', Array(3).fill('Box Hill · 1 km at +4%')]])
    expect(toGo(result)).toEqual([2100])
    expect(result.keySections[0]!.passes.map(p => [p.lap, p.fromM, p.toM])).toEqual([[1, 6900, 7900], [2, 16900, 17900], [3, 26900, 27900]])
  })

  it.each([
    [0.499, 3, 0],
    [0.5, 2.99, 0],
    [0.5, 3, 1],
    [0.501, 3.01, 1]
  ])('counts a %s km climb at %s% as sustained: %s', (lengthKm, grade, count) => {
    expect(facts({ lapKm: 10, climbs: [climb('KOM', 1, 1 + lengthKm, grade)] }).keySections).toHaveLength(count)
  })

  it('clips a final pass at the line, and drops one too short to qualify there', () => {
    const passEnds = (fromKm: number, toKm: number) => facts({ lapKm: 10, climbs: [climb('KOM', fromKm, toKm, 5)] }, 2).keySections[0]!.passes.map(p => p.toM)

    expect(passEnds(9.3, 10.5)).toEqual([10500, 20000])
    expect(passEnds(9.6, 10.6)).toEqual([10600])
  })

  it.each([
    [200, 5.99, 0],
    [200, 6, 1],
    [200, 6.01, 1],
    [100, 6, 1],
    [300, 6, 1]
  ])('finds a ramp over %s m at %s%: %s', (lengthM, grade, count) => {
    const top = lengthM * grade / 100
    const result = facts({ lapKm: 10, profile: dense([[0, 0], [2000, 0], [2000 + lengthM, top], [10000, top]]) })

    expect(result.keySections.filter(s => s.kind === 'ramp')).toHaveLength(count)
  })

  // Two samples 100-300 m apart are themselves a measured window, though no 100 m grade can be read off them.
  it.each([
    [138, ['ramp']],
    [300, ['ramp']],
    [301, []]
  ])('reads a ramp off a lone %s m sample gap: %j', (gapM, kinds) => {
    const top = gapM * 0.065
    const result = facts({ lapKm: 2, profile: [...dense([[0, 0], [2000 - gapM, 0]]), [2000, top]] })

    expect(result.keySections.map(s => s.kind)).toEqual(kinds)
  })

  it('keeps a climb sampled only at its foot and summit, without calling it a ramp', () => {
    const result = facts({ lapKm: 10, profile: [[0, 0], [2000, 0], [4000, 140], [10000, 140]] })

    expect(summary(result)).toEqual([[1, 'climb', ['Climb · 2 km at +7%']]])
    expect(toGo(result)).toEqual([6000])
  })

  it.each([
    [499, 4, 0],
    [500, 2.99, 0],
    [500, 3, 1],
    [501, 3.01, 1]
  ])('finds a measured %s m climb at %s%: %s', (lengthM, grade, count) => {
    const top = lengthM * grade / 100
    const result = facts({ lapKm: 10, profile: dense([[0, 0], [2000, 0], [2000 + lengthM, top], [10000, top]], 1) })

    expect(result.keySections.filter(s => s.kind === 'climb')).toHaveLength(count)
  })

  it('merges an overlapping ramp into its climb, keeping the steep detail', () => {
    const result = facts({ lapKm: 10, profile: dense([[0, 0], [2000, 0], [2800, 32], [3000, 48], [10000, 48]]) })

    expect(summary(result)).toEqual([[1, 'climb', ['Climb · 1 km at +4.8%, ramp +8% over 200 m']]])
    expect(toGo(result)).toEqual([7000])
  })

  it('counts a measured climb on each lap as one section', () => {
    const result = facts({ lapKm: 8, profile: dense([[0, 0], [2000, 0], [3000, 50], [8000, 0]]) }, 3)

    expect(summary(result)).toEqual([[1, 'climb', Array(3).fill('Climb · 1 km at +5%')]])
    expect(toGo(result)).toEqual([5000])
    expect(result.keySections[0]!.late).toBe(true)
  })

  it.each([
    [999, 'efforts'],
    [1000, 'efforts'],
    [1001, 'climb']
  ])('joins separate efforts %s m apart: %s', (gapM, kind) => {
    const second = 2 + gapM / 1000
    const result = facts({ lapKm: 10, climbs: [climb('First', 1, 2, 4), climb('Second', second, second + 1, 4)] })

    expect(result.keySections[0]!.kind).toBe(kind)
    expect(result.keySections).toHaveLength(kind === 'efforts' ? 1 : 2)
  })

  it('describes the road between close efforts', () => {
    const result = facts({ lapKm: 10, climbs: [climb('First', 1, 2, 4), climb('Second', 2.4, 3.4, 5)] })

    expect(result.keySections[0]!.passes[0]!.gapsM).toEqual([400])
    expect(result.keySections[0]!.passes.map(passText)).toEqual(['First · 1 km at +4% · then after 400 m: Second · 1 km at +5%'])
  })

  it.each([
    [0, 'at the line'],
    [4.9, 'at the line'],
    [6600, '6.6 km to go']
  ])('words %s m left to ride as %s', (distanceM, text) => {
    expect(toGoText(distanceM)).toBe(text)
  })

  it.each([
    [499, 0],
    [500, 1],
    [501, 1]
  ])('counts %s m of continuous loose surface: %s', (lengthM, count) => {
    const result = facts({ lapKm: 10, surfaces: [{ fromKm: 1, toKm: 1.3, type: 'dirt' }, { fromKm: 1.3, toKm: 1 + lengthM / 1000, type: 'gravel' }, { fromKm: 3, toKm: 4, type: 'cobbles' }] })

    expect(result.keySections).toHaveLength(count)
  })

  it('counts only gravel and dirt, which end at any other surface', () => {
    const result = facts({
      lapKm: 10, surfaces: [
        { fromKm: 1, toKm: 2, type: 'sand' },
        { fromKm: 3, toKm: 4, type: 'grass' },
        { fromKm: 5, toKm: 6, type: 'snow' },
        { fromKm: 7, toKm: 7.3, type: 'dirt' },
        { fromKm: 7.3, toKm: 7.4, type: 'sand' },
        { fromKm: 7.4, toKm: 7.7, type: 'gravel' }
      ]
    })

    expect(result.keySections).toEqual([])
  })

  it('groups the passes of a repeated climb, each described with its own neighbours', () => {
    const result = facts({
      lapKm: 20, climbs: [
        climb('Box Hill', 1, 3, 4), climb('First', 3.3, 3.9, 4),
        climb('Box Hill', 8, 10, 4),
        climb('Box Hill', 16, 18, 4), climb('Second', 18.3, 18.9, 4)
      ]
    })

    expect(summary(result)).toEqual([[1, 'efforts', [
      'Box Hill · 2 km at +4% · then after 300 m: First · 600 m at +4%',
      'Box Hill · 2 km at +4%',
      'Box Hill · 2 km at +4% · then after 300 m: Second · 600 m at +4%'
    ]]])
    expect(result.keySections[0]!.passes.map(p => p.efforts.map(e => e.name))).toEqual([['Box Hill', 'First'], ['Box Hill'], ['Box Hill', 'Second']])
    expect(toGo(result)).toEqual([1100])
    expect(result.keySections[0]!.late).toBe(true)
  })

  it('joins loose surface across a lap boundary', () => {
    const result = facts({ lapKm: 10, surfaces: [{ fromKm: 0, toKm: 0.3, type: 'dirt' }, { fromKm: 9.7, toKm: 10, type: 'dirt' }] }, 2)

    expect(summary(result)).toEqual([[1, 'gravel', ['Gravel · 600 m']]])
    expect(toGo(result)).toEqual([9700])
  })

  it.each([
    [4999, true],
    [5000, true],
    [5001, false]
  ])('calls a section ending %s m from the line late: %s', (toGoM, late) => {
    const end = 20 - toGoM / 1000

    expect(facts({ lapKm: 20, climbs: [climb('KOM', end - 1, end, 4)] }).keySections[0]!.late).toBe(late)
  })

  it('reserves the late and the biggest climb, then another kind, and numbers them in ride order', () => {
    const result = facts({
      lapKm: 40,
      climbs: [climb('Small', 2, 3, 4), climb('Huge', 6, 12, 6), climb('Medium', 16, 19, 5), climb('Late', 37, 38, 4)],
      surfaces: [{ fromKm: 25, toKm: 26, type: 'dirt' }]
    })

    expect(result.keySections.map(s => [s.number, s.passes[0]!.efforts[0]!.name ?? s.kind])).toEqual([[1, 'Huge'], [2, 'gravel'], [3, 'Late']])
  })

  it('prefers the late feature nearest the line, then fills in course order', () => {
    const result = facts({ lapKm: 40, climbs: [climb('Big', 29, 33, 6), climb('A', 35, 35.6, 4), climb('B', 37, 37.6, 4), climb('C', 39, 39.6, 4)] })

    expect(result.keySections.map(s => s.passes[0]!.efforts[0]!.name)).toEqual(['Big', 'A', 'C'])
  })

  it('does not pad a plain course', () => {
    expect(facts({ lapKm: 10, profile: dense([[0, 0], [10000, 0]]) }).keySections).toEqual([])
  })
})
