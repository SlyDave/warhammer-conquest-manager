<script setup lang="ts">
import type { CardDetail } from '#shared/api/cards'
import { FACTION_NAMES } from '#shared/domain'
import { CARD_TYPE_LABELS, LOYALTY_LABELS, costLabel, keywordLabel } from '~/utils/card-meta'
import { cardImageUrl, type CardImageVariant } from '~/utils/card-images'
import { rulesTextToPlain } from '~/utils/rules-text'
import { unofficialTag } from '~/utils/card-filters'
import { factionHelp, LOYALTY_HELP, STAT_HELP, TOOLTIP_UI } from '~/utils/stat-help'
import { diffWords } from '~/utils/word-diff'

interface FormatList {
  items: { slug: string; name: string; description: string | null; bannedCount: number }[]
}

const route = useRoute()
const param = computed(() => String(route.params.slug ?? ''))

const { data: card, error } = await useFetch<CardDetail>(
  () => `/api/v1/cards/${encodeURIComponent(param.value)}`,
  { key: `card-${param.value}` },
)
if (error.value || !card.value) {
  const status = error.value?.statusCode ?? 404
  throw createError({
    statusCode: status,
    statusMessage: status === 404 ? 'Card not found' : 'The card archive could not be reached',
    fatal: true,
  })
}
// Old-site codes (and any other alias) answer with the canonical slug: move there for good.
if (card.value.slug !== param.value) {
  await navigateTo(`/cards/${card.value.slug}`, { redirectCode: 301, replace: true })
}

const { data: formats } = useLazyFetch<FormatList>('/api/v1/formats', { key: 'formats' })
// How many cards share each trait, for the trait tooltips.
const traitCounts = useTraitCounts()

const c = computed(() => card.value!)

// Image side: front, bloodied (warlords) or the Apoka errata printing.
const variant = ref<CardImageVariant>('front')
watch(param, () => (variant.value = 'front'))
const variants = computed(() => {
  const list: { value: CardImageVariant; label: string; icon: string }[] = [
    { value: 'front', label: c.value.type === 'warlord' ? 'Hale' : 'Original', icon: 'i-fas-eye' },
  ]
  if (c.value.images.bloodied)
    list.push({ value: 'bloodied', label: 'Bloodied', icon: 'i-fas-droplet' })
  if (c.value.images.errataApoka) {
    list.push({ value: 'errata-apoka', label: 'Apoka errata', icon: 'i-fas-file-pen' })
  }
  return list
})

const stats = computed(() =>
  (
    [
      ['cost', costLabel(c.value)],
      ['command', c.value.command],
      ['attack', c.value.attack],
      ['health', c.value.health],
      ['shield', c.value.shields],
    ] as const
  ).filter(([, v]) => v !== null),
)

const seal = computed(() => (c.value.loyalty === 'common' ? null : LOYALTY_LABELS[c.value.loyalty]))

// Errata: one row per changed field, with a word diff for text.
const FIELD_LABELS: Record<string, string> = {
  text: 'Card text',
  cost: 'Cost',
  command: 'Command',
  attack: 'Attack',
  health: 'Hit points',
  shields: 'Shields',
  traits: 'Traits',
  loyalty: 'Loyalty',
}
const SOURCE_LABELS: Record<string, string> = { apoka: 'Apoka' }
function fieldValue(value: unknown): string {
  if (value === null || value === undefined) return '–'
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}
const errata = computed(() =>
  c.value.errata.map((e) => ({
    ...e,
    sourceLabel: SOURCE_LABELS[e.source] ?? e.source,
    rows: Object.entries(e.changes).map(([field, after]) => {
      const before = (c.value as unknown as Record<string, unknown>)[field]
      return {
        field,
        label: FIELD_LABELS[field] ?? field.charAt(0).toUpperCase() + field.slice(1),
        before: fieldValue(before),
        after: fieldValue(after),
        diff: field === 'text' ? diffWords(fieldValue(before), fieldValue(after)) : null,
      }
    }),
  })),
)

const banStatus = computed(() => {
  const banned = new Map(c.value.bans.map((b) => [b.format.slug, b]))
  const all =
    formats.value?.items ??
    c.value.bans.map((b) => ({ ...b.format, description: null, bannedCount: 0 }))
  return all.map((f) => ({ slug: f.slug, name: f.name, ban: banned.get(f.slug) ?? null }))
})

// Count one view per page visit (client only, fire and forget).
onMounted(() => {
  void $fetch(`/api/v1/cards/${encodeURIComponent(c.value.slug)}/view`, { method: 'POST' }).catch(
    () => undefined,
  )
})

// "Add to deck": warlords start a deck; other cards go into the draft in progress.
const builder = useDeckBuilder()
const toast = useToast()
const hasDraft = ref(false)
onMounted(() => {
  builder.hydrate()
  hasDraft.value = !!builder.draft.value
})
function addToDraft() {
  const result = builder.add(c.value)
  toast.add(
    result.ok
      ? {
          title: `${c.value.name} added to “${builder.draft.value?.name || 'your deck'}”`,
          icon: 'i-fas-check',
          color: 'success',
          actions: [
            {
              label: 'Open the builder',
              to: builder.draft.value?.key ? `/builder/${builder.draft.value.key}` : '/builder/new',
            },
          ],
        }
      : { title: 'Not added', description: result.reason, color: 'warning' },
  )
}

const hasRulings = computed(
  () => c.value.faqs.length + c.value.clarifications.length + c.value.mentionedInFaqs.length > 0,
)

// SEO
const requestUrl = useRequestURL()
const description = computed(() => {
  const kind = `${FACTION_NAMES[c.value.faction]} ${CARD_TYPE_LABELS[c.value.type].toLowerCase()}`
  const text = rulesTextToPlain(c.value.text)
  const full = `${c.value.name}: ${kind} from ${c.value.pack.name}.${text ? ` ${text}` : ''}`
  return full.length > 200 ? `${full.slice(0, 197).trimEnd()}…` : full
})
const ogImage = computed(() => {
  const path = cardImageUrl(c.value.slug, { size: 'full' })
  return path ? new URL(path, requestUrl.origin).href : undefined
})
useSeoMeta({
  title: () => `${c.value.name} · Conquest Deckbuilder`,
  description: () => description.value,
  ogTitle: () => c.value.name,
  ogDescription: () => description.value,
  ogType: 'article',
  ogImage: () => ogImage.value,
  ogImageAlt: () => c.value.name,
  twitterCard: 'summary_large_image',
})
useHead({
  link: [
    { rel: 'canonical', href: () => new URL(`/cards/${c.value.slug}`, requestUrl.origin).href },
  ],
})
</script>

<template>
  <div class="mx-auto max-w-(--ui-container) px-4 pt-6 sm:px-6 lg:px-8">
    <nav aria-label="Breadcrumb" class="mb-5 text-sm">
      <ol class="flex flex-wrap items-center gap-1.5 text-muted">
        <li><NuxtLink to="/cards" class="hover:text-highlighted">Cards</NuxtLink></li>
        <li aria-hidden="true"><UIcon name="i-fas-chevron-right" class="size-2.5" /></li>
        <li>
          <NuxtLink
            :to="{ path: '/cards', query: { faction: c.faction } }"
            class="hover:text-highlighted"
            >{{ FACTION_NAMES[c.faction] }}</NuxtLink
          >
        </li>
        <li aria-hidden="true"><UIcon name="i-fas-chevron-right" class="size-2.5" /></li>
        <li aria-current="page" class="text-toned">{{ c.name }}</li>
      </ol>
    </nav>

    <div
      class="grid gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-12 xl:grid-cols-[24rem_minmax(0,1fr)]"
    >
      <!-- Image column -->
      <div class="mx-auto w-full max-w-[22rem] lg:max-w-none">
        <div class="lg:sticky lg:top-[calc(var(--ui-header-height)+1.5rem)]">
          <CardImage
            :slug="c.slug"
            :name="c.name"
            size="full"
            :variant="variant"
            eager
            sizes="(min-width: 1280px) 384px, (min-width: 1024px) 352px, 90vw"
            class="card-hero"
          />
          <div
            v-if="variants.length > 1"
            class="mt-4 flex justify-center"
            role="group"
            aria-label="Card side"
          >
            <UButton
              v-for="(v, i) in variants"
              :key="v.value"
              size="sm"
              :icon="v.icon"
              :label="v.label"
              :color="variant === v.value ? 'primary' : 'neutral'"
              :variant="variant === v.value ? 'solid' : 'outline'"
              :aria-pressed="variant === v.value ? 'true' : 'false'"
              :class="[
                i > 0 ? 'rounded-s-none' : '',
                i < variants.length - 1 ? 'rounded-e-none' : '',
              ]"
              :data-testid="`variant-${v.value}`"
              @click="variant = v.value"
            />
          </div>
        </div>
      </div>

      <!-- Details column -->
      <div class="min-w-0 space-y-6">
        <header>
          <p class="eyebrow">{{ FACTION_NAMES[c.faction] }} · {{ CARD_TYPE_LABELS[c.type] }}</p>
          <h1
            class="stencil mt-1 flex flex-wrap items-center gap-x-3 text-3xl leading-tight sm:text-4xl"
          >
            <span>{{ c.name }}</span>
            <HelpTip v-if="c.unique" :text="STAT_HELP.unique" data-testid="unique-help">
              <UIcon name="i-fas-star" class="size-5 text-gilt-400" aria-hidden="true" />
            </HelpTip>
          </h1>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <UTooltip :text="factionHelp(FACTION_NAMES[c.faction])" :ui="TOOLTIP_UI">
              <NuxtLink
                :to="{ path: '/cards', query: { faction: c.faction } }"
                :aria-label="`${FACTION_NAMES[c.faction]}: see every card of this faction`"
              >
                <FactionChip :faction="c.faction" />
              </NuxtLink>
            </UTooltip>
            <HelpTip v-if="seal" :text="LOYALTY_HELP[c.loyalty]" data-testid="loyalty-help">
              <PuritySeal :label="seal" :glyph="c.loyalty === 'loyal' ? 'skull' : 'cog'" />
            </HelpTip>
            <HelpTip v-if="c.isPledge" :text="STAT_HELP.pledge">
              <UBadge color="secondary" variant="solid" label="Pledge" />
            </HelpTip>
            <BannedMarker v-if="c.banned" />
            <ReleaseBadge :cycle="c.cycle" data-testid="release-badge" />
          </div>
          <div class="mt-4 flex flex-wrap gap-2" data-testid="add-to-deck">
            <UButton
              v-if="c.type === 'warlord'"
              :to="{ path: '/builder/new', query: { warlord: c.slug } }"
              icon="i-fas-pen-to-square"
              :label="`Build a deck with ${c.name}`"
              class="max-w-full"
              :ui="{ label: 'whitespace-normal text-start' }"
            />
            <ClientOnly v-else-if="c.type !== 'token' && c.loyalty !== 'signature'">
              <UButton
                v-if="hasDraft"
                color="neutral"
                variant="outline"
                icon="i-fas-plus"
                label="Add to my deck in progress"
                @click="addToDraft"
              />
            </ClientOnly>
          </div>
        </header>

        <!-- The card's profile: the primary readout, so it leads and stands out. -->
        <PlatePanel
          v-if="stats.length || c.traits.length || c.keywords.length"
          title="Card profile"
          :eyebrow="`${CARD_TYPE_LABELS[c.type]} · ${FACTION_NAMES[c.faction]}`"
          class="profile-plate"
          data-testid="card-profile"
        >
          <div class="space-y-5">
            <div v-if="stats.length" class="flex flex-wrap gap-3" data-testid="card-stats">
              <StatPip
                v-for="[stat, value] in stats"
                :key="stat"
                :stat="stat"
                :value="value"
                size="lg"
              />
            </div>

            <div v-if="c.traits.length">
              <HelpTip :text="STAT_HELP.traits" class="mb-1.5">
                <span class="profile-label">Traits</span>
              </HelpTip>
              <p
                class="flex flex-wrap gap-x-2 text-lg font-semibold text-highlighted italic"
                data-testid="card-traits"
              >
                <TraitTip
                  v-for="trait in c.traits"
                  :key="trait"
                  :trait="trait"
                  :counts="traitCounts"
                  :focusable="false"
                >
                  <NuxtLink
                    :to="{ path: '/cards', query: { trait } }"
                    class="hover:text-primary hover:underline"
                    :data-trait="trait"
                    >{{ trait }}.</NuxtLink
                  >
                </TraitTip>
              </p>
            </div>

            <div v-if="c.keywords.length">
              <HelpTip :text="STAT_HELP.keywords" class="mb-1.5">
                <span class="profile-label">Keywords</span>
              </HelpTip>
              <div class="flex flex-wrap gap-2" data-testid="card-keywords">
                <KeywordTip
                  v-for="k in c.keywords"
                  :key="k.keyword"
                  :keyword="k.keyword"
                  :value="k.value"
                  :focusable="false"
                >
                  <NuxtLink
                    :to="{ path: '/cards', query: { keyword: k.keyword } }"
                    :data-keyword="k.keyword"
                  >
                    <UBadge
                      color="primary"
                      variant="outline"
                      size="lg"
                      :label="keywordLabel(k.keyword, k.value)"
                    />
                  </NuxtLink>
                </KeywordTip>
              </div>
            </div>
          </div>
        </PlatePanel>

        <PlatePanel v-if="c.text" title="Card text" :rivets="false">
          <RulesText
            :text="c.text"
            class="text-base text-default sm:text-[1.05rem]"
            data-testid="card-text"
          />
        </PlatePanel>

        <PlatePanel
          v-if="c.bans.length > 0"
          title="Why it's banned"
          :rivets="false"
          class="ban-reason"
          data-testid="ban-reason"
        >
          <div class="space-y-4">
            <section v-for="b in c.bans" :key="b.format.slug" class="space-y-2">
              <p class="flex flex-wrap items-center gap-2">
                <BannedMarker />
                <span class="font-semibold text-highlighted">
                  Banned in {{ b.format.name
                  }}<template v-if="b.category"> by {{ b.category }}</template
                  >.
                </span>
              </p>
              <p v-if="b.reason" class="text-default">{{ b.reason }}</p>
              <p v-if="b.explanation" class="text-sm text-muted">{{ b.explanation }}</p>
              <p class="text-sm text-muted">
                In {{ b.format.name }} a banned card may stay in a deck but cannot be played.
                <NuxtLink
                  :to="`/formats/${b.format.slug}`"
                  class="text-primary underline-offset-2 hover:underline"
                  >See the ban list</NuxtLink
                >.
              </p>
            </section>
          </div>
        </PlatePanel>

        <!-- Signature card: back to its warlord -->
        <NuxtLink
          v-if="c.signatureOf"
          :to="`/cards/${c.signatureOf.slug}`"
          class="plate metal-texture group flex items-center gap-4 p-3 pe-5"
          data-testid="signature-of"
        >
          <div class="w-14 shrink-0">
            <CardImage :slug="c.signatureOf.slug" :name="c.signatureOf.name" sizes="56px" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="eyebrow">Signature squad of</p>
            <p
              class="font-display text-lg tracking-wide uppercase text-highlighted group-hover:text-primary"
            >
              {{ c.signatureOf.name }}
            </p>
          </div>
          <UIcon name="i-fas-arrow-right" class="size-4 text-muted group-hover:text-primary" />
        </NuxtLink>

        <!-- Warlord -->
        <PlatePanel
          v-if="c.warlord"
          title="Warlord"
          eyebrow="Command profile"
          data-testid="warlord"
        >
          <div class="grid gap-5 sm:grid-cols-[1fr_auto]">
            <div class="space-y-3">
              <div>
                <p class="eyebrow mb-2 !text-crimson-300">Bloodied side</p>
                <div class="flex flex-wrap gap-2">
                  <StatPip
                    stat="attack"
                    :value="c.warlord.bloodiedAttack"
                    label="Bloodied attack"
                    :hint="STAT_HELP.bloodiedAttack"
                  />
                  <StatPip
                    stat="health"
                    :value="c.warlord.bloodiedHealth"
                    label="Bloodied hit points"
                    :hint="STAT_HELP.bloodiedHealth"
                  />
                </div>
              </div>
              <RulesText
                v-if="c.warlord.bloodiedText"
                :text="c.warlord.bloodiedText"
                class="text-toned"
              />
            </div>
            <CogitatorPanel title="Deployment" :flicker="false" class="sm:min-w-56">
              <dl class="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1" data-testid="deployment">
                <dt class="opacity-80">
                  <HelpTip :text="STAT_HELP.startingHand">Starting hand</HelpTip>
                </dt>
                <dd class="text-end tabular-nums">{{ c.warlord.startingHand }}</dd>
                <dt class="opacity-80">
                  <HelpTip :text="STAT_HELP.startingResources">Starting resources</HelpTip>
                </dt>
                <dd class="text-end tabular-nums">{{ c.warlord.startingResources }}</dd>
              </dl>
            </CogitatorPanel>
          </div>

          <template v-if="c.warlord.signatureSquad.length">
            <GiltDivider glyph="none" label="Signature squad" class="my-5" />
            <ul class="flex flex-wrap gap-x-5 gap-y-4 pt-2" data-testid="signature-squad">
              <li v-for="m in c.warlord.signatureSquad" :key="m.card.slug">
                <CardThumbLink :slug="m.card.slug" :name="m.card.name" :quantity="m.quantity" />
              </li>
            </ul>
          </template>
        </PlatePanel>

        <!-- Errata -->
        <PlatePanel
          v-for="e in errata"
          :key="e.source"
          :title="`${e.sourceLabel} errata`"
          eyebrow="Errata"
          :rivets="false"
          data-testid="errata"
        >
          <p v-if="e.publishedIn" class="mb-4 text-sm text-muted">
            Published in
            <NuxtLink
              :to="{ path: '/cards', query: { pack: e.publishedIn.slug } }"
              class="font-semibold text-primary hover:underline"
              >{{ e.publishedIn.name }}</NuxtLink>.
          </p>
          <dl class="space-y-4">
            <div v-for="row in e.rows" :key="row.field">
              <dt class="mb-1 font-display text-xs tracking-wider text-toned uppercase">
                {{ row.label }}
              </dt>
              <dd v-if="row.diff" class="leading-relaxed whitespace-pre-line">
                <template v-for="(part, i) in row.diff" :key="i">
                  <ins v-if="part.kind === 'added'" class="diff-add">{{ part.text }}</ins>
                  <del v-else-if="part.kind === 'removed'" class="diff-del">{{ part.text }}</del>
                  <template v-else>{{ part.text }}</template>
                </template>
              </dd>
              <dd v-else class="flex items-center gap-2 font-mono">
                <del class="diff-del">{{ row.before }}</del>
                <UIcon name="i-fas-arrow-right" class="size-3 text-muted" aria-label="becomes" />
                <ins class="diff-add">{{ row.after }}</ins>
              </dd>
            </div>
          </dl>
        </PlatePanel>

        <!-- Rulings -->
        <PlatePanel
          v-if="hasRulings"
          id="rulings"
          title="Rulings"
          eyebrow="FAQ & clarifications"
          :rivets="false"
          class="scroll-mt-24"
          data-testid="rulings"
        >
          <div class="space-y-6">
            <FaqEntry
              v-for="f in c.faqs"
              :key="`faq-${f.position}`"
              :faq="f"
              :current-slug="c.slug"
            />
            <div
              v-for="m in c.mentionedInFaqs"
              :key="`m-${m.on.slug}-${m.faq.position}`"
              class="space-y-1"
            >
              <p class="text-xs text-muted">
                From the FAQ for
                <NuxtLink
                  :to="m.on.kind === 'card' ? `/cards/${m.on.slug}` : `/planets/${m.on.slug}`"
                  class="font-semibold text-primary hover:underline"
                  >{{ m.on.name }}</NuxtLink
                >
              </p>
              <FaqEntry :faq="m.faq" :current-slug="c.slug" />
            </div>
            <article v-for="cl in c.clarifications" :key="`cl-${cl.position}`" class="flex gap-2">
              <UIcon name="i-fas-circle-info" class="mt-1 size-4 shrink-0 text-plasma-300" />
              <div>
                <MarkdownLite :text="cl.text" class="text-toned" />
                <p v-if="cl.source" class="mt-1 text-xs text-muted">Source: {{ cl.source }}</p>
              </div>
            </article>
          </div>
        </PlatePanel>

        <div class="grid gap-6 md:grid-cols-2">
          <PlatePanel title="Details" :rivets="false">
            <dl class="detail-list">
              <dt>Faction</dt>
              <dd>{{ FACTION_NAMES[c.faction] }}</dd>
              <dt>Type</dt>
              <dd>{{ CARD_TYPE_LABELS[c.type] }}</dd>
              <dt><HelpTip :text="LOYALTY_HELP[c.loyalty]">Loyalty</HelpTip></dt>
              <dd>{{ LOYALTY_LABELS[c.loyalty] }}</dd>
              <dt><HelpTip :text="STAT_HELP.unique">Unique</HelpTip></dt>
              <dd>{{ c.unique ? 'Yes' : 'No' }}</dd>
              <dt>Source</dt>
              <dd><ReleaseBadge :cycle="c.cycle" size="xs" /></dd>
              <dt>Pack</dt>
              <dd>
                <ReleaseSymbol :cycle="c.cycle.slug" class="me-1" data-testid="pack-symbol" />
                <NuxtLink
                  :to="{ path: '/cards', query: { pack: c.pack.slug } }"
                  class="text-primary hover:underline"
                  >{{ c.pack.name }}</NuxtLink
                >
                <span v-if="c.quantityInPack" class="text-muted"> (×{{ c.quantityInPack }})</span>
              </dd>
              <dt>Cycle</dt>
              <dd>
                <ReleaseSymbol :cycle="c.cycle.slug" class="me-1" data-testid="cycle-symbol" />
                <NuxtLink
                  :to="{ path: '/cards', query: { cycle: c.cycle.slug } }"
                  class="text-primary hover:underline"
                  >{{ c.cycle.name }}</NuxtLink
                >
                <span v-if="!c.cycle.official" class="text-muted">
                  {{ unofficialTag(c.cycle) }}</span
                >
              </dd>
              <dt><HelpTip :text="STAT_HELP.deckLimit">Deck limit</HelpTip></dt>
              <dd>{{ c.deckLimit }}</dd>
            </dl>
          </PlatePanel>

          <div class="space-y-6">
            <PlatePanel title="Legality" :rivets="false" data-testid="legality">
              <ul class="space-y-2">
                <li
                  v-for="f in banStatus"
                  :key="f.slug"
                  class="flex items-center justify-between gap-3"
                >
                  <span class="font-semibold text-highlighted">{{ f.name }}</span>
                  <span v-if="f.ban" class="flex items-center gap-2">
                    <span v-if="f.ban.category" class="text-xs text-muted">{{
                      f.ban.category
                    }}</span>
                    <BannedMarker />
                  </span>
                  <UBadge
                    v-else
                    color="success"
                    variant="subtle"
                    icon="i-fas-check"
                    label="Legal"
                  />
                </li>
                <li v-if="banStatus.length === 0" class="text-muted">Not on any ban list.</li>
              </ul>
            </PlatePanel>

            <PlatePanel title="Rating" :rivets="false">
              <CommentsRatingWidget :slug="c.slug" :rating="c.rating" />
            </PlatePanel>
          </div>
        </div>

        <CommentsCommentThread kind="card" :target-key="c.slug" />

        <nav
          v-if="c.neighbours.previous || c.neighbours.next"
          aria-label="Other cards in this pack"
          class="flex flex-wrap justify-between gap-3 border-t border-(--rule-soft) pt-5"
        >
          <UButton
            v-if="c.neighbours.previous"
            :to="`/cards/${c.neighbours.previous.slug}`"
            color="neutral"
            variant="ghost"
            icon="i-fas-arrow-left"
            :label="c.neighbours.previous.name"
            :aria-label="`Previous in ${c.pack.name}: ${c.neighbours.previous.name}`"
          />
          <span v-else />
          <UButton
            v-if="c.neighbours.next"
            :to="`/cards/${c.neighbours.next.slug}`"
            color="neutral"
            variant="ghost"
            trailing-icon="i-fas-arrow-right"
            :label="c.neighbours.next.name"
            class="ms-auto"
            :aria-label="`Next in ${c.pack.name}: ${c.neighbours.next.name}`"
          />
        </nav>
      </div>
    </div>
  </div>
</template>

<style scoped>
.card-hero :deep(img) {
  filter: drop-shadow(0 18px 28px rgb(0 0 0 / 0.55));
}
.profile-plate {
  border-color: color-mix(in srgb, var(--color-gilt-400) 60%, transparent);
  box-shadow:
    inset 4px 0 0 var(--color-gilt-400),
    0 0 0 1px color-mix(in srgb, var(--color-gilt-400) 25%, transparent),
    0 0 24px color-mix(in srgb, var(--color-gilt-400) 12%, transparent),
    0 10px 30px rgb(0 0 0 / 0.35);
}
.profile-plate :deep(h2) {
  font-size: 1.5rem;
}
.profile-label {
  font-family: var(--font-display);
  font-size: 0.72rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ui-text-toned);
}
.detail-list {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.4rem 1.25rem;
  font-size: 0.9rem;
}
.detail-list dt {
  color: var(--ui-text-muted);
}
.detail-list dd {
  color: var(--ui-text-highlighted);
}
.diff-add {
  text-decoration: none;
  background: rgb(79 217 130 / 0.18);
  color: var(--ui-text-highlighted);
  border-radius: 2px;
  box-shadow: inset 0 -1px 0 rgb(79 217 130 / 0.6);
}
.diff-del {
  background: rgb(220 70 70 / 0.16);
  color: var(--ui-text-muted);
  text-decoration-color: rgb(220 70 70 / 0.8);
  border-radius: 2px;
}
</style>
