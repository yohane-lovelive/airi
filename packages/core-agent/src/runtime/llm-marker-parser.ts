const TAG_OPEN = '<|'
const TAG_CLOSE = '|>'
const ESCAPED_TAG_OPEN = '<{\'|\'}'
const ESCAPED_TAG_CLOSE = '{\'|\'}>'

/** A point in the text. The parser settles it once every literal before it is handled. */
interface MarkerFlush {
  settle: () => void
}

type MarkerToken
  = | { type: 'literal', value: string }
    | { type: 'special', value: string }
    | { type: 'flush', flush: MarkerFlush }

interface MarkerParserOptions {
  minLiteralEmitLength?: number
}

interface StreamController<T> {
  stream: ReadableStream<T>
  write: (value: T) => void
  close: () => void
  error: (err: unknown) => void
}

function createPushStream<T>(): StreamController<T> {
  let closed = false
  let controller: ReadableStreamDefaultController<T> | null = null

  const stream = new ReadableStream<T>({
    start(ctrl) {
      controller = ctrl
    },
    cancel() {
      closed = true
    },
  })

  return {
    stream,
    write(value) {
      if (!controller || closed)
        return
      controller.enqueue(value)
    },
    close() {
      if (!controller || closed)
        return
      closed = true
      controller.close()
    },
    error(err) {
      if (!controller || closed)
        return
      closed = true
      controller.error(err)
    },
  }
}

/** The index after the JSON object that a marker holds, for example in `<|ACT {"emotion":"happy"}|>`, or -1 without a whole one. */
function jsonPayloadEnd(buffer: string) {
  const start = buffer.match(/^<\|\w+[\s:]*(?=\{["}\s])/)?.[0].length
  if (start === undefined)
    return -1
  let depth = 0
  let inString = false
  for (let index = start; index < buffer.length; index++) {
    const char = buffer[index]
    if (inString) {
      if (char === '\\')
        index += 1
      else if (char === '"')
        inString = false
      continue
    }
    if (char === '"')
      inString = true
    else if (char === '{')
      depth += 1
    else if (char === '}' && --depth === 0)
      return index + 1
  }
  return -1
}

/**
 * The end of a marker whose JSON object is whole, but whose close is not, for example `<|ACT {"emotion":"happy"}|はーい`.
 * A live check on 2026-12-26 saw it in 2 of 4 replies after a tool call. The open marker then took the whole reply, so
 * the character said nothing.
 *
 * Returns:
 * - The index where the broken marker ends, or -1 when the close is correct or the text is too short to tell.
 */
function brokenJsonCloseIndex(buffer: string) {
  const end = jsonPayloadEnd(buffer)
  const close = end < 0 ? undefined : buffer.slice(end).match(/^\s*(?:\|(?=[^|>])|>|(?=[^\s|>{]))/)
  return close ? end + close[0].trimEnd().length : -1
}

/**
 * The end of a marker that the model closed wrongly, for example `<|SCENE a room|` or `<|SCENE a room>` before a line
 * break or the next marker. A live check on 2026-11-04 saw both forms, and the open marker then took the next marker.
 *
 * Returns:
 * - The index where the broken marker ends, or -1 when the marker is not closed wrongly before a break.
 */
function brokenCloseIndex(buffer: string) {
  const jsonClose = brokenJsonCloseIndex(buffer)
  if (jsonClose >= 0)
    return jsonClose
  const lineBreak = buffer.indexOf('\n')
  const nextOpen = buffer.indexOf(TAG_OPEN, TAG_OPEN.length)
  const boundary = [lineBreak, nextOpen].filter(index => index >= 0).sort((a, b) => a - b)[0]
  if (boundary === undefined)
    return -1
  // A correct marker can span lines, so only a marker that ends with a broken close stops at the break.
  return /[|>]\s*$/.test(buffer.slice(TAG_OPEN.length, boundary)) ? boundary : -1
}

/** A broken marker with the closing that the marker handlers read. */
function closedMarker(text: string) {
  return `${text.trimEnd().replace(/[|>]$/, '')}${TAG_CLOSE}`
}

async function readStream<T>(stream: ReadableStream<T>, handler: (value: T) => Promise<void> | void) {
  const reader = stream.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done)
        break
      await handler(value as T)
    }
  }
  finally {
    reader.releaseLock()
  }
}

const CITATION_OPEN = '\uE200'
const CITATION_CLOSE = '\uE201'
/** The other private characters of a citation mark. No font has a glyph for them. */
const CITATION_SIGNS = /[\uE200-\uE206]/g
/** A longer text after an opening sign is no citation mark, so it stays. */
const CITATION_MAX_LENGTH = 200

/**
 * Takes the citation marks of GPT models out of a streamed text, for example `\uE200cite\uE202turn1search1\uE201`.
 *
 * The model learned these marks for the search tool of its own provider. It also writes them after a search with our
 * tool, where they point to nothing. A mark can arrive in several chunks, so an open mark waits for its end.
 */
function createCitationFilter() {
  let held = ''
  return {
    /** The text of the chunks so far that belongs to no citation mark. */
    consume(chunk: string) {
      let text = held + chunk
      held = ''
      let clean = ''
      for (;;) {
        const open = text.indexOf(CITATION_OPEN)
        if (open < 0)
          return clean + text.replace(CITATION_SIGNS, '')
        clean += text.slice(0, open).replace(CITATION_SIGNS, '')
        const close = text.indexOf(CITATION_CLOSE, open)
        if (close >= 0 && close - open <= CITATION_MAX_LENGTH) {
          text = text.slice(close + 1)
          continue
        }
        if (close < 0 && text.length - open <= CITATION_MAX_LENGTH) {
          held = text.slice(open)
          return clean
        }
        text = text.slice(open + 1)
      }
    },
  }
}

function createLlmMarkerParser(options?: MarkerParserOptions) {
  const minLiteralEmitLength = Math.max(1, options?.minLiteralEmitLength ?? 1)
  const tailLength = Math.max(TAG_OPEN.length - 1, ESCAPED_TAG_OPEN.length - 1)
  let buffer = ''
  let inTag = false

  return {
    async consume(textPart: string, onLiteral: (value: string) => Promise<void> | void, onSpecial: (value: string) => Promise<void> | void) {
      buffer += textPart
      buffer = buffer
        .replaceAll(ESCAPED_TAG_OPEN, TAG_OPEN)
        .replaceAll(ESCAPED_TAG_CLOSE, TAG_CLOSE)

      while (buffer.length > 0) {
        if (!inTag) {
          const openTagIndex = buffer.indexOf(TAG_OPEN)
          if (openTagIndex < 0) {
            if (buffer.length - tailLength >= minLiteralEmitLength) {
              const emit = buffer.slice(0, -tailLength)
              buffer = buffer.slice(-tailLength)
              await onLiteral(emit)
            }
            break
          }

          if (openTagIndex > 0) {
            const emit = buffer.slice(0, openTagIndex)
            buffer = buffer.slice(openTagIndex)
            await onLiteral(emit)
          }
          inTag = true
        }
        else {
          const closeTagIndex = buffer.indexOf(TAG_CLOSE)
          const brokenIndex = brokenCloseIndex(buffer)
          if (brokenIndex >= 0 && (closeTagIndex < 0 || brokenIndex < closeTagIndex)) {
            const marker = buffer.slice(0, brokenIndex)
            buffer = buffer.slice(brokenIndex)
            await onSpecial(closedMarker(marker))
            inTag = false
            continue
          }
          if (closeTagIndex < 0)
            break

          const emit = buffer.slice(0, closeTagIndex + TAG_CLOSE.length)
          buffer = buffer.slice(closeTagIndex + TAG_CLOSE.length)
          await onSpecial(emit)
          inTag = false
        }
      }
    },

    /**
     * Emits the text held back to find a marker, unless a marker is still open. At the end of the text, a marker that
     * ends with a broken close, for example `<|NEXT wait|`, is emitted as a marker. Other open text is dropped.
     */
    async flush(onLiteral: (value: string) => Promise<void> | void, onSpecial?: (value: string) => Promise<void> | void) {
      if (!inTag && buffer.length > 0) {
        await onLiteral(buffer)
        buffer = ''
      }
      else if (inTag && onSpecial && /[|>]\s*$/.test(buffer.slice(TAG_OPEN.length))) {
        await onSpecial(closedMarker(buffer))
        buffer = ''
        inTag = false
      }
    },
  }
}

function createLlmMarkerStream(input: ReadableStream<string | MarkerFlush>, options?: MarkerParserOptions) {
  const { stream, write, close, error } = createPushStream<MarkerToken>()
  const parser = createLlmMarkerParser(options)

  void readStream(input, async (chunk) => {
    if (typeof chunk !== 'string') {
      await parser.flush(async (literal) => {
        write({ type: 'literal', value: literal })
      })
      write({ type: 'flush', flush: chunk })
      return
    }
    await parser.consume(
      chunk,
      async (literal) => {
        if (!literal)
          return
        write({ type: 'literal', value: literal })
      },
      async (special) => {
        write({ type: 'special', value: special })
      },
    )
  })
    .then(async () => {
      await parser.flush(async (literal) => {
        if (!literal)
          return
        write({ type: 'literal', value: literal })
      }, async (special) => {
        write({ type: 'special', value: special })
      })
      close()
    })
    .catch((err) => {
      error(err)
    })

  return stream
}

/**
 * Creates a streaming parser for LLM responses with AIRI special markers.
 *
 * Use when:
 * - Handling streamed model output that may contain `<|...|>` markers.
 * - Literal text and special marker tokens need to be emitted separately.
 *
 * Expects:
 * - Callers feed chunks in order, call `flush()` where the text of a model step ends, and call `end()` once the model stream ends.
 *
 * Returns:
 * - A parser with `consume()`, `flush()`, and `end()` methods.
 */
export function useLlmmarkerParser(options: {
  onLiteral?: (literal: string) => void | Promise<void>
  onSpecial?: (special: string) => void | Promise<void>
  /**
   * Called when parsing ends with the full accumulated text.
   * Useful for final processing like categorization or filtering.
   */
  onEnd?: (fullText: string) => void | Promise<void>
  /**
   * The minimum length of text required to emit a literal part.
   * Useful for avoiding emitting literal parts too fast.
   */
  minLiteralEmitLength?: number
}) {
  let fullText = ''
  const citations = createCitationFilter()
  const { stream, write, close } = createPushStream<string | MarkerFlush>()

  const markerStream = createLlmMarkerStream(stream, { minLiteralEmitLength: options.minLiteralEmitLength })

  const processing = readStream(markerStream, async (token) => {
    if (token.type === 'literal')
      await options.onLiteral?.(token.value)
    else if (token.type === 'special')
      await options.onSpecial?.(token.value)
    else
      token.flush.settle()
  })

  return {
    /**
     * Consumes a chunk of text from the stream.
     *
     * @param textPart The chunk of text to consume.
     */
    async consume(textPart: string) {
      const text = citations.consume(textPart)
      if (!text)
        return
      fullText += text
      write(text)
    },

    /**
     * Emits the text that the parser holds back to find a marker, and waits until every literal before this call is handled.
     *
     * Use when the text of a model step ends, for example at a tool call, so the call lands after that text.
     * After `end()`, it settles with the end of parsing.
     */
    flush() {
      return Promise.race([new Promise<void>(settle => write({ settle })), processing])
    },

    /**
     * Finalizes the parsing process.
     * Any remaining content in the buffer is flushed as a final literal part.
     */
    async end() {
      close()
      await processing
      await options.onEnd?.(fullText)
    },
  }
}
