/**
 * The prediction behind the Timed field (`timedField.ts`): on one Ride, a
 * setup's time is a smooth function of its CdA and bike mass, as long as the
 * rolling resistance is the same. Nothing here times anything.
 */

export interface FitPoint {
  cdaM2: number
  massKg: number
}

/** `count` points spread as widely over (CdA, mass) as the field allows, `first` included. */
export function spreadPoints<T extends FitPoint>(points: readonly T[], first: T, count: number): T[] {
  const picked = [first]
  const nearest = points.map(() => Infinity)
  while (picked.length < Math.min(count, points.length)) {
    const last = picked[picked.length - 1]!
    let next = 0
    for (let index = 0; index < points.length; index++) {
      const distance = (cdaAxis(points[index]!) - cdaAxis(last)) ** 2 + (massAxis(points[index]!) - massAxis(last)) ** 2
      if (distance < nearest[index]!) nearest[index] = distance
      if (nearest[index]! > nearest[next]!) next = index
    }
    // Every point left sits on one already picked.
    if (nearest[next] === 0) break
    picked.push(points[next]!)
  }
  return picked
}

// The two axes, scaled so that a bike's range on either is about one unit.
const cdaAxis = (point: FitPoint) => (point.cdaM2 - 0.32) / 0.04
const massAxis = (point: FitPoint) => (point.massKg - 9) / 4

const terms = (point: FitPoint) => {
  const c = cdaAxis(point)
  const m = massAxis(point)
  return [1, c, m, c * c, c * m, m * m]
}

/** Keeps the equations solvable where the samples cannot tell two terms apart. */
const RIDGE = 1e-8

/** The least-squares quadratic in CdA and mass through the samples. Needs at least one. */
export function fitSurface(samples: readonly { point: FitPoint, value: number }[]): (point: FitPoint) => number {
  const size = 6
  const matrix = Array.from({ length: size }, () => new Array<number>(size + 1).fill(0))
  const mean = samples.reduce((sum, sample) => sum + sample.value, 0) / samples.length
  for (const { point, value } of samples) {
    const x = terms(point)
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) matrix[row]![column]! += x[row]! * x[column]!
      matrix[row]![size]! += x[row]! * (value - mean)
    }
  }
  for (let term = 1; term < size; term++) matrix[term]![term]! += RIDGE
  // Gauss-Jordan; the matrix is symmetric and positive, so no pivoting.
  for (let pivot = 0; pivot < size; pivot++) {
    for (let row = 0; row < size; row++) {
      if (row === pivot) continue
      const factor = matrix[row]![pivot]! / matrix[pivot]![pivot]!
      for (let column = pivot; column <= size; column++) matrix[row]![column]! -= factor * matrix[pivot]![column]!
    }
  }
  const coefficients = matrix.map((row, index) => row[size]! / row[index]!)
  return (point) => {
    const c = cdaAxis(point)
    const m = massAxis(point)
    return mean + coefficients[0]! + c * (coefficients[1]! + c * coefficients[3]! + m * coefficients[4]!)
      + m * (coefficients[2]! + m * coefficients[5]!)
  }
}
