/** Display wording and rounding for course facts. Facts are classified before they are rounded. */

/** What an effort with no name of its own is called. */
export const EFFORT_LABEL = { climb: 'Climb', ramp: 'Ramp', gravel: 'Gravel' }

export function distanceText(metres: number): string {
  if (Math.round(metres / 10) * 10 < 1000) return `${Math.round(metres / 10) * 10} m`
  return `${Math.round(metres / 100) / 10} km`
}

export function gradeText(percent: number): string {
  const rounded = Math.round(percent * 10) / 10
  return `${rounded > 0 ? '+' : ''}${rounded === 0 ? 0 : rounded}%`
}
