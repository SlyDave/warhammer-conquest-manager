<script setup lang="ts">
import type { Deck } from '#shared/api/decks'
import { costLabel } from '~/utils/card-meta'
import { DECK_SECTION_TYPES, SECTION_LABELS } from '~/utils/deck-rules'

/** A saved deck's cards, grouped by section, each name previewing its card. */
const props = defineProps<{ deck: Deck }>()

type Line = Deck['cards'][number]
const issueCards = computed(
  () => new Set(props.deck.validation.errors.map((e) => e.card).filter(Boolean) as string[]),
)

const sections = computed(() => {
  const out: { id: string; label: string; lines: Line[]; locked?: boolean }[] = []
  if (props.deck.signatureSquad.length) {
    out.push({
      id: 'signature',
      label: 'Signature squad',
      lines: props.deck.signatureSquad,
      locked: true,
    })
  }
  if (props.deck.pledge) {
    out.push({ id: 'pledge', label: 'Pledge', lines: [{ quantity: 1, card: props.deck.pledge }] })
  }
  if (props.deck.synapse) {
    out.push({
      id: 'synapse',
      label: 'Synapse',
      lines: [{ quantity: 1, card: props.deck.synapse }],
    })
  }
  for (const type of DECK_SECTION_TYPES) {
    const lines = props.deck.cards
      .filter((l) => l.card.type === type)
      .sort(
        (a, b) =>
          (a.card.cost ?? 99) - (b.card.cost ?? 99) || a.card.name.localeCompare(b.card.name),
      )
    if (lines.length) out.push({ id: type, label: SECTION_LABELS[type], lines })
  }
  const other = props.deck.cards.filter(
    (l) => !(DECK_SECTION_TYPES as readonly string[]).includes(l.card.type),
  )
  if (other.length) out.push({ id: 'other', label: 'Other', lines: other })
  return out
})
const count = (lines: Line[]) => lines.reduce((sum, l) => sum + l.quantity, 0)
</script>

<template>
  <div class="deck-columns" data-testid="deck-card-list">
    <section
      v-for="section in sections"
      :key="section.id"
      class="mb-5 break-inside-avoid"
      :aria-labelledby="`list-${section.id}`"
      :data-section="section.id"
    >
      <h3 :id="`list-${section.id}`" class="section-heading">
        <UIcon
          v-if="section.locked"
          name="i-fas-key"
          class="size-3.5 text-gilt-400"
          aria-hidden="true"
        />
        {{ section.label }}
        <span class="count">{{ count(section.lines) }}</span>
      </h3>
      <ul>
        <li
          v-for="line in section.lines"
          :key="line.card.slug"
          class="line"
          :class="issueCards.has(line.card.slug) ? 'has-problem' : ''"
        >
          <span class="qty">{{ line.quantity }}×</span>
          <FactionGlyph
            :faction="line.card.faction"
            decorative
            class="size-3 shrink-0"
            :style="{ color: `var(--color-faction-${line.card.faction})` }"
          />
          <DeckCardPreview :slug="line.card.slug" :name="line.card.name" side="right" />
          <UIcon
            v-if="line.card.unique"
            name="i-fas-star"
            class="size-2.5 shrink-0 text-gilt-400"
            aria-label="Unique"
          />
          <BannedMarker v-if="line.card.banned && props.deck.format.slug === 'apoka'" compact />
          <span class="ms-auto font-mono text-xs text-dimmed">{{
            costLabel(line.card) ?? ''
          }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.deck-columns {
  columns: 16rem 3;
  column-gap: 2rem;
}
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
  margin-bottom: 0.3rem;
}
.section-heading .count {
  font-family: var(--font-mono);
  color: var(--color-gilt-400);
}
.line {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.12rem 0.25rem;
  font-size: 0.9rem;
  border-radius: 3px;
}
.line:hover {
  background: color-mix(in srgb, var(--ui-bg-elevated) 70%, transparent);
}
.line.has-problem {
  box-shadow: inset 2px 0 0 rgb(220 70 70 / 0.7);
}
.qty {
  width: 1.6rem;
  flex-shrink: 0;
  text-align: end;
  font-family: var(--font-mono);
  color: var(--color-gilt-300);
}
</style>
