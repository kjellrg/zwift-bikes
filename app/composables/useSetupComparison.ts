import type { InjectionKey, Ref } from 'vue'

/** A shortcut into the comparison, resolved to a Target effort on the Applied Ride. */
export type CompareShortcut
  = { id: string }
    | { fromM: number, toM: number }
    | { climbSlug: string, fromKm: number }

/** The manual pair, each side a `frameId:wheelKey`; a link may name only one. */
export interface ComparePins { a?: string, b?: string }

/** Longer than any id a page of ours writes. */
const PARAM_MAX_LENGTH = 100

export const setupComparisonKey = Symbol('setup-comparison') as InjectionKey<ReturnType<typeof createState>>

function createState(preferred: Ref<boolean>) {
  const open = ref(false)
  const targetId = ref<string>()
  const pins = ref<ComparePins>()
  const shortcut = ref<CompareShortcut>()
  const jumps = ref(0)
  const linked = ref(false)
  const revealed = ref(false)
  const showBriefing = computed(() => preferred.value || revealed.value)

  return {
    open,
    targetId,
    pins,
    shortcut,
    /** Counts shortcuts taken, so the panel can bring itself into view. */
    jumps,
    linked,
    revealed,
    showBriefing,
    /** A shared comparison is waiting on a rider who has this Briefing hidden. */
    linkPending: computed(() => linked.value && !showBriefing.value),
    reveal: () => {
      revealed.value = true
    },
    jump(to: CompareShortcut, pair?: ComparePins) {
      if (pair) pins.value = pair
      shortcut.value = to
      open.value = true
      jumps.value++
    }
  }
}

/**
 * The page's Setup comparison (see `CONTEXT.md`): what is open and chosen,
 * carried in the URL with the Shared view and never stored. It also answers
 * whether the Briefing shows: the rider's preference, or a shared comparison
 * they asked to see for this visit.
 */
export function useSetupComparison(page: 'route' | 'race', slug: () => string) {
  const state = createState(useBriefingVisibility(page))
  provide(setupComparisonKey, state)
  const { param, replaceQuery } = useUrlState(useRoute(), useRouter())
  const bounded = (key: string) => param(key)?.slice(0, PARAM_MAX_LENGTH)

  onMounted(() => {
    watch(slug, () => {
      const target = bounded('compare')
      const a = bounded('a')
      const b = bounded('b')
      state.targetId.value = target
      state.pins.value = target && (a || b) ? { a, b } : undefined
      state.shortcut.value = undefined
      state.linked.value = target !== undefined
      state.open.value = target !== undefined
      state.revealed.value = false
    }, { immediate: true })

    watch([state.open, state.targetId, state.pins], ([open, target, pins]) => {
      const shared = open ? target : undefined
      replaceQuery({ compare: shared, a: shared && pins?.a, b: shared && pins?.b })
    })
  })

  return state
}
