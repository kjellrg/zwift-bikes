/**
 * How one garage tab lists its catalog: the category filter, the owned-only
 * switch, which rows sit under "In your garage" and which brands are open.
 *
 * A row must not move while the rider is using it, so what counts as owned
 * HERE is a snapshot, taken when the list is built - on open, and when the
 * search, the category or the owned-only switch changes. Marking a row writes
 * the garage and leaves the list alone.
 */
export function useGarageList<T extends { name: string }>(list: {
  /** The catalog rows as last answered, already narrowed by the search. */
  items: Readonly<Ref<T[] | undefined>>
  /** The search term those rows are asked with. */
  search: Readonly<Ref<string>>
  keyOf: (item: T) => string
  categoryOf: (item: T) => string
  /** The keys the garage holds right now. */
  ownedKeys: () => string[]
}) {
  const category = ref('all')
  const ownedOnly = ref(false)
  const listedAsOwned = shallowRef(new Set<string>())
  const isListedAsOwned = (item: T) => listedAsOwned.value.has(list.keyOf(item))

  // A search opens every brand it matches, so it keeps its own record of
  // what the rider closed: clearing it goes back to what they had open before.
  const searching = ref(false)
  const opened = ref(new Set<string>())
  const closedInSearch = ref(new Set<string>())

  function build() {
    listedAsOwned.value = new Set(list.ownedKeys())
  }

  // On the answer arriving rather than on the typing, so the old rows are not
  // all thrown open while the search is still on its way.
  watch(list.items, () => {
    searching.value = list.search.value !== ''
    closedInSearch.value = new Set()
    build()
  })
  watch([category, ownedOnly], build)

  const visible = computed(() => (list.items.value ?? []).filter(item =>
    (category.value === 'all' || list.categoryOf(item) === category.value)
    && (!ownedOnly.value || isListedAsOwned(item))
  ))
  const grouped = computed(() => groupGarage(visible.value, isListedAsOwned))

  const isOpen = (brand: string) => searching.value
    ? !closedInSearch.value.has(brand)
    : opened.value.has(brand)

  function toggle(brand: string) {
    const brands = searching.value ? closedInSearch.value : opened.value
    if (brands.has(brand)) brands.delete(brand)
    else brands.add(brand)
  }

  /** Why the list is empty, naming the filter when it may be the filter's doing. */
  function noMatchText(noun: string) {
    if (category.value === 'all') return `No ${noun} match your search.`
    return list.search.value
      ? `No ${noun} match your search and filters.`
      : `No ${noun} match your filters.`
  }

  return {
    category,
    ownedOnly,
    visible,
    grouped,
    /** Whether the list was built with anything owned in this tab. */
    ownsCollection: computed(() => listedAsOwned.value.size > 0),
    isOpen,
    toggle,
    noMatchText,
    build
  }
}
