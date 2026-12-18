<script setup lang="ts">
import { DECK_TAGS, FACTION_NAMES, type DeckTag, type Faction } from '#shared/domain'
import { FORMAT_SLUGS, type FormatSlug } from '#shared/rules'
import { DECK_NAME_LIMIT } from '~/composables/useDeckBuilder'
import { costLabel } from '~/utils/card-meta'
import { DECK_SECTION_TYPES, FORMAT_LABELS, SECTION_LABELS, tagLabel } from '~/utils/deck-rules'

/** The deck being built: settings, slots, the signature squad and the main-deck sections. */
const emit = defineEmits<{ notice: [message: string] }>()
const builder = useDeckBuilder()
const draft = computed(() => builder.draft.value!)
const warlord = computed(() => builder.warlord.value)

const name = computed({
  get: () => draft.value.name,
  set: (name: string) => builder.update({ name: name.slice(0, DECK_NAME_LIMIT) }),
})
const description = computed({
  get: () => draft.value.description,
  set: (description: string) => builder.update({ description }),
})
const format = computed({
  get: () => draft.value.format,
  set: (format: FormatSlug) => {
    builder.update({ format })
    void builder.loadFormat(format)
  },
})
const NO_ALLY = 'none'
const ally = computed({
  get: () => draft.value.allyFaction ?? NO_ALLY,
  set: (value: string) => builder.setAlly(value === NO_ALLY ? null : (value as Faction)),
})
const tags = computed({
  get: () => draft.value.tags,
  set: (tags: DeckTag[]) => builder.update({ tags }),
})

const formatItems = FORMAT_SLUGS.map((slug) => ({ label: FORMAT_LABELS[slug], value: slug }))
const allyItems = computed(() => [
  { label: 'No ally', value: NO_ALLY },
  ...builder.allies.value.map((f) => ({ label: FACTION_NAMES[f], value: f })),
])
const tagItems = DECK_TAGS.map((tag) => ({ label: tagLabel(tag), value: tag }))

const pledge = computed(() => (draft.value.pledge ? builder.cardFor(draft.value.pledge) : null))
const synapse = computed(() => (draft.value.synapse ? builder.cardFor(draft.value.synapse) : null))
const sectionCount = (type: (typeof DECK_SECTION_TYPES)[number]) =>
  builder.sections.value[type].reduce((sum, line) => sum + line.quantity, 0)
const squadCount = computed(() => builder.squad.value.reduce((sum, m) => sum + m.quantity, 0))

const descriptionTab = ref<'write' | 'preview'>('write')

function inc(slug: string) {
  const card = builder.cardFor(slug)
  if (!card) return
  const result = builder.add(card)
  if (!result.ok && result.reason) emit('notice', result.reason)
}
</script>

<template>
  <div class="space-y-5" data-testid="deck-panel">
    <!-- Name, format, ally -->
    <div class="space-y-3">
      <UFormField
        label="Deck name"
        :hint="`${name.length}/${DECK_NAME_LIMIT}`"
        :error="name.trim() ? undefined : 'Give the deck a name'"
      >
        <UInput
          v-model="name"
          :maxlength="DECK_NAME_LIMIT"
          size="lg"
          class="w-full"
          placeholder="Name your deck"
          data-testid="deck-name"
        />
      </UFormField>
      <div class="grid grid-cols-2 gap-3">
        <UFormField label="Format">
          <USelect v-model="format" :items="formatItems" class="w-full" data-testid="deck-format" />
        </UFormField>
        <UFormField
          label="Allied faction"
          :help="
            builder.allies.value.length === 0 ? 'This warlord cannot take an ally.' : undefined
          "
        >
          <USelect
            v-model="ally"
            :items="allyItems"
            :disabled="builder.allies.value.length === 0"
            class="w-full"
            data-testid="deck-ally"
          />
        </UFormField>
      </div>
    </div>

    <!-- Warlord and slots -->
    <div class="grid grid-cols-[5.5rem_1fr] gap-4">
      <div v-if="warlord">
        <CardImage :slug="warlord.slug" :name="warlord.name" sizes="88px" />
      </div>
      <div class="min-w-0 space-y-2">
        <p class="eyebrow">Warlord</p>
        <p v-if="warlord" class="flex flex-wrap items-center gap-2 font-semibold text-highlighted">
          <DeckCardPreview
            :slug="warlord.slug"
            :name="warlord.name"
            :bloodied="warlord.images.bloodied"
            side="left"
          />
          <FactionChip :faction="warlord.faction" size="sm" />
        </p>
        <!-- A saved deck changes warlord in place; a new draft simply starts again. -->
        <BuilderWarlordChange v-if="draft.key" @notice="emit('notice', $event)" />
        <UButton
          v-else
          to="/builder"
          size="xs"
          color="neutral"
          variant="ghost"
          icon="i-fas-arrows-to-circle"
          label="Change warlord"
          class="-ms-2"
        />

        <dl class="slots space-y-1.5 text-sm">
          <div>
            <dt class="text-xs tracking-wider text-muted uppercase">Pledge</dt>
            <dd class="flex min-w-0 flex-1 items-center gap-1.5" data-testid="pledge-slot">
              <template v-if="pledge">
                <DeckCardPreview :slug="pledge.slug" :name="pledge.name" side="left" />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-fas-xmark"
                  :aria-label="`Remove the pledge ${pledge.name}`"
                  @click="builder.remove(pledge.slug)"
                />
              </template>
              <span v-else class="text-dimmed">None: pick one from the cards</span>
            </dd>
          </div>
          <div v-if="builder.needsSynapse.value || synapse">
            <dt class="text-xs tracking-wider text-muted uppercase">Synapse</dt>
            <dd class="flex min-w-0 flex-1 items-center gap-1.5" data-testid="synapse-slot">
              <template v-if="synapse">
                <DeckCardPreview :slug="synapse.slug" :name="synapse.name" side="left" />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-fas-xmark"
                  :aria-label="`Remove the synapse unit ${synapse.name}`"
                  @click="builder.remove(synapse.slug)"
                />
              </template>
              <span v-else class="text-error">Required: pick a synapse unit</span>
            </dd>
          </div>
        </dl>
      </div>
    </div>

    <!-- Signature squad -->
    <section aria-labelledby="squad-heading">
      <h3 id="squad-heading" class="section-heading">
        <UIcon name="i-fas-key" class="size-3.5 text-gilt-400" aria-hidden="true" />
        Signature squad
        <span class="count">{{ squadCount }}</span>
        <span class="ms-auto text-[0.65rem] tracking-wider text-dimmed normal-case">Locked</span>
      </h3>
      <ul class="deck-lines">
        <li v-for="m in builder.squad.value" :key="m.slug" class="deck-line">
          <span class="qty">{{ m.quantity }}×</span>
          <DeckCardPreview v-if="m.card" :slug="m.slug" :name="m.card.name" side="left" />
          <span v-else class="text-muted">{{ m.slug }}</span>
        </li>
      </ul>
    </section>

    <!-- Main deck -->
    <section v-for="type in DECK_SECTION_TYPES" :key="type" :aria-labelledby="`section-${type}`">
      <h3 :id="`section-${type}`" class="section-heading">
        {{ SECTION_LABELS[type] }}
        <span class="count" :data-testid="`count-${type}`">{{ sectionCount(type) }}</span>
      </h3>
      <ul v-if="builder.sections.value[type].length" class="deck-lines">
        <li
          v-for="line in builder.sections.value[type]"
          :key="line.card.slug"
          class="deck-line"
          :class="builder.problemCards.value.has(line.card.slug) ? 'has-problem' : ''"
          :data-slug="line.card.slug"
          :title="builder.problemCards.value.get(line.card.slug)"
        >
          <span class="qty">{{ line.quantity }}×</span>
          <span class="flex min-w-0 flex-1 items-center gap-1.5">
            <FactionGlyph
              :faction="line.card.faction"
              decorative
              class="size-3 shrink-0"
              :style="{ color: `var(--color-faction-${line.card.faction})` }"
            />
            <DeckCardPreview :slug="line.card.slug" :name="line.card.name" side="left" />
            <BannedMarker v-if="line.card.banned && draft.format === 'apoka'" compact />
            <UIcon
              v-if="builder.problemCards.value.has(line.card.slug)"
              name="i-fas-triangle-exclamation"
              class="size-3.5 shrink-0 text-error"
              :aria-label="builder.problemCards.value.get(line.card.slug)"
            />
          </span>
          <span class="font-mono text-xs text-dimmed">{{ costLabel(line.card) ?? '' }}</span>
          <span class="flex shrink-0 items-center gap-0.5">
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-fas-minus"
              :aria-label="`Remove a copy of ${line.card.name}`"
              @click="builder.remove(line.card.slug)"
            />
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-fas-plus"
              :aria-label="`Add a copy of ${line.card.name}`"
              @click="inc(line.card.slug)"
            />
          </span>
        </li>
      </ul>
      <p v-else class="px-1 py-1 text-xs text-dimmed">
        No {{ SECTION_LABELS[type].toLowerCase() }} cards yet.
      </p>
    </section>

    <!-- Description and tags -->
    <section aria-labelledby="description-heading" class="space-y-2">
      <div class="flex items-center justify-between">
        <h3 id="description-heading" class="section-heading border-0">Description</h3>
        <div class="flex" role="group" aria-label="Description view">
          <UButton
            size="xs"
            :color="descriptionTab === 'write' ? 'primary' : 'neutral'"
            :variant="descriptionTab === 'write' ? 'solid' : 'outline'"
            label="Write"
            class="rounded-e-none"
            :aria-pressed="descriptionTab === 'write' ? 'true' : 'false'"
            @click="descriptionTab = 'write'"
          />
          <UButton
            size="xs"
            :color="descriptionTab === 'preview' ? 'primary' : 'neutral'"
            :variant="descriptionTab === 'preview' ? 'solid' : 'outline'"
            label="Preview"
            class="rounded-s-none"
            :aria-pressed="descriptionTab === 'preview' ? 'true' : 'false'"
            @click="descriptionTab = 'preview'"
          />
        </div>
      </div>
      <UTextarea
        v-if="descriptionTab === 'write'"
        v-model="description"
        :rows="5"
        autoresize
        :maxrows="16"
        class="w-full"
        aria-label="Deck description"
        placeholder="How does the deck play? Markdown works: **bold**, *italic*, lists, [links](https://…) and [[Card Name]]."
      />
      <div v-else class="min-h-24 rounded-(--ui-radius) bg-muted/50 p-3 text-sm">
        <CommentsSafeMarkdown v-if="description.trim()" :text="description" />
        <p v-else class="text-dimmed">Nothing written yet.</p>
      </div>
      <UFormField label="Tags">
        <USelectMenu
          v-model="tags"
          :items="tagItems"
          value-key="value"
          multiple
          placeholder="Add tags"
          class="w-full"
          :search-input="false"
        />
      </UFormField>
    </section>
  </div>
</template>

<style scoped>
.section-heading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-family: var(--font-display);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  font-size: 0.85rem;
  color: var(--ui-text-highlighted);
  border-bottom: 1px solid var(--rule-soft);
  padding-bottom: 0.3rem;
  margin-bottom: 0.25rem;
}
.section-heading .count {
  font-family: var(--font-mono);
  color: var(--color-gilt-400);
}
.deck-lines {
  display: flex;
  flex-direction: column;
}
.deck-line {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.15rem 0.25rem;
  font-size: 0.875rem;
  border-radius: 3px;
}
.deck-line:hover {
  background: color-mix(in srgb, var(--ui-bg-elevated) 70%, transparent);
}
.deck-line.has-problem {
  background: rgb(220 70 70 / 0.1);
  box-shadow: inset 2px 0 0 rgb(220 70 70 / 0.7);
}
.deck-line .qty {
  width: 1.75rem;
  flex-shrink: 0;
  font-family: var(--font-mono);
  color: var(--color-gilt-300);
  text-align: end;
}
</style>
