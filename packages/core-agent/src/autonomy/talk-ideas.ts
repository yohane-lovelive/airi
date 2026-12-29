import type { SpeechType } from './speech-types'
import type { TopicSeed } from './topics'

/**
 * The ways to talk about a topic. Code draws one, so ten lines in a row do not all give the same kind of remark.
 *
 * A live check on 2026-12-26 gave a character 15 lines of solo talk without this draw. She talked about two topics, and
 * 11 lines were advice, for example "take short breaks".
 */
const TALK_ANGLES = {
  'story': 'tell a short story from your own life, with one concrete moment and a small twist',
  'what-if': 'play through a "what if", and follow it further than anyone needs to',
  'odd-fact': 'tell one odd fact that you are sure of, and what you think about it',
  'ranking': 'give your own top three, and defend the first place',
  'versus': 'put two things against each other, and pick your side',
  'complaint': 'complain about it with too much feeling, in a funny way',
  'confession': 'admit a small failure or a silly habit of yours',
  'plan': 'make a plan for something that you want to try',
  'theory': 'explain a strange theory of yours with full confidence',
  'little-play': 'act out a tiny scene, and speak for each side',
  'wonder': 'wonder about a small thing that nobody explains, and guess the answer',
  'love': 'say why it is secretly great',
} as const satisfies Record<string, string>

export type TalkAngle = keyof typeof TALK_ANGLES

/**
 * The ways to react to a moment on the owner's screen. The names fit any game and any video.
 *
 * Without them, 9 of 10 lines of a commentary told the owner what the screen showed.
 */
const SCREEN_ANGLES = {
  'tease': 'tease the owner about what just happened, in a friendly way',
  'cheer': 'get carried away by the moment, and cheer or cry out',
  'praise': 'praise one small thing that the owner did well',
  'worry': 'worry out loud about what can go wrong now, without telling the owner what to do',
  'predict': 'say what you think comes next, and bet on it',
  'compare': 'compare the moment with something from everyday life or from your own world',
  'voice': 'speak for someone or something in the scene, as a joke',
  'look-back': 'connect the moment with something from earlier in this scene',
  'know-how': 'share one thing that you know about it, as a fan and not as a teacher',
  'ask': 'ask the owner one short question about a choice or a feeling, not about a fact on the screen',
} as const satisfies Record<string, string>

export type ScreenAngle = keyof typeof SCREEN_ANGLES

/** The angles that fit each speech type. The policy draws the type from the inner state, and the angle follows it. */
const TALK_ANGLES_OF_TYPE: Record<SpeechType, readonly TalkAngle[]> = {
  'react': ['love', 'complaint', 'wonder', 'versus'],
  'joke': ['what-if', 'theory', 'little-play', 'complaint', 'confession'],
  'ask': [],
  'recall': [],
  'think-aloud': ['wonder', 'odd-fact', 'ranking', 'story', 'plan'],
  'watch-quietly': [],
}

const SCREEN_ANGLES_OF_TYPE: Record<SpeechType, readonly ScreenAngle[]> = {
  'react': ['tease', 'cheer', 'praise', 'worry', 'predict'],
  'joke': ['tease', 'compare', 'voice'],
  'ask': ['ask'],
  'recall': ['look-back'],
  'think-aloud': ['predict', 'know-how', 'compare', 'worry'],
  'watch-quietly': ['cheer', 'worry', 'voice'],
}

/** An angle does not come again within this many lines, while another one fits. */
export const RECENT_ANGLE_COUNT = 5

/** How a line talks: an angle for talk, or one for a moment on the screen. */
export type LineAngle = TalkAngle | ScreenAngle

const ANGLE_TEXT: Record<LineAngle, string> = { ...TALK_ANGLES, ...SCREEN_ANGLES }

/** The words of an angle for the notice. */
export function lineAngleText(angle: LineAngle): string {
  return ANGLE_TEXT[angle]
}

/** Whether an angle is about a moment on the owner's screen. */
export function isScreenAngle(angle: LineAngle): angle is ScreenAngle {
  return angle in SCREEN_ANGLES
}

/**
 * Where a line about the screen looks. The names fit any game and any video.
 *
 * Without them, 9 of 15 lines of a commentary were about the same group of players that push forward. A plain request to
 * leave out the overused words did not help: 14 of 23 lines said them again.
 */
const SCREEN_FOCUSES = {
  'someone-new': 'someone or something in the scene that your last lines did not name',
  'place': 'the place itself, and how it looks or feels',
  'object': 'one object, item, or effect that is easy to miss',
  'owner-move': 'what the owner does right now',
  'change': 'what is different from the image before',
  'edge': 'a small detail at the edge of the picture',
  'opponent': 'the other side, and what it must think now',
  'mood': 'the mood of the moment, and what it does to you',
} as const satisfies Record<string, string>

export type ScreenFocus = keyof typeof SCREEN_FOCUSES

/** A focus does not come again within this many lines. */
export const RECENT_FOCUS_COUNT = 5

/** The words of a focus for the notice. */
export function screenFocusText(focus: ScreenFocus): string {
  return SCREEN_FOCUSES[focus]
}

/**
 * Draws where the next line about the screen looks. The recent ones rest.
 *
 * @example
 * drawScreenFocus(['place'], Math.random)
 * // => 'object'
 */
export function drawScreenFocus(recent: readonly ScreenFocus[], random: () => number): ScreenFocus {
  const used = recent.slice(-RECENT_FOCUS_COUNT)
  const fresh = (Object.keys(SCREEN_FOCUSES) as ScreenFocus[]).filter(focus => !used.includes(focus))
  return fresh[Math.min(fresh.length - 1, Math.floor(random() * fresh.length))]!
}

function drawFresh<Angle extends LineAngle>(angles: readonly Angle[], recent: readonly LineAngle[], random: () => number): Angle | undefined {
  const used = recent.slice(-RECENT_ANGLE_COUNT)
  const fresh = angles.filter(angle => !used.includes(angle))
  // With every angle used, the one that rested the longest comes next.
  const pool = fresh.length ? fresh : [...angles].sort((left, right) => used.lastIndexOf(left) - used.lastIndexOf(right)).slice(0, 1)
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]
}

/**
 * Draws the angle of one line. `onScreen` tells whether the line is about a moment on the owner's screen. Without a
 * speech type, every angle of the list can come. A type without angles, for example `recall` in talk, gives none,
 * because the type already says what to do.
 *
 * @example
 * drawLineAngle({ onScreen: true, speechType: 'ask', recent: [] }, Math.random)
 * // => 'ask'
 */
export function drawLineAngle(context: { onScreen: boolean, speechType?: SpeechType, recent: readonly LineAngle[] }, random: () => number): LineAngle | undefined {
  const { onScreen, speechType, recent } = context
  if (onScreen)
    return drawFresh(speechType ? SCREEN_ANGLES_OF_TYPE[speechType] : Object.keys(SCREEN_ANGLES) as ScreenAngle[], recent, random)
  return drawFresh(speechType ? TALK_ANGLES_OF_TYPE[speechType] : Object.keys(TALK_ANGLES) as TalkAngle[], recent, random)
}

/**
 * Everyday topics that need no memory, no diary, and no web. They give a talk somewhere to go when the character knows
 * little about the owner yet. Each one is small and concrete, because a wide topic gives a flat line.
 */
const EVERYDAY_TOPICS = [
  'late-night snacks',
  'the smell after rain',
  'a dream that made no sense',
  'vending machines',
  'cats that ignore people',
  'umbrellas that people forget on trains',
  'the moon seen from a window',
  'batteries at one percent',
  'old photos in a folder that nobody opens',
  'horror films watched alone',
  'small superstitions',
  'the best ice cream flavor',
  'names of colors that nobody uses',
  'forgotten passwords',
  'silence in an elevator',
  'the first song at karaoke',
  'robots that try to be kind',
  'a trip through time, for one day only',
  'creatures of the deep sea',
  'the first video game of a childhood',
  'school lunches',
  'typing mistakes that made a message better',
  'emoji that everyone reads in another way',
  'too many open browser tabs',
  'unread messages',
  'the sound of a keyboard',
  'instant noodles and the three minutes of waiting',
  'convenience stores at night',
  'the last piece on a shared plate',
  'handwriting',
  'alarm clocks and the snooze button',
  'a pet that a computer can have',
  'secret bases',
  'ghosts in machines',
  'the end credits of a film',
  'boss music in games',
  'inventory space that is always full',
  'save points in real life',
  'the tutorial that everyone skips',
  'rare drops and bad luck',
  'lost socks',
  'winter blankets',
  'a perfect bath',
  'pudding with a name written on it',
  'spicy food and pride',
  'coffee against tea',
  'the smell of a bookshop',
  'spoilers',
  'villains that are right',
  'clouds that look like something',
  'a town where it is always evening',
  'stars whose light is old',
  'dinosaurs',
  'penguins',
  'an octopus and its nine brains',
  'maps and getting lost',
  'night trains',
  'souvenirs that nobody wants',
  'talking in one\'s sleep',
  'sneezing in front of a microphone',
  'the wallpaper of a desktop',
  'folders with the name "new folder"',
  'the last day of a holiday',
  'New Year resolutions that failed',
  'snow in a city',
  'fireworks',
  'summer insects',
  'the art of doing nothing',
  'a message in a bottle',
  'the world\'s smallest victory of today',
] as const

/** Topics from the character. The profile of the character fills them, so two characters talk about different things. */
const OWN_TOPICS = [
  'something that you like, as your profile says',
  'something that you cannot stand, as your profile says',
  'a person from your own story',
  'a place from your own story',
  'what you did on this computer while the owner did not look',
  'something about humans that you do not understand',
  'a talent that you are proud of',
  'something that you want to do together with the owner one day',
] as const

/**
 * What the character looks up on the web for a talk. Without them, a talk came only from the imagination of the model,
 * and it never said anything new about the world.
 */
const WEB_TOPICS = [
  'today\'s funny or heartwarming news',
  'news about something that you like, as your profile says',
  'news about something that the owner likes, as you remember it',
  'a new discovery about animals',
  'a new discovery in space',
  'a strange world record',
  'what happened on this day in history',
  'a new game that people talk about',
  'a new snack or sweet of this season',
  'an unusual festival somewhere in the world',
  'a new robot or gadget',
  'a word that is popular now',
] as const

/** The seeds that every character has. `canSearch` adds the topics that need a web search first. */
export function standingTopicSeeds(options?: { canSearch?: boolean }): TopicSeed[] {
  return [
    ...OWN_TOPICS.map(text => ({ text, source: 'own' as const })),
    ...EVERYDAY_TOPICS.map(text => ({ text, source: 'everyday' as const })),
    ...(options?.canSearch ? WEB_TOPICS.map(text => ({ text, source: 'web' as const })) : []),
  ]
}

/** One topic of solo talk, over a few lines: it opens, goes on, and closes. Then the next topic comes. */
export interface TalkSegment {
  readonly seed: TopicSeed
  readonly angle: TalkAngle
  /** The number of the next line in the segment, from 1. */
  readonly line: number
  /** How many lines the segment has. */
  readonly lines: number
}

/** A segment of solo talk has this many lines. */
export const TALK_SEGMENT_LINES = { min: 2, max: 3 } as const

/** Starts a segment about a topic. */
export function startTalkSegment(seed: TopicSeed, recentAngles: readonly LineAngle[], random: () => number): TalkSegment {
  const { min, max } = TALK_SEGMENT_LINES
  const angle = drawFresh(Object.keys(TALK_ANGLES) as TalkAngle[], recentAngles, random)!
  return { seed, angle, line: 1, lines: min + Math.min(max - min, Math.floor(random() * (max - min + 1))) }
}

/** The segment after one spoken line, or undefined when that line closed it. */
export function advanceTalkSegment(segment: TalkSegment): TalkSegment | undefined {
  return segment.line >= segment.lines ? undefined : { ...segment, line: segment.line + 1 }
}

/**
 * The start or the end of a line is overused when this many of the newest lines share it. Short openings, for example a
 * name or a cry, also count together. With each one on its own, a character went through "おおっ", "おっ", and "うわっ".
 */
const OVERUSED_EDGE = { lines: 6, openings: 2, shortOpenings: 3, endings: 2 } as const
/** A call or a cry has at most this many characters, or it is one word of a language with spaces. */
const SHORT_OPENING_LENGTH = 5
/** An opening is the text before the first pause, up to this length. */
const OPENING_LENGTH = 12
/** Japanese has no spaces, so its endings compare by the last characters, for example "ですね". */
const ENDING_LENGTH = 3
/** A pause, or a sound that a speaker holds, for example "ですねー". */
const PAUSE = /[\s\p{P}\p{S}ー]+/u

function openingOf(line: string) {
  const start = line.trim().split(PAUSE).find(Boolean) ?? ''
  return start.length > OPENING_LENGTH ? '' : start
}

/** The openings that are only a call or a cry: a pause comes right after them. */
function shortOpeningsOf(lines: readonly string[]) {
  return lines
    .filter(line => /^[^\s\p{P}\p{S}ー]+[\p{P}ー]/u.test(line.trim()))
    .map(openingOf)
    .filter(opening => opening && opening.length <= SHORT_OPENING_LENGTH)
}

function endingOf(line: string) {
  const last = line.trim().split(PAUSE).findLast(Boolean) ?? ''
  // A word of a language with spaces is an ending of its own.
  return /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]+$/u.test(last) ? last : last.slice(-ENDING_LENGTH)
}

function countedAtLeast(values: readonly string[], count: number) {
  return [...new Set(values)].filter(value => value && values.filter(other => other === value).length >= count)
}

/**
 * Finds the openings and the endings that the newest lines share, so the notice can rule them out. A plain request to
 * vary the opening did not work: 13 of 15 lines of a commentary started with the name of the owner.
 *
 * @example
 * overusedEdges(['ご主人、勝ちましたね！', 'ご主人、まだですよ！'])
 * // => { openings: ['ご主人'], endings: [] }
 */
export function overusedEdges(lines: readonly string[]): { openings: string[], endings: string[] } {
  const recent = lines.slice(-OVERUSED_EDGE.lines)
  const shortOpenings = shortOpeningsOf(recent)
  return {
    openings: [...new Set([
      ...countedAtLeast(recent.map(openingOf), OVERUSED_EDGE.openings),
      ...(shortOpenings.length >= OVERUSED_EDGE.shortOpenings ? shortOpenings : []),
    ])],
    endings: countedAtLeast(recent.map(endingOf), OVERUSED_EDGE.endings),
  }
}

/** A phrase is overused when this many of the newest lines share it. */
const OVERUSED_PHRASE = { lines: 8, count: 3, minLength: 2, maxLength: 8, limit: 3 } as const
/** Shorter words of a language with spaces are mostly grammar, and a longer run is no word, for example a cry. */
const SPACED_WORD_LENGTH = { min: 5, max: 24 } as const
const SPACED_WORD = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]+$/u
/** A Japanese phrase starts with a kanji or katakana, because hiragana is mostly grammar. */
const CONTENT_CHARACTER = /[\p{Script=Han}\p{Script=Katakana}]/u
/** Two characters are a word in kanji only, for example "味方". Two katakana are the start of any name. */
const SHORT_KANJI_WORD = /^\p{Script=Han}{2}$/u

function phrasesOf(line: string) {
  const phrases = new Set<string>()
  for (const run of line.toLowerCase().split(PAUSE)) {
    if (SPACED_WORD.test(run)) {
      if (run.length >= SPACED_WORD_LENGTH.min && run.length <= SPACED_WORD_LENGTH.max)
        phrases.add(run)
      continue
    }
    for (let start = 0; start < run.length; start++) {
      if (!CONTENT_CHARACTER.test(run[start]!))
        continue
      for (let length = OVERUSED_PHRASE.minLength; length <= OVERUSED_PHRASE.maxLength && start + length <= run.length; length++) {
        const phrase = run.slice(start, start + length)
        if (length > OVERUSED_PHRASE.minLength || SHORT_KANJI_WORD.test(phrase))
          phrases.add(phrase)
      }
    }
  }
  return phrases
}

/**
 * Finds the phrases that the newest lines share, the most used first, so the notice can ask for something else. A phrase
 * inside a longer one with the same count does not come on its own.
 *
 * @example
 * overusedPhrases(['味方が前に出た！', '味方が強い！', '今も味方が多い！'])
 * // => ['味方が']
 */
export function overusedPhrases(lines: readonly string[]): string[] {
  const counts = new Map<string, number>()
  for (const line of lines.slice(-OVERUSED_PHRASE.lines)) {
    for (const phrase of phrasesOf(line))
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1)
  }
  const shared = [...counts].filter(([, count]) => count >= OVERUSED_PHRASE.count).sort((left, right) => right[0].length - left[0].length)
  return shared
    .filter(([phrase, count], index) => !shared.slice(0, index).some(([longer, longerCount]) => longer.includes(phrase) && longerCount >= count))
    .sort((left, right) => right[1] - left[1])
    .slice(0, OVERUSED_PHRASE.limit)
    .map(([phrase]) => phrase)
}
