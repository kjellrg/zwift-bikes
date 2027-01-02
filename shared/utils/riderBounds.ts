/**
 * What counts as a usable rider profile, everywhere a profile enters the
 * system: the API's query schemas 400 outside these bounds
 * (`server/utils/apiQuerySchemas.ts`), the MCP server's `parseRiderProfile`
 * rejects with them by name, and `useRiderProfile` clamps its persisted
 * values into them on load so a stored profile can never produce a request
 * the API refuses. One definition, so the three can't drift.
 *
 * The bounds are strictly wider than anything the site's own controls can
 * produce (weight slider 40-130, height 100-220, power slider 100-1500 W) -
 * they exist to reject nonsense like `weightKg=1e9`, not to police
 * realistic riders.
 *
 * `wkg` survives for one caller only: the MCP server's external contract,
 * where riders state their power in W/kg. (The recommend schemas' `wkg`
 * query alias is gone - issue #186.) `powerW` is its image across the weight
 * bounds (0.3 x 30 = 9, 15 x 200 = 3000), so any wkg -> watts conversion
 * that caller produces can never land outside `powerW`.
 */
export const RIDER_BOUNDS = {
  weightKg: { min: 30, max: 200 },
  heightCm: { min: 100, max: 220 },
  wkg: { min: 0.3, max: 15 },
  powerW: { min: 9, max: 3000 }
} as const

/** The weight and height sliders' own ranges: wide enough for any rider, not for a stray digit. */
export const WEIGHT_KG_RANGE = { min: 40, max: 130, step: 1 } as const
export const HEIGHT_CM_RANGE = { min: 100, max: 220, step: 1 } as const

/**
 * The power sliders' own ranges, in watts. Sprint segments get a wider range
 * (and their own persisted value - see `useRiderProfile`): a sprint effort is
 * a different physical quantity from race-pace power, and dragging one must
 * never move the other.
 */
export const POWER_W_RANGE = { min: 100, max: 500, step: 5 } as const
export const SPRINT_POWER_W_RANGE = { min: 100, max: 1500, step: 10 } as const

/**
 * The rider every page starts from before a profile is loaded: the values
 * `useRiderProfile` seeds its state with, which are therefore the values the
 * prerendered HTML - and the markdown twin `server/utils/markdown/` serves
 * beside it - is rendered for. Here rather than in the composable because
 * the Worker has to rank the same phantom rider the prerender pass did, and
 * a second copy of the numbers is a second place for the two to disagree.
 */
export const DEFAULT_WEIGHT_KG = 75
export const DEFAULT_HEIGHT_CM = 175

/** Same watts as the old default of 3.0 W/kg at the 75 kg default weight. */
export const DEFAULT_POWER_W = 225
/**
 * ~8 W/kg at the default weight - a modest human sprint. Deliberately not
 * seeded from `DEFAULT_POWER_W`: ranking a sprint at race-pace watts would
 * make the sprint page's first render meaningless.
 */
export const DEFAULT_SPRINT_POWER_W = 600

export function clampWeightKg(value: number): number {
  return Math.min(WEIGHT_KG_RANGE.max, Math.max(WEIGHT_KG_RANGE.min, Math.round(value)))
}

export function clampHeightCm(value: number): number {
  return Math.min(HEIGHT_CM_RANGE.max, Math.max(HEIGHT_CM_RANGE.min, Math.round(value)))
}

export function clampPowerW(value: number): number {
  return Math.min(POWER_W_RANGE.max, Math.max(POWER_W_RANGE.min, Math.round(value)))
}

export function clampSprintPowerW(value: number): number {
  return Math.min(SPRINT_POWER_W_RANGE.max, Math.max(SPRINT_POWER_W_RANGE.min, Math.round(value)))
}

/**
 * Resolves the persisted rider power from a `zwift-bikes:rider-profile`
 * localStorage payload, migrating pre-watt payloads that stored `wkg`
 * instead. An explicit `powerW` always wins; a legacy `wkg` converts at the
 * (already-loaded) rider weight. Returns undefined when the payload carries
 * neither, leaving the caller's default in place.
 */
export function storedPowerW(parsed: Record<string, unknown>, weightKg: number): number | undefined {
  if (typeof parsed.powerW === 'number') return clampPowerW(parsed.powerW)
  if (typeof parsed.wkg === 'number') return clampPowerW(Math.round(parsed.wkg * weightKg))
  return undefined
}
