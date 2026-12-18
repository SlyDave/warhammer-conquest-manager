import { eq, inArray, notInArray, sql } from 'drizzle-orm'
import {
  DEFAULT_FORMAT,
  FFG_CYCLES,
  FORMAT_SLUGS,
  buildFormats,
  isFormatSlug,
  isOfficialPack,
} from '../../../shared/rules'
import type { Db } from '../client'
import {
  cardErrata,
  cardKeywords,
  cardTraits,
  cards,
  clarifications,
  cycles,
  decks,
  faqRelated,
  faqs,
  formatBans,
  formats,
  packs,
  planets,
  signatureSquads,
  warlordDetails,
} from '../schema'
import type { SeedData } from './files'

export class SeedError extends Error {}

export interface SeedSummary {
  cycles: number
  packs: number
  cards: number
  planets: number
  errata: number
  faqs: number
  clarifications: number
  bans: number
}

const toSlug = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/**
 * Loads reference data (cycles, packs, cards, planets, rulings, ban list) into the database.
 * Safe to run on every deploy: rows are upserted by id or slug, child rows are replaced,
 * and user data (decks, comments, ratings) is never touched.
 */
export function loadSeedData(db: Db, data: SeedData): SeedSummary {
  return db.transaction((tx) => {
    const cycleIds = new Map<string, string>()
    for (const cycle of data.cycles) {
      const official = FFG_CYCLES.has(cycle.slug)
      if (official !== (cycle.source === null)) {
        throw new SeedError(
          official
            ? `Cycle ${cycle.slug} is a Fantasy Flight Games cycle but has source ${cycle.source}`
            : `Cycle ${cycle.slug} is not a Fantasy Flight Games cycle, so it needs a source`,
        )
      }
      const [row] = tx
        .insert(cycles)
        .values(cycle)
        .onConflictDoUpdate({
          target: cycles.slug,
          set: { name: cycle.name, releaseOrder: cycle.releaseOrder, source: cycle.source },
        })
        .returning({ id: cycles.id })
        .all()
      cycleIds.set(cycle.slug, row!.id)
    }

    const packIds = new Map<string, string>()
    for (const pack of data.packs) {
      const cycleId = cycleIds.get(pack.cycle)
      if (!cycleId) throw new SeedError(`Pack ${pack.slug} refers to unknown cycle ${pack.cycle}`)
      const values = {
        slug: pack.slug,
        name: pack.name,
        cycleId,
        releaseOrder: pack.releaseOrder,
        kind: pack.kind,
        official: isOfficialPack({ slug: pack.slug, cycle: pack.cycle }),
      }
      const [row] = tx
        .insert(packs)
        .values(values)
        .onConflictDoUpdate({ target: packs.slug, set: values })
        .returning({ id: packs.id })
        .all()
      packIds.set(pack.slug, row!.id)
    }

    const cardIds = new Map<string, string>()
    const planetIds = new Map(data.planets.map((p) => [p.slug, p.id]))
    for (const card of data.cards) cardIds.set(card.slug, card.id)
    const target = (slug: string, context: string) => {
      const card = cardIds.get(slug)
      const planet = planetIds.get(slug)
      if (!card && !planet)
        throw new SeedError(`${context} refers to unknown card or planet ${slug}`)
      return { cardId: card ?? null, planetId: card ? null : (planet ?? null) }
    }
    const cardId = (slug: string, context: string) => {
      const id = cardIds.get(slug)
      if (!id) throw new SeedError(`${context} refers to unknown card ${slug}`)
      return id
    }

    for (const card of data.cards) {
      const packId = packIds.get(card.pack)
      if (!packId) throw new SeedError(`Card ${card.slug} refers to unknown pack ${card.pack}`)
      const values = {
        id: card.id,
        slug: card.slug,
        name: card.name,
        faction: card.faction,
        loyalty: card.loyalty,
        type: card.type,
        isPledge: card.isPledge,
        unique: card.unique,
        cost: card.cost,
        costIsX: card.costIsX ?? false,
        command: card.command,
        attack: card.attack,
        health: card.health,
        shields: card.shields,
        text: card.text,
        packId,
        quantityInPack: card.quantityInPack,
        deckLimit: card.deckLimit,
        image: card.imageFile,
        attachment: card.attachment ?? null,
        legacyCode: card.legacyCode ?? null,
      }
      tx.insert(cards).values(values).onConflictDoUpdate({ target: cards.id, set: values }).run()

      tx.delete(cardTraits).where(eq(cardTraits.cardId, card.id)).run()
      if (card.traits.length > 0) {
        tx.insert(cardTraits)
          .values([...new Set(card.traits)].map((trait) => ({ cardId: card.id, trait })))
          .run()
      }

      tx.delete(cardKeywords).where(eq(cardKeywords.cardId, card.id)).run()
      if (card.keywords.length > 0) {
        tx.insert(cardKeywords)
          .values(
            card.keywords.map((k) => ({ cardId: card.id, keyword: k.keyword, value: k.value })),
          )
          .run()
      }
    }

    // Warlord details and squads need every card in place first.
    for (const card of data.cards) {
      tx.delete(warlordDetails).where(eq(warlordDetails.cardId, card.id)).run()
      tx.delete(signatureSquads).where(eq(signatureSquads.warlordId, card.id)).run()
      if (!card.warlord) continue
      const w = card.warlord
      tx.insert(warlordDetails)
        .values({
          cardId: card.id,
          bloodiedAttack: w.bloodiedAttack,
          bloodiedHealth: w.bloodiedHealth,
          bloodiedText: w.bloodiedText,
          bloodiedImage: w.bloodiedImageFile,
          startingCards: w.startingCards,
          startingResources: w.startingResources,
        })
        .run()
      if (w.signatureSquad.length > 0) {
        tx.insert(signatureSquads)
          .values(
            w.signatureSquad.map((m) => ({
              warlordId: card.id,
              cardId: cardId(m.slug, `Signature squad of ${card.slug}`),
              quantity: m.quantity,
            })),
          )
          .run()
      }
    }

    for (const planet of data.planets) {
      const cycleId = cycleIds.get(planet.cycle)
      if (!cycleId) throw new SeedError(`Planet ${planet.slug} refers to unknown cycle`)
      const packId = planet.pack ? packIds.get(planet.pack) : null
      if (planet.pack && !packId)
        throw new SeedError(`Planet ${planet.slug} refers to unknown pack`)
      const values = {
        id: planet.id,
        slug: planet.slug,
        name: planet.name,
        sector: planet.sector,
        material: planet.icons.material,
        technology: planet.icons.technology,
        strongpoint: planet.icons.strongpoint,
        resources: planet.resources,
        cards: planet.cards,
        text: planet.text,
        commitText: planet.commitText,
        cycleId,
        packId: packId ?? null,
        image: planet.imageFile,
        legacyCode: planet.legacyCode ?? null,
      }
      tx.insert(planets)
        .values(values)
        .onConflictDoUpdate({ target: planets.id, set: values })
        .run()
    }

    tx.delete(cardErrata).run()
    for (const e of data.errata) {
      tx.insert(cardErrata)
        .values({
          cardId: cardId(e.card, 'Errata'),
          source: e.source,
          publishedInPackId: e.publishedIn ? (packIds.get(e.publishedIn) ?? null) : null,
          changes: e.changes,
          image: e.imageFile,
        })
        .run()
    }

    tx.delete(faqs).run()
    for (const f of data.faqs) {
      const owner = target(f.card, `FAQ ${f.card}/${f.position}`)
      const question = f.headers.question
      if (!question) throw new SeedError(`FAQ ${f.card}/${f.position} has no question`)
      const [row] = tx
        .insert(faqs)
        .values({ ...owner, position: f.position, question, answer: f.body })
        .returning({ id: faqs.id })
        .all()
      const related = (f.headers.related ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (related.length > 0) {
        tx.insert(faqRelated)
          .values(
            [...new Set(related)].map((slug) => {
              const relatedCard = cardIds.get(slug)
              const relatedPlanet = planetIds.get(slug)
              if (!relatedCard && !relatedPlanet) {
                throw new SeedError(`FAQ ${f.card}/${f.position} relates to unknown ${slug}`)
              }
              return {
                faqId: row!.id,
                cardId: relatedCard ?? null,
                planetId: relatedCard ? null : (relatedPlanet ?? null),
              }
            }),
          )
          .run()
      }
    }

    tx.delete(clarifications).run()
    for (const c of data.clarifications) {
      tx.insert(clarifications)
        .values({
          ...target(c.card, `Clarification ${c.card}/${c.position}`),
          position: c.position,
          text: c.body,
          source: c.headers.source || null,
        })
        .run()
    }

    // Formats come from the rules engine (decision 17); the ban list file names the format it
    // applies to. Formats no longer defined (the old 'standard') are removed, moving their decks.
    const banFormat = toSlug(data.banlist.format)
    if (!isFormatSlug(banFormat)) {
      throw new SeedError(
        `Ban list format ${data.banlist.format} is not one of ${FORMAT_SLUGS.join(', ')}`,
      )
    }
    const defined = buildFormats({
      banList: data.banlist.slugs,
      packs: data.packs.map((p) => ({ slug: p.slug, cycle: p.cycle })),
    })
    const formatIds = new Map<string, string>()
    for (const slug of FORMAT_SLUGS) {
      const { name, description } = defined[slug]
      const [row] = tx
        .insert(formats)
        .values({ slug, name, description })
        .onConflictDoUpdate({ target: formats.slug, set: { name, description } })
        .returning({ id: formats.id })
        .all()
      formatIds.set(slug, row!.id)
    }
    const stale = tx
      .select({ id: formats.id })
      .from(formats)
      .where(notInArray(formats.slug, [...FORMAT_SLUGS]))
      .all()
    if (stale.length > 0) {
      const ids = stale.map((f) => f.id)
      tx.update(decks)
        .set({ formatId: formatIds.get(DEFAULT_FORMAT)! })
        .where(inArray(decks.formatId, ids))
        .run()
      tx.delete(formats).where(inArray(formats.id, ids)).run()
    }
    tx.delete(formatBans).run()
    if (data.banlist.slugs.length > 0) {
      tx.insert(formatBans)
        .values(
          [...new Map(data.banlist.entries.map((e) => [e.slug, e])).values()].map((e) => ({
            formatId: formatIds.get(banFormat)!,
            cardId: cardId(e.slug, 'Ban list'),
            category: e.category,
            explanation: e.explanation,
            reason: e.reason,
          })),
        )
        .run()
    }

    // Rebuild the full-text index.
    tx.run(sql`delete from cards_fts`)
    tx.run(sql`
      insert into cards_fts (card_id, slug, name, traits, text)
      select c.id, replace(c.slug, '-', ' '), c.name,
        coalesce((select group_concat(t.trait, ' ') from card_traits t where t.card_id = c.id), ''),
        coalesce(c.text, '')
      from cards c
    `)

    return {
      cycles: data.cycles.length,
      packs: data.packs.length,
      cards: data.cards.length,
      planets: data.planets.length,
      errata: data.errata.length,
      faqs: data.faqs.length,
      clarifications: data.clarifications.length,
      bans: data.banlist.slugs.length,
    }
  })
}
