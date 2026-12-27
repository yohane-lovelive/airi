import type { TalkSegment } from './talk-ideas'

import { describe, expect, it } from 'vitest'

import { advanceTalkSegment, drawLineAngle, isScreenAngle, lineAngleText, overusedEdges, RECENT_ANGLE_COUNT, standingTopicSeeds, startTalkSegment, TALK_SEGMENT_LINES } from './talk-ideas'

describe('drawLineAngle', () => {
  it('draws an angle that fits the speech type, for the screen and for talk', () => {
    expect(drawLineAngle({ onScreen: true, speechType: 'ask', recent: [] }, () => 0.5)).toBe('ask')
    expect(drawLineAngle({ onScreen: true, speechType: 'recall', recent: [] }, () => 0.5)).toBe('look-back')
    expect(drawLineAngle({ onScreen: false, speechType: 'joke', recent: [] }, () => 0)).toBe('what-if')
    expect(drawLineAngle({ onScreen: false, recent: [] }, () => 0)).toBe('story')
  })

  // The speech type already says what to do: ask, bring up a memory, or stay quiet.
  it('gives no angle to a talk type that needs none', () => {
    for (const speechType of ['ask', 'recall', 'watch-quietly'] as const)
      expect(drawLineAngle({ onScreen: false, speechType, recent: [] }, () => 0.5)).toBeUndefined()
  })

  it('does not repeat a recent angle while another one fits, then takes the one that rested the longest', () => {
    expect(drawLineAngle({ onScreen: true, speechType: 'joke', recent: ['tease'] }, () => 0)).toBe('compare')
    expect(drawLineAngle({ onScreen: true, speechType: 'joke', recent: ['voice', 'tease', 'compare'] }, () => 0)).toBe('voice')
    expect(drawLineAngle({ onScreen: true, speechType: 'joke', recent: ['tease', ...Array.from({ length: RECENT_ANGLE_COUNT }, () => 'cheer' as const)] }, () => 0)).toBe('tease')
  })

  it('has words for each angle', () => {
    expect(lineAngleText('voice')).toContain('speak for someone or something in the scene')
    expect(lineAngleText('confession')).toContain('admit a small failure')
    expect(isScreenAngle('voice')).toBe(true)
    expect(isScreenAngle('confession')).toBe(false)
  })
})

describe('talk segment', () => {
  const seed = { text: 'vending machines', source: 'everyday' } as const

  it('opens a topic, goes on, and ends after its lines', () => {
    const short = startTalkSegment(seed, [], () => 0)
    const long = startTalkSegment(seed, [], () => 0.99)

    expect(short).toEqual({ seed, angle: 'story', line: 1, lines: TALK_SEGMENT_LINES.min })
    expect(long.lines).toBe(TALK_SEGMENT_LINES.max)
    let segment: TalkSegment | undefined = long
    let lines = 0
    while (segment) {
      lines++
      segment = advanceTalkSegment(segment)
    }
    expect(lines).toBe(TALK_SEGMENT_LINES.max)
  })

  it('opens with another angle than the last topics', () => {
    expect(startTalkSegment(seed, ['story', 'what-if'], () => 0).angle).toBe('odd-fact')
  })
})

describe('standingTopicSeeds', () => {
  it('gives topics of the character and everyday topics, each one once', () => {
    const seeds = standingTopicSeeds()

    expect(new Set(seeds.map(seed => seed.source))).toEqual(new Set(['own', 'everyday']))
    expect(new Set(seeds.map(seed => seed.text)).size).toBe(seeds.length)
  })
})

describe('overusedEdges', () => {
  // ROOT CAUSE:
  // The notice asked for another opening in general words, and 13 of 15 lines still started with the same address.
  it('names an opening that two of the last lines share', () => {
    expect(overusedEdges(['ご主人、勝ちましたね！', '今の見ました？', 'ご主人、まだですよ！']).openings).toEqual(['ご主人'])
    expect(overusedEdges(['Boss, look!', 'Boss, wait for it.']).openings).toEqual(['Boss'])
  })

  // The first rule named one opening at a time, and the character went on with the next cry.
  it('names every short call or cry when three of the last lines start with one', () => {
    expect(overusedEdges(['おおっ、来ました！', 'うわっ、危ない！', 'ねえ、見ました？']).openings).toEqual(['おおっ', 'うわっ', 'ねえ'])
    expect(overusedEdges(['おおっ、来ました！', 'うわっ、危ない！', '味方が前に出ました！']).openings).toEqual([])
  })

  it('names an ending that two of the last lines share, also with a held sound', () => {
    expect(overusedEdges(['強いですねー！', '今のは危ないですね。', '行きましょう！'])).toEqual({ openings: [], endings: ['ですね'] })
    expect(overusedEdges(['強いですねー！', '行きましょう！']).endings).toEqual([])
  })

  it('reads the newest lines only, and gives nothing without lines', () => {
    const newer = ['一つ目だ', '二つ目よ', '三つ目さ', '四つ目か', '五つ目な', '六つ目ぞ']

    expect(overusedEdges(['ご主人、あの！', 'ご主人、この！', ...newer]).openings).toEqual([])
    expect(overusedEdges([])).toEqual({ openings: [], endings: [] })
  })
})
