import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from './catalog'
import { courseFacts } from './courseFacts'
import { finishLabel } from './courseFinish'
import { passText } from './courseKeySections'
import { rideForRoute } from './recommendRide'

/**
 * The calibration examples for the course facts: real catalog courses, the
 * Ride asked for, how finely their lap is sampled and what a rider should be
 * told. A failure after a data refresh is a prompt to read the new wording
 * against the course, not to paste it in.
 *
 * Calibrated December 2026 (see also `windowGrade` and `RAMP_WINDOWS_M`): a
 * grade may rest on no sample gap wider than its own window. With median gaps
 * near 200 m most courses cannot resolve the last 100 m, so the headline names
 * the shortest supported span instead of describing approach and line.
 */
const FIXTURES = [
  {
    // The last samples are 138 m apart: no 100 m grade, but a measured ramp.
    example: 'flat approach with a late kick',
    route: 'the-6-train-rev',
    laps: 1,
    spacing: { samples: 26, medianGapM: 207, widestGapM: 677 },
    finish: { name: 'Finish', detail: 'Last 300 m: +4.7%' },
    windows: ['+1%', '+4.7%'],
    sections: [{ passes: ['Ramp · 140 m at +6.5%'], toGoM: 0 }]
  },
  {
    example: 'finely sampled finish, approach told apart from the line',
    route: 'tire-bouchon',
    laps: 1,
    spacing: { samples: 175, medianGapM: 204, widestGapM: 5824 },
    finish: { name: 'Flat finish', detail: 'Uphill approach', when: 'Last 300 m: +3.2%' },
    windows: ['+4.2%', '+3.5%', '+3.2%', '-1.9%'],
    sections: [
      { passes: ['Petit KOM · 2.7 km at +4%'], toGoM: 31121 },
      { passes: ['Climb · 800 m at +3.2%, ramp +6.5% over 240 m'], toGoM: 2185 },
      { passes: ['Ramp · 260 m at +6.6% · then after 210 m: Ramp · 180 m at +6.6%'], toGoM: 126 }
    ]
  },
  {
    // The known exclusion: one straight 4.6 km chord ends the lap.
    example: 'flat, too coarsely sampled to describe the finish',
    route: 'tempus-fugit',
    laps: 1,
    spacing: { samples: 13, medianGapM: 649, widestGapM: 4621 },
    finish: { name: 'Finish', detail: 'Gradient not measured' },
    windows: [],
    sections: []
  },
  {
    example: 'rolling, flat finish after two late efforts',
    route: 'greater-london-8',
    laps: 1,
    spacing: { samples: 80, medianGapM: 228, widestGapM: 2275 },
    finish: { name: 'Finish', detail: 'Last 300 m: +0.1%' },
    windows: ['+0.3%', '+0.1%', '+0.1%'],
    sections: [
      { passes: ['Box Hill · 3 km at +4.3% · then after 550 m: Ramp · 200 m at +8.1%'], toGoM: 4832 },
      { passes: ['Ramp · 180 m at +6.1%'], toGoM: 1584 }
    ]
  },
  {
    example: 'mountain, gravel before the summit finish',
    route: 'road-to-sky',
    laps: 1,
    spacing: { samples: 61, medianGapM: 247, widestGapM: 1009 },
    finish: { name: 'Finish', detail: 'Last 500 m: +6.9%' },
    windows: ['+7.4%', '+6.9%'],
    sections: [
      { passes: ['Gravel · 3.4 km'], toGoM: 12795 },
      { passes: ['Alpe du Zwift · 12.4 km at +8.5%, ramp +9.2% over 1.1 km'], toGoM: 15 }
    ]
  },
  {
    example: 'gravel, with a Lead-in',
    route: 'jungle-circuit',
    laps: 1,
    spacing: { samples: 27, medianGapM: 286, widestGapM: 989 },
    finish: { name: 'Finish', detail: 'Last 500 m: +0.6%' },
    windows: ['-0.3%', '+0.6%'],
    sections: [
      { passes: ['Gravel · 2.7 km'], toGoM: 4560 },
      { passes: ['Climb · 500 m at +3% · then after 450 m: Ramp · 110 m at +7.3%'], toGoM: 4278 },
      { passes: ['Gravel · 4.3 km'], toGoM: 0 }
    ]
  },
  {
    example: 'multi-lap',
    route: 'hilly-route',
    laps: 3,
    spacing: { samples: 40, medianGapM: 209, widestGapM: 949 },
    finish: { name: 'Finish', detail: 'Last 500 m: -0.6%' },
    windows: ['-1.4%', '-0.6%'],
    sections: [{ passes: Array(3).fill('Zwift KOM · 890 m at +5%, ramp +6.5% over 280 m'), toGoM: 7359 }]
  },
  {
    // Too gentle on its published 3.6% to stand alone: measured ramps find all six passes.
    example: 'repeated short kicker within one lap',
    route: 'glasgow-crit-six',
    laps: 1,
    spacing: { samples: 91, medianGapM: 151, widestGapM: 693 },
    finish: { name: 'Finish', detail: 'Last 500 m: +0.1%' },
    windows: ['-0.6%', '+0.1%'],
    sections: [{ passes: ['+6.2%', '+6.7%', '+7.3%', '+6.8%', '+7.2%', '+6.2%'].map((grade, i) => `The Clyde Kicker · ${[130, 130, 120, 130, 110, 130][i]} m at ${grade}`), toGoM: 1652 }]
  }
]

describe('course facts on catalog courses', () => {
  it.each(FIXTURES)('$example: $route', ({ route: slug, laps, spacing, finish, windows, sections }) => {
    const route = getRouteBySlug(slug)!
    const profile = route.terrain.elevationProfile!
    const gaps = profile.slice(1).map((point, i) => point.distanceM - profile[i]!.distanceM).sort((a, b) => a - b)
    const result = courseFacts(rideForRoute(route, laps))

    expect({ samples: profile.length, medianGapM: Math.round(gaps[gaps.length >> 1]!), widestGapM: Math.round(gaps.at(-1)!) }).toEqual(spacing)
    expect(finishLabel(result.finish)).toEqual(finish)
    expect(result.finish.windows.filter(w => w.gradePercent !== undefined).map(w => w.text.split(': ')[1])).toEqual(windows)
    expect(result.keySections.map(s => ({ passes: s.passes.map(passText), toGoM: Math.round(s.distanceToGoM) }))).toEqual(sections)
  })

  it('draws Makuri 40\'s measured finish unbroken across samples over 1 km apart', () => {
    const { profile } = courseFacts(rideForRoute(getRouteBySlug('makuri-40')!, 1)).finish

    expect(profile.map(stretch => [stretch[0]!.toGoM, stretch.at(-1)!.toGoM])).toEqual([[5000, 0]])
  })
})
