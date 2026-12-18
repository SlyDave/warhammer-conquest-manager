<script setup lang="ts">
import type { CardFacets } from '#shared/api/cards'
import type { LegalCard } from '#shared/api/decks'
import type { CardType } from '#shared/domain'
import type { z } from 'zod'
import { CARD_TYPE_LABELS, costLabel } from '~/utils/card-meta'
import {
  formatAvailability,
  restrictToFormat,
  type FilterFormat,
  type ReleaseCycle,
} from '~/utils/card-filters'
import {
  activeFilterCount,
  emptySearchState,
  searchStateToApiQuery,
  searchStateToFacetQuery,
  type CardSearchState,
} from '~/utils/card-search'
import { TOOLTIP_UI } from '~/utils/stat-help'

type LegalCardItem = z.infer<typeof LegalCard>
interface LegalPage {
  items: LegalCardItem[]
  total: number
  page: number
  pageSize: number
}

/**
 * The builder's card browser: the card search filters over GET /api/v1/cards/legal for the
 * deck's warlord, ally, pledge and format, with +/− buttons for each card.
 */
const emit = defineEmits<{ notice: [message: string] }>()
const builder = useDeckBuilder()
const draft = computed(() => builder.draft.value)

const PAGE_SIZE = 30
const state = ref<CardSearchState>(emptySearchState())
const showIllegal = ref(false)
const filtersOpen = ref(false)
const searchText = ref('')

let debounce: ReturnType<typeof setTimeout> | undefined
watch(searchText, (value) => {
  clearTimeout(debounce)
  debounce = setTimeout(() => update({ q: value.trim() }), 300)
})
onBeforeUnmount(() => clearTimeout(debounce))

function update(patch: Partial<CardSearchState>) {
  const next = { ...state.value, ...patch }
  if (!('page' in patch)) next.page = 1
  state.value = next
}
function reset() {
  const fresh = emptySearchState()
  fresh.q = state.value.q
  state.value = fresh
}

const QUICK_TYPES: CardType[] = ['army', 'attachment', 'event', 'support']
function toggleType(type: CardType) {
  const has = state.value.type.includes(type)
  update({ type: has ? state.value.type.filter((t) => t !== type) : [...state.value.type, type] })
}
const pledgesOnly = computed(() => state.value.isPledge === true)

// The collection filter needs an account (the builder can be used signed out).
const { loggedIn } = useUser()
const apiState = computed(() => (loggedIn.value ? state.value : { ...state.value, owned: null }))

// "Owned cards only" is remembered between visits, so a player building from their own
// collection does not have to switch it on for every deck.
const ownedOnlyCookie = useCookie<boolean>('builder-owned-only', {
  default: () => false,
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
})
if (ownedOnlyCookie.value) state.value.owned = true
const ownedOnly = computed({
  get: () => state.value.owned === true,
  set: (on: boolean) => update({ owned: on ? true : null }),
})
watch(
  () => state.value.owned,
  (owned) => (ownedOnlyCookie.value = owned === true),
)

const query = computed(() => {
  const d = draft.value
  const base = searchStateToApiQuery(apiState.value)
  return {
    ...base,
    pageSize: PAGE_SIZE,
    warlord: d?.warlord ?? '',
    format: d?.format ?? 'apoka',
    ...(d?.allyFaction ? { ally: d.allyFaction } : {}),
    ...(d?.pledge ? { pledge: d.pledge } : {}),
    ...(showIllegal.value ? { includeIllegal: 'true' } : {}),
  }
})

const { data, status, error, refresh } = useFetch<LegalPage>('/api/v1/cards/legal', {
  query,
  server: false,
  immediate: !!draft.value?.warlord,
  watch: [query],
})
const deckFormat = computed(() => draft.value?.format ?? 'apoka')
// Trait and keyword counts follow the filters and the deck's format.
const facetQuery = computed(() => ({
  ...searchStateToFacetQuery(apiState.value),
  format: deckFormat.value,
}))
const { data: facets } = useLazyFetch<CardFacets>('/api/v1/card-facets', {
  key: 'builder-card-facets',
  query: facetQuery,
  server: false,
})
// Catalogue-wide totals ride along with the facets, for the trait tooltips in each row.
const traitCounts = computed(() => traitCountsFrom(facets.value))
const { data: cycles } = useLazyFetch<{ items: ReleaseCycle[] }>('/api/v1/cycles', {
  key: 'cycles',
  server: false,
})
const { data: formats } = useLazyFetch<{ items: FilterFormat[] }>('/api/v1/formats', {
  key: 'formats',
  server: false,
})
const format = computed(() => formats.value?.items.find((f) => f.slug === deckFormat.value))
const availability = computed(() => formatAvailability(format.value))

// The deck's format rules some filters out: clear them when it (or the catalogue) changes.
watch(
  [format, () => cycles.value?.items],
  () => {
    if (!format.value) return
    const patch = restrictToFormat(state.value, cycles.value?.items ?? [], format.value)
    if (Object.keys(patch).length > 0) update(patch)
  },
  { immediate: true },
)

const items = computed(() => data.value?.items ?? [])
const total = computed(() => data.value?.total ?? 0)
const pending = computed(() => status.value === 'pending')
const filterCount = computed(() => activeFilterCount(state.value))

// Remember every listed card so the deck can show and validate it.
watch(items, (list) => builder.remember(list.map((i) => i.card)), { immediate: true })

function add(item: LegalCardItem) {
  const result = builder.add(item.card)
  if (!result.ok && result.reason) emit('notice', result.reason)
}

const listTop = useTemplateRef<HTMLElement>('listTop')
watch(
  () => state.value.page,
  () => listTop.value?.scrollIntoView({ block: 'nearest' }),
)
</script>

<template>
  <section aria-labelledby="browser-heading" class="flex min-h-0 flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <h2 id="browser-heading" class="stencil text-lg">Cards</h2>
      <p class="font-mono text-xs tracking-wider text-toned uppercase" aria-live="polite">
        <template v-if="data">{{ total }} {{ total === 1 ? 'card' : 'cards' }}</template>
        <template v-else-if="pending">Searching…</template>
      </p>
    </div>

    <div class="flex gap-2" role="search">
      <UInput
        v-model="searchText"
        type="search"
        icon="i-fas-magnifying-glass"
        placeholder="Name, trait or text…"
        aria-label="Search cards to add"
        class="flex-1"
        :loading="pending"
        data-testid="builder-search"
      />
      <UButton
        color="neutral"
        variant="outline"
        icon="i-fas-sliders"
        :label="filterCount ? `Filters (${filterCount})` : 'Filters'"
        @click="filtersOpen = true"
      />
    </div>

    <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Card type">
      <UButton
        v-for="type in QUICK_TYPES"
        :key="type"
        size="xs"
        :color="state.type.includes(type) ? 'primary' : 'neutral'"
        :variant="state.type.includes(type) ? 'solid' : 'outline'"
        :label="CARD_TYPE_LABELS[type]"
        :aria-pressed="state.type.includes(type) ? 'true' : 'false'"
        @click="toggleType(type)"
      />
      <UTooltip
        :ui="TOOLTIP_UI"
        :text="availability.pledgeReason ?? ''"
        :disabled="!availability.pledgeReason"
      >
        <span>
          <UButton
            size="xs"
            :color="pledgesOnly ? 'primary' : 'neutral'"
            :variant="pledgesOnly ? 'solid' : 'outline'"
            label="Pledges"
            :disabled="!availability.pledges"
            :aria-pressed="pledgesOnly ? 'true' : 'false'"
            :aria-description="availability.pledgeReason ?? undefined"
            @click="update({ isPledge: pledgesOnly ? null : true })"
          />
        </span>
      </UTooltip>
      <UButton
        v-if="builder.needsSynapse.value"
        size="xs"
        :color="state.type.includes('synapse') ? 'primary' : 'neutral'"
        :variant="state.type.includes('synapse') ? 'solid' : 'outline'"
        label="Synapse"
        :aria-pressed="state.type.includes('synapse') ? 'true' : 'false'"
        @click="toggleType('synapse')"
      />
      <div class="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <USwitch
          v-if="loggedIn"
          v-model="ownedOnly"
          size="sm"
          label="Owned cards only"
          data-testid="owned-only"
        />
        <USwitch
          v-model="showIllegal"
          size="sm"
          label="Show illegal cards"
          data-testid="show-illegal"
        />
      </div>
    </div>

    <div ref="listTop" class="scroll-mt-24" />
    <PlatePanel v-if="error" :rivets="false" title="Cards could not be loaded">
      <UButton
        icon="i-fas-rotate-left"
        label="Try again"
        color="neutral"
        variant="outline"
        @click="() => refresh()"
      />
    </PlatePanel>
    <div v-else-if="!data && pending" class="grid place-items-center py-16">
      <ServoSkullLoader size="sm" label="Consulting the archive…" />
    </div>
    <p
      v-else-if="data && total === 0 && apiState.owned === true"
      class="py-10 text-center text-sm text-muted"
      data-testid="owned-empty"
    >
      No card you own matches. Try fewer filters, turn off “Owned cards only”, or
      <NuxtLink to="/collection" class="link">choose the packs you own</NuxtLink>.
    </p>
    <p v-else-if="data && total === 0" class="py-10 text-center text-sm text-muted">
      No card matches. Try fewer filters, or show illegal cards to see why one is missing.
    </p>

    <ul
      v-else
      class="plate divide-y divide-(--rule-soft) transition-opacity"
      :class="pending ? 'opacity-60' : ''"
      data-testid="browser-list"
    >
      <li
        v-for="item in items"
        :key="item.card.slug"
        class="browser-row flex items-center gap-3 px-3 py-1.5"
        :class="[item.legal ? '' : 'is-illegal', builder.quantity(item.card.slug) ? 'in-deck' : '']"
        :data-slug="item.card.slug"
      >
        <div class="w-8 shrink-0">
          <CardImage :slug="item.card.slug" :name="item.card.name" sizes="32px" />
        </div>
        <div class="min-w-0 flex-1">
          <p class="flex items-center gap-1.5 text-sm font-semibold text-highlighted">
            <FactionGlyph
              :faction="item.card.faction"
              decorative
              class="size-3.5 shrink-0"
              :style="{ color: `var(--color-faction-${item.card.faction})` }"
            />
            <DeckCardPreview :slug="item.card.slug" :name="item.card.name" side="right" />
            <UIcon
              v-if="item.card.unique"
              name="i-fas-star"
              class="size-3 shrink-0 text-gilt-400"
              aria-label="Unique"
            />
            <BannedMarker v-if="item.card.banned" compact />
          </p>
          <p class="truncate text-xs text-muted">
            {{ CARD_TYPE_LABELS[item.card.type] }}
            <template v-if="item.card.isPledge"> · Pledge</template>
            <template v-if="costLabel(item.card) !== null">
              · Cost {{ costLabel(item.card) }}</template
            >
            <template v-if="item.card.traits.length">
              ·
              <template v-for="(trait, i) in item.card.traits" :key="trait"
                ><template v-if="i">, </template
                ><TraitTip :trait="trait" :counts="traitCounts" :focusable="false"
                  ><span class="cursor-help">{{ trait }}</span></TraitTip
                ></template
              >
            </template>
          </p>
          <p v-if="!item.legal" class="mt-0.5 text-xs text-error" data-testid="illegal-reason">
            {{ item.illegalReason }}
          </p>
          <p v-else-if="item.warnings.length" class="mt-0.5 text-xs text-warning">
            {{ item.warnings[0] }}
          </p>
        </div>
        <div v-if="item.legal" class="flex shrink-0 items-center gap-1">
          <template v-if="item.card.isPledge || item.card.type === 'synapse'">
            <UButton
              v-if="builder.quantity(item.card.slug) > 0"
              size="xs"
              color="neutral"
              variant="outline"
              icon="i-fas-xmark"
              :aria-label="`Remove ${item.card.name} from its slot`"
              @click="builder.remove(item.card.slug)"
            />
            <UButton
              v-else
              size="xs"
              icon="i-fas-plus"
              label="Use"
              :aria-label="`Use ${item.card.name}`"
              @click="add(item)"
            />
          </template>
          <template v-else>
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              icon="i-fas-minus"
              :disabled="builder.quantity(item.card.slug) === 0"
              :aria-label="`Remove a copy of ${item.card.name}`"
              @click="builder.remove(item.card.slug)"
            />
            <span
              class="w-10 text-center font-mono text-sm tabular-nums"
              :class="builder.quantity(item.card.slug) ? 'text-highlighted' : 'text-dimmed'"
              :aria-label="`${builder.quantity(item.card.slug)} of ${item.maxCopies} copies`"
              >{{ builder.quantity(item.card.slug) }}/{{ item.maxCopies }}</span
            >
            <UButton
              size="xs"
              icon="i-fas-plus"
              :disabled="builder.quantity(item.card.slug) >= item.maxCopies"
              :aria-label="`Add a copy of ${item.card.name}`"
              data-testid="add-card"
              @click="add(item)"
            />
          </template>
        </div>
      </li>
    </ul>

    <div v-if="total > PAGE_SIZE" class="flex justify-center">
      <UPagination
        :page="state.page"
        :items-per-page="PAGE_SIZE"
        :total="total"
        :sibling-count="1"
        size="sm"
        @update:page="(page: number) => update({ page })"
      />
    </div>

    <USlideover v-model:open="filtersOpen" side="left" title="Filter cards">
      <template #body>
        <CardFilterPanel
          :state="state"
          :cycles="cycles?.items"
          :facets="facets"
          :formats="formats?.items"
          :locked-format="deckFormat"
          bare
          @update="update"
          @reset="reset"
        />
      </template>
      <template #footer>
        <UButton
          block
          :label="`Show ${total} ${total === 1 ? 'card' : 'cards'}`"
          @click="filtersOpen = false"
        />
      </template>
    </USlideover>
  </section>
</template>

<style scoped>
.browser-row.in-deck {
  background: color-mix(in srgb, var(--color-gilt-400) 7%, transparent);
  box-shadow: inset 3px 0 0 var(--color-gilt-400);
}
.browser-row.is-illegal > div:first-child {
  opacity: 0.45;
  filter: grayscale(0.8);
}
</style>
