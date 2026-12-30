import type { TargetSearch } from '../../shared/types/compare'
import { targetTimer, type TargetCandidate } from '../../shared/utils/targetSearch'

export type TargetWorkerRequest = { search: TargetSearch } | { start: number, batch: TargetCandidate[] }
export interface TargetWorkerResponse { start: number, seconds: number[] }

let time: ReturnType<typeof targetTimer>

addEventListener('message', ({ data }: MessageEvent<TargetWorkerRequest>) => {
  if ('search' in data) {
    time = targetTimer(data.search)
    return
  }
  postMessage({ start: data.start, seconds: data.batch.map(time) } satisfies TargetWorkerResponse)
})
