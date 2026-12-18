<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { CardFacets, CardPage, CardSummary } from '#shared/api/cards'
import { FACTION_NAMES } from '#shared/domain'
import { CARD_TYPE_LABELS, SORT_LABELS, costLabel } from '~/utils/card-meta'
import type { FilterFormat, ReleaseCycle } from '~/utils/card-filters'
import {
  PAGE_SIZE,
  activeFilterCount,
  emptySearchState,
  searchStateFromQuery,
  searchStateToApiQuery,
  searchStateToFacetQuery,
  searchStateToQuery,
  slugifyName,
  type CardSearchState,
  type CardSort,
  type CardView,
} from '~/utils/card-search'

const route = useRoute()
const state = computed(() => searchStateFromQuery(route.query))
// The collection filter needs an account; signed out, a shared `owned` link shows every card.
const { loggedIn } = useUser()
const apiState = computed(() => (loggedIn.value ? state.value : { ...state.value, owned: null }))
const apiQuery = computed(() => searchStateToApiQuery(apiState.value))

const { data, status, error, refresh } = await useFetch<CardPage>('/api/v1/cards', {
  key: 'card-search',
  query: apiQuery,
})
// Trait and keyword counts follow the other filters.
const facetQuery = computed(() => searchStateToFacetQuery(apiState.value))
const { data: facets } = useLazyFetch<CardFacets>('/api/v1/card-facets', {
  key: 'card-facets',
  query: facetQuery,
})
// Catalogue-wide totals ride along with the facets, for the trait tooltips in the table.
const traitCounts = computed(() => traitCountsFrom(facets.value))
const { data: cycles } = useLazyFetch<{ items: ReleaseCycle[] }>('/api/v1/cycles', {
  key: 'cycles',
})
const { data: formats } = useLazyFetch<{ items: FilterFormat[] }>('/api/v1/formats', {
  key: 'formats',
})

const items = computed<CardSummary[]>(() => data.value?.items ?? [])
const total = computed(() => data.value?.total ?? 0)
const pending = computed(() => status.value === 'pending')
const filtersOpen = ref(false)
const filterCount = computed(() => activeFilterCount(state.value))
const number = new Intl.NumberFormat('en-GB')

/** Writes a new state to the URL; any change but paging returns to page 1. */
function update(patch: Partial<CardSearchState>, options: { replace?: boolean } = {}) {
  const next: CardSearchState = { ...state.value, ...patch }
  if (!('page' in patch)) next.page = 1
  return navigateTo({ path: '/cards', query: searchStateToQuery(next) }, options)
}
function reset() {
  const fresh = emptySearchState()
  fresh.view = state.value.view
  fresh.q = state.value.q
  return navigateTo({ path: '/cards', query: searchStateToQuery(fresh) })
}

// Search box: debounced into the URL; kept in step when the URL changes (back/forward).
const searchText = ref(state.value.q)
let debounce: ReturnType<typeof setTimeout> | undefined
watch(
  () => state.value.q,
  (q) => {
    if (q !== searchText.value.trim()) searchText.value = q
  },
)
watch(searchText, (value) => {
  clearTimeout(debounce)
  const q = value.trim()
  if (q === state.value.q) return
  debounce = setTimeout(() => {
    // Refining an existing search replaces the history entry instead of adding one per pause.
    void update({ q }, { replace: state.value.q !== '' && q !== '' })
  }, 350)
})
onBeforeUnmount(() => clearTimeout(debounce))

/** Enter: an exact card name or slug goes straight to that card, as on the old site. */
async function submitSearch() {
  clearTimeout(debounce)
  const q = searchText.value.trim()
  if (q) {
    const lower = q.toLowerCase()
    const slug = slugifyName(q)
    const found = await $fetch<CardPage>('/api/v1/cards', { query: { q, pageSize: 10 } }).catch(
      () => null,
    )
    const hit = found?.items.find(
      (c) => c.name.toLowerCase() === lower || c.slug === lower || c.slug === slug,
    )
    if (hit) return navigateTo(`/cards/${hit.slug}`)
  }
  if (q !== state.value.q) return update({ q })
}

const sortItems = computed(() =>
  (Object.keys(SORT_LABELS) as CardSort[])
    .filter((key) => key !== 'relevance' || state.value.q)
    .map((key) => ({ label: SORT_LABELS[key], value: key })),
)
const sortModel = computed({
  get: () => state.value.sort ?? (state.value.q ? 'relevance' : 'name'),
  set: (sort: CardSort) => void update({ sort }),
})
function setView(view: CardView) {
  void update({ view, page: state.value.page })
}

const pageTo = (page: number) => ({
  path: '/cards',
  query: searchStateToQuery({ ...state.value, page }),
})
const range = computed(() => {
  const start = (state.value.page - 1) * PAGE_SIZE + 1
  return { start, end: Math.min(total.value, start + items.value.length - 1) }
})

// New page of results: bring the top of the results into view.
const resultsTop = useTemplateRef<HTMLElement>('resultsTop')
watch(
  () => state.value.page,
  () => {
    if (
      import.meta.client &&
      resultsTop.value &&
      resultsTop.value.getBoundingClientRect().top < 0
    ) {
      resultsTop.value.scrollIntoView({ block: 'start' })
    }
  },
)

const columns: TableColumn<CardSummary>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'faction', header: 'Faction' },
  { accessorKey: 'type', header: 'Type' },
  {
    accessorKey: 'cost',
    header: 'Cost',
    meta: { class: { th: 'text-center', td: 'text-center' } },
  },
  {
    accessorKey: 'command',
    header: 'Cmd',
    meta: { class: { th: 'text-center', td: 'text-center' } },
  },
  {
    accessorKey: 'attack',
    header: 'Atk',
    meta: { class: { th: 'text-center', td: 'text-center' } },
  },
  {
    accessorKey: 'health',
    header: 'HP',
    meta: { class: { th: 'text-center', td: 'text-center' } },
  },
  {
    accessorKey: 'shields',
    header: 'Shd',
    meta: { class: { th: 'text-center', td: 'text-center' } },
  },
  { accessorKey: 'traits', header: 'Traits' },
  { id: 'pack', header: 'Pack' },
]
const STAT_COLUMNS = ['cost', 'command', 'attack', 'health', 'shields'] as const
const cellValue = (card: CardSummary, stat: (typeof STAT_COLUMNS)[number]) =>
  stat === 'cost' ? costLabel(card) : card[stat]

const title = computed(() => (state.value.q ? `Cards matching “${state.value.q}”` : 'Cards'))
useSeoMeta({
  title: () => `${title.value} · Conquest Deckbuilder`,
  description:
    'Search every Warhammer 40,000: Conquest card by name, faction, type, traits, keywords, pack and statistics.',
})
</script>

<template>
  <div class="mx-auto max-w-(--ui-container) px-4 pt-8 sm:px-6 lg:px-8">
    <header class="mb-6">
      <p class="eyebrow">The card archive</p>
      <h1 class="stencil text-3xl sm:text-4xl">Cards</h1>
    </header>

    <div class="grid gap-8 lg:grid-cols-[17.5rem_minmax(0,1fr)]">
      <aside class="hidden lg:block" aria-label="Card filters">
        <PlatePanel
          :rivets="false"
          class="sticky top-[calc(var(--ui-header-height)+1rem)] max-h-[calc(100dvh-var(--ui-header-height)-2rem)] overflow-y-auto overscroll-contain"
        >
          <CardFilterPanel
            :state="state"
            :cycles="cycles?.items"
            :facets="facets"
            :formats="formats?.items"
            @update="update"
            @reset="reset"
          />
        </PlatePanel>
      </aside>

      <section aria-labelledby="results-heading" class="min-w-0">
        <form role="search" class="flex gap-2" @submit.prevent="submitSearch">
          <UInput
            v-model="searchText"
            type="search"
            icon="i-fas-magnifying-glass"
            size="xl"
            placeholder="Search by name, trait or rules text…"
            aria-label="Search cards"
            class="flex-1"
            data-testid="card-search-input"
            :loading="pending"
            autocomplete="off"
          />
          <UButton type="submit" size="xl" label="Search" class="hidden sm:inline-flex" />
        </form>
        <p class="mt-1.5 text-xs text-dimmed">
          Press Enter on an exact card name to go straight to that card.
        </p>

        <div
          ref="resultsTop"
          class="mt-5 flex scroll-mt-[calc(var(--ui-header-height)+1rem)] flex-wrap items-center justify-between gap-3 border-b border-(--rule-soft) pb-3"
        >
          <div class="flex items-center gap-3">
            <UButton
              class="lg:hidden"
              color="neutral"
              variant="outline"
              icon="i-fas-sliders"
              :label="filterCount ? `Filters (${filterCount})` : 'Filters'"
              data-testid="open-filters"
              @click="filtersOpen = true"
            />
            <h2
              id="results-heading"
              class="font-mono text-sm tracking-wider text-toned uppercase"
              aria-live="polite"
              data-testid="result-count"
            >
              <template v-if="data">
                <span class="text-highlighted">{{ number.format(total) }}</span>
                {{ total === 1 ? 'card' : 'cards' }}
                <span v-if="total > PAGE_SIZE" class="hidden sm:inline text-dimmed">
                  · {{ number.format(range.start) }}–{{ number.format(range.end) }}</span
                >
              </template>
              <template v-else>Searching…</template>
            </h2>
          </div>
          <div class="flex items-center gap-2">
            <USelect
              v-model="sortModel"
              :items="sortItems"
              size="sm"
              aria-label="Sort by"
              class="w-36"
              data-testid="sort-select"
            />
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              :icon="
                state.order === 'desc' ? 'i-fas-arrow-down-wide-short' : 'i-fas-arrow-up-short-wide'
              "
              :aria-label="
                state.order === 'desc'
                  ? 'Descending: switch to ascending'
                  : 'Ascending: switch to descending'
              "
              @click="update({ order: state.order === 'desc' ? 'asc' : 'desc' })"
            />
            <div class="ms-1 flex" role="group" aria-label="View">
              <UButton
                size="sm"
                icon="i-fas-grid-2"
                :color="state.view === 'grid' ? 'primary' : 'neutral'"
                :variant="state.view === 'grid' ? 'solid' : 'outline'"
                aria-label="Image grid"
                :aria-pressed="state.view === 'grid' ? 'true' : 'false'"
                class="rounded-e-none"
                @click="setView('grid')"
              />
              <UButton
                size="sm"
                icon="i-fas-table-list"
                :color="state.view === 'table' ? 'primary' : 'neutral'"
                :variant="state.view === 'table' ? 'solid' : 'outline'"
                aria-label="Table"
                :aria-pressed="state.view === 'table' ? 'true' : 'false'"
                class="rounded-s-none"
                data-testid="view-table"
                @click="setView('table')"
              />
            </div>
          </div>
        </div>

        <!-- Error -->
        <PlatePanel v-if="error" class="mt-6" title="Transmission lost" eyebrow="Cogitator fault">
          <p class="text-muted">
            The card archive could not be reached. Check your connection and try again.
          </p>
          <UButton
            class="mt-4"
            icon="i-fas-rotate-left"
            label="Try again"
            color="neutral"
            variant="outline"
            @click="() => refresh()"
          />
        </PlatePanel>

        <!-- First load -->
        <div v-else-if="!data && pending" class="grid place-items-center py-24">
          <ServoSkullLoader label="Consulting the archive…" />
        </div>

        <!-- Empty -->
        <PlatePanel
          v-else-if="data && total === 0"
          class="mt-6"
          title="No cards found"
          eyebrow="Archive search"
          data-testid="empty-state"
        >
          <p class="text-muted">
            No card matches
            <template v-if="state.q">“{{ state.q }}”</template>
            <template v-else>these filters</template>. Try fewer filters or a shorter search.
          </p>
          <div class="mt-4 flex flex-wrap gap-2">
            <UButton
              v-if="filterCount > 0"
              icon="i-fas-rotate-left"
              label="Clear filters"
              color="neutral"
              variant="outline"
              @click="reset"
            />
            <UButton
              v-if="state.q"
              icon="i-fas-xmark"
              label="Clear search"
              color="neutral"
              variant="outline"
              @click="searchText = ''"
            />
          </div>
        </PlatePanel>

        <!-- Results -->
        <div
          v-else
          class="relative mt-6 transition-opacity"
          :class="pending ? 'opacity-50' : ''"
          :aria-busy="pending ? 'true' : 'false'"
        >
          <div
            v-if="pending"
            class="pointer-events-none absolute inset-x-0 top-10 z-10 flex justify-center"
          >
            <ServoSkullLoader size="sm" label="Searching…" />
          </div>

          <ul
            v-if="state.view === 'grid'"
            class="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
            data-testid="card-grid"
          >
            <li v-for="(card, i) in items" :key="card.id">
              <CardTile :card="card" :eager="i < 6" />
            </li>
          </ul>

          <UTable
            v-else
            :data="items"
            :columns="columns"
            class="w-full"
            data-testid="card-table"
            :ui="{ td: 'px-2.5 py-2', th: 'px-2.5 py-2.5' }"
          >
            <template #name-cell="{ row }">
              <NuxtLink
                :to="`/cards/${row.original.slug}`"
                class="flex min-w-44 items-center gap-2 font-semibold whitespace-normal text-highlighted hover:text-primary"
              >
                <span class="min-w-0">{{ row.original.name }}</span>
                <UIcon
                  v-if="row.original.unique"
                  name="i-fas-star"
                  class="size-3 shrink-0 text-gilt-400"
                  aria-label="Unique"
                />
                <BannedMarker v-if="row.original.banned" compact />
              </NuxtLink>
            </template>
            <template #faction-cell="{ row }">
              <span class="flex items-center gap-1.5 whitespace-nowrap">
                <FactionGlyph
                  :faction="row.original.faction"
                  decorative
                  class="size-4"
                  :style="{ color: `var(--color-faction-${row.original.faction})` }"
                />
                <span class="hidden 2xl:inline">{{ FACTION_NAMES[row.original.faction] }}</span>
                <span class="sr-only 2xl:hidden">{{ FACTION_NAMES[row.original.faction] }}</span>
              </span>
            </template>
            <template #type-cell="{ row }">
              {{ CARD_TYPE_LABELS[row.original.type] }}
            </template>
            <template v-for="stat in STAT_COLUMNS" :key="stat" #[`${stat}-cell`]="{ row }">
              <span
                class="font-mono tabular-nums"
                :class="cellValue(row.original, stat) === null ? 'text-dimmed' : ''"
                >{{ cellValue(row.original, stat) ?? '–' }}</span
              >
            </template>
            <template #traits-cell="{ row }">
              <span class="block min-w-36 whitespace-normal text-muted">
                <template v-for="(trait, i) in row.original.traits" :key="trait"
                  ><template v-if="i">, </template
                  ><TraitTip :trait="trait" :counts="traitCounts" :focusable="false"
                    ><span class="cursor-help">{{ trait }}</span></TraitTip
                  ></template
                ><template v-if="!row.original.traits.length">–</template>
              </span>
            </template>
            <template #pack-cell="{ row }">
              <span class="flex min-w-32 flex-wrap items-center gap-1.5 text-muted">
                <span class="whitespace-normal">{{ row.original.pack.name }}</span>
                <ReleaseBadge :cycle="row.original.cycle" compact size="xs" />
              </span>
            </template>
          </UTable>

          <div v-if="total > PAGE_SIZE" class="mt-8 flex justify-center">
            <UPagination
              :page="state.page"
              :items-per-page="PAGE_SIZE"
              :total="total"
              :to="pageTo"
              :sibling-count="1"
              show-edges
            />
          </div>
        </div>
      </section>
    </div>

    <USlideover
      v-model:open="filtersOpen"
      side="left"
      title="Filter cards"
      :description="`${number.format(total)} ${total === 1 ? 'card matches' : 'cards match'}`"
    >
      <template #body>
        <CardFilterPanel
          :state="state"
          :cycles="cycles?.items"
          :facets="facets"
          :formats="formats?.items"
          bare
          @update="update"
          @reset="reset"
        />
      </template>
      <template #footer>
        <UButton
          block
          :label="`Show ${number.format(total)} ${total === 1 ? 'card' : 'cards'}`"
          @click="filtersOpen = false"
        />
      </template>
    </USlideover>
  </div>
</template>
