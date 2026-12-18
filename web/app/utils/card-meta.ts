/** Display labels for card vocabularies (types, loyalties, keywords, sorts). */
import type { CardType, Loyalty } from '#shared/domain'

export const CARD_TYPE_LABELS: Record<CardType, string> = {
  warlord: 'Warlord',
  army: 'Army',
  attachment: 'Attachment',
  event: 'Event',
  support: 'Support',
  synapse: 'Synapse',
  token: 'Token',
}

export const LOYALTY_LABELS: Record<Loyalty, string> = {
  common: 'Common',
  loyal: 'Loyal',
  signature: 'Signature',
}

/** Keyword slugs whose printed spelling isn't simply title case. */
const KEYWORD_OVERRIDES: Record<string, string> = {
  'no-wargear-attachments': 'No Wargear Attachments',
  'no-attachments': 'No Attachments',
  'goes-fasta': 'Goes Fasta!',
}

/** `deep-strike` → `Deep Strike`; adds the value when the keyword has one (`Deep Strike (2)`). */
export function keywordLabel(keyword: string, value?: number | null): string {
  const name =
    KEYWORD_OVERRIDES[keyword] ??
    keyword
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  return value === null || value === undefined ? name : `${name} (${value})`
}

export const SORT_LABELS = {
  relevance: 'Relevance',
  name: 'Name',
  cost: 'Cost',
  command: 'Command',
  attack: 'Attack',
  health: 'Hit points',
  shields: 'Shields',
  type: 'Type',
  faction: 'Faction',
  release: 'Release',
} as const

/** A card's printed cost: `X` for variable-cost cards, otherwise the number (null when none). */
export function costLabel(card: { cost: number | null; costIsX?: boolean }): number | 'X' | null {
  return card.costIsX ? 'X' : card.cost
}
