import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CARD_TYPES, FACTIONS, LOYALTIES, PACK_KINDS } from '../schema'

const uuid = z.uuid({ version: 'v7' })
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const nullableInt = z.number().int().nullable()

export const seedCycle = z.object({
  slug,
  name: z.string(),
  releaseOrder: z.number().int(),
  /** Publisher of a non-FFG cycle (e.g. `Apoka`); null for Fantasy Flight Games cycles. */
  source: z.string().min(1).nullable(),
})
export const seedPack = z.object({
  slug,
  name: z.string(),
  cycle: slug,
  releaseOrder: z.number().int(),
  kind: z.enum(PACK_KINDS),
})

export const seedCard = z.object({
  id: uuid,
  slug,
  name: z.string().min(1),
  faction: z.enum(FACTIONS),
  loyalty: z.enum(LOYALTIES),
  type: z.enum(CARD_TYPES),
  isPledge: z.boolean(),
  cost: nullableInt,
  /** Printed cost is X (Tzeentch's Firestorm); `cost` stays null. */
  costIsX: z.boolean().optional(),
  command: nullableInt,
  attack: nullableInt,
  health: nullableInt,
  shields: nullableInt,
  unique: z.boolean(),
  text: z.string().nullable(),
  traits: z.array(z.string()),
  keywords: z.array(z.object({ keyword: z.string(), value: nullableInt })),
  pack: slug,
  quantityInPack: nullableInt,
  deckLimit: z.number().int().min(0),
  legacyCode: z.string().nullable().optional(),
  imageFile: z.string().nullable(),
  warlord: z
    .object({
      bloodiedAttack: nullableInt,
      bloodiedHealth: nullableInt,
      bloodiedText: z.string().nullable(),
      startingCards: z.number().int(),
      startingResources: z.number().int(),
      signatureSquad: z.array(z.object({ slug, quantity: z.number().int().positive() })),
      bloodiedImageFile: z.string().nullable(),
    })
    .optional(),
  attachment: z.record(z.string(), z.unknown()).optional(),
})

export const seedPlanet = z.object({
  id: uuid,
  slug,
  name: z.string(),
  sector: z.string().nullable(),
  icons: z.object({ material: z.boolean(), technology: z.boolean(), strongpoint: z.boolean() }),
  resources: z.number().int(),
  cards: z.number().int(),
  text: z.string().nullable(),
  commitText: z.string().nullable(),
  cycle: slug,
  pack: slug.nullable(),
  legacyCode: z.string().nullable().optional(),
  imageFile: z.string().nullable(),
})

export const seedErrata = z.object({
  card: slug,
  source: z.string(),
  publishedIn: slug.nullable().optional(),
  changes: z.record(z.string(), z.unknown()),
  imageFile: z.string().nullable(),
})

export const seedTtsEntry = z.object({
  front: z.string(),
  back: z.string(),
  cardId: z.number().int(),
  deckId: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  hidden: z.boolean(),
  unique: z.boolean(),
  desc: z.union([z.string(), z.record(z.string(), z.unknown())]),
})

export type SeedCard = z.infer<typeof seedCard>
export type SeedPlanet = z.infer<typeof seedPlanet>

export interface RulesEntry {
  card: string
  position: number
  headers: Record<string, string>
  body: string
}

export interface SeedData {
  cycles: z.infer<typeof seedCycle>[]
  packs: z.infer<typeof seedPack>[]
  cards: SeedCard[]
  planets: SeedPlanet[]
  errata: z.infer<typeof seedErrata>[]
  faqs: RulesEntry[]
  clarifications: RulesEntry[]
  banlist: BanList
}

export interface BanEntry {
  slug: string
  /** The `##` section the card is listed under: the card that bans it, e.g. First Dawn. */
  category: string | null
  /** The section's explanation, shared by every card in it. */
  explanation: string | null
  /** Anything written after the slug on the card's own line. */
  reason: string | null
}

export interface BanList {
  format: string
  updated: string | null
  slugs: string[]
  entries: BanEntry[]
}

async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await Bun.file(path).json()
  return schema.parse(raw)
}

/** Parses `key: value` header lines, a `---` line, then the Markdown body. */
export function parseRulesFile(source: string): { headers: Record<string, string>; body: string } {
  const normalised = source.replace(/\r\n/g, '\n')
  const divider = normalised.search(/^---\s*$/m)
  if (divider === -1) return { headers: {}, body: normalised.trim() }
  const headers: Record<string, string> = {}
  for (const line of normalised.slice(0, divider).split('\n')) {
    const match = /^([a-z_]+):\s?(.*)$/i.exec(line.trim())
    if (match?.[1]) headers[match[1].toLowerCase()] = (match[2] ?? '').trim()
  }
  const body = normalised.slice(divider).replace(/^---\s*\n?/, '')
  return { headers, body: body.trim() }
}

async function readRules(dir: string): Promise<RulesEntry[]> {
  const entries: RulesEntry[] = []
  for (const card of (await readdir(dir)).sort()) {
    for (const file of (await readdir(join(dir, card))).sort()) {
      const match = /^(\d+)\.md$/.exec(file)
      if (!match?.[1]) continue
      const { headers, body } = parseRulesFile(await Bun.file(join(dir, card, file)).text())
      entries.push({ card, position: Number(match[1]), headers, body })
    }
  }
  return entries
}

/**
 * Reads the ban list Markdown: front matter, then `## <banning card>` sections, each with an
 * explanation paragraph and one bullet per card with its slug in backticks, optionally followed
 * by ` — <reason>`. Bullets before the first `##` heading belong to no section.
 */
export function parseBanList(source: string): BanList {
  const text = source.replace(/\r\n/g, '\n')
  const front = /^---\n([\s\S]*?)\n---/.exec(text)
  const meta: Record<string, string> = {}
  for (const line of front?.[1]?.split('\n') ?? []) {
    const m = /^([a-z_]+):\s*(.*)$/i.exec(line)
    if (m?.[1]) meta[m[1].toLowerCase()] = (m[2] ?? '').trim()
  }
  const body = front ? text.slice(front[0].length) : text
  const entries: BanEntry[] = []
  let category: string | null = null
  let paragraph: string[] = []
  let explanation: string | null = null
  for (const line of body.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading?.[1]) {
      category = heading[1]
      explanation = null
      paragraph = []
      continue
    }
    const bullet = /^\s*[-*]\s+.*?`([a-z0-9-]+)`\s*(?:[—–-]+\s*(.+?))?\s*$/.exec(line)
    if (bullet?.[1]) {
      if (category && explanation === null) explanation = paragraph.join(' ').trim() || null
      entries.push({
        slug: bullet[1],
        category,
        explanation: category ? explanation : null,
        reason: bullet[2] ?? null,
      })
      continue
    }
    if (category && explanation === null && line.trim() && !line.startsWith('#')) {
      paragraph.push(line.trim())
    }
  }
  return {
    format: meta.format ?? 'apoka',
    updated: meta.updated ?? null,
    slugs: entries.map((e) => e.slug),
    entries,
  }
}

export async function readSeedData(dataDir: string): Promise<SeedData> {
  const seed = (name: string) => join(dataDir, 'seed', name)
  return {
    cycles: await readJson(seed('cycles.json'), z.array(seedCycle)),
    packs: await readJson(seed('packs.json'), z.array(seedPack)),
    cards: await readJson(seed('cards.json'), z.array(seedCard)),
    planets: await readJson(seed('planets.json'), z.array(seedPlanet)),
    errata: await readJson(seed('errata.json'), z.array(seedErrata)),
    faqs: await readRules(join(dataDir, 'rules', 'faq')),
    clarifications: await readRules(join(dataDir, 'rules', 'clarifications')),
    banlist: parseBanList(await Bun.file(join(dataDir, 'banlist.md')).text()),
  }
}

export async function readTtsLookup(dataDir: string) {
  return readJson(
    join(dataDir, 'seed', 'tts.json'),
    z.record(z.string(), z.union([seedTtsEntry, z.record(z.string(), z.unknown())])),
  )
}
