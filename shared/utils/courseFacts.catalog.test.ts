import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from './catalog'
import { courseFacts } from './courseFacts'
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
    finish: 'Last 300 m: +4.7%',
    windows: ['+1%', '+4.7%'],
    sections: ['Ramp · 140 m at +6.5% · ends at the line']
  },
  {
    example: 'finely sampled finish, approach told apart from the line',
    route: 'tire-bouchon',
    laps: 1,
    spacing: { samples: 175, medianGapM: 204, widestGapM: 5824 },
    finish: 'Uphill approach, flat finish.',
    windows: ['+4.2%', '+3.5%', '+3.2%', '-1.9%'],
    sections: [
      'Petit KOM · 2.7 km at +4% · ends 31.1 km to go',
      'Climb · 800 m at +3.2%, ramp +6.5% over 240 m · ends 2.2 km to go',
      'Ramp · 260 m at +6.6% · then after 210 m: Ramp · 180 m at +6.6% · ends 130 m to go'
    ]
  },
  {
    // The known exclusion: one straight 4.6 km chord ends the lap.
    example: 'flat, too coarsely sampled to describe the finish',
    route: 'tempus-fugit',
    laps: 1,
    spacing: { samples: 13, medianGapM: 649, widestGapM: 4621 },
    finish: 'Finish elevation unavailable.',
    windows: [],
    sections: []
  },
  {
    example: 'rolling, flat finish after two late efforts',
    route: 'greater-london-8',
    laps: 1,
    spacing: { samples: 80, medianGapM: 228, widestGapM: 2275 },
    finish: 'Last 300 m: +0.1%',
    windows: ['+0.3%', '+0.1%', '+0.1%'],
    sections: [
      'Box Hill · 3 km at +4.3% · then after 550 m: Ramp · 200 m at +8.1% · ends 4.8 km to go',
      'Ramp · 180 m at +6.1% · ends 1.6 km to go'
    ]
  },
  {
    example: 'mountain, gravel before the summit finish',
    route: 'road-to-sky',
    laps: 1,
    spacing: { samples: 61, medianGapM: 247, widestGapM: 1009 },
    finish: 'Last 500 m: +6.9%',
    windows: ['+7.4%', '+6.9%'],
    sections: [
      'Gravel · 3.4 km · ends 12.8 km to go',
      'Alpe du Zwift · 12.4 km at +8.5%, ramp +9.2% over 1.1 km · ends 20 m to go'
    ]
  },
  {
    example: 'gravel, with a Lead-in',
    route: 'jungle-circuit',
    laps: 1,
    spacing: { samples: 27, medianGapM: 286, widestGapM: 989 },
    finish: 'Last 500 m: +0.6%',
    windows: ['-0.3%', '+0.6%'],
    sections: [
      'Gravel · 2.7 km · ends 4.6 km to go',
      'Climb · 500 m at +3% · then after 450 m: Ramp · 110 m at +7.3% · ends 4.3 km to go',
      'Gravel · 4.3 km · ends at the line'
    ]
  },
  {
    example: 'multi-lap',
    route: 'hilly-route',
    laps: 3,
    spacing: { samples: 40, medianGapM: 209, widestGapM: 949 },
    finish: 'Last 500 m: -0.6%',
    windows: ['-1.4%', '-0.6%'],
    sections: ['Zwift KOM · 890 m at +5%, ramp +6.5% over 280 m · 3 passes · ends 7.4 km to go']
  },
  {
    // Too gentle on its published 3.6% to stand alone: measured ramps find all six passes.
    example: 'repeated short kicker within one lap',
    route: 'glasgow-crit-six',
    laps: 1,
    spacing: { samples: 91, medianGapM: 151, widestGapM: 693 },
    finish: 'Last 500 m: +0.1%',
    windows: ['-0.6%', '+0.1%'],
    sections: ['The Clyde Kicker · 130 m at +6.2% · 6 passes · ends 1.7 km to go']
  }
]

describe('course facts on catalog courses', () => {
  it.each(FIXTURES)('$example: $route', ({ route: slug, laps, spacing, finish, windows, sections }) => {
    const route = getRouteBySlug(slug)!
    const profile = route.terrain.elevationProfile!
    const gaps = profile.slice(1).map((point, i) => point.distanceM - profile[i]!.distanceM).sort((a, b) => a - b)
    const result = courseFacts(rideForRoute(route, laps))

    expect({ samples: profile.length, medianGapM: Math.round(gaps[gaps.length >> 1]!), widestGapM: Math.round(gaps.at(-1)!) }).toEqual(spacing)
    expect(result.finish.headline).toBe(finish)
    expect(result.finish.windows.filter(w => w.gradePercent !== undefined).map(w => w.text.split(': ')[1])).toEqual(windows)
    expect(result.keySections.map(s => s.text)).toEqual(sections)
  })

  it('draws Makuri 40\'s measured finish unbroken across samples over 1 km apart', () => {
    const { profile } = courseFacts(rideForRoute(getRouteBySlug('makuri-40')!, 1)).finish

    expect(profile.map(stretch => [stretch[0]!.toGoM, stretch.at(-1)!.toGoM])).toEqual([[5000, 0]])
  })
})
