import type { TargetSearch } from '#shared/types/compare'
import { quickestIndex, targetCandidates } from '#shared/utils/targetSearch'
import type { TargetWorkerRequest, TargetWorkerResponse } from '../workers/targetSearch.worker'

/** Small enough that progress moves about once a second on the longest Rides. */
const BATCH = 25
const MAX_WORKERS = 8

/**
 * Times every candidate across a pool of workers and resolves to the quickest
 * one's id. Aborting `signal` ends the workers and rejects.
 */
export function searchTarget(search: TargetSearch, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<string> {
  const candidates = targetCandidates(search)
  const seconds = new Array<number>(candidates.length)
  const count = Math.max(1, Math.min(MAX_WORKERS, (navigator.hardwareConcurrency || 2) - 1, Math.ceil(candidates.length / BATCH)))
  const workers: Worker[] = []

  return new Promise<string>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })

    let next = 0
    let done = 0
    const send = (worker: Worker, message: TargetWorkerRequest) => worker.postMessage(message)
    const feed = (worker: Worker) => {
      if (next >= candidates.length) return
      send(worker, { start: next, batch: candidates.slice(next, next + BATCH) })
      next += BATCH
    }
    onProgress(0, candidates.length)
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('../workers/targetSearch.worker.ts', import.meta.url), { type: 'module' })
      workers.push(worker)
      worker.onerror = () => reject(new Error('The target search worker failed'))
      worker.onmessage = ({ data }: MessageEvent<TargetWorkerResponse>) => {
        data.seconds.forEach((value, offset) => (seconds[data.start + offset] = value))
        done += data.seconds.length
        onProgress(done, candidates.length)
        if (done === candidates.length) resolve(candidates[quickestIndex(seconds)]!.id)
        else feed(worker)
      }
      send(worker, { search })
      feed(worker)
    }
  }).finally(() => workers.forEach(worker => worker.terminate()))
}
