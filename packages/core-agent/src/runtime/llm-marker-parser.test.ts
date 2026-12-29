import { describe, expect, it } from 'vitest'

import { useLlmmarkerParser } from './llm-marker-parser'

/**
 * @example
 * const parser = useLlmmarkerParser({ onLiteral, onSpecial })
 */
describe('useLlmmarkerParser', () => {
  /**
   * @example
   * Plain model text is emitted as literal output.
   */
  it('parses pure literals', async () => {
    const collectedLiterals: string[] = []
    const parser = useLlmmarkerParser({
      onLiteral: (literal) => {
        collectedLiterals.push(literal)
      },
    })

    await parser.consume('Hello, world!')
    await parser.end()

    expect(collectedLiterals.join('')).toBe('Hello, world!')
  })

  /**
   * @example
   * `<|...|>` markers are emitted as special output.
   */
  it('parses special markers separately from literals', async () => {
    const collectedLiterals: string[] = []
    const collectedSpecials: string[] = []
    const parser = useLlmmarkerParser({
      onLiteral: (literal) => {
        collectedLiterals.push(literal)
      },
      onSpecial: (special) => {
        collectedSpecials.push(special)
      },
    })

    await parser.consume('Hello <|ACT|> world')
    await parser.end()

    expect(collectedLiterals.join('')).toBe('Hello  world')
    expect(collectedSpecials).toEqual(['<|ACT|>'])
  })

  /**
   * @example
   * Unfinished markers are withheld instead of leaking into literal text.
   */
  it('does not include unfinished special markers', async () => {
    const collectedLiterals: string[] = []
    const collectedSpecials: string[] = []
    const parser = useLlmmarkerParser({
      onLiteral: (literal) => {
        collectedLiterals.push(literal)
      },
      onSpecial: (special) => {
        collectedSpecials.push(special)
      },
    })

    await parser.consume('<|unfinished')
    await parser.end()

    expect(collectedLiterals).toEqual([])
    expect(collectedSpecials).toEqual([])
  })

  // ROOT CAUSE:
  // The model sometimes closes a marker with `|` or `>` alone. The open marker then took the next marker, so a live check
  // lost the scene note and the topic label of most autonomous lines.
  it('closes a marker that the model closed wrongly at the line break or the next marker', async () => {
    const literals: string[] = []
    const specials: string[] = []
    const parser = useLlmmarkerParser({ onLiteral: literal => void literals.push(literal), onSpecial: special => void specials.push(special) })

    await parser.consume('見て！\n<|SCENE ボス戦、勇者HP 25|\n<|TOPIC ボス出現|>\n<|SCENE 作業中>')
    await parser.consume('\n<|TOPIC 見守り|><|SCENE 夜|<|NEXT wait|')
    await parser.end()

    expect(specials).toEqual(['<|SCENE ボス戦、勇者HP 25|>', '<|TOPIC ボス出現|>', '<|SCENE 作業中|>', '<|TOPIC 見守り|>', '<|SCENE 夜|>', '<|NEXT wait|>'])
    expect(literals.join('')).toBe('見て！\n\n\n\n')
  })

  // ROOT CAUSE:
  // The model closed the first marker of a reply with `|` in place of `|>`, and wrote on in the same line. The parser
  // waited for `|>`, so it dropped the whole reply, and the character said nothing.
  it.each([
    ['a half close', '<|ACT {"emotion":"happy","motion":"fist-pump"}|任せてください、ご主人！', '任せてください、ご主人！'],
    ['the other half', '<|ACT {"emotion":"happy","motion":"fist-pump"}>任せてください！', '任せてください！'],
    ['no close', '<|ACT {"emotion":"happy","motion":"fist-pump"} 任せてください！', ' 任せてください！'],
    ['a correct close', '<|ACT {"emotion":"happy","motion":"fist-pump"}|>任せてください！', '任せてください！'],
    ['an escaped close', '<{\'|\'}ACT {"emotion":"happy","motion":"fist-pump"}{\'|\'}>任せてください！', '任せてください！'],
  ])('keeps the text after a marker with a JSON object and %s', async (_name, text, spoken) => {
    for (const size of [1, 3, text.length]) {
      const specials: string[] = []
      const literals: string[] = []
      const parser = useLlmmarkerParser({ onLiteral: literal => void literals.push(literal), onSpecial: special => void specials.push(special) })

      for (let index = 0; index < text.length; index += size)
        await parser.consume(text.slice(index, index + size))
      await parser.end()

      expect(specials).toEqual(['<|ACT {"emotion":"happy","motion":"fist-pump"}|>'])
      expect(literals.join('')).toBe(spoken)
    }
  })

  it('reads braces and closes inside of the JSON strings as text', async () => {
    const specials: string[] = []
    const parser = useLlmmarkerParser({ onSpecial: special => void specials.push(special) })

    await parser.consume('<|ACT {"emotion":{"name":"happy"},"note":"a } b \\" | c"}|> hi')
    await parser.end()

    expect(specials).toEqual(['<|ACT {"emotion":{"name":"happy"},"note":"a } b \\" | c"}|>'])
  })

  it('keeps waiting for a correct marker that spans lines', async () => {
    const specials: string[] = []
    const parser = useLlmmarkerParser({ onSpecial: special => void specials.push(special) })

    await parser.consume('<|ACT {"emotion":\n"happy"}|> hi')
    await parser.end()

    expect(specials).toEqual(['<|ACT {"emotion":\n"happy"}|>'])
  })

  // A flush emits the held text and waits for its handler. Parsing continues after it.
  // ROOT CAUSE:
  //
  // After a web search, gpt-6-luna can write its own citation mark. The chat showed it, and the voice read it.
  //
  // We fixed this by leaving the mark out before the marker search.
  it.each([1, 3, 200])('leaves out the citation marks of the model, in chunks of %i characters', async (size) => {
    const literals: string[] = []
    const specials: string[] = []
    const ended: string[] = []
    const parser = useLlmmarkerParser({
      onLiteral: (literal) => { literals.push(literal) },
      onSpecial: (special) => { specials.push(special) },
      onEnd: (fullText) => { ended.push(fullText) },
    })
    const text = '晴れだ。\uE200cite\uE202turn1search1\uE202turn1search8\uE201上着を用意するべきだ。<|NEXT {"wait":1}|>\uE200cite\uE202turn1'

    for (let at = 0; at < text.length; at += size)
      await parser.consume(text.slice(at, at + size))
    await parser.end()

    expect(literals.join('')).toBe('晴れだ。上着を用意するべきだ。')
    expect(specials).toEqual(['<|NEXT {"wait":1}|>'])
    expect(ended).toEqual(['晴れだ。上着を用意するべきだ。<|NEXT {"wait":1}|>'])
  })

  it('keeps the text after a private character that opens no citation mark', async () => {
    const literals: string[] = []
    const parser = useLlmmarkerParser({ onLiteral: async literal => void literals.push(literal) })

    await parser.consume(`前\uE200${'あ'.repeat(300)}`)
    await parser.end()

    expect(literals.join('')).toBe(`前${'あ'.repeat(300)}`)
  })

  it('emits the held-back end of the text on flush, and keeps parsing after it', async () => {
    const collectedLiterals: string[] = []
    const parser = useLlmmarkerParser({
      onLiteral: (literal) => {
        collectedLiterals.push(literal)
      },
    })

    await parser.consume('查曼谷和上海未来三天的天气。')
    await parser.flush()
    expect(collectedLiterals.join('')).toBe('查曼谷和上海未来三天的天气。')

    await parser.consume('第 1/3 步完成。')
    await parser.end()
    expect(collectedLiterals.join('')).toBe('查曼谷和上海未来三天的天气。第 1/3 步完成。')
  })
})
