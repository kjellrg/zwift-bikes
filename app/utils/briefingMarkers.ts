import type { CourseFacts } from '#shared/utils/courseFacts'

/** Where the Course hero numbers a Briefing's Key sections: the middle of each pass. */
export function briefingMarkers(facts: CourseFacts | undefined) {
  return facts?.keySections.flatMap(section => section.passes.map(pass => ({ number: section.number, atM: (pass.fromM + pass.toM) / 2 })))
}
