import { beforeAll, describe, expect, it } from 'vitest'
import type { CardDetail, CardPage } from '../../../shared/api/cards'
import type { Problem } from '../../../shared/api/problem'
import type { RulingsIndex } from '../../../shared/api/rulings'
import type { Db } from '../../../server/db/client'
import { cardRatings, cards, clarifications, faqs, users } from '../../../server/db/schema'
import { toFtsQuery } from '../../../server/services/cards'
import { eq } from 'drizzle-orm'
import { ApiClient, createSeededDb } from './harness'

let db: Db
let api: ApiClient

beforeAll(async () => {
  db = await createSeededDb()
  api = new ApiClient(db)
})

const search = async (query: string) => {
  const res = await api.get<CardPage>(`/api/v1/cards?${query}`)
  expect(res.status).toBe(200)
  return res.body
}
const slugs = (page: CardPage) => page.items.map((c) => c.slug)

describe('GET /api/v1/cards', () => {
  it('pages through every card by name by default', async () => {
    const page = await search('')
    expect(page.total).toBe(1054)
    expect(page.page).toBe(1)
    expect(page.pageSize).toBe(50)
    expect(page.items).toHaveLength(50)
    const names = page.items.map((c) => c.name.toLowerCase())
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    const second = await search('page=2&pageSize=50')
    expect(slugs(second)).not.toContain(page.items[0]!.slug)
  })

  it('returns card summaries with pack, cycle, image variants and ban status', async () => {
    const page = await search('q=doom')
    const doom = page.items.find((c) => c.slug === 'doom')
    expect(doom).toMatchObject({
      banned: true,
      images: { bloodied: false, errataApoka: false },
      pack: { slug: expect.any(String), name: expect.any(String) },
      cycle: { slug: expect.any(String), name: expect.any(String) },
    })
    const warlord = (await search('q=captain-cato-sicarius')).items[0]
    expect(warlord?.images.bloodied).toBe(true)
    expect(warlord?.banned).toBe(false)
  })

  it('marks a cost of X, which Tzeentch’s Firestorm prints, and leaves its number empty', async () => {
    const firestorm = (await search('q=tzeentchs-firestorm')).items[0]
    expect(firestorm).toMatchObject({ slug: 'tzeentchs-firestorm', cost: null, costIsX: true })
    const scout = (await search('q=10th-company-scout')).items[0]
    expect(scout).toMatchObject({ cost: 1, costIsX: false })
  })

  it('searches names, slugs and traits with prefix matching', async () => {
    expect(slugs(await search('q=sicar'))).toContain('captain-cato-sicarius')
    expect(slugs(await search('q=Cato%20Sicarius'))[0]).toBe('captain-cato-sicarius')
    expect(slugs(await search('q=sicariuss-chosen'))[0]).toBe('sicariuss-chosen')
    expect(slugs(await search('q=ulthwe'))).toContain('ulthwe-spirit-stone')
    expect(slugs(await search('q=Ulthw%C3%A9'))).toContain('ulthwe-spirit-stone')
    const ultramarines = await search('q=ultramarines&type=army')
    expect(slugs(ultramarines)).toContain('10th-company-scout')
  })

  it('ignores FTS syntax in the query', async () => {
    expect(toFtsQuery('name:"x" OR (y*)')).toBe('"name"* AND "x"* AND "or"* AND "y"*')
    expect(toFtsQuery('  -- ')).toBeNull()
    expect((await search('q=%22%28*')).total).toBe(1054)
  })

  it('filters by faction, type, loyalty, pack and cycle (any of)', async () => {
    const warlords = await search('type=warlord&pageSize=100')
    expect(warlords.total).toBe(55)
    expect(warlords.items.every((c) => c.type === 'warlord')).toBe(true)

    const two = await search('faction=orks,tau&type=warlord&pageSize=100')
    const repeated = await search('faction=orks&faction=tau&type=warlord&pageSize=100')
    expect(two.total).toBe(repeated.total)
    expect(new Set(two.items.map((c) => c.faction))).toEqual(new Set(['orks', 'tau']))

    const signature = await search('loyalty=signature&faction=space-marines&pageSize=100')
    expect(signature.items.every((c) => c.loyalty === 'signature')).toBe(true)

    const core = await search('pack=core-set&pageSize=100')
    expect(core.total).toBeGreaterThan(0)
    expect(core.items.every((c) => c.pack.slug === 'core-set')).toBe(true)

    const cycle = await search('cycle=warlord-cycle&pageSize=100')
    expect(cycle.items.every((c) => c.cycle.slug === 'warlord-cycle')).toBe(true)
  })

  it('treats packs and cycles as one any-of choice', async () => {
    const core = await search('pack=core-set&pageSize=1')
    const warlordCycle = await search('cycle=warlord-cycle&pageSize=1')
    const both = await search('pack=core-set&cycle=warlord-cycle&pageSize=100')
    expect(both.total).toBe(core.total + warlordCycle.total)
    expect(new Set(both.items.map((c) => c.cycle.slug))).toEqual(
      new Set(['core-set', 'warlord-cycle']),
    )
    // Other filters still narrow the union.
    const orks = await search('pack=core-set&cycle=warlord-cycle&faction=orks&pageSize=100')
    expect(orks.total).toBeGreaterThan(0)
    expect(orks.total).toBeLessThan(both.total)
    expect(orks.items.every((c) => c.faction === 'orks')).toBe(true)
  })

  it('limits results to a format’s card pool', async () => {
    const all = await search('pageSize=1')
    const ffg = await search('format=ffg&pageSize=100')
    expect(ffg.total).toBeGreaterThan(0)
    expect(ffg.total).toBeLessThan(all.total)
    expect(ffg.items.every((c) => c.cycle.official)).toBe(true)
    expect((await search('format=apoka&pageSize=1')).total).toBe(all.total)
    expect((await search('format=ffg&isPledge=true')).total).toBe(0)
    expect((await search('format=ffg&cycle=navida-prime-cycle')).total).toBe(0)
    expect((await api.get('/api/v1/cards?format=standard')).status).toBe(400)
  })

  it('says which cards are official and whose the others are', async () => {
    const official = (await search('pack=core-set&pageSize=1')).items[0]!
    expect(official.cycle).toMatchObject({ official: true, source: null })
    const apoka = (await search('cycle=bloodied-path-cycle&pageSize=1')).items[0]!
    expect(apoka.cycle).toMatchObject({ official: false, source: 'Apoka' })
  })

  it('filters by traits and keywords (all of)', async () => {
    const page = await search('trait=Ultramarines&trait=scout&pageSize=100')
    expect(slugs(page)).toContain('10th-company-scout')
    expect(page.items.every((c) => c.traits.includes('Ultramarines'))).toBe(true)

    const deepStrike = await search('keyword=deep-strike&pageSize=100')
    expect(deepStrike.total).toBeGreaterThan(0)
    expect(deepStrike.items.every((c) => c.keywords.some((k) => k.keyword === 'deep-strike'))).toBe(
      true,
    )
    const squad = deepStrike.items.find((c) => c.slug === '8th-company-assault-squad')
    expect(squad?.keywords).toContainEqual({ keyword: 'deep-strike', value: 2 })
  })

  it('filters by stat ranges and flags', async () => {
    const cheap = await search('costMin=2&costMax=3&pageSize=100&sort=cost&order=desc')
    expect(cheap.items.every((c) => c.cost !== null && c.cost >= 2 && c.cost <= 3)).toBe(true)
    expect(cheap.items[0]?.cost).toBe(3)

    const pledges = await search('isPledge=true&pageSize=100')
    expect(pledges.total).toBe(28)
    expect(pledges.items.every((c) => c.isPledge)).toBe(true)

    const unique = await search('unique=true&type=army&pageSize=100')
    expect(unique.items.every((c) => c.unique)).toBe(true)

    const tough = await search('healthMin=6&type=army')
    expect(tough.items.every((c) => (c.health ?? 0) >= 6)).toBe(true)
  })

  it('sorts with missing values last', async () => {
    const byShields = await search('sort=shields&order=desc&pageSize=100&page=11')
    expect(byShields.items.at(-1)?.shields).toBeNull()
    const byRelease = await search('sort=release&pageSize=5')
    expect(byRelease.items[0]?.pack.slug).toBe('core-set')
  })

  it('answers invalid input with a validation problem', async () => {
    const res = await api.get<Problem>('/api/v1/cards?pageSize=101&faction=imperium&sort=power')
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    expect(res.body).toMatchObject({
      type: 'urn:conquest:problem:validation-failed',
      title: 'Invalid request',
      status: 400,
      detail: expect.any(String),
    })
    expect(res.body.errors.map((e) => `${e.location}:${e.path}`).sort()).toEqual([
      'query:faction.0',
      'query:pageSize',
      'query:sort',
    ])
  })
})

describe('GET /api/v1/card-facets', () => {
  type Facets = {
    traits: { name: string; count: number; total: number; mentions: number }[]
    keywords: { keyword: string; count: number; total: number }[]
  }
  const facets = async (query = '') => {
    const res = await api.get<Facets>(`/api/v1/card-facets${query ? `?${query}` : ''}`)
    expect(res.status).toBe(200)
    return res.body
  }
  const trait = (f: Facets, name: string) => f.traits.find((t) => t.name === name)

  it('lists traits and keywords with counts', async () => {
    const all = await facets()
    const ultramarines = trait(all, 'Ultramarines')!
    expect(ultramarines.count).toBeGreaterThan(0)
    expect(ultramarines.count).toBe(ultramarines.total)
    expect(all.keywords.length).toBeGreaterThan(5)
    expect(all.keywords.every((k) => k.count === k.total)).toBe(true)
  })

  it('counts only cards matching the filters, alongside the totals', async () => {
    const all = await facets()
    const orks = await facets('faction=orks')
    // Every trait is still listed, with its full total.
    expect(orks.traits.map((t) => t.name)).toEqual(all.traits.map((t) => t.name))
    expect(trait(orks, 'Ultramarines')).toMatchObject({
      count: 0,
      total: trait(all, 'Ultramarines')!.total,
    })
    const orkTrait = orks.traits.find((t) => t.count > 0)!
    expect(orkTrait.count).toBeLessThanOrEqual(orkTrait.total)
    // The count is exactly what the card search finds.
    const found = await search(`faction=orks&trait=${encodeURIComponent(orkTrait.name)}`)
    expect(found.total).toBe(orkTrait.count)

    const deepStrike = orks.keywords.find((k) => k.keyword === 'deep-strike')
    const orkDeepStrike = await search('faction=orks&keyword=deep-strike')
    expect(deepStrike?.count ?? 0).toBe(orkDeepStrike.total)
  })

  it('counts the cards that name each trait in their text, catalogue-wide', async () => {
    const all = await facets()
    const orks = await facets('faction=orks')
    const vehicle = trait(all, 'Vehicle')!
    // Gorzod's text names Vehicle units, among many others.
    expect(vehicle.mentions).toBeGreaterThan(10)
    expect(trait(orks, 'Vehicle')!.mentions).toBe(vehicle.mentions)
    // Whole words with the printed capital only: "Elite" counts "non-Elite", not "elite".
    expect(trait(all, 'Elite')!.mentions).toBeGreaterThan(10)
    expect(all.traits.every((t) => Number.isInteger(t.mentions) && t.mentions >= 0)).toBe(true)
  })

  it('follows the format and pack filters too', async () => {
    const ffg = await facets('format=ffg')
    const apoka = await facets()
    const fewer = ffg.traits.filter((t) => t.count < (trait(apoka, t.name)?.count ?? 0))
    expect(fewer.length).toBeGreaterThan(0)
    const core = await facets('pack=core-set')
    const coreUltra = trait(core, 'Ultramarines')!
    expect(coreUltra.count).toBe((await search('pack=core-set&trait=Ultramarines')).total)
  })
})

describe('GET /api/v1/cards/{slug}', () => {
  it('returns a warlord with its signature squad', async () => {
    const res = await api.get<CardDetail>('/api/v1/cards/captain-cato-sicarius')
    expect(res.status).toBe(200)
    const card = res.body
    expect(card).toMatchObject({
      slug: 'captain-cato-sicarius',
      type: 'warlord',
      legacyCode: 'Captain_Cato_Sicarius',
      signatureOf: null,
      rating: { average: null, count: 0 },
    })
    expect(card.warlord).toMatchObject({ startingHand: 7, startingResources: 7 })
    const squad = card.warlord!.signatureSquad
    expect(squad.reduce((n, m) => n + m.quantity, 0)).toBe(8)
    expect(squad.find((m) => m.card.slug === 'sicariuss-chosen')).toMatchObject({
      quantity: 4,
      card: { loyalty: 'signature', faction: 'space-marines' },
    })
    expect(card.faqs.length).toBeGreaterThan(0)
  })

  it('names the warlord a signature card belongs to', async () => {
    const res = await api.get<CardDetail>('/api/v1/cards/sicariuss-chosen')
    expect(res.body.signatureOf).toEqual({
      slug: 'captain-cato-sicarius',
      name: 'Captain Cato Sicarius',
    })
    expect(res.body.warlord).toBeNull()
  })

  it('includes FAQs with related cards, errata and ratings', async () => {
    const backlash = (await api.get<CardDetail>('/api/v1/cards/backlash')).body
    expect(backlash.faqs[0]).toMatchObject({
      position: 0,
      related: [{ kind: 'card', slug: 'wrathful-dreadnought', name: expect.any(String) }],
    })

    const errata = (await api.get<CardDetail>('/api/v1/cards/ardent-auxiliaries')).body
    expect(errata.images.errataApoka).toBe(true)
    expect(errata.errata).toEqual([
      expect.objectContaining({
        source: 'apoka',
        publishedIn: { slug: 'chronicles-of-heroes', name: expect.any(String) },
        imageVariant: 'errata-apoka',
      }),
    ])

    const [card] = db.select().from(cards).where(eq(cards.slug, 'backlash')).all()
    const raters = db
      .insert(users)
      .values([{ username: 'rater-one' }, { username: 'rater-two' }])
      .returning()
      .all()
    db.insert(cardRatings)
      .values(raters.map((u, i) => ({ cardId: card!.id, userId: u.id, stars: i === 0 ? 4 : 5 })))
      .run()
    const rated = (await api.get<CardDetail>('/api/v1/cards/backlash')).body
    expect(rated.rating).toEqual({ average: 4.5, count: 2 })
  })

  it('lists ban status per format, FAQs on other cards that name it, and pack neighbours', async () => {
    const doom = (await api.get<CardDetail>('/api/v1/cards/doom')).body
    expect(doom.banned).toBe(true)
    expect(doom.bans.length).toBeGreaterThan(0)
    expect(doom.bans[0]).toEqual({
      format: { slug: 'apoka', name: expect.any(String) },
      category: 'Virgin Dusk',
      explanation: expect.stringContaining('Virgin Dusk'),
      reason: null,
    })
    const cato = (await api.get<CardDetail>('/api/v1/cards/captain-cato-sicarius')).body
    expect(cato.bans).toEqual([])
    expect(cato.neighbours.previous ?? cato.neighbours.next).toMatchObject({
      slug: expect.any(String),
    })

    const dreadnought = (await api.get<CardDetail>('/api/v1/cards/wrathful-dreadnought')).body
    expect(dreadnought.mentionedInFaqs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ on: { kind: 'card', slug: 'backlash', name: 'Backlash' } }),
      ]),
    )
  })

  it('finds a card by its old-site code and reports the canonical slug', async () => {
    const res = await api.get<CardDetail>('/api/v1/cards/Captain_Cato_Sicarius')
    expect(res.status).toBe(200)
    expect(res.body.slug).toBe('captain-cato-sicarius')
  })

  it('answers an unknown card with a 404 problem', async () => {
    const res = await api.get<Problem>('/api/v1/cards/no-such-card')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    expect(res.body).toMatchObject({ status: 404, title: 'Not found', errors: [] })
  })
})

describe('GET /api/v1/rulings', () => {
  it('lists every card and planet with rulings, by name, with counts that add up', async () => {
    const res = await api.get<RulingsIndex>('/api/v1/rulings')
    expect(res.status).toBe(200)
    const { items, totals } = res.body
    expect(items.length).toBeGreaterThan(20)
    expect(totals.faqs).toBe(db.select().from(faqs).all().length)
    expect(totals.clarifications).toBe(db.select().from(clarifications).all().length)
    const names = items.map((i) => i.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en-GB')))
    for (const item of items) {
      expect(item.faqCount + item.clarificationCount).toBeGreaterThan(0)
      if (item.kind === 'planet') expect(item.faction).toBeNull()
      else expect(item.faction).not.toBeNull()
    }

    // Each entry's counts match what its own page shows.
    const card = items.find((i) => i.kind === 'card' && i.faqCount > 0)!
    const detail = await api.get<CardDetail>(`/api/v1/cards/${card.slug}`)
    expect(detail.body.faqs).toHaveLength(card.faqCount)
    expect(detail.body.clarifications).toHaveLength(card.clarificationCount)
    const planet = items.find((i) => i.kind === 'planet')
    if (planet) {
      const page = await api.get(`/api/v1/planets/${planet.slug}`)
      expect(page.body.faqs).toHaveLength(planet.faqCount)
      expect(page.body.clarifications).toHaveLength(planet.clarificationCount)
    }
  })

  it('filters by kind and rejects unknown kinds', async () => {
    const onlyCards = await api.get<RulingsIndex>('/api/v1/rulings?kind=card')
    expect(onlyCards.body.items.every((i) => i.kind === 'card')).toBe(true)
    const onlyPlanets = await api.get<RulingsIndex>('/api/v1/rulings?kind=planet')
    expect(onlyPlanets.body.items.every((i) => i.kind === 'planet')).toBe(true)
    const all = await api.get<RulingsIndex>('/api/v1/rulings')
    expect(onlyCards.body.items.length + onlyPlanets.body.items.length).toBe(all.body.items.length)
    expect((await api.get('/api/v1/rulings?kind=pack')).status).toBe(400)
  })
})
