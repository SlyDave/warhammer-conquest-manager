<script setup lang="ts">
import type { SelectMenuItem } from '@nuxt/ui'
import type { CardPage, CardSummary } from '#shared/api/cards'
import { FORMAT_SLUGS, type FormatSlug } from '#shared/rules'
import { formatAvailability, type FilterFormat } from '~/utils/card-filters'
import { FORMAT_LABELS } from '~/utils/deck-rules'
import { FACTIONS, FACTION_SLUGS, type FactionSlug } from '~/utils/factions'

interface PackList {
  items: {
    slug: string
    name: string
    official: boolean
    releaseOrder: number
    cycle: { source: string | null }
  }[]
}

useSeoMeta({
  title: 'Choose a warlord · Deck builder · Conquest Deckbuilder',
  description: 'Start a new Warhammer 40,000: Conquest deck by choosing its warlord.',
})

const {
  data: warlords,
  status,
  error,
  refresh,
} = await useFetch<CardPage>('/api/v1/cards', {
  key: 'builder-warlords',
  query: { type: 'warlord', pageSize: 100, sort: 'name' },
})
const { data: packs } = useLazyFetch<PackList>('/api/v1/packs', { key: 'packs' })
const { data: formats } = useLazyFetch<{ items: FilterFormat[] }>('/api/v1/formats', {
  key: 'formats',
})

const format = ref<FormatSlug>('apoka')
/** The packs ticked in the Pack filter; none means every pack in the format. */
const selectedPacks = ref<string[]>([])
const search = ref('')

const formatItems = FORMAT_SLUGS.map((slug) => ({ label: FORMAT_LABELS[slug], value: slug }))

// The format decides which packs exist for this deck: FFG allows only the official packs,
// Apoka and Anything Goes allow every pack (Apoka's bans are on cards, not packs). Until the
// formats load, FFG falls back to the packs' own official flag.
const packAllowed = computed<(pack: { slug: string; official: boolean }) => boolean>(() => {
  const rules = formats.value?.items.find((f) => f.slug === format.value)
  if (rules) {
    const allowed = formatAvailability(rules).packAllowed
    return (pack) => allowed(pack.slug)
  }
  return (pack) => format.value !== 'ffg' || pack.official
})
const legalPacks = computed(() =>
  [...(packs.value?.items ?? [])]
    .filter((p) => packAllowed.value(p))
    .sort((a, b) => a.releaseOrder - b.releaseOrder),
)
const legalPackSlugs = computed(() => new Set(legalPacks.value.map((p) => p.slug)))

/** The Pack options, grouped like the card filters: official FFG first, then each source. */
const packItems = computed<SelectMenuItem[][]>(() => {
  const official = legalPacks.value.filter((p) => p.official)
  const sources = [
    ...new Set(legalPacks.value.filter((p) => !p.official).map((p) => p.cycle.source ?? '')),
  ]
  const groups = [
    { label: 'Official – Fantasy Flight Games', packs: official },
    ...sources.map((source) => ({
      label: source ? `Unofficial – ${source}` : 'Unofficial',
      packs: legalPacks.value.filter((p) => !p.official && (p.cycle.source ?? '') === source),
    })),
  ].filter((g) => g.packs.length > 0)
  return groups.map((g) => [
    { type: 'label' as const, label: g.label },
    ...g.packs.map((p) => ({ label: p.name, value: p.slug })),
  ])
})

// A pack the new format does not allow is dropped from the selection.
watch(legalPackSlugs, (legal) => {
  if (!packs.value) return
  const kept = selectedPacks.value.filter((slug) => legal.has(slug))
  if (kept.length !== selectedPacks.value.length) selectedPacks.value = kept
})

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  const chosen = new Set(selectedPacks.value)
  return (warlords.value?.items ?? []).filter(
    (w) =>
      (chosen.size === 0 || chosen.has(w.pack.slug)) &&
      (!packs.value || legalPackSlugs.value.has(w.pack.slug)) &&
      (!q || w.name.toLowerCase().includes(q)),
  )
})

const groups = computed(() =>
  FACTION_SLUGS.map((faction) => ({
    faction,
    warlords: filtered.value.filter((w) => w.faction === faction),
  })).filter((g) => g.warlords.length > 0),
)

// The draft in progress (localStorage), offered for resuming.
const builder = useDeckBuilder()
onMounted(() => builder.hydrate())
const draft = computed(() => builder.draft.value)
const draftWarlord = computed(() => builder.warlord.value)
const draftCount = computed(() => builder.validation.value?.counts.total ?? 0)
const continueTo = computed(() =>
  draft.value?.key ? `/builder/${draft.value.key}` : '/builder/new',
)

function choose(w: CardSummary) {
  return navigateTo({ path: '/builder/new', query: { warlord: w.slug, format: format.value } })
}

function factionColour(f: FactionSlug) {
  return FACTIONS[f].color
}
</script>

<template>
  <div class="mx-auto max-w-(--ui-container) px-4 pt-8 sm:px-6 lg:px-8">
    <header class="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p class="eyebrow">Deck builder · Step one</p>
        <h1 class="stencil text-3xl sm:text-4xl">Choose your warlord</h1>
        <p class="mt-2 max-w-2xl text-toned">
          Every deck is led by a warlord, who brings a signature squad and decides which allies you
          may call upon.
        </p>
      </div>
      <BuilderImportDialog />
    </header>

    <ClientOnly>
      <PlatePanel
        v-if="draft && draftWarlord"
        :rivets="false"
        class="mb-6"
        data-testid="resume-draft"
      >
        <div class="flex flex-wrap items-center gap-4">
          <div class="w-14 shrink-0">
            <CardImage :slug="draftWarlord.slug" :name="draftWarlord.name" sizes="56px" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="eyebrow">{{ draft.dirty ? 'Unsaved draft' : 'Last deck opened' }}</p>
            <p class="font-semibold text-highlighted">
              {{ draft.name || 'Untitled deck' }}
              <span class="font-normal text-muted">· {{ draftWarlord.name }}</span>
            </p>
            <p class="text-sm text-muted">{{ draftCount }} cards towards the minimum of 50</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <UButton :to="continueTo" icon="i-fas-pen-to-square" label="Continue" />
            <UButton
              color="neutral"
              variant="ghost"
              icon="i-fas-trash"
              label="Discard"
              @click="builder.discard()"
            />
          </div>
        </div>
        <p v-if="draft.dirty && !draft.key" class="mt-3 text-xs text-muted">
          Choosing another warlord below starts a new deck and replaces this draft.
        </p>
      </PlatePanel>
    </ClientOnly>

    <div
      class="mb-6 flex flex-wrap items-end gap-3 border-b border-(--rule-soft) pb-4"
      role="search"
      aria-label="Filter warlords"
    >
      <UFormField label="Name" class="w-full sm:w-64">
        <UInput
          v-model="search"
          type="search"
          icon="i-fas-magnifying-glass"
          placeholder="Search warlords…"
          class="w-full"
        />
      </UFormField>
      <UFormField label="Format" class="w-40">
        <USelect v-model="format" :items="formatItems" class="w-full" data-testid="picker-format" />
      </UFormField>
      <UFormField label="Pack" class="w-full sm:w-64">
        <USelectMenu
          v-model="selectedPacks"
          :items="packItems"
          value-key="value"
          multiple
          placeholder="Every pack"
          :search-input="{ placeholder: 'Find a pack…' }"
          :loading="!packs"
          class="w-full"
          data-testid="picker-pack"
        />
      </UFormField>
      <p class="ms-auto font-mono text-sm tracking-wider text-toned uppercase" aria-live="polite">
        {{ filtered.length }} {{ filtered.length === 1 ? 'warlord' : 'warlords' }}
      </p>
    </div>

    <PlatePanel v-if="error" title="Transmission lost" eyebrow="Cogitator fault">
      <p class="text-muted">The warlords could not be loaded.</p>
      <UButton
        class="mt-4"
        icon="i-fas-rotate-left"
        label="Try again"
        color="neutral"
        variant="outline"
        @click="() => refresh()"
      />
    </PlatePanel>
    <div v-else-if="status === 'pending' && !warlords" class="grid place-items-center py-24">
      <ServoSkullLoader label="Mustering warlords…" />
    </div>
    <p v-else-if="groups.length === 0" class="py-12 text-center text-muted">
      No warlord matches these filters.
    </p>

    <div v-else class="space-y-10">
      <section
        v-for="group in groups"
        :key="group.faction"
        :aria-labelledby="`faction-${group.faction}`"
        :style="{ '--faction': factionColour(group.faction) }"
      >
        <h2
          :id="`faction-${group.faction}`"
          class="faction-heading mb-4 flex items-center gap-3 pb-2"
        >
          <span
            class="bevel grid size-9 place-items-center rounded-(--ui-radius)"
            :style="{ background: 'var(--faction)', color: FACTIONS[group.faction].onColor }"
          >
            <FactionGlyph :faction="group.faction" decorative class="size-5" />
          </span>
          <span class="stencil text-xl">{{ FACTIONS[group.faction].name }}</span>
          <span class="font-mono text-sm text-muted">{{ group.warlords.length }}</span>
        </h2>
        <ul
          class="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8"
        >
          <li v-for="w in group.warlords" :key="w.slug">
            <button
              type="button"
              class="warlord group block w-full rounded-(--ui-radius) text-start focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-plasma-300"
              :data-slug="w.slug"
              :aria-label="`Build a deck with ${w.name}`"
              @click="choose(w)"
            >
              <div class="relative transition-transform duration-150 group-hover:-translate-y-1">
                <CardImage
                  :slug="w.slug"
                  :name="w.name"
                  sizes="(min-width: 1280px) 200px, (min-width: 640px) 25vw, 45vw"
                />
                <BannedMarker v-if="w.banned" class="absolute top-2 right-2" />
                <span
                  class="warlord__cta bevel absolute inset-x-2 bottom-2 flex items-center justify-center gap-1.5 rounded-(--ui-radius) bg-ultramarine-600/95 py-1.5 text-xs font-semibold tracking-wider text-white uppercase opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                  aria-hidden="true"
                >
                  <UIcon name="i-fas-plus" class="size-3" /> Build
                </span>
              </div>
              <p
                class="mt-2 text-sm leading-snug font-semibold text-highlighted group-hover:text-primary"
              >
                {{ w.name }}
              </p>
              <p class="text-xs text-muted">{{ w.pack.name }}</p>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.faction-heading {
  border-bottom: 2px solid color-mix(in srgb, var(--faction) 70%, transparent);
}
</style>
