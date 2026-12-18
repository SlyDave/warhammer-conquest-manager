<script setup lang="ts">
import type { z } from 'zod'
import type { PackDetail } from '#shared/api/catalogue'
import {
  CARD_TYPES,
  COLLECTION_MAX_COPIES,
  FACTIONS,
  FACTION_NAMES,
  PACK_KIND_NAMES,
} from '#shared/domain'
import { CARD_TYPE_LABELS, costLabel } from '~/utils/card-meta'
import { unofficialTag } from '~/utils/card-filters'
import { copiesLabel, setPackCopies } from '~/utils/collection'

type Detail = z.infer<typeof PackDetail>
type Entry = Detail['cards'][number]

const route = useRoute()
const slug = computed(() => String(route.params.slug ?? ''))

const { data: pack, error } = await useFetch<Detail>(
  () => `/api/v1/packs/${encodeURIComponent(slug.value)}`,
  { key: `pack-${slug.value}` },
)
if (error.value || !pack.value) {
  const status = error.value?.statusCode ?? 404
  throw createError({
    statusCode: status,
    statusMessage: status === 404 ? 'Pack not found' : 'The pack manifest could not be reached',
    fatal: true,
  })
}
const p = computed(() => pack.value!)

// ---- Contents ------------------------------------------------------------------------------

type GroupBy = 'faction' | 'type'
const groupBy = ref<GroupBy>('type')
const view = ref<'grid' | 'list'>('grid')

const typeRank = (e: Entry) => CARD_TYPES.indexOf(e.card.type)
const byTypeThenName = (a: Entry, b: Entry) =>
  typeRank(a) - typeRank(b) || a.card.name.localeCompare(b.card.name, 'en-GB')

const groups = computed(() => {
  const entries = p.value.cards
  if (groupBy.value === 'faction') {
    return FACTIONS.map((faction) => ({
      key: faction,
      label: FACTION_NAMES[faction],
      faction,
      entries: entries.filter((e) => e.card.faction === faction).sort(byTypeThenName),
    })).filter((g) => g.entries.length > 0)
  }
  return CARD_TYPES.map((type) => ({
    key: type,
    label: CARD_TYPE_LABELS[type],
    faction: null,
    entries: entries
      .filter((e) => e.card.type === type)
      .sort(
        (a, b) =>
          FACTIONS.indexOf(a.card.faction) - FACTIONS.indexOf(b.card.faction) ||
          a.card.name.localeCompare(b.card.name, 'en-GB'),
      ),
  })).filter((g) => g.entries.length > 0)
})
const copies = (entries: Entry[]) => entries.reduce((n, e) => n + (e.quantity ?? 0), 0)

const groupItems = [
  { label: 'Card type', value: 'type' },
  { label: 'Faction', value: 'faction' },
]

// ---- Collection ----------------------------------------------------------------------------

const { owned, loggedIn, load, save } = useCollection()
const toast = useToast()
const saving = ref(false)
onMounted(() => {
  if (loggedIn.value) load().catch(() => undefined)
})
watch(loggedIn, (on) => {
  if (on) load().catch(() => undefined)
})

const ownedCopies = computed(() => owned.value?.[p.value.slug] ?? 0)
const copyOptions = Array.from({ length: COLLECTION_MAX_COPIES + 1 }, (_, n) => n)

async function setOwned(n: number) {
  if (!owned.value || saving.value || n === ownedCopies.value) return
  saving.value = true
  try {
    await save(setPackCopies(owned.value, p.value.slug, n))
    toast.add({
      title: n > 0 ? `${p.value.name} added to your collection` : `${p.value.name} removed`,
      description: n > 0 ? `You own ${copiesLabel(n)}.` : undefined,
      color: 'success',
      icon: 'i-fas-circle-check',
    })
  } catch {
    toast.add({
      title: 'Your collection was not saved',
      description: 'Please try again in a moment.',
      color: 'error',
      icon: 'i-fas-triangle-exclamation',
    })
  } finally {
    saving.value = false
  }
}

const siblingIndex = computed(() => p.value.siblings.findIndex((s) => s.slug === p.value.slug))
const previous = computed(() => p.value.siblings[siblingIndex.value - 1] ?? null)
const next = computed(() => p.value.siblings[siblingIndex.value + 1] ?? null)

useSeoMeta({
  title: () => `${p.value.name} · Packs · Conquest Deckbuilder`,
  description: () =>
    `${p.value.name} (${PACK_KIND_NAMES[p.value.kind]}, ${p.value.cycle.name}): the ${p.value.cardCount} cards in the box, with how many copies of each.`,
})
</script>

<template>
  <div class="mx-auto max-w-(--ui-container) px-4 pt-6 pb-16 sm:px-6 lg:px-8">
    <UButton
      to="/packs"
      icon="i-fas-arrow-left"
      label="All packs & cycles"
      color="neutral"
      variant="link"
      class="mb-4 -ms-2.5"
    />

    <header class="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p class="eyebrow">
          {{ PACK_KIND_NAMES[p.kind] }}
          <template v-if="p.siblings.length > 1"> · {{ p.cycle.name }}</template>
          <template v-if="!p.cycle.official"> {{ unofficialTag(p.cycle) }}</template>
        </p>
        <h1 class="stencil text-3xl sm:text-4xl">
          <ReleaseSymbol :cycle="p.cycle.slug" class="me-1 text-primary" />{{ p.name }}
        </h1>
        <dl class="mt-3 flex flex-wrap gap-x-6 gap-y-1 font-mono text-sm">
          <div class="flex gap-1.5">
            <dt class="text-muted">Cards</dt>
            <dd class="text-highlighted">{{ p.cardCount }}</dd>
          </div>
          <div class="flex gap-1.5">
            <dt class="text-muted">In the box</dt>
            <dd class="text-highlighted">{{ p.copyCount }}</dd>
          </div>
          <div v-if="p.planets.length" class="flex gap-1.5">
            <dt class="text-muted">Planets</dt>
            <dd class="text-highlighted">{{ p.planets.length }}</dd>
          </div>
        </dl>
      </div>
      <ReleaseBadge :cycle="p.cycle" />
    </header>

    <nav
      v-if="p.siblings.length > 1"
      aria-label="Packs in this cycle"
      class="mb-6 flex flex-wrap gap-2"
    >
      <UButton
        v-for="s in p.siblings"
        :key="s.slug"
        :to="`/packs/${s.slug}`"
        :label="s.name"
        size="sm"
        :color="s.slug === p.slug ? 'primary' : 'neutral'"
        :variant="s.slug === p.slug ? 'solid' : 'outline'"
        :aria-current="s.slug === p.slug ? 'page' : undefined"
      />
    </nav>

    <PlatePanel class="mb-8" title="Your collection" eyebrow="Munitorum ledger">
      <div v-if="loggedIn" class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex flex-wrap items-center gap-3">
          <span :id="`owned-label-${p.slug}`" class="text-sm text-muted">Copies you own</span>
          <UFieldGroup :aria-labelledby="`owned-label-${p.slug}`" data-testid="owned-copies">
            <UButton
              v-for="n in copyOptions"
              :key="n"
              :label="n === 0 ? 'None' : String(n)"
              size="sm"
              :color="ownedCopies === n ? 'primary' : 'neutral'"
              :variant="ownedCopies === n ? 'solid' : 'outline'"
              :aria-pressed="ownedCopies === n"
              :disabled="!owned || saving"
              @click="setOwned(n)"
            />
          </UFieldGroup>
        </div>
        <UButton
          to="/collection"
          icon="i-fas-box-open"
          label="Manage my collection"
          color="neutral"
          variant="ghost"
        />
      </div>
      <p v-else class="text-sm text-muted">
        <NuxtLink :to="`/sign-in?redirect=/packs/${p.slug}`" class="text-primary hover:underline"
          >Sign in</NuxtLink
        >
        to mark this pack as one you own, then filter the card list and deck builder to your
        collection.
      </p>
    </PlatePanel>

    <section aria-labelledby="contents-heading">
      <div
        class="mb-6 flex flex-wrap items-end justify-between gap-3 border-b-2 border-gilt-400/60 pb-3"
      >
        <div>
          <p class="eyebrow">Contents</p>
          <h2 id="contents-heading" class="stencil text-2xl sm:text-3xl">What’s in the box</h2>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <USelect
            v-model="groupBy"
            :items="groupItems"
            value-key="value"
            size="sm"
            aria-label="Group cards by"
            class="w-36"
            data-testid="group-by"
          >
            <template #leading><span class="text-xs text-muted">By</span></template>
          </USelect>
          <UFieldGroup>
            <UButton
              icon="i-fas-grid-2"
              size="sm"
              aria-label="Show as images"
              :aria-pressed="view === 'grid'"
              :color="view === 'grid' ? 'primary' : 'neutral'"
              :variant="view === 'grid' ? 'solid' : 'outline'"
              @click="view = 'grid'"
            />
            <UButton
              icon="i-fas-table-list"
              size="sm"
              aria-label="Show as a list"
              :aria-pressed="view === 'list'"
              :color="view === 'list' ? 'primary' : 'neutral'"
              :variant="view === 'list' ? 'solid' : 'outline'"
              @click="view = 'list'"
            />
          </UFieldGroup>
          <UButton
            :to="`/cards?pack=${p.slug}`"
            icon="i-fas-magnifying-glass"
            label="Search these cards"
            size="sm"
            color="neutral"
            variant="ghost"
          />
        </div>
      </div>

      <div class="space-y-10">
        <section
          v-for="g in groups"
          :key="g.key"
          :aria-labelledby="`group-${g.key}`"
          :data-group="g.key"
        >
          <h3
            :id="`group-${g.key}`"
            class="stencil mb-4 flex items-center gap-2 text-lg sm:text-xl"
          >
            <FactionGlyph
              v-if="g.faction"
              :faction="g.faction"
              decorative
              class="size-5"
              :style="{ color: `var(--color-faction-${g.faction})` }"
            />
            {{ g.label }}
            <span class="font-mono text-sm tracking-normal text-muted normal-case"
              >{{ g.entries.length }} cards · {{ copies(g.entries) }} in the box</span
            >
          </h3>

          <ul v-if="view === 'grid'" class="flex flex-wrap gap-x-4 gap-y-5">
            <li v-for="e in g.entries" :key="e.card.slug">
              <CardThumbLink
                :slug="e.card.slug"
                :name="e.card.name"
                :quantity="e.quantity ?? undefined"
              />
            </li>
          </ul>
          <table v-else class="pack-list w-full table-fixed text-sm">
            <thead class="sr-only sm:not-sr-only">
              <tr class="text-left text-xs tracking-wider text-muted uppercase">
                <th scope="col" class="w-12 py-1.5 pe-2 text-right font-normal">Qty</th>
                <th scope="col" class="py-1.5 font-normal">Card</th>
                <th scope="col" class="hidden w-40 py-1.5 font-normal sm:table-cell">
                  {{ groupBy === 'faction' ? 'Type' : 'Faction' }}
                </th>
                <th scope="col" class="w-14 py-1.5 text-right font-normal">Cost</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="e in g.entries" :key="e.card.slug" class="border-t border-default">
                <td class="py-1.5 pe-2 text-right font-mono text-highlighted">
                  {{ e.quantity === null ? '–' : `${e.quantity}×` }}
                </td>
                <td class="py-1.5">
                  <NuxtLink
                    :to="`/cards/${e.card.slug}`"
                    class="font-semibold text-highlighted hover:text-primary"
                    >{{ e.card.name }}</NuxtLink
                  >
                </td>
                <td class="hidden py-1.5 text-muted sm:table-cell">
                  {{
                    groupBy === 'faction'
                      ? CARD_TYPE_LABELS[e.card.type]
                      : FACTION_NAMES[e.card.faction]
                  }}
                </td>
                <td class="py-1.5 text-right font-mono text-muted">
                  {{ costLabel(e.card) ?? '–' }}
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </section>

    <section v-if="p.planets.length" class="mt-14" aria-labelledby="planets-heading">
      <div class="mb-6 border-b-2 border-gilt-400/60 pb-3">
        <p class="eyebrow">Also in the box</p>
        <h2 id="planets-heading" class="stencil text-2xl sm:text-3xl">Planets</h2>
      </div>
      <ul class="grid grid-cols-2 gap-x-5 gap-y-6 md:grid-cols-3 xl:grid-cols-5">
        <li v-for="planet in p.planets" :key="planet.slug">
          <NuxtLink
            :to="`/planets/${planet.slug}`"
            class="group block rounded-(--ui-radius) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-plasma-300"
          >
            <PlanetImage
              :slug="planet.slug"
              :name="planet.name"
              class="transition-transform duration-150 group-hover:-translate-y-1"
              sizes="(min-width: 1280px) 240px, (min-width: 768px) 33vw, 50vw"
            />
            <span class="mt-2 block font-semibold text-highlighted group-hover:text-primary">{{
              planet.name
            }}</span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <nav
      v-if="previous || next"
      aria-label="Previous and next pack"
      class="mt-14 flex flex-wrap justify-between gap-3 border-t border-default pt-6"
    >
      <UButton
        v-if="previous"
        :to="`/packs/${previous.slug}`"
        icon="i-fas-chevron-left"
        :label="previous.name"
        color="neutral"
        variant="ghost"
      />
      <span v-else />
      <UButton
        v-if="next"
        :to="`/packs/${next.slug}`"
        trailing-icon="i-fas-chevron-right"
        :label="next.name"
        color="neutral"
        variant="ghost"
      />
    </nav>
  </div>
</template>
