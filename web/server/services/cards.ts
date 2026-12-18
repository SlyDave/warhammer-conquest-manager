import { and, asc, count, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import type {
  CardDetail,
  CardFacets,
  CardFacetsQuery,
  CardPage,
  CardSearchQuery,
  CardSummary,
} from '../../shared/api/cards'
import { FFG_CYCLES, isFormatSlug } from '../../shared/rules'
import type { Db } from '../db/client'
import {
  cardErrata,
  cardKeywords,
  cardRatings,
  cardTraits,
  cards,
  cycles,
  formatBans,
  formats,
  packs,
  signatureSquads,
  userPacks,
  warlordDetails,
} from '../db/schema'
import { getRulesData } from './rules-data'
import { loadFaqsMentioningCard, loadRulings } from './rulings'

/** The format whose ban list sets `banned` on cards. */
export const DEFAULT_FORMAT = 'apoka'

/** A cycle as other resources refer to it: FFG cycles are official, the rest name a source. */
export function cycleRef(cycle: {
  slug: string
  name: string
  source: string | null
}): CardSummary['cycle'] {
  return {
    slug: cycle.slug,
    name: cycle.name,
    official: FFG_CYCLES.has(cycle.slug),
    source: cycle.source,
  }
}

/** Loads card summaries by id, in one query per child table. Missing ids are skipped. */
export function loadCardSummaries(db: Db, ids: readonly string[]): Map<string, CardSummary> {
  const result = new Map<string, CardSummary>()
  const unique = [...new Set(ids)]
  if (unique.length === 0) return result

  const rows = db
    .select({
      card: cards,
      packSlug: packs.slug,
      packName: packs.name,
      cycleSlug: cycles.slug,
      cycleName: cycles.name,
      cycleSource: cycles.source,
    })
    .from(cards)
    .innerJoin(packs, eq(packs.id, cards.packId))
    .innerJoin(cycles, eq(cycles.id, packs.cycleId))
    .where(inArray(cards.id, unique))
    .all()

  const traits = groupBy(
    db
      .select()
      .from(cardTraits)
      .where(inArray(cardTraits.cardId, unique))
      .orderBy(asc(cardTraits.trait))
      .all(),
    (t) => t.cardId,
  )
  const keywords = groupBy(
    db
      .select()
      .from(cardKeywords)
      .where(inArray(cardKeywords.cardId, unique))
      .orderBy(asc(cardKeywords.keyword))
      .all(),
    (k) => k.cardId,
  )
  const banned = new Set(
    db
      .select({ cardId: formatBans.cardId })
      .from(formatBans)
      .innerJoin(formats, eq(formats.id, formatBans.formatId))
      .where(and(eq(formats.slug, DEFAULT_FORMAT), inArray(formatBans.cardId, unique)))
      .all()
      .map((r) => r.cardId),
  )

  // Image variants, from the seed's image paths (the image pipeline builds one per path).
  const bloodied = new Set(
    db
      .select({ cardId: warlordDetails.cardId })
      .from(warlordDetails)
      .where(and(inArray(warlordDetails.cardId, unique), isNotNull(warlordDetails.bloodiedImage)))
      .all()
      .map((r) => r.cardId),
  )
  const errataApoka = new Set(
    db
      .select({ cardId: cardErrata.cardId })
      .from(cardErrata)
      .where(
        and(
          inArray(cardErrata.cardId, unique),
          eq(cardErrata.source, 'apoka'),
          isNotNull(cardErrata.image),
        ),
      )
      .all()
      .map((r) => r.cardId),
  )

  for (const { card, packSlug, packName, cycleSlug, cycleName, cycleSource } of rows) {
    result.set(card.id, {
      id: card.id,
      slug: card.slug,
      name: card.name,
      faction: card.faction,
      loyalty: card.loyalty,
      type: card.type,
      cost: card.cost,
      costIsX: card.costIsX,
      command: card.command,
      attack: card.attack,
      health: card.health,
      shields: card.shields,
      unique: card.unique,
      isPledge: card.isPledge,
      traits: (traits.get(card.id) ?? []).map((t) => t.trait),
      keywords: (keywords.get(card.id) ?? []).map((k) => ({ keyword: k.keyword, value: k.value })),
      pack: { slug: packSlug, name: packName },
      cycle: cycleRef({ slug: cycleSlug, name: cycleName, source: cycleSource }),
      images: { bloodied: bloodied.has(card.id), errataApoka: errataApoka.has(card.id) },
      banned: banned.has(card.id),
      deckLimit: card.deckLimit,
    })
  }
  return result
}

/** Card summaries for ids, in the order given. */
export function cardSummariesInOrder(db: Db, ids: readonly string[]): CardSummary[] {
  const byId = loadCardSummaries(db, ids)
  return ids.flatMap((id) => {
    const card = byId.get(id)
    return card ? [card] : []
  })
}

/**
 * Turns free text into an FTS5 query: every word must match, as a prefix, in any column.
 * Only letters and digits survive, so user input can never inject FTS syntax.
 */
export function toFtsQuery(text: string): string | null {
  const words = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12)
  if (words.length === 0) return null
  return words.map((w) => `"${w}"*`).join(' AND ')
}

/** The slug a name or slug-like string would have (`Captain Cato Sicarius` → `captain-cato-sicarius`). */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

const STAT_FILTERS = [
  ['cost', cards.cost],
  ['command', cards.command],
  ['attack', cards.attack],
  ['health', cards.health],
  ['shields', cards.shields],
] as const

/** Context a search needs besides its query: whose collection `owned` refers to. */
export interface CardFilterOptions {
  ownerId?: string
}

/** The filters of a card search, as a join (`from`) and a where clause; `fts` is the text query. */
function cardFilter(db: Db, query: CardFacetsQuery, options: CardFilterOptions = {}) {
  const where: SQL[] = []
  const fts = query.q ? toFtsQuery(query.q) : null

  if (query.faction) where.push(inArray(cards.faction, query.faction))
  if (query.loyalty) where.push(inArray(cards.loyalty, query.loyalty))
  if (query.type) where.push(inArray(cards.type, query.type))
  // Packs and cycles are one "where from" choice: any listed pack or cycle matches.
  const release: SQL[] = []
  if (query.pack) release.push(inArray(packs.slug, query.pack))
  if (query.cycle) release.push(inArray(cycles.slug, query.cycle))
  if (release.length > 0) where.push(or(...release)!)
  if (query.format && isFormatSlug(query.format)) {
    const allowed = getRulesData(db).formats[query.format].allowedPacks
    if (allowed) where.push(inArray(packs.slug, [...allowed]))
  }
  for (const trait of query.trait ?? []) {
    where.push(
      sql`exists (select 1 from ${cardTraits} where ${cardTraits.cardId} = ${cards.id} and ${cardTraits.trait} = ${trait} collate nocase)`,
    )
  }
  for (const keyword of query.keyword ?? []) {
    where.push(
      sql`exists (select 1 from ${cardKeywords} where ${cardKeywords.cardId} = ${cards.id} and ${cardKeywords.keyword} = ${keyword} collate nocase)`,
    )
  }
  for (const [name, column] of STAT_FILTERS) {
    const min = query[`${name}Min`]
    const max = query[`${name}Max`]
    if (min !== undefined) where.push(sql`${column} >= ${min}`)
    if (max !== undefined) where.push(sql`${column} <= ${max}`)
  }
  if (query.isPledge !== undefined) where.push(eq(cards.isPledge, query.isPledge))
  if (query.unique !== undefined) where.push(eq(cards.unique, query.unique))
  if (query.owned !== undefined) {
    // The handler resolves the signed-in user; without one, nothing counts as owned.
    const owned = sql`${cards.packId} in (select ${userPacks.packId} from ${userPacks} where ${userPacks.userId} = ${options.ownerId ?? ''})`
    where.push(query.owned ? owned : sql`not (${owned})`)
  }

  const from = sql`${cards}
    inner join ${packs} on ${packs.id} = ${cards.packId}
    inner join ${cycles} on ${cycles.id} = ${packs.cycleId}`
  if (fts) {
    from.append(
      sql` inner join (select card_id, rank from cards_fts where cards_fts match ${fts}) as fts on fts.card_id = ${cards.id}`,
    )
  }
  const whereClause = where.length > 0 ? sql` where ${sql.join(where, sql` and `)}` : sql``
  return { from, whereClause, fts }
}

export function searchCards(
  db: Db,
  query: CardSearchQuery,
  options: CardFilterOptions = {},
): CardPage {
  const { from, whereClause, fts } = cardFilter(db, query, options)
  const exactSlug = query.q ? slugify(query.q) : ''

  const total =
    db.all<{ n: number }>(sql`select count(*) as n from ${from}${whereClause}`)[0]?.n ?? 0

  const direction = query.order === 'desc' ? sql`desc` : sql`asc`
  const byName = sql`${cards.name} collate nocase asc`
  const sort = query.sort ?? (fts ? 'relevance' : 'name')
  let orderBy: SQL
  switch (sort) {
    case 'relevance':
      orderBy = fts ? sql`(${cards.slug} = ${exactSlug}) desc, fts.rank asc, ${byName}` : byName
      break
    case 'name':
      orderBy = sql`${cards.name} collate nocase ${direction}`
      break
    case 'type':
    case 'faction':
      orderBy = sql`${cards[sort]} ${direction}, ${byName}`
      break
    case 'release':
      orderBy = sql`${packs.releaseOrder} ${direction}, ${byName}`
      break
    default: {
      const column = cards[sort]
      orderBy = sql`${column} is null, ${column} ${direction}, ${byName}`
    }
  }

  const offset = (query.page - 1) * query.pageSize
  const ids = db
    .all<{ id: string }>(
      sql`select ${cards.id} as id from ${from}${whereClause} order by ${orderBy} limit ${query.pageSize} offset ${offset}`,
    )
    .map((r) => r.id)

  return {
    items: cardSummariesInOrder(db, ids),
    page: query.page,
    pageSize: query.pageSize,
    total,
  }
}

/** Finds a card by slug or, failing that, by the old site's card code. */
export function findCardId(db: Db, slugOrCode: string): string | null {
  const bySlug = db.select({ id: cards.id }).from(cards).where(eq(cards.slug, slugOrCode)).get()
  if (bySlug) return bySlug.id
  const byCode = db
    .select({ id: cards.id })
    .from(cards)
    .where(eq(cards.legacyCode, slugOrCode))
    .get()
  return byCode?.id ?? null
}

export function getCardDetail(db: Db, slugOrCode: string): CardDetail | null {
  const id = findCardId(db, slugOrCode)
  if (!id) return null
  const card = db.select().from(cards).where(eq(cards.id, id)).get()
  const summary = loadCardSummaries(db, [id]).get(id)
  if (!card || !summary) return null

  const warlordRow = db.select().from(warlordDetails).where(eq(warlordDetails.cardId, id)).get()
  let warlord: CardDetail['warlord'] = null
  if (warlordRow) {
    const squad = db
      .select({ cardId: signatureSquads.cardId, quantity: signatureSquads.quantity })
      .from(signatureSquads)
      .innerJoin(cards, eq(cards.id, signatureSquads.cardId))
      .where(eq(signatureSquads.warlordId, id))
      .orderBy(asc(cards.name))
      .all()
    const members = loadCardSummaries(
      db,
      squad.map((m) => m.cardId),
    )
    warlord = {
      bloodiedAttack: warlordRow.bloodiedAttack,
      bloodiedHealth: warlordRow.bloodiedHealth,
      bloodiedText: warlordRow.bloodiedText,
      startingHand: warlordRow.startingCards,
      startingResources: warlordRow.startingResources,
      signatureSquad: squad.flatMap((m) => {
        const member = members.get(m.cardId)
        return member ? [{ quantity: m.quantity, card: member }] : []
      }),
    }
  }

  const signatureOf =
    db
      .select({ slug: cards.slug, name: cards.name })
      .from(signatureSquads)
      .innerJoin(cards, eq(cards.id, signatureSquads.warlordId))
      .where(eq(signatureSquads.cardId, id))
      .orderBy(asc(cards.name))
      .get() ?? null

  const errata = db
    .select({
      source: cardErrata.source,
      changes: cardErrata.changes,
      image: cardErrata.image,
      packSlug: packs.slug,
      packName: packs.name,
    })
    .from(cardErrata)
    .leftJoin(packs, eq(packs.id, cardErrata.publishedInPackId))
    .where(eq(cardErrata.cardId, id))
    .orderBy(asc(cardErrata.source))
    .all()
    .map((e) => ({
      source: e.source,
      publishedIn: e.packSlug && e.packName ? { slug: e.packSlug, name: e.packName } : null,
      changes: e.changes,
      imageVariant: e.image ? `errata-${e.source}` : null,
    }))

  const rating = db
    .select({
      average: sql<number | null>`avg(${cardRatings.stars})`,
      count: sql<number>`count(*)`,
    })
    .from(cardRatings)
    .where(eq(cardRatings.cardId, id))
    .get()

  const bans = db
    .select({
      slug: formats.slug,
      name: formats.name,
      category: formatBans.category,
      explanation: formatBans.explanation,
      reason: formatBans.reason,
    })
    .from(formatBans)
    .innerJoin(formats, eq(formats.id, formatBans.formatId))
    .where(eq(formatBans.cardId, id))
    .orderBy(asc(formats.name))
    .all()
    .map((b) => ({
      format: { slug: b.slug, name: b.name },
      category: b.category,
      explanation: b.explanation,
      reason: b.reason,
    }))

  // Neighbours within the pack, by name (the seed carries no collector numbers).
  const packmates = db
    .select({ slug: cards.slug, name: cards.name })
    .from(cards)
    .where(eq(cards.packId, card.packId))
    .orderBy(sql`${cards.name} collate nocase asc`, asc(cards.slug))
    .all()
  const at = packmates.findIndex((c) => c.slug === card.slug)

  return {
    ...summary,
    text: card.text,
    quantityInPack: card.quantityInPack,
    legacyCode: card.legacyCode,
    warlord,
    signatureOf,
    attachment: card.attachment ?? null,
    errata,
    ...loadRulings(db, { cardId: id }),
    rating: {
      average: rating?.average === null || rating?.average === undefined ? null : rating.average,
      count: rating?.count ?? 0,
    },
    bans,
    mentionedInFaqs: loadFaqsMentioningCard(db, id),
    neighbours: {
      previous: at > 0 ? (packmates[at - 1] ?? null) : null,
      next: at >= 0 ? (packmates[at + 1] ?? null) : null,
    },
  }
}

/** Per database: how many cards name each trait in their rules text (the catalogue is static). */
const traitMentionCache = new WeakMap<Db, Map<string, number>>()

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** How many cards name each trait in their text, as a whole word with its printed case. */
function traitMentions(db: Db, traits: readonly string[]): Map<string, number> {
  const cached = traitMentionCache.get(db)
  if (cached && traits.every((t) => cached.has(t))) return cached
  const texts = db
    .select({ text: cards.text })
    .from(cards)
    .where(isNotNull(cards.text))
    .all()
    .map((r) => r.text!)
  const counts = new Map<string, number>()
  for (const trait of traits) {
    const pattern = new RegExp(`(?<![\\p{L}])${escapeRegExp(trait)}(?![\\p{L}])`, 'u')
    counts.set(trait, texts.filter((t) => pattern.test(t)).length)
  }
  traitMentionCache.set(db, counts)
  return counts
}

/**
 * Every trait and keyword in use, by name, with how many cards matching the filters have it
 * (`count`), how many cards have it at all (`total`) and, for traits, how many cards name it in
 * their text (`mentions`).
 */
export function listCardFacets(
  db: Db,
  query: CardFacetsQuery = {},
  options: CardFilterOptions = {},
): CardFacets {
  const totals = {
    traits: db
      .select({ name: cardTraits.trait, total: count() })
      .from(cardTraits)
      .groupBy(cardTraits.trait)
      .orderBy(sql`${cardTraits.trait} collate nocase asc`)
      .all(),
    keywords: db
      .select({ keyword: cardKeywords.keyword, total: count() })
      .from(cardKeywords)
      .groupBy(cardKeywords.keyword)
      .orderBy(asc(cardKeywords.keyword))
      .all(),
  }
  const { from, whereClause } = cardFilter(db, query, options)
  const matching = sql`select ${cards.id} from ${from}${whereClause}`
  const traitCounts = new Map(
    db
      .all<{ name: string; n: number }>(
        sql`select ${cardTraits.trait} as name, count(*) as n from ${cardTraits} where ${cardTraits.cardId} in (${matching}) group by ${cardTraits.trait}`,
      )
      .map((r) => [r.name, r.n]),
  )
  const keywordCounts = new Map(
    db
      .all<{ keyword: string; n: number }>(
        sql`select ${cardKeywords.keyword} as keyword, count(*) as n from ${cardKeywords} where ${cardKeywords.cardId} in (${matching}) group by ${cardKeywords.keyword}`,
      )
      .map((r) => [r.keyword, r.n]),
  )
  const mentions = traitMentions(
    db,
    totals.traits.map((t) => t.name),
  )
  return {
    traits: totals.traits.map((t) => ({
      ...t,
      count: traitCounts.get(t.name) ?? 0,
      mentions: mentions.get(t.name) ?? 0,
    })),
    keywords: totals.keywords.map((k) => ({ ...k, count: keywordCounts.get(k.keyword) ?? 0 })),
  }
}

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>()
  for (const item of items) {
    const k = key(item)
    const list = map.get(k)
    if (list) list.push(item)
    else map.set(k, [item])
  }
  return map
}
