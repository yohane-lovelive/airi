import type { MemoryEntry } from '../types/memory'

/** The memory index of a request lists at most this many entries. The model searches the rest. */
export const MEMORY_INDEX_LIMIT = 50
/** The index while the memory sync runs. Recall by meaning brings the older entries that fit with the owner message. */
export const MEMORY_INDEX_LIMIT_WITH_RECALL = 20
/** A memory search returns at most this many entries. */
export const MEMORY_SEARCH_LIMIT = 5

/**
 * The start of the description of a memory that holds the owner's player name in one game. The game follows it, and
 * the body of the entry is the name. The memory prompt asks the character to save such a fact in this form.
 */
export const GAME_ACCOUNT_PREFIX = 'Game account:'
/** A notice lists at most this many game accounts, the newest ones. */
export const GAME_ACCOUNT_LIMIT = 8
/** Whether an entry holds the owner's player name in a game. */
export function isGameAccount(entry: Pick<MemoryEntry, 'description'>) {
  return entry.description.trim().toLowerCase().startsWith(GAME_ACCOUNT_PREFIX.toLowerCase())
}

/** The game and the name of one account are each cut to this length in a notice. */
const GAME_ACCOUNT_TEXT_LENGTH = 60

function newestFirst(left: MemoryEntry, right: MemoryEntry) {
  return right.updatedAt - left.updatedAt
}

/**
 * The entries that the index of a card lists: its own entries, then general ones, each group newest first.
 * The list stops at `limit`, {@link MEMORY_INDEX_LIMIT} by default. `hidden` counts the entries that it leaves out.
 */
export function memoryIndexEntries(entries: readonly MemoryEntry[], personaId: string, limit = MEMORY_INDEX_LIMIT) {
  const own = entries.filter(entry => entry.persona === personaId).sort(newestFirst)
  const general = entries.filter(entry => !entry.persona).sort(newestFirst)
  const listedOwn = own.slice(0, limit)
  const listedGeneral = general.slice(0, limit - listedOwn.length)
  return { own: listedOwn, general: listedGeneral, hidden: own.length + general.length - listedOwn.length - listedGeneral.length }
}

/**
 * The owner's player names in games, from the memories that a card can see: its own and the general ones, newest
 * first. A turn about the screen gives them to the model, so it can find the character of the owner beside that name.
 *
 * The index of a request lists only the newest memories, and a turn about the screen recalls nothing. So this list
 * reads every entry, and an old account still reaches the turn.
 *
 * @example
 * gameAccounts([{ id: '1', description: 'Game account: League of Legends', body: 'moonrabbit', updatedAt: 1 }], 'airi')
 * // => ['League of Legends: moonrabbit']
 */
export function gameAccounts(entries: readonly MemoryEntry[], personaId: string): string[] {
  const cut = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, GAME_ACCOUNT_TEXT_LENGTH)
  return entries
    .filter(entry => (!entry.persona || entry.persona === personaId) && isGameAccount(entry))
    .sort(newestFirst)
    .map(entry => ({ game: cut(entry.description.trim().slice(GAME_ACCOUNT_PREFIX.length)), name: cut(entry.body) }))
    .filter(account => account.game && account.name)
    .slice(0, GAME_ACCOUNT_LIMIT)
    .map(account => `${account.game}: ${account.name}`)
}

/**
 * How much each kind of shared text says about a memory. Japanese grammar is in hiragana, so a shared "です" or "から"
 * says little. A kanji alone can carry a word, for example "妹" or "喉".
 *
 * The values come from 40 made-up memories and 40 things that an owner says about them. The right memory came first for
 * 29 of 40, against 23 without weights, and a search brought 0.7 wrong memories, against 3.
 */
const TERM_WEIGHTS = { hiragana: 0.2, mixed: 0.4, kanji: 0.45, other: 1 } as const
/** An entry with less than this share of the weight of the query is no result. */
const MIN_SEARCH_SCORE = 0.06
/** An entry far behind the best one is no result, so a search does not fill its limit with noise. */
const MIN_SHARE_OF_BEST = 0.4

const SIGN = /[\p{P}\p{S}]/u
const HIRAGANA = /\p{Script=Hiragana}/u
const KANJI = /\p{Script=Han}/u

/** The weighted terms of a text: its pairs of neighbor characters without signs, and its single kanji. */
function searchTerms(text: string): Map<string, number> {
  const compact = text.toLowerCase().replace(/\s+/g, '')
  const terms = new Map<string, number>()
  for (let index = 0; index < compact.length - 1; index++) {
    const pair = compact.slice(index, index + 2)
    if (SIGN.test(pair))
      continue
    const kana = [...pair].filter(character => HIRAGANA.test(character)).length
    terms.set(pair, kana === 0 ? TERM_WEIGHTS.other : kana === 1 ? TERM_WEIGHTS.mixed : TERM_WEIGHTS.hiragana)
  }
  for (const character of compact) {
    if (KANJI.test(character))
      terms.set(character, TERM_WEIGHTS.kanji)
  }
  // A query of one character still finds its entries.
  if (compact.length === 1 && !SIGN.test(compact))
    terms.set(compact, TERM_WEIGHTS.other)
  return terms
}

/**
 * Finds the entries that share the most telling words with the query, best first. A tie goes to the newer entry.
 * A word that many entries hold counts less than a rare one. A query that fits nothing gives an empty list.
 *
 * It finds shared words only. A device with a memory server searches by meaning instead. See `recallMemories`.
 *
 * @example
 * searchMemories(entries, '誕生日')
 * // => the entries whose description or body holds "誕生" or "生日"
 */
export function searchMemories(entries: readonly MemoryEntry[], query: string, limit = MEMORY_SEARCH_LIMIT) {
  const wanted = searchTerms(query)
  if (!wanted.size)
    return []
  const documents = entries.map(entry => ({ entry, terms: searchTerms(`${entry.description}\n${entry.body}`) }))
  const weights = new Map([...wanted].map(([term, weight]) => {
    const holders = documents.filter(document => document.terms.has(term)).length
    return [term, weight * Math.log(1 + documents.length / (holders || 0.5))]
  }))
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
  const scored = documents
    .map(({ entry, terms }) => {
      let score = 0
      for (const [term, weight] of weights) {
        if (terms.has(term))
          score += weight
      }
      return { entry, score: score / total }
    })
    .filter(result => result.score >= MIN_SEARCH_SCORE)
    .sort((left, right) => right.score - left.score || newestFirst(left.entry, right.entry))
  return scored
    .filter(result => result.score >= scored[0].score * MIN_SHARE_OF_BEST)
    .slice(0, limit)
    .map(result => result.entry)
}
