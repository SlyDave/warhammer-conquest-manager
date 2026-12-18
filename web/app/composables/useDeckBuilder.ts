/**
 * The deck builder's state: one draft deck, held in `useState` and mirrored to localStorage so
 * a refresh (or signing in half-way through) never loses work. Validation runs instantly in the
 * browser with the shared rules engine; the server re-checks on save.
 */
import type { CardDetail } from '#shared/api/cards'
import type { CreateDeckBody, Deck, DeckDraft, UpdateDeckBody } from '#shared/api/decks'
import type { DeckTag, DeckVisibility, Faction } from '#shared/domain'
import {
  DEFAULT_FORMAT,
  allowedAllies,
  canInclude,
  createCardLookup,
  isFormatSlug,
  requiresSynapse,
  validateDeck,
  type DeckValidation,
  type FormatSlug,
  type Inclusion,
} from '#shared/rules'
import {
  DECK_SECTION_TYPES,
  fallbackFormat,
  toRulesCard,
  toRulesFormat,
  type ApiFormat,
  type BuilderCard,
  type DeckSectionType,
} from '~/utils/deck-rules'

export const BUILDER_STORAGE_KEY = 'conquest-builder:v1'
export const DECK_NAME_LIMIT = 27

export interface BuilderDraft {
  /** The saved deck's key, or null for a deck not saved yet. */
  key: string | null
  name: string
  description: string
  format: FormatSlug
  warlord: string
  allyFaction: Faction | null
  pledge: string | null
  synapse: string | null
  cards: { slug: string; quantity: number }[]
  tags: DeckTag[]
  visibility: DeckVisibility
  /** Changed since it was last saved or loaded. */
  dirty: boolean
  /** The saved deck's `updatedAt` when it was loaded. */
  baseUpdatedAt: string | null
}

interface BuilderStore {
  draft: BuilderDraft | null
  /** Every card the draft mentions, by slug (warlords carry their squad). */
  cards: Record<string, BuilderCard>
}

interface StoredBuilder extends BuilderStore {
  version: 1
}

/** The side effects of switching a draft to another warlord. */
export interface WarlordChange {
  from: string | null
  to: string
  /** The ally the new warlord may not take, which is dropped. */
  dropsAlly: Faction | null
  /** The new warlord takes no synapse unit, so the chosen one is dropped. */
  dropsSynapse: boolean
  /** Main-deck cards that belong to the new warlord's squad (they come with it instead). */
  removesCards: string[]
  /** The deck is still named after the old warlord, so it takes the new one's name. */
  renames: boolean
}

export interface AddResult {
  ok: boolean
  reason?: string
}

function emptyDraft(): BuilderDraft {
  return {
    key: null,
    name: '',
    description: '',
    format: DEFAULT_FORMAT,
    warlord: '',
    allyFaction: null,
    pledge: null,
    synapse: null,
    cards: [],
    tags: [],
    visibility: 'private',
    dirty: false,
    baseUpdatedAt: null,
  }
}

/** A builder card from a card page response (keeps the warlord's squad). */
export function builderCardFromDetail(detail: CardDetail): {
  card: BuilderCard
  squad: BuilderCard[]
} {
  const squad = detail.warlord?.signatureSquad ?? []
  const { warlord: _w, ...rest } = detail
  const card: BuilderCard = {
    ...pickSummary(rest),
    ...(detail.type === 'warlord'
      ? { squad: squad.map((m) => ({ slug: m.card.slug, quantity: m.quantity })) }
      : {}),
  }
  return { card, squad: squad.map((m) => pickSummary(m.card)) }
}

/** Keeps only the summary fields so the stored draft stays small. */
function pickSummary(card: BuilderCard): BuilderCard {
  return {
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
    traits: card.traits,
    keywords: card.keywords,
    pack: card.pack,
    cycle: card.cycle,
    images: card.images,
    banned: card.banned,
    deckLimit: card.deckLimit,
    ...(card.squad ? { squad: card.squad } : {}),
  }
}

function readStorage(): BuilderStore | null {
  if (!import.meta.client) return null
  try {
    const raw = localStorage.getItem(BUILDER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredBuilder>
    if (parsed.version !== 1 || typeof parsed.cards !== 'object' || !parsed.cards) return null
    const draft = parsed.draft ? { ...emptyDraft(), ...parsed.draft } : null
    if (draft && !isFormatSlug(draft.format)) draft.format = DEFAULT_FORMAT
    return { draft, cards: parsed.cards }
  } catch {
    return null
  }
}

function writeStorage(store: BuilderStore): void {
  if (!import.meta.client) return
  try {
    if (!store.draft) {
      localStorage.removeItem(BUILDER_STORAGE_KEY)
      return
    }
    // Keep only the cards the draft still uses.
    const used = new Set<string>([
      store.draft.warlord,
      ...store.draft.cards.map((c) => c.slug),
      ...(store.draft.pledge ? [store.draft.pledge] : []),
      ...(store.draft.synapse ? [store.draft.synapse] : []),
    ])
    const warlord = store.cards[store.draft.warlord]
    for (const m of warlord?.squad ?? []) used.add(m.slug)
    const cards = Object.fromEntries(Object.entries(store.cards).filter(([slug]) => used.has(slug)))
    const stored: StoredBuilder = { version: 1, draft: store.draft, cards }
    localStorage.setItem(BUILDER_STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Storage full or disabled: the draft still lives in memory.
  }
}

export function useDeckBuilder() {
  const store = useState<BuilderStore>('deck-builder', () => ({ draft: null, cards: {} }))
  const hydrated = useState<boolean>('deck-builder-hydrated', () => false)
  const formats = useState<Partial<Record<FormatSlug, ApiFormat>>>(
    'deck-builder-formats',
    () => ({}),
  )

  /** Reads the saved draft from localStorage (client only, once). */
  function hydrate(): void {
    if (!import.meta.client || hydrated.value) return
    hydrated.value = true
    const saved = readStorage()
    if (saved && !store.value.draft) {
      store.value.draft = saved.draft
      store.value.cards = { ...saved.cards, ...store.value.cards }
    }
  }

  /** Writes the draft to localStorage now. */
  function persist(): void {
    writeStorage(store.value)
  }

  function touch(): void {
    if (store.value.draft) store.value.draft.dirty = true
    persist()
  }

  const draft = computed(() => store.value.draft)
  const warlord = computed<BuilderCard | null>(() =>
    draft.value?.warlord ? (store.value.cards[draft.value.warlord] ?? null) : null,
  )
  const allies = computed<Faction[]>(() => (warlord.value ? allowedAllies(warlord.value) : []))
  const needsSynapse = computed(() => (warlord.value ? requiresSynapse(warlord.value) : false))

  function remember(cards: readonly BuilderCard[]): void {
    const next = { ...store.value.cards }
    for (const card of cards) {
      const existing = next[card.slug]
      next[card.slug] = pickSummary({
        ...card,
        ...(existing?.squad && !card.squad ? { squad: existing.squad } : {}),
      })
    }
    store.value.cards = next
  }

  function cardFor(slug: string): BuilderCard | undefined {
    return store.value.cards[slug]
  }

  // --- formats ------------------------------------------------------------------------------

  function setFormatData(format: ApiFormat): void {
    if (isFormatSlug(format.slug)) formats.value = { ...formats.value, [format.slug]: format }
  }

  async function loadFormat(slug: FormatSlug): Promise<void> {
    if (formats.value[slug]?.banned) return
    try {
      setFormatData(await $fetch<ApiFormat>(`/api/v1/formats/${slug}`))
    } catch {
      // Validation falls back to the core rules until the format loads.
    }
  }

  const rulesFormat = computed(() => {
    const slug = draft.value?.format ?? DEFAULT_FORMAT
    const data = formats.value[slug]
    return data ? toRulesFormat(data) : fallbackFormat(slug)
  })

  // --- starting and loading -----------------------------------------------------------------

  /** Starts a new draft with this warlord (replacing any draft held). */
  function start(card: BuilderCard, squad: readonly BuilderCard[] = [], format?: FormatSlug) {
    remember([card, ...squad])
    store.value.draft = {
      ...emptyDraft(),
      name: card.name.slice(0, DECK_NAME_LIMIT),
      warlord: card.slug,
      format: format ?? DEFAULT_FORMAT,
    }
    persist()
  }

  /**
   * What changing to this warlord would do to the draft, for the confirmation dialog. The
   * signature squad always follows the warlord.
   */
  function previewWarlordChange(card: BuilderCard): WarlordChange {
    const d = store.value.draft
    const newSquad = new Set((card.squad ?? []).map((m) => m.slug))
    const old = warlord.value
    return {
      from: old?.name ?? null,
      to: card.name,
      dropsAlly:
        d?.allyFaction && !allowedAllies(card).includes(d.allyFaction) ? d.allyFaction : null,
      dropsSynapse: !!d?.synapse && !requiresSynapse(card),
      removesCards: (d?.cards ?? [])
        .filter((c) => newSquad.has(c.slug))
        .map((c) => store.value.cards[c.slug]?.name ?? c.slug),
      renames: !!d && !!old && d.name === old.name.slice(0, DECK_NAME_LIMIT),
    }
  }

  /**
   * Changes the warlord in place (the deck keeps its key, so saving updates it). The signature
   * squad follows the new warlord; an ally or synapse it may not have is dropped, as are main-deck
   * copies of its own squad cards; a deck still named after the old warlord takes the new name.
   */
  function setWarlord(card: BuilderCard, squad: readonly BuilderCard[] = []): void {
    if (!store.value.draft) return start(card, squad)
    const change = previewWarlordChange(card)
    remember([card, ...squad])
    const d = store.value.draft
    const newSquad = new Set((card.squad ?? []).map((m) => m.slug))
    d.warlord = card.slug
    if (change.dropsAlly) d.allyFaction = null
    if (change.dropsSynapse) d.synapse = null
    d.cards = d.cards.filter((c) => !newSquad.has(c.slug))
    if (change.renames) d.name = card.name.slice(0, DECK_NAME_LIMIT)
    touch()
  }

  function loadDeck(deck: Deck): void {
    const squad = deck.signatureSquad.map((e) => ({ slug: e.card.slug, quantity: e.quantity }))
    remember([
      { ...deck.warlord, squad },
      ...deck.signatureSquad.map((e) => e.card),
      ...deck.cards.map((e) => e.card),
      ...(deck.pledge ? [deck.pledge] : []),
      ...(deck.synapse ? [deck.synapse] : []),
    ])
    store.value.draft = {
      key: deck.key,
      name: deck.name,
      description: deck.description ?? '',
      format: deck.format.slug,
      warlord: deck.warlord.slug,
      allyFaction: deck.allyFaction,
      pledge: deck.pledge?.slug ?? null,
      synapse: deck.synapse?.slug ?? null,
      cards: deck.cards.map((e) => ({ slug: e.card.slug, quantity: e.quantity })),
      tags: [...deck.tags],
      visibility: deck.visibility,
      dirty: false,
      baseUpdatedAt: deck.updatedAt,
    }
    persist()
  }

  /** Loads a parsed import; the cards must already be remembered. */
  function loadImported(imported: DeckDraft): void {
    store.value.draft = {
      ...emptyDraft(),
      name: imported.name.slice(0, DECK_NAME_LIMIT),
      format: imported.format,
      warlord: imported.warlord,
      allyFaction: imported.allyFaction,
      pledge: imported.pledge,
      synapse: imported.synapse,
      cards: imported.cards.filter((c) => c.quantity > 0).map((c) => ({ ...c })),
      dirty: true,
    }
    persist()
  }

  /** Fetches summaries for any slugs the builder does not know yet (warlords with squads). */
  async function ensureCards(slugs: readonly string[]): Promise<string[]> {
    const missing = [...new Set(slugs)].filter((s) => s && !store.value.cards[s])
    const failed: string[] = []
    const results = await Promise.all(
      missing.map((slug) =>
        $fetch<CardDetail>(`/api/v1/cards/${encodeURIComponent(slug)}`).catch(() => {
          failed.push(slug)
          return null
        }),
      ),
    )
    const found: BuilderCard[] = []
    for (const detail of results) {
      if (!detail) continue
      const { card, squad } = builderCardFromDetail(detail)
      found.push(card, ...squad)
    }
    remember(found)
    return failed
  }

  function discard(): void {
    store.value.draft = null
    persist()
  }

  // --- editing ------------------------------------------------------------------------------

  function update(patch: Partial<Omit<BuilderDraft, 'cards' | 'dirty'>>): void {
    if (!store.value.draft) return
    Object.assign(store.value.draft, patch)
    touch()
  }

  function setAlly(faction: Faction | null): void {
    if (!store.value.draft) return
    store.value.draft.allyFaction = faction && allies.value.includes(faction) ? faction : null
    touch()
  }

  function quantity(slug: string): number {
    const d = store.value.draft
    if (!d) return 0
    if (d.pledge === slug || d.synapse === slug) return 1
    return d.cards.find((c) => c.slug === slug)?.quantity ?? 0
  }

  /** The rules engine's verdict on adding this card to the current deck. */
  function inclusion(card: BuilderCard): Inclusion {
    const d = store.value.draft
    const w = warlord.value
    if (!d || !w)
      return { ok: false, reason: 'Choose a warlord first.', maxCopies: 0, warnings: [] }
    const pledge = d.pledge ? store.value.cards[d.pledge] : undefined
    return canInclude(toRulesCard(card), {
      warlord: toRulesCard(w),
      allyFaction: d.allyFaction,
      format: rulesFormat.value,
      pledge: pledge && pledge.slug !== card.slug ? toRulesCard(pledge) : null,
    })
  }

  function maxCopies(card: BuilderCard): number {
    return inclusion(card).maxCopies
  }

  /** Adds one copy (or fills the pledge or synapse slot). Refuses what the rules forbid. */
  function add(card: BuilderCard): AddResult {
    const d = store.value.draft
    if (!d) return { ok: false, reason: 'Choose a warlord first.' }
    const verdict = inclusion(card)
    if (!verdict.ok) return { ok: false, reason: verdict.reason }
    remember([card])
    if (card.isPledge) {
      d.pledge = card.slug
      touch()
      return { ok: true }
    }
    if (card.type === 'synapse') {
      if (!needsSynapse.value)
        return { ok: false, reason: 'Only Tyranids decks take a synapse unit.' }
      d.synapse = card.slug
      touch()
      return { ok: true }
    }
    const line = d.cards.find((c) => c.slug === card.slug)
    const current = line?.quantity ?? 0
    if (current >= verdict.maxCopies) {
      return {
        ok: false,
        reason: `A deck may include at most ${verdict.maxCopies} ${verdict.maxCopies === 1 ? 'copy' : 'copies'} of ${card.name}.`,
      }
    }
    if (line) line.quantity++
    else d.cards.push({ slug: card.slug, quantity: 1 })
    touch()
    return { ok: true }
  }

  /** Removes one copy (or empties the pledge or synapse slot). */
  function remove(slug: string): void {
    const d = store.value.draft
    if (!d) return
    if (d.pledge === slug) d.pledge = null
    else if (d.synapse === slug) d.synapse = null
    else {
      const index = d.cards.findIndex((c) => c.slug === slug)
      if (index === -1) return
      const line = d.cards[index]!
      if (line.quantity > 1) line.quantity--
      else d.cards.splice(index, 1)
    }
    touch()
  }

  function setQuantity(slug: string, quantity: number): void {
    const d = store.value.draft
    if (!d) return
    const n = Math.max(0, Math.floor(quantity))
    const index = d.cards.findIndex((c) => c.slug === slug)
    if (n === 0) {
      if (index !== -1) d.cards.splice(index, 1)
    } else if (index === -1) d.cards.push({ slug, quantity: n })
    else d.cards[index]!.quantity = n
    touch()
  }

  // --- derived views ------------------------------------------------------------------------

  const squad = computed(() =>
    (warlord.value?.squad ?? []).map((m) => ({
      quantity: m.quantity,
      card: cardFor(m.slug) ?? null,
      slug: m.slug,
    })),
  )

  const sections = computed(() => {
    const out = Object.fromEntries(
      DECK_SECTION_TYPES.map((t) => [t, [] as { quantity: number; card: BuilderCard }[]]),
    ) as Record<DeckSectionType, { quantity: number; card: BuilderCard }[]>
    for (const line of draft.value?.cards ?? []) {
      const card = cardFor(line.slug)
      if (!card) continue
      const type = (DECK_SECTION_TYPES as readonly string[]).includes(card.type)
        ? (card.type as DeckSectionType)
        : 'support'
      out[type].push({ quantity: line.quantity, card })
    }
    for (const list of Object.values(out)) {
      list.sort(
        (a, b) =>
          (a.card.cost ?? 99) - (b.card.cost ?? 99) || a.card.name.localeCompare(b.card.name),
      )
    }
    return out
  })

  /** Whether every card the draft mentions is known (validation is meaningful). */
  const ready = computed(() => {
    const d = draft.value
    if (!d) return false
    const slugs = [d.warlord, ...d.cards.map((c) => c.slug), d.pledge, d.synapse].filter(
      (s): s is string => !!s,
    )
    return slugs.every((s) => !!store.value.cards[s])
  })

  const validation = computed<DeckValidation | null>(() => {
    const d = draft.value
    if (!d) return null
    const lookup = createCardLookup(Object.values(store.value.cards).map(toRulesCard))
    return validateDeck(
      {
        name: d.name,
        warlord: d.warlord,
        allyFaction: d.allyFaction,
        pledge: d.pledge,
        synapse: d.synapse,
        format: d.format,
        cards: d.cards,
      },
      lookup,
      rulesFormat.value,
    )
  })

  /** Slugs the engine complains about, for highlighting deck rows. */
  const problemCards = computed(() => {
    const map = new Map<string, string>()
    for (const issue of validation.value?.errors ?? []) {
      if (issue.card && !map.has(issue.card)) map.set(issue.card, issue.message)
    }
    return map
  })

  function draftBody(): DeckDraft {
    const d = draft.value ?? emptyDraft()
    return {
      name: d.name,
      warlord: d.warlord,
      allyFaction: d.allyFaction,
      pledge: d.pledge,
      synapse: d.synapse,
      format: d.format,
      cards: d.cards.map((c) => ({ ...c })),
    }
  }

  function createBody(): CreateDeckBody {
    const d = draft.value ?? emptyDraft()
    return {
      ...draftBody(),
      name: d.name.trim(),
      description: d.description.trim() ? d.description : null,
      tags: [...d.tags],
    }
  }

  function updateBody(): UpdateDeckBody {
    const { tags, ...rest } = createBody()
    return { ...rest, tags }
  }

  /** Marks the draft as saved, from the server's copy. */
  function markSaved(deck: Deck): void {
    loadDeck(deck)
  }

  return {
    store,
    draft,
    warlord,
    allies,
    needsSynapse,
    formats,
    rulesFormat,
    squad,
    sections,
    ready,
    validation,
    problemCards,
    hydrate,
    persist,
    remember,
    cardFor,
    setFormatData,
    loadFormat,
    start,
    previewWarlordChange,
    setWarlord,
    loadDeck,
    loadImported,
    ensureCards,
    discard,
    update,
    setAlly,
    quantity,
    inclusion,
    maxCopies,
    add,
    remove,
    setQuantity,
    draftBody,
    createBody,
    updateBody,
    markSaved,
  }
}
