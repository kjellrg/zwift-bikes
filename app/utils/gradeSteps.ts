/**
 * The one gradient language of a ranking page's course section: the four
 * steps that colour a Key section and, uphill, the finish profile.
 */

/** Steepest first. Under the last step a stretch reads as flat. */
export const GRADE_STEPS = [
  { step: 4, minPercent: 8, label: '8%+', stroke: 'stroke-grade-4', fill: 'fill-grade-4', bg: 'bg-grade-4' },
  { step: 3, minPercent: 6, label: '6–8%', stroke: 'stroke-grade-3', fill: 'fill-grade-3', bg: 'bg-grade-3' },
  { step: 2, minPercent: 4, label: '4–6%', stroke: 'stroke-grade-2', fill: 'fill-grade-2', bg: 'bg-grade-2' },
  { step: 1, minPercent: 2, label: '2–4%', stroke: 'stroke-grade-1', fill: 'fill-grade-1', bg: 'bg-grade-1' }
] as const

/** 0 is everything under the first step, descents included. */
export type GradeStep = 0 | typeof GRADE_STEPS[number]['step']

export function gradeStep(percent: number): GradeStep {
  return GRADE_STEPS.find(entry => percent >= entry.minPercent - 1e-6)?.step ?? 0
}
