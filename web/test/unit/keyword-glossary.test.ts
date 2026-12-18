import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  KEYWORD_GLOSSARY,
  TRAIT_NOTES,
  keywordEntry,
  keywordHelp,
  traitHelp,
} from '../../app/utils/keyword-glossary'
import { costLabel, keywordLabel } from '../../app/utils/card-meta'
import { parseRulesText } from '../../app/utils/rules-text'

interface SeedCard {
  name: string
  pack: string
  text: string | null
  traits: string[]
  keywords: { keyword: string; value: number | null }[]
}
const seed = (file: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, '../../data/seed', file), 'utf8'))
const cards: SeedCard[] = seed('cards.json')
const packCycle = new Map<string, string>(
  seed('packs.json').map((p: { slug: string; cycle: string }) => [p.slug, p.cycle]),
)
const cycleSource = new Map<string, string | null>(
  seed('cycles.json').map((c: { slug: string; source: string | null }) => [c.slug, c.source]),
)
const isApoka = (card: SeedCard) =>
  cycleSource.get(packCycle.get(card.pack) ?? card.pack) === 'Apoka'

const byKeyword = new Map<string, SeedCard[]>()
for (const card of cards) {
  for (const k of card.keywords)
    byKeyword.set(k.keyword, [...(byKeyword.get(k.keyword) ?? []), card])
}

describe('keyword glossary', () => {
  it('explains every keyword in the card data, and nothing else', () => {
    const inData = [...byKeyword.keys()].sort()
    const missing = inData.filter((k) => !keywordEntry(k))
    expect(missing, 'keywords with no glossary entry').toEqual([])
    expect(Object.keys(KEYWORD_GLOSSARY).sort()).toEqual(inData)
  })

  it('marks Apoka-only keywords as Apoka, and the rest as FFG', () => {
    for (const [keyword, list] of byKeyword) {
      const origin = list.every(isApoka) ? 'apoka' : 'ffg'
      expect(KEYWORD_GLOSSARY[keyword]!.origin, keyword).toBe(origin)
    }
  })

  it('marks a keyword as taking a value exactly when the data gives it one', () => {
    for (const [keyword, list] of byKeyword) {
      const valued = list.some((c) =>
        c.keywords.some((k) => k.keyword === keyword && k.value !== null),
      )
      expect(KEYWORD_GLOSSARY[keyword]!.valued ?? false, keyword).toBe(valued)
      expect(KEYWORD_GLOSSARY[keyword]!.text.includes('{X}'), keyword).toBe(valued)
    }
  })

  it('puts the card’s value into the explanation, or X when there is none', () => {
    expect(keywordHelp('sweep', 2)).toMatch(/^Sweep \(2\): .*\(2\).*\(Apoka keyword\.\)$/)
    expect(keywordHelp('area-effect', 3)).toContain('deal 3 damage to each enemy unit')
    expect(keywordHelp('area-effect', 3)).toMatch(/^Area Effect \(3\): /)
    expect(keywordHelp('deep-strike')).toMatch(/^Deep Strike \(X\): .*Deep Strike value \(X\)/)
    expect(keywordHelp('deep-strike', 0)).toContain('Deep Strike value (0)')
    expect(keywordHelp('armorbane', 4)).toMatch(/^Armorbane: /)
    expect(keywordHelp('goes-fasta')).toMatch(/^Goes Fasta!: /)
    expect(keywordHelp('armorbane')).not.toContain('Apoka')
    expect(keywordHelp('not-a-keyword')).toBeNull()
  })

  it('finds printed keywords in rules text, with their values', () => {
    const [line] = parseRulesText('Deep Strike (2). No Wargear attachments. HIVE MIND - Brutal.', {
      keywords: true,
    })
    const keywords = line!.filter((s) => s.kind === 'keyword')
    expect(keywords).toEqual([
      { kind: 'keyword', text: 'Deep Strike (2)', keyword: 'deep-strike', value: 2 },
      {
        kind: 'keyword',
        text: 'No Wargear attachments',
        keyword: 'no-wargear-attachments',
        value: null,
      },
      { kind: 'keyword', text: 'HIVE MIND', keyword: 'hive-mind', value: null },
      { kind: 'keyword', text: 'Brutal', keyword: 'brutal', value: null },
    ])
    // Lower-case game terms, and valued keywords used without a value, are not keywords.
    expect(
      parseRulesText('After you Deep Strike this unit, ready it.', { keywords: true })[0],
    ).toEqual([{ kind: 'text', text: 'After you Deep Strike this unit, ready it.' }])
    // Keywords are off by default.
    const plain = parseRulesText('It attacks in the ranged skirmish with a mobile unit.', {
      keywords: true,
    })[0]!
    expect(plain.some((s) => s.kind === 'keyword')).toBe(false)
    expect(parseRulesText('Armorbane.')[0]).toEqual([{ kind: 'text', text: 'Armorbane.' }])
  })

  it('finds the keyword in the text of every card whose text prints it', () => {
    for (const card of cards) {
      if (!card.text) continue
      const found = new Set(
        parseRulesText(card.text, { keywords: true })
          .flat()
          .flatMap((s) => (s.kind === 'keyword' ? [s.keyword] : [])),
      )
      for (const k of card.keywords) {
        // Printed with a capital (as a keyword, not a lower-case game term).
        const name = keywordLabel(k.keyword).replace('!', '')
        // (Some data runs words together, e.g. "AttachmentsThis": those are skipped.)
        const valued = k.value !== null ? '\\s?\\(\\d+\\)' : ''
        const printed = card.text.match(new RegExp(`(?<![\\w-])${name}${valued}(?![a-z])`, 'i'))
        if (printed && /^[A-Z]/.test(printed[0])) {
          expect(found.has(k.keyword), `${card.name}: ${k.keyword}`).toBe(true)
        }
      }
    }
  })
})

describe('trait tooltips', () => {
  it('says traits have no rules, with counts from the data', () => {
    const vehicles = cards.filter((c) => c.traits.includes('Vehicle')).length
    const mentions = cards.filter((c) => /\bVehicle\b/.test(c.text ?? '')).length
    const text = traitHelp('Vehicle', { total: vehicles, mentions })
    expect(text).toMatch(/^Vehicle: a trait\. Traits have no effect on their own/)
    expect(text).toContain(`${vehicles} cards have it, and ${mentions} name it in their text.`)
    expect(text).toContain('Gorzod')
    expect(traitHelp('Squig', { total: 1, mentions: 0 })).toContain('1 card has it.')
    expect(traitHelp('Squig')).toBe(
      'Squig: a trait. Traits have no effect on their own, but other cards refer to them.',
    )
  })

  it('only notes traits that exist and that cards or rules really refer to', () => {
    const traits = new Set(cards.flatMap((c) => c.traits))
    for (const [trait, note] of Object.entries(TRAIT_NOTES)) {
      expect(traits.has(trait), trait).toBe(true)
      if (trait === 'Pledge') continue // names a card type, not a reference
      const referring = cards.filter((c) => new RegExp(`\\b${trait}\\b`).test(c.text ?? ''))
      expect(referring.length, trait).toBeGreaterThan(0)
      // A card named in the note really refers to the trait.
      for (const card of cards) {
        if (note.includes(card.name) && card.name.length > 4 && !traits.has(card.name)) {
          expect(
            referring.map((c) => c.name),
            `${trait}: ${card.name}`,
          ).toContain(card.name)
        }
      }
    }
  })
})

describe('costLabel', () => {
  it('shows X for a variable cost, otherwise the number', () => {
    expect(costLabel({ cost: null, costIsX: true })).toBe('X')
    expect(costLabel({ cost: 2, costIsX: false })).toBe(2)
    expect(costLabel({ cost: null })).toBeNull()
  })
})
