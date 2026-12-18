import { relations, sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import {
  CARD_TYPES,
  DECK_SECTIONS,
  DECK_TAGS,
  DECK_VISIBILITY,
  FACTIONS,
  LOYALTIES,
  PACK_KINDS,
  USER_ROLES,
} from '../../shared/domain'

/** Every primary key is a UUIDv7 string: time-ordered, so indexes stay compact. */
const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => Bun.randomUUIDv7())

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())

const updatedAt = () =>
  integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date())

export {
  CARD_TYPES,
  DECK_SECTIONS,
  DECK_TAGS,
  DECK_VISIBILITY,
  FACTIONS,
  LOYALTIES,
  PACK_KINDS,
  USER_ROLES,
}
export type { CardType, Faction, Loyalty } from '../../shared/domain'

// ---------------------------------------------------------------------------
// Reference data (loaded from data/seed on every deploy; never edited by users)
// ---------------------------------------------------------------------------

export const cycles = sqliteTable('cycles', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  releaseOrder: integer('release_order').notNull(),
  /** Who published the cycle when it is not Fantasy Flight Games, e.g. `Apoka`; null for FFG. */
  source: text('source'),
})

export const packs = sqliteTable(
  'packs',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    cycleId: text('cycle_id')
      .notNull()
      .references(() => cycles.id),
    releaseOrder: integer('release_order').notNull(),
    /** The kind of product: Core Set, deluxe expansion or war pack. */
    kind: text('kind', { enum: PACK_KINDS }).notNull().default('war-pack'),
    /** Published by Fantasy Flight Games (false for community content). */
    official: integer('official', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [index('packs_cycle_idx').on(t.cycleId)],
)

export const cards = sqliteTable(
  'cards',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    faction: text('faction', { enum: FACTIONS }).notNull(),
    loyalty: text('loyalty', { enum: LOYALTIES }).notNull(),
    type: text('type', { enum: CARD_TYPES }).notNull(),
    isPledge: integer('is_pledge', { mode: 'boolean' }).notNull().default(false),
    unique: integer('unique', { mode: 'boolean' }).notNull().default(false),
    cost: integer('cost'),
    /** The printed cost is X (paid as the player chooses); `cost` is then null. */
    costIsX: integer('cost_is_x', { mode: 'boolean' }).notNull().default(false),
    command: integer('command'),
    attack: integer('attack'),
    health: integer('health'),
    shields: integer('shields'),
    text: text('text'),
    packId: text('pack_id')
      .notNull()
      .references(() => packs.id),
    quantityInPack: integer('quantity_in_pack'),
    deckLimit: integer('deck_limit').notNull().default(3),
    image: text('image'),
    /** Structured attachment restrictions (target, traits, icons, modifiers). */
    attachment: text('attachment', { mode: 'json' }).$type<Record<string, unknown>>(),
    /** The old site's URL code, kept so old links can redirect. */
    legacyCode: text('legacy_code'),
  },
  (t) => [
    index('cards_name_idx').on(t.name),
    index('cards_faction_type_idx').on(t.faction, t.type),
    index('cards_pack_idx').on(t.packId),
  ],
)

export const cardTraits = sqliteTable(
  'card_traits',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    trait: text('trait').notNull(),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.trait] }), index('card_traits_trait_idx').on(t.trait)],
)

export const cardKeywords = sqliteTable(
  'card_keywords',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    value: integer('value'),
  },
  (t) => [
    primaryKey({ columns: [t.cardId, t.keyword] }),
    index('card_keywords_keyword_idx').on(t.keyword),
  ],
)

export const warlordDetails = sqliteTable('warlord_details', {
  cardId: text('card_id')
    .primaryKey()
    .references(() => cards.id, { onDelete: 'cascade' }),
  bloodiedAttack: integer('bloodied_attack'),
  bloodiedHealth: integer('bloodied_health'),
  bloodiedText: text('bloodied_text'),
  bloodiedImage: text('bloodied_image'),
  startingCards: integer('starting_cards').notNull(),
  startingResources: integer('starting_resources').notNull(),
})

export const signatureSquads = sqliteTable(
  'signature_squads',
  {
    warlordId: text('warlord_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (t) => [primaryKey({ columns: [t.warlordId, t.cardId] })],
)

export const cardErrata = sqliteTable(
  'card_errata',
  {
    id: id(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    publishedInPackId: text('published_in_pack_id').references(() => packs.id),
    /** Only the fields the errata changes, as JSON. */
    changes: text('changes', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    image: text('image'),
  },
  (t) => [uniqueIndex('card_errata_card_source_idx').on(t.cardId, t.source)],
)

export const planets = sqliteTable('planets', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  sector: text('sector'),
  material: integer('material', { mode: 'boolean' }).notNull().default(false),
  technology: integer('technology', { mode: 'boolean' }).notNull().default(false),
  strongpoint: integer('strongpoint', { mode: 'boolean' }).notNull().default(false),
  resources: integer('resources').notNull().default(0),
  cards: integer('cards').notNull().default(0),
  text: text('text'),
  commitText: text('commit_text'),
  cycleId: text('cycle_id')
    .notNull()
    .references(() => cycles.id),
  /** Null where the source data doesn't say which pack the planet came in. */
  packId: text('pack_id').references(() => packs.id),
  image: text('image'),
  legacyCode: text('legacy_code'),
})

export const faqs = sqliteTable(
  'faqs',
  {
    id: id(),
    cardId: text('card_id').references(() => cards.id, { onDelete: 'cascade' }),
    planetId: text('planet_id').references(() => planets.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
  },
  (t) => [
    uniqueIndex('faqs_card_position_idx').on(t.cardId, t.planetId, t.position),
    check('faqs_one_target', sql`(${t.cardId} is null) <> (${t.planetId} is null)`),
  ],
)

/** A card or planet that an FAQ entry also concerns (exactly one of the two is set). */
export const faqRelated = sqliteTable(
  'faq_related',
  {
    id: id(),
    faqId: text('faq_id')
      .notNull()
      .references(() => faqs.id, { onDelete: 'cascade' }),
    cardId: text('card_id').references(() => cards.id, { onDelete: 'cascade' }),
    planetId: text('planet_id').references(() => planets.id, { onDelete: 'cascade' }),
  },
  (t) => [
    index('faq_related_faq_idx').on(t.faqId),
    index('faq_related_card_idx').on(t.cardId),
    check('faq_related_one_target', sql`(${t.cardId} is null) <> (${t.planetId} is null)`),
  ],
)

export const clarifications = sqliteTable(
  'clarifications',
  {
    id: id(),
    cardId: text('card_id').references(() => cards.id, { onDelete: 'cascade' }),
    planetId: text('planet_id').references(() => planets.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    source: text('source'),
  },
  (t) => [
    uniqueIndex('clarifications_card_position_idx').on(t.cardId, t.planetId, t.position),
    check('clarifications_one_target', sql`(${t.cardId} is null) <> (${t.planetId} is null)`),
  ],
)

export const formats = sqliteTable('formats', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
})

export const formatBans = sqliteTable(
  'format_bans',
  {
    formatId: text('format_id')
      .notNull()
      .references(() => formats.id, { onDelete: 'cascade' }),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    /** Grouping shown on the ban list page, e.g. the Cycle card that bans it. */
    category: text('category'),
    /** How the grouping's ban works, shared by every card in it (Markdown). */
    explanation: text('explanation'),
    /** Why this card in particular is banned, when the ban list says. */
    reason: text('reason'),
  },
  (t) => [primaryKey({ columns: [t.formatId, t.cardId] })],
)

// ---------------------------------------------------------------------------
// Users and authentication
// ---------------------------------------------------------------------------

export const users = sqliteTable(
  'users',
  {
    id: id(),
    username: text('username').notNull(),
    displayName: text('display_name'),
    avatar: text('avatar'),
    bio: text('bio'),
    role: text('role', { enum: USER_ROLES }).notNull().default('user'),
    /** Sessions signed in before this moment are no longer valid (set on a password change). */
    sessionsValidAfter: integer('sessions_valid_after', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_username_lower_idx').on(sql`lower(${t.username})`)],
)

/**
 * One row per way of signing in. 'password' today; OAuth/OIDC providers later
 * add rows here without touching the users table.
 */
export const authIdentities = sqliteTable(
  'auth_identities',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    /** Username for 'password', the provider's subject id otherwise. */
    providerUserId: text('provider_user_id').notNull(),
    passwordHash: text('password_hash'),
    createdAt: createdAt(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    uniqueIndex('auth_identities_provider_subject_idx').on(t.provider, t.providerUserId),
    index('auth_identities_user_idx').on(t.userId),
  ],
)

// ---------------------------------------------------------------------------
// Decks
// ---------------------------------------------------------------------------

export const decks = sqliteTable(
  'decks',
  {
    id: id(),
    /** Short, URL-safe, cryptographically random; used in public URLs and the TTS API. */
    publicKey: text('public_key').notNull().unique(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    warlordId: text('warlord_id')
      .notNull()
      .references(() => cards.id),
    allyFaction: text('ally_faction', { enum: FACTIONS }),
    /**
     * The pledge and synapse are single slots (decision 4; the rules engine's DeckInput has them
     * apart from the main deck), so they are columns rather than deck_cards rows: the schema then
     * guarantees at most one of each and keeps them out of the copy counts.
     */
    pledgeCardId: text('pledge_card_id').references(() => cards.id),
    synapseCardId: text('synapse_card_id').references(() => cards.id),
    formatId: text('format_id').references(() => formats.id),
    visibility: text('visibility', { enum: DECK_VISIBILITY }).notNull().default('private'),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
    copiedFromId: text('copied_from_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('decks_owner_idx').on(t.ownerId),
    index('decks_visibility_published_idx').on(t.visibility, t.publishedAt),
    index('decks_warlord_idx').on(t.warlordId),
    index('decks_updated_idx').on(t.updatedAt),
    // Decision 20: deck names are 1–27 characters.
    check('decks_name_length', sql`length(${t.name}) between 1 and 27`),
  ],
)

export const deckCards = sqliteTable(
  'deck_cards',
  {
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id),
    section: text('section', { enum: DECK_SECTIONS }).notNull(),
    quantity: integer('quantity').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.deckId, t.cardId] }),
    index('deck_cards_card_idx').on(t.cardId),
    check('deck_cards_quantity_positive', sql`${t.quantity} > 0`),
  ],
)

export const deckTags = sqliteTable(
  'deck_tags',
  {
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    tag: text('tag', { enum: DECK_TAGS }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.deckId, t.tag] })],
)

export const deckLikes = sqliteTable(
  'deck_likes',
  {
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.deckId, t.userId] }), index('deck_likes_user_idx').on(t.userId)],
)

/**
 * The packs a user owns, and how many copies of each (e.g. three Core Sets). A pack missing
 * from the table is not owned.
 */
export const userPacks = sqliteTable(
  'user_packs',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    packId: text('pack_id')
      .notNull()
      .references(() => packs.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.packId] }),
    check('user_packs_quantity_range', sql`${t.quantity} between 1 and 3`),
  ],
)

// ---------------------------------------------------------------------------
// Community
// ---------------------------------------------------------------------------

export const COMMENT_TARGETS = ['card', 'deck'] as const

export const comments = sqliteTable(
  'comments',
  {
    id: id(),
    targetType: text('target_type', { enum: COMMENT_TARGETS }).notNull(),
    targetId: text('target_id').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: createdAt(),
    editedAt: integer('edited_at', { mode: 'timestamp_ms' }),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    deletedById: text('deleted_by_id').references(() => users.id),
  },
  (t) => [
    index('comments_target_idx').on(t.targetType, t.targetId, t.createdAt),
    index('comments_created_idx').on(t.createdAt),
  ],
)

export const cardRatings = sqliteTable(
  'card_ratings',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    stars: integer('stars').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.cardId, t.userId] }),
    check('card_ratings_stars_range', sql`${t.stars} between 1 and 5`),
  ],
)

export const cardViewCounts = sqliteTable(
  'card_view_counts',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    /** UTC date, YYYY-MM-DD. */
    day: text('day').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.day] })],
)

// ---------------------------------------------------------------------------
// Relations (for the relational query API)
// ---------------------------------------------------------------------------

export const cardsRelations = relations(cards, ({ one, many }) => ({
  pack: one(packs, { fields: [cards.packId], references: [packs.id] }),
  traits: many(cardTraits),
  keywords: many(cardKeywords),
  warlord: one(warlordDetails, { fields: [cards.id], references: [warlordDetails.cardId] }),
  signatureSquad: many(signatureSquads, { relationName: 'warlord' }),
  errata: many(cardErrata),
  faqs: many(faqs),
  clarifications: many(clarifications),
}))

export const packsRelations = relations(packs, ({ one, many }) => ({
  cycle: one(cycles, { fields: [packs.cycleId], references: [cycles.id] }),
  cards: many(cards),
}))

export const cyclesRelations = relations(cycles, ({ many }) => ({ packs: many(packs) }))

export const cardTraitsRelations = relations(cardTraits, ({ one }) => ({
  card: one(cards, { fields: [cardTraits.cardId], references: [cards.id] }),
}))

export const cardKeywordsRelations = relations(cardKeywords, ({ one }) => ({
  card: one(cards, { fields: [cardKeywords.cardId], references: [cards.id] }),
}))

export const warlordDetailsRelations = relations(warlordDetails, ({ one }) => ({
  card: one(cards, { fields: [warlordDetails.cardId], references: [cards.id] }),
}))

export const signatureSquadsRelations = relations(signatureSquads, ({ one }) => ({
  warlord: one(cards, {
    fields: [signatureSquads.warlordId],
    references: [cards.id],
    relationName: 'warlord',
  }),
  card: one(cards, { fields: [signatureSquads.cardId], references: [cards.id] }),
}))

export const cardErrataRelations = relations(cardErrata, ({ one }) => ({
  card: one(cards, { fields: [cardErrata.cardId], references: [cards.id] }),
}))

export const faqsRelations = relations(faqs, ({ one, many }) => ({
  card: one(cards, { fields: [faqs.cardId], references: [cards.id] }),
  planet: one(planets, { fields: [faqs.planetId], references: [planets.id] }),
  related: many(faqRelated),
}))

export const faqRelatedRelations = relations(faqRelated, ({ one }) => ({
  faq: one(faqs, { fields: [faqRelated.faqId], references: [faqs.id] }),
  card: one(cards, { fields: [faqRelated.cardId], references: [cards.id] }),
  planet: one(planets, { fields: [faqRelated.planetId], references: [planets.id] }),
}))

export const clarificationsRelations = relations(clarifications, ({ one }) => ({
  card: one(cards, { fields: [clarifications.cardId], references: [cards.id] }),
  planet: one(planets, { fields: [clarifications.planetId], references: [planets.id] }),
}))

export const usersRelations = relations(users, ({ many }) => ({
  identities: many(authIdentities),
  decks: many(decks),
  packs: many(userPacks),
}))

export const userPacksRelations = relations(userPacks, ({ one }) => ({
  user: one(users, { fields: [userPacks.userId], references: [users.id] }),
  pack: one(packs, { fields: [userPacks.packId], references: [packs.id] }),
}))

export const authIdentitiesRelations = relations(authIdentities, ({ one }) => ({
  user: one(users, { fields: [authIdentities.userId], references: [users.id] }),
}))

export const decksRelations = relations(decks, ({ one, many }) => ({
  owner: one(users, { fields: [decks.ownerId], references: [users.id] }),
  warlord: one(cards, { fields: [decks.warlordId], references: [cards.id] }),
  pledge: one(cards, { fields: [decks.pledgeCardId], references: [cards.id] }),
  synapse: one(cards, { fields: [decks.synapseCardId], references: [cards.id] }),
  format: one(formats, { fields: [decks.formatId], references: [formats.id] }),
  cards: many(deckCards),
  tags: many(deckTags),
  likes: many(deckLikes),
}))

export const deckCardsRelations = relations(deckCards, ({ one }) => ({
  deck: one(decks, { fields: [deckCards.deckId], references: [decks.id] }),
  card: one(cards, { fields: [deckCards.cardId], references: [cards.id] }),
}))

export const deckTagsRelations = relations(deckTags, ({ one }) => ({
  deck: one(decks, { fields: [deckTags.deckId], references: [decks.id] }),
}))

export const deckLikesRelations = relations(deckLikes, ({ one }) => ({
  deck: one(decks, { fields: [deckLikes.deckId], references: [decks.id] }),
  user: one(users, { fields: [deckLikes.userId], references: [users.id] }),
}))
