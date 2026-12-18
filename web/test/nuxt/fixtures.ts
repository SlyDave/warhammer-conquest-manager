import type { CardDetail, CardSummary } from '../../shared/api/cards'

let n = 0
export function summary(overrides: Partial<CardSummary> = {}): CardSummary {
  n++
  return {
    id: `01a22c00-0000-7000-8000-${String(n).padStart(12, '0')}`,
    slug: `card-${n}`,
    name: `Card ${n}`,
    faction: 'space-marines',
    loyalty: 'common',
    type: 'army',
    cost: 2,
    costIsX: false,
    command: 1,
    attack: 2,
    health: 3,
    shields: null,
    unique: false,
    isPledge: false,
    traits: ['Soldier'],
    keywords: [],
    pack: { slug: 'core-set', name: 'Core Set' },
    cycle: { slug: 'core-set', name: 'Core Set', official: true, source: null },
    images: { bloodied: false, errataApoka: false },
    banned: false,
    deckLimit: 3,
    ...overrides,
  }
}

export function catoDetail(): CardDetail {
  return {
    ...summary({
      slug: 'captain-cato-sicarius',
      name: 'Captain Cato Sicarius',
      loyalty: 'signature',
      type: 'warlord',
      cost: null,
      command: null,
      attack: 2,
      health: 6,
      unique: true,
      traits: ['Soldier', 'Ultramarines'],
      images: { bloodied: true, errataApoka: false },
    }),
    text: 'Reaction: After an enemy unit at this planet is destroyed, gain 1 RESOURCE.',
    deckLimit: 1,
    quantityInPack: 1,
    legacyCode: 'Captain_Cato_Sicarius',
    warlord: {
      bloodiedAttack: 2,
      bloodiedHealth: 5,
      bloodiedText: 'Bloodied.',
      startingHand: 7,
      startingResources: 7,
      signatureSquad: [
        {
          quantity: 1,
          card: summary({ slug: 'catos-stronghold', name: 'Cato’s Stronghold', type: 'support' }),
        },
        { quantity: 4, card: summary({ slug: 'sicariuss-chosen', name: 'Sicarius’s Chosen' }) },
      ],
    },
    signatureOf: null,
    attachment: null,
    errata: [],
    faqs: [
      {
        position: 0,
        question: 'How do I resolve an endless loop with Forward Barracks?',
        answer: 'There is no official ruling.\n\nThe game would go to **time**.',
        related: [{ kind: 'card', slug: 'forward-barracks', name: 'Forward Barracks' }],
      },
    ],
    clarifications: [],
    rating: { average: null, count: 0 },
    bans: [],
    mentionedInFaqs: [
      {
        on: { kind: 'card', slug: 'syren-zythlex', name: 'Syren Zythlex' },
        faq: { position: 0, question: 'Can Syren exhaust Cato?', answer: 'Yes.', related: [] },
      },
    ],
    neighbours: {
      previous: { slug: 'calculated-strike', name: 'Calculated Strike' },
      next: { slug: 'captain-markis', name: 'Captain Markis' },
    },
  }
}
