import type { PhoneCharacterSource } from '../../shared/eventa/phone'
import type { PhoneApproval, PhoneScreen, PhoneTask } from '../../shared/phone/live'

import messages from '@proj-airi/i18n/locales/en'

import { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'
import { useTheme } from '@proj-airi/ui'
import { cloneDeep } from 'es-toolkit'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'

import PhoneApp from './phone-app.vue'

import { PHONE_LINE_CLOSED, PHONE_VOICE_RATE, phoneAnswerTask, phoneCallCharacter, phoneChatChanged, phoneDecideApproval, phoneDraftChanged, phoneHeard, phoneListen, phonePresence, phoneScreenChanged, phoneSendMessage, phoneStopReply, phoneStopTask, phoneVoiceBlock, phoneVoiceDropped, phoneVoiceSealed } from '../../shared/phone/live'
import { createLineContext, defineLineHandler } from '../phone-host/socket'
import { readLook } from './look'

// The scene needs a real model. Here it only shows what it gets.
vi.mock('@proj-airi/stage-ui-mmd/components/scenes', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    MMD: defineComponent({
      props: ['modelSrc', 'textureBudget'],
      emits: ['error'],
      setup: (props, { emit }) => () => h('button', { 'data-testid': 'scene', 'onClick': () => emit('error', new Error('No graphics')) }, `${props.modelSrc} ${props.textureBudget}`),
    }),
  }
})

const character: PhoneCharacterSource = {
  language: 'ja',
  model: { id: 'model/1', name: 'ENE', format: 'pmx-zip' },
  look: { albedoGlow: 0.2, physicsEnabled: false },
}
const idle: PhoneScreen = { place: 'phone', characterName: 'ENE', modelId: 'model/1', chatReady: true, hears: true, replying: false, thinking: false, tasks: [], approvals: [] }

/** Stands for the window of AIRI at the other end of the line. */
class FakeLine extends EventTarget {
  static all: FakeLine[] = []
  static screen = idle
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  private readonly line = createLineContext(text => this.fire('message', new MessageEvent('message', { data: text })))
  readonly airi = this.line.context
  readonly requests: unknown[] = []
  /** The next request fails with this message. */
  refusal?: string
  /** The recording that the page sends now. */
  recording?: { id: string, bytes: number, answer: (text: string) => void }

  constructor(readonly url: URL) {
    super()
    FakeLine.all.push(this)
    defineLineHandler(this.airi, phonePresence, () => {})
    defineLineHandler(this.airi, phoneListen, ({ id }) => new Promise<{ text: string }>((resolve) => {
      this.recording = { id, bytes: 0, answer: text => resolve({ text }) }
    }))
    this.airi.on(phoneVoiceBlock, ({ body }) => {
      if (this.recording && body?.id === this.recording.id)
        this.recording.bytes += atob(body.data).length
    })
    this.airi.on(phoneVoiceSealed, ({ body }) => void this.requests.push(['sealed', body?.id === this.recording?.id]))
    this.airi.on(phoneVoiceDropped, ({ body }) => void this.requests.push(['dropped', body?.id === this.recording?.id]))
    for (const [name, event] of Object.entries({ send: phoneSendMessage, stop: phoneStopReply, call: phoneCallCharacter, stopTask: phoneStopTask, answer: phoneAnswerTask, decide: phoneDecideApproval })) {
      defineLineHandler(this.airi, event as typeof phoneSendMessage, (body) => {
        if (this.refusal)
          throw new Error(this.refusal)
        this.requests.push([name, body])
      })
    }
    setTimeout(() => {
      this.fire('open', new Event('open'))
      void this.airi.emit(phoneScreenChanged, FakeLine.screen)
    })
  }

  send(text: string) {
    this.line.receive(text)
  }

  close(code = 1000) {
    this.fire('close', new CloseEvent('close', { code }))
  }

  show(change: Partial<PhoneScreen>) {
    void this.airi.emit(phoneScreenChanged, { ...FakeLine.screen, ...change })
  }

  private fire(name: 'open' | 'message' | 'close', event: Event) {
    this[`on${name}`]?.(event as never)
    this.dispatchEvent(event)
  }
}

/** Stands for the entry on the PC. A valid code registers this phone. */
function serve(options: { registered: boolean, validCode?: string, character?: PhoneCharacterSource }) {
  let { registered } = options
  vi.stubGlobal('WebSocket', FakeLine)
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    if (String(input) === '/api/devices') {
      const { code } = JSON.parse(String(init?.body))
      registered ||= code === options.validCode
      return new Response('{}', { status: code === options.validCode ? 200 : 403 })
    }
    return registered ? Response.json(options.character ?? character) : new Response('{}', { status: 401 })
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
}

async function openPage(hash = '') {
  history.replaceState(null, '', `${location.pathname}${location.search}${hash}`)
  const pinia = createPinia()
  setActivePinia(pinia)
  const screen = await render(PhoneApp, {
    global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: { en: messages } as never })] },
  })
  onTestFinished(() => {
    screen.unmount()
    disposePinia(pinia)
  })
  return screen
}

/** Opens the page of a registered phone with an open line. */
async function openChat(first: Partial<PhoneScreen> = {}) {
  FakeLine.screen = { ...idle, ...first }
  serve({ registered: true })
  const screen = await openPage()
  await expect.element(screen.getByRole('heading', { name: 'ENE' })).toBeVisible()
  await expect.poll(() => FakeLine.all.length).toBe(1)
  return { screen, line: FakeLine.all[0]! }
}

beforeEach(() => {
  history.replaceState(null, '', location.pathname + location.search)
  FakeLine.all = []
  FakeLine.screen = idle
})

describe('phone registration', () => {
  it('registers with the code of the address, removes the code, and shows her as on the PC', async () => {
    serve({ registered: false, validCode: 'good' })
    const screen = await openPage('#register=good')

    await expect.element(screen.getByTestId('scene')).toHaveTextContent('/api/character/models/model%2F1 201326592')
    expect(location.hash).toBe('')
    expect(useMMD()).toMatchObject({ albedoGlow: 0.2, physicsEnabled: false, gazeMode: 'camera' })
  })

  // ROOT CAUSE:
  //
  // The owner sets the studio light, the rim light, and the shadows of the physically based shading on the PC. The PC
  // sent the shading without them, so the phone drew her under the default light.
  //
  // We fixed this by sending `graphicsAdjustments` with the other look settings.
  it('lights her as on the PC', async () => {
    setActivePinia(createPinia())
    const pc = useMMD()
    const before = cloneDeep({ renderMode: pc.renderMode, graphicsAdjustments: pc.graphicsAdjustments })
    const lights = { environmentIntensity: 0.4, rimIntensity: 0, shadows: false }
    pc.renderMode = 'hybrid'
    pc.graphicsAdjustments = { ...pc.graphicsAdjustments, ...lights }
    const look = readLook(pc)
    // The page of the phone has its own storage.
    Object.assign(pc, before)

    serve({ registered: true, character: { ...character, look } })
    const screen = await openPage()

    await expect.element(screen.getByTestId('scene')).toBeInTheDocument()
    expect(useMMD()).toMatchObject({ renderMode: 'hybrid', graphicsAdjustments: lights })
  })

  it('tells an unknown phone how to register, and an old code that it is old', async () => {
    serve({ registered: false, validCode: 'good' })

    await expect.element((await openPage()).getByText('This phone is not registered')).toBeVisible()
    await expect.element((await openPage('#register=old')).getByText('This QR code no longer works')).toBeVisible()
    expect(FakeLine.all).toHaveLength(0)
  })

  it('opens for a registered phone that scans an old code again', async () => {
    serve({ registered: true, validCode: 'good' })
    const screen = await openPage('#register=old')

    await expect.element(screen.getByTestId('scene')).toBeInTheDocument()
  })
})

describe('the look of the page', () => {
  /** The background of the page behind her, as the browser draws it. */
  const backdrop = () => getComputedStyle(document.querySelector('main')!).backgroundImage

  it('takes the color and the brightness that the owner chooses, and keeps them for the next time', async () => {
    onTestFinished(() => {
      useTheme().themeMode.value = 'auto'
      document.documentElement.removeAttribute('style')
    })
    const { screen } = await openChat()
    await screen.getByRole('button', { name: 'Change the look' }).click()
    await expect.element(screen.getByRole('radio', { name: 'Blue' })).toBeChecked()

    await screen.getByRole('radio', { name: 'Dark' }).click()
    const blue = backdrop()
    await screen.getByRole('radio', { name: 'Pink' }).click()
    await expect.poll(backdrop).not.toBe(blue)
    const darkPink = backdrop()
    await screen.getByRole('radio', { name: 'Light' }).click()
    await expect.poll(backdrop).not.toBe(darkPink)
    const lightPink = backdrop()

    screen.unmount()
    const next = await openPage()
    await expect.element(next.getByRole('heading', { name: 'ENE' })).toBeVisible()
    expect(backdrop()).toBe(lightPink)
    await next.getByRole('button', { name: 'Change the look' }).click()
    await expect.element(next.getByRole('radio', { name: 'Pink' })).toBeChecked()
    await expect.element(next.getByRole('radio', { name: 'Light' })).toBeChecked()
    await next.getByRole('radio', { name: 'Blue' }).click()
  })
})

describe('phone chat', () => {
  it('shows the conversation with the reply that she writes now', async () => {
    const { screen, line } = await openChat()
    void line.airi.emit(phoneChatChanged, { lines: [{ id: '1', role: 'user', text: 'Good morning' }] })
    void line.airi.emit(phoneDraftChanged, { line: { id: '2', role: 'assistant', text: 'Good mor' } })
    await expect.element(screen.getByText('Good mor', { exact: true })).toBeVisible()

    // The stored line takes the place of the draft. She does not say it twice.
    void line.airi.emit(phoneChatChanged, { lines: [{ id: '1', role: 'user', text: 'Good morning' }, { id: '2', role: 'assistant', text: 'Good morning to you' }] })
    void line.airi.emit(phoneDraftChanged, {})
    await expect.element(screen.getByText('Good morning to you')).toBeVisible()
    expect(screen.container.querySelectorAll('[data-role]')).toHaveLength(2)
  })

  it('sends a message, and gives the text back when AIRI did not take it', async () => {
    const { screen, line } = await openChat()
    const field = screen.getByRole('textbox', { name: 'Message' })
    await field.fill('Hello')
    await screen.getByRole('button', { name: 'Send' }).click()
    await expect.poll(() => line.requests).toEqual([['send', { text: 'Hello' }]])
    await expect.element(field).toHaveValue('')

    line.refusal = 'The chat is busy'
    await field.fill('Again')
    await screen.getByRole('button', { name: 'Send' }).click()
    await expect.element(screen.getByRole('alert')).toHaveTextContent('The chat is busy')
    await expect.element(field).toHaveValue('Again')
  })

  it('stops the reply that runs', async () => {
    const { screen, line } = await openChat({ replying: true })

    await screen.getByRole('button', { name: 'Stop the reply' }).click()
    await expect.poll(() => line.requests.map(request => (request as [string])[0])).toEqual(['stop'])
  })
})

describe('speaking on the phone', () => {
  /** A phone with a microphone that hears a tone. */
  function giveMicrophone() {
    let track: MediaStreamTrack | undefined
    const open = vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(async () => {
      const context = new AudioContext()
      onTestFinished(() => context.close())
      const tone = new OscillatorNode(context)
      const output = context.createMediaStreamDestination()
      tone.connect(output)
      tone.start()
      track = output.stream.getAudioTracks()[0]
      return output.stream
    })
    return { open, track: () => track }
  }

  it('sends the voice while the owner speaks, shows what AIRI heard, and sends the text as a message', async () => {
    const { screen, line } = await openChat()
    const { track } = giveMicrophone()
    await screen.getByRole('button', { name: 'Speak' }).click()
    await expect.element(screen.getByText('Listening…')).toBeVisible()

    // Two bytes for each sample, so this is 0.3 seconds.
    await expect.poll(() => line.recording?.bytes).toBeGreaterThan(PHONE_VOICE_RATE * 2 * 0.3)
    void line.airi.emit(phoneHeard, { id: line.recording!.id, text: 'Good' })
    await expect.element(screen.getByText('Good', { exact: true })).toBeVisible()

    await screen.getByRole('button', { name: 'Finish and send' }).click()
    await expect.poll(() => line.requests).toEqual([['sealed', true]])
    expect(track()?.readyState).toBe('ended')
    line.recording!.answer('Good morning')
    await expect.poll(() => line.requests).toEqual([['sealed', true], ['send', { text: 'Good morning' }]])
    await expect.element(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  })

  it('sends nothing after a cancel, and turns the microphone off', async () => {
    const { screen, line } = await openChat()
    const { track } = giveMicrophone()
    await screen.getByRole('button', { name: 'Speak' }).click()
    await expect.poll(() => line.recording?.bytes).toBeGreaterThan(0)

    await screen.getByRole('button', { name: 'Drop the recording' }).click()
    await expect.element(screen.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await expect.poll(() => track()?.readyState).toBe('ended')
    line.recording!.answer('Never mind')
    await expect.poll(() => line.requests).toContainEqual(['dropped', true])
    expect(line.requests).not.toContainEqual(expect.arrayContaining(['send']))
    expect(screen.getByRole('alert').query()).toBeNull()
  })

  it('tells why no message went', async () => {
    const { screen, line } = await openChat()
    const { open } = giveMicrophone()
    await screen.getByRole('button', { name: 'Speak' }).click()
    await expect.poll(() => line.recording?.bytes).toBeGreaterThan(0)
    await screen.getByRole('button', { name: 'Finish and send' }).click()
    line.recording!.answer('')
    await expect.element(screen.getByRole('alert')).toHaveTextContent('AIRI heard no speech')

    open.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'))
    await screen.getByRole('button', { name: 'Speak' }).click()
    await expect.element(screen.getByRole('alert')).toHaveTextContent('Allow it in the site settings')

    open.mockClear()
    line.show({ hears: false })
    await screen.getByRole('button', { name: 'Speak' }).click()
    await expect.element(screen.getByRole('alert')).toHaveTextContent('Settings > Modules > Hearing')
    expect(open).not.toHaveBeenCalled()
  })
})

describe('the place of the character', () => {
  it('stays on the PC until the owner calls her', async () => {
    const { screen, line } = await openChat({ place: 'pc' })
    await expect.element(screen.getByRole('textbox', { name: 'Message' })).toBeVisible()
    expect(screen.getByTestId('scene').query()).toBeNull()

    await screen.getByRole('button', { name: 'Call here' }).click()
    await expect.poll(() => line.requests.map(request => (request as [string])[0])).toEqual(['call'])

    line.show({ place: 'phone' })
    await expect.element(screen.getByTestId('scene')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Call here' }).query()).toBeNull()

    line.show({ place: 'pc' })
    await expect.element(screen.getByTestId('scene')).not.toBeInTheDocument()
  })

  it('keeps the chat when the phone cannot draw her', async () => {
    const { screen } = await openChat()
    await screen.getByTestId('scene').click()

    await expect.element(screen.getByRole('alert')).toHaveTextContent('No graphics')
    await expect.element(screen.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await screen.getByRole('button', { name: 'Try again' }).click()
    await expect.element(screen.getByTestId('scene')).toBeInTheDocument()
  })

  it('chats with a model of another kind, without the 3D view', async () => {
    serve({ registered: true, character: { language: 'ja', model: { id: 'live2d', name: 'Hiyori', format: 'live2d-zip' } } })
    const screen = await openPage()

    await expect.element(screen.getByRole('textbox', { name: 'Message' })).toBeVisible()
    expect(screen.getByTestId('scene').query()).toBeNull()
  })
})

describe('the line to AIRI', () => {
  it('connects again after a loss, and keeps the conversation in view', async () => {
    const { screen, line } = await openChat()
    void line.airi.emit(phoneChatChanged, { lines: [{ id: '1', role: 'user', text: 'Good morning' }] })
    await expect.element(screen.getByText('Good morning')).toBeVisible()

    line.close(1006)
    await expect.element(screen.getByText('Connecting to AIRI again…')).toBeVisible()
    await expect.element(screen.getByText('Good morning')).toBeVisible()
    await expect.poll(() => FakeLine.all.length, { timeout: 3_000 }).toBe(2)
    await expect.element(screen.getByText('Connecting to AIRI again…')).not.toBeInTheDocument()
  })

  it('waits for the owner when another page took the line', async () => {
    const { screen, line } = await openChat()
    line.close(PHONE_LINE_CLOSED.taken)

    await expect.element(screen.getByText('This page is open on another screen')).toBeVisible()
    expect(FakeLine.all).toHaveLength(1)
    await screen.getByRole('button', { name: 'Use this screen' }).click()
    await expect.element(screen.getByRole('textbox', { name: 'Message' })).toBeVisible()
    expect(FakeLine.all).toHaveLength(2)
  })

  it('goes back to the registration when the owner removes this phone', async () => {
    const { screen, line } = await openChat()
    line.close(PHONE_LINE_CLOSED.removed)

    await expect.element(screen.getByText('This phone is not registered')).toBeVisible()
  })
})

describe('hermes on the phone', () => {
  const approvals: PhoneApproval[] = [
    { id: 'a', kind: 'hermes', action: 'rm old.txt', reason: 'Removes a file', request: 'Clean the folder' },
    { id: 'b', kind: 'computer', action: 'Click the button' },
  ]
  const task: PhoneTask = { id: 't', request: 'Clean the folder', status: 'question', startedAt: 0, question: { text: 'Which folder?', choices: ['Downloads', 'Desktop'] } }

  it('allows an action of hermes, and can only refuse an action on the desktop', async () => {
    const { screen, line } = await openChat({ approvals })
    const hermes = screen.getByTestId('approval-hermes')
    const computer = screen.getByTestId('approval-computer')
    await expect.element(hermes).toHaveTextContent('rm old.txt')

    await hermes.getByRole('button', { name: 'Allow once' }).click()
    expect(computer.getByRole('button', { name: 'Allow once' }).query()).toBeNull()
    await computer.getByRole('button', { name: 'Refuse' }).click()

    await expect.poll(() => line.requests).toEqual([['decide', { id: 'a', approved: true }], ['decide', { id: 'b', approved: false }]])
  })

  it('answers a question with a choice or with own words', async () => {
    const { screen, line } = await openChat({ tasks: [task] })
    const card = screen.getByTestId('question')
    await card.getByRole('button', { name: 'Desktop' }).click()
    await card.getByRole('textbox').fill('Documents')
    await card.getByRole('button', { name: 'Answer' }).click()

    await expect.poll(() => line.requests).toEqual([['answer', { id: 't', answer: 'Desktop' }], ['answer', { id: 't', answer: 'Documents' }]])
  })

  it('stops a task only after a second press', async () => {
    const { screen, line } = await openChat({ tasks: [{ ...task, status: 'running', question: undefined, step: 'terminal' }] })
    await screen.getByRole('button', { name: 'Open the tasks of hermes (1 running)' }).click()
    await screen.getByRole('button', { name: 'Stop', exact: true }).click()
    expect(line.requests).toEqual([])
    await screen.getByRole('button', { name: 'Stop the task' }).click()

    await expect.poll(() => line.requests).toEqual([['stopTask', { id: 't' }]])
  })
})
