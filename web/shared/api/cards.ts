import { z } from 'zod'
import {
  CardType,
  CycleRef,
  Faction,
  FormatSlug,
  Loyalty,
  PackRef,
  Slug,
  multiValue,
  paginated,
  pagination,
  queryBoolean,
  queryInt,
} from './common'
import { defineContract } from './contract'
import { component } from './registry'

export const CardKeyword = component(
  'CardKeyword',
  z.object({
    keyword: z.string().describe('Keyword slug, e.g. `armorbane` or `limited`'),
    value: z.number().int().nullable().describe('Numeric value, for keywords that carry one'),
  }),
)

export const CardImages = component(
  'CardImages',
  z.object({
    bloodied: z.boolean().describe('A bloodied (flipped warlord) image exists'),
    errataApoka: z.boolean().describe('An image of the Apoka errata version exists'),
  }),
  'Which image variants exist besides the front. Build URLs from the slug with the app’s image helpers (`app/utils/card-images.ts`); images are content-hashed, so the API sends no URLs.',
)

export const CardSummary = component(
  'CardSummary',
  z.object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    faction: Faction,
    loyalty: Loyalty,
    type: CardType,
    cost: z.number().int().nullable(),
    costIsX: z
      .boolean()
      .describe('The printed cost is X (the player chooses how much to pay); `cost` is then null'),
    command: z.number().int().nullable(),
    attack: z.number().int().nullable(),
    health: z.number().int().nullable(),
    shields: z.number().int().nullable(),
    unique: z.boolean(),
    isPledge: z.boolean(),
    traits: z.array(z.string()),
    keywords: z.array(CardKeyword),
    pack: PackRef,
    cycle: CycleRef,
    images: CardImages,
    banned: z.boolean().describe('Whether the card is on the Apoka ban list'),
    deckLimit: z
      .number()
      .int()
      .describe('Printed per-deck limit, so clients can run the shared rules engine'),
  }),
  'The fields of a card that lists and search results need.',
)
export type CardSummary = z.infer<typeof CardSummary>

export const CardRef = component(
  'CardRef',
  z.object({ slug: z.string(), name: z.string() }),
  'A card or planet, by slug and name.',
)

export const SignatureSquadMember = component(
  'SignatureSquadMember',
  z.object({ quantity: z.number().int().positive(), card: CardSummary }),
)

export const WarlordDetails = component(
  'WarlordDetails',
  z.object({
    bloodiedAttack: z.number().int().nullable(),
    bloodiedHealth: z.number().int().nullable(),
    bloodiedText: z.string().nullable(),
    startingHand: z.number().int(),
    startingResources: z.number().int(),
    signatureSquad: z.array(SignatureSquadMember),
  }),
)

export const CardErrata = component(
  'CardErrata',
  z.object({
    source: z.string().describe('Where the errata was published, e.g. `apoka`'),
    publishedIn: PackRef.nullable(),
    changes: z.record(z.string(), z.unknown()).describe('Only the fields the errata changes'),
    imageVariant: z
      .string()
      .nullable()
      .describe('Image variant name for the errata version (e.g. `errata-apoka`), if pictured'),
  }),
)

export const RelatedRef = component(
  'RelatedRef',
  z.object({ kind: z.enum(['card', 'planet']), slug: z.string(), name: z.string() }),
)

export const Faq = component(
  'Faq',
  z.object({
    position: z.number().int(),
    question: z.string(),
    answer: z.string().describe('Markdown'),
    related: z.array(RelatedRef),
  }),
)

export const Clarification = component(
  'Clarification',
  z.object({
    position: z.number().int(),
    text: z.string().describe('Markdown'),
    source: z.string().nullable(),
  }),
)

export const Rating = component(
  'Rating',
  z.object({
    average: z.number().nullable().describe('Mean stars (1–5), or null when unrated'),
    count: z.number().int(),
  }),
)

export const CardBan = component(
  'CardBan',
  z.object({
    format: z.object({ slug: z.string(), name: z.string() }),
    category: z
      .string()
      .nullable()
      .describe('What bans it, e.g. the Apoka Cycle card First Dawn (the ban list section)'),
    explanation: z
      .string()
      .nullable()
      .describe('How that ban works, shared by every card in the section'),
    reason: z.string().nullable().describe('Why this card in particular is banned, if recorded'),
  }),
  'A format whose ban list includes the card.',
)

export const MentioningFaq = component(
  'MentioningFaq',
  z.object({
    on: RelatedRef.describe('The card or planet the FAQ entry belongs to'),
    faq: Faq,
  }),
  'An FAQ entry on another card or planet that also concerns this card.',
)

export const CardDetail = component(
  'CardDetail',
  CardSummary.extend({
    text: z.string().nullable(),
    quantityInPack: z.number().int().nullable(),
    legacyCode: z.string().nullable().describe('The card code used in old-site URLs'),
    warlord: WarlordDetails.nullable(),
    signatureOf: CardRef.nullable().describe('The warlord whose signature squad includes it'),
    attachment: z
      .record(z.string(), z.unknown())
      .nullable()
      .describe('Structured attachment restrictions'),
    errata: z.array(CardErrata),
    faqs: z.array(Faq),
    clarifications: z.array(Clarification),
    rating: Rating,
    bans: z.array(CardBan).describe('Every format whose ban list includes the card'),
    mentionedInFaqs: z.array(MentioningFaq),
    neighbours: z
      .object({ previous: CardRef.nullable(), next: CardRef.nullable() })
      .describe('The cards before and after this one in its pack, by name'),
  }),
  'Everything about one card.',
)
export type CardDetail = z.infer<typeof CardDetail>

export const CARD_SORTS = [
  'relevance',
  'name',
  'cost',
  'command',
  'attack',
  'health',
  'shields',
  'type',
  'faction',
  'release',
] as const

export const CardSearchQuery = z.object({
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Full-text search over name, slug, traits and text; each word matches as a prefix. An exact slug ranks first.',
    ),
  faction: multiValue(Faction).describe('Any of these factions'),
  loyalty: multiValue(Loyalty).describe('Any of these loyalties'),
  type: multiValue(CardType).describe('Any of these card types'),
  pack: multiValue(Slug).describe(
    'In any of these packs (slugs). Combines with `cycle` as one choice: a card in any listed pack or cycle matches.',
  ),
  cycle: multiValue(Slug).describe(
    'In any of these cycles (slugs). Combines with `pack` as one choice: a card in any listed pack or cycle matches.',
  ),
  format: FormatSlug.optional().describe(
    'Only cards in this format’s card pool (e.g. `ffg`: Fantasy Flight Games packs only)',
  ),
  trait: multiValue(z.string().min(1).max(60)).describe('Has all of these traits'),
  keyword: multiValue(z.string().min(1).max(60)).describe('Has all of these keywords'),
  costMin: queryInt(),
  costMax: queryInt(),
  commandMin: queryInt(),
  commandMax: queryInt(),
  attackMin: queryInt(),
  attackMax: queryInt(),
  healthMin: queryInt(),
  healthMax: queryInt(),
  shieldsMin: queryInt(),
  shieldsMax: queryInt(),
  isPledge: queryBoolean(),
  unique: queryBoolean(),
  owned: queryBoolean().describe(
    '`true`: only cards in packs in your collection; `false`: only cards in packs you do not own. Needs sign-in.',
  ),
  sort: z
    .enum(CARD_SORTS)
    .optional()
    .describe('Defaults to `relevance` with `q`, otherwise `name`'),
  order: z.enum(['asc', 'desc']).default('asc'),
  ...pagination,
})
export type CardSearchQuery = z.infer<typeof CardSearchQuery>

export const CardPage = component('CardPage', paginated(CardSummary), 'A page of cards.')
export type CardPage = z.infer<typeof CardPage>

export const searchCards = defineContract({
  method: 'GET',
  path: '/api/v1/cards',
  operationId: 'searchCards',
  summary: 'Search cards',
  description:
    'Filters combine with AND, except `pack` and `cycle`, which together form one any-of choice. Repeat a multi-value parameter or separate values with commas. Cards with no value for a stat (e.g. no cost) are excluded by that stat’s bounds and sort last.',
  tags: ['Cards'],
  query: CardSearchQuery,
  response: CardPage,
  problems: [401],
})

const facetCounts = {
  count: z.number().int().describe('Cards matching the filters that have it'),
  total: z.number().int().describe('Cards in the whole catalogue that have it'),
}

export const CardFacets = component(
  'CardFacets',
  z.object({
    traits: z.array(
      z.object({
        name: z.string(),
        ...facetCounts,
        mentions: z
          .number()
          .int()
          .describe('Cards in the whole catalogue whose rules text names the trait'),
      }),
    ),
    keywords: z.array(z.object({ keyword: z.string(), ...facetCounts })),
  }),
  'Every trait and keyword in use, by name, with how many cards match the filters and how many exist.',
)
export type CardFacets = z.infer<typeof CardFacets>

export const CardFacetsQuery = CardSearchQuery.omit({
  sort: true,
  order: true,
  page: true,
  pageSize: true,
})
export type CardFacetsQuery = z.infer<typeof CardFacetsQuery>

export const listCardFacets = defineContract({
  method: 'GET',
  path: '/api/v1/card-facets',
  operationId: 'listCardFacets',
  summary: 'List card traits and keywords',
  description:
    'For filter pickers: every trait and keyword, with the number of cards matching the `/api/v1/cards` filters given (`count`) and in the whole catalogue (`total`).',
  tags: ['Cards'],
  query: CardFacetsQuery,
  response: CardFacets,
  problems: [401],
})

export const getCard = defineContract({
  method: 'GET',
  path: '/api/v1/cards/{slug}',
  operationId: 'getCard',
  summary: 'Get a card',
  description:
    'Looks the card up by slug, or by the old site’s card code (e.g. `Captain_Cato_Sicarius`). The response always carries the canonical slug.',
  tags: ['Cards'],
  params: z.object({
    slug: z.string().min(1).max(200).describe('Card slug or legacy card code'),
  }),
  response: CardDetail,
  problems: [404],
})
