# Core Agent

`@proj-airi/core-agent` owns scheduling, context composition, tool rounds, and generation events. Stage applications provide persistence and UI through its ports. Provider registration and configuration belong to `provider-inference`. Authentication and Flux billing belong to the gateway.

## Conversation and protocol projection

`Conversation` contains ordered `Turn` values. `UserTurn` owns user content. `SystemTurn` owns instructions or application context. Its authority distinguishes system instructions, developer instructions, and context data. Application context does not gain instruction authority merely because the application supplied it.

`AssistantTurn` owns an ordered `rounds` array. One round represents one model invocation and all tool executions it requested, including parallel calls. Its content references tool invocations; each invocation owns its call and result once. The provider call id correlates results within that round. Tool reruns use the AIRI invocation id to distinguish repeated provider call ids. A run id refers to a real scheduler execution, not the number of rounds. Imported history has no model-call metadata when that information is unavailable.

`StreamOptions.maxSteps` limits model decision rounds. It defaults to 30. One decision round can contain any number of tool calls. The runtime settles every call in the final allowed round. It then stores `AssistantTurn.stopReason` and emits `StreamEvent` with `type: 'step-limit'`. The checkpoint does not report business completion. A later request can continue from its exact tool receipts. Set a larger value for tasks that need more model decisions. Do not add a tool-count limit to enforce this policy.

`ProviderContinuation` stores each protocol's own SDK message type: Chat `Message[]` or Responses `ItemParam[]`.

`streamFrom` selects the configured provider capability before request projection. The Chat adapter renders Chat Completions messages. The Responses adapter renders native Items directly from the same context. Chat array compatibility cannot change Responses input. Both projections leave the context snapshot unchanged.

`streamFrom` retries a request up to three times when the provider returns HTTP 408, 429, or 5xx before any stream event reaches the caller. It waits for the `Retry-After` delay when the header is readable, or 3s, 6s, and 12s otherwise. A `Retry-After` longer than 30s fails at once. Other statuses, network failures, and failures after output or tool calls fail at once, so text and tool side effects never repeat. `abortSignal` also cancels a pending wait.

When a caller supplies `resolveStep`, `streamFrom` reads current settings before each model request. It resolves the first request before projecting the conversation. A continuation scope change starts a new SDK stream. Completed rounds and usage remain in one assistant turn. The callback returns the current tools and header overrides for each request.

`prepareConversation` runs before every provider request, including tool continuations. It receives the original context plus every settled generation round.
Its target includes the resolved request, native continuation scope, and `measureContextBytes` for context and current tool schemas.
The byte measurement uses the protocol projection and current system prompt. It is not a provider token count.
The callback returns a request copy. Stored history and complete generation records stay unchanged.
Stage also uses this callback for audio projection and conversation Compact.

Stage defaults Compact to Off. Each model request measures its projected messages and tool schemas.
OpenAI Responses can count tokens for that same input. Chat Completions uses a local estimate.
A slow or unavailable count falls back to the local result. Opaque audio, files, and encrypted state have no local estimate.
When the model window is known, tokens set the soft threshold. Byte measurements serve as a scheduling fallback.
Each resolved model supplies its catalog context window and output limit, when available.
The estimated soft threshold subtracts the request output cap and a safety margin from that window.
Without an explicit output cap, the policy reserves up to 4,096 tokens from the declared model output maximum.
The safety margin is 5%, at least 256 tokens, capped at one quarter of small windows.
Each remaining token allows one text byte. This estimate is not a tokenizer bound or measured usage.
Without window metadata, the fallback schedules compaction at 256 KiB.
Explicit vision support separates inline image bytes from text and tool-schema bytes.
Missing vision metadata counts image bytes toward the soft threshold. PDF and ordinary text remain in it.
Images still consume provider context. The provider is authoritative about image and actual token limits.
Provider context errors after tool execution stop the run without automatically replaying settled tools.
Synchronous and Background scheduling use the same soft threshold and projection.
Both modes share snapshots, summary generation, delta merging, and stale-result checks.
Changing modes invalidates only summary work. It does not cancel tool execution.
The background model receives a frozen prefix with no tools. New rounds continue while its summary runs.
A matching prefix can merge its summary with later content. Changed prefixes, cancellation, session clear and provider changes discard stale work.
Owner messages, Host notices, tool identities, arguments and text receipts remain exact. Old images and assistant narratives become context-level summaries.
Pending, failed and opaque rounds stay intact. A counted retained floor must fit after the output reserve.
Estimates guide Compact scheduling and context inspection. Request admission uses provider or local tokenizer counts.
An ineffective summary suppresses its exact prefix. Newly eligible observations can start a different snapshot without retrying the failed job.
The estimate does not certify the provider's token window or the factual accuracy of a model summary.

`contextCompaction` records the compression status, the summarized rounds, and the model-decision and tool-call identities that remain.
It stores no authorization and no execution state.
Compact does not mark an unverified task complete.
It does not grant execution permission.
A delivered input or a zero exit code stays unverified after compression.
A real-model run has not shown that Compact keeps the goal and the unverified work.

The chat orchestrator forwards a send's `resolveStep`. It appends that send's system prompt supplement, including sticker instructions, to each resolved prompt.

To cap each request's output, set `StreamOptions.maxTokens`. Chat sends `max_tokens`, and Responses sends `max_output_tokens`.
A `resolveStep` cap overrides the caller's cap. If the step omits its cap, the caller's cap applies.
If both omit it, the provider's default applies.

The cap applies to each tool continuation, not the whole turn. Providers enforce the value and define how reasoning tokens count.
This option adds no UI setting.

```ts
await streamFrom({
  model: 'selected-model',
  chatProvider: selectedProvider,
  conversation: {
    turns: [{
      id: 'input-1',
      type: 'user',
      content: [{ type: 'text', text: 'Hello' }],
    }],
  },
})
```

The existing session store uses Chat-shaped UI records. The orchestrator decodes those records at the storage boundary, then composes runtime context as structured segments. Chat sends, vision inputs, and Spark notifications use the same generation contract. Hooks and the plugin bridge receive a separate display projection. That projection is text-only and excludes native continuation data and media payloads. Images, audio, and files become labels, including tool results.

Runtime context keeps one bucket per writer. `replace-self` replaces the writer's entries, and `append-self` adds an event.
`removeWriter()` removes one writer's entries, for example after its module leaves.

## Turn history

`getContextWindow` limits conversation turns, including the current input's turn. Each turn contains a user group and its assistant replies and tool exchanges.
Consecutive messages from the same role stay together, including groups joined by manual deletion. System messages do not count toward the limit.
When the limit is exceeded, the newest `ceil(limit * 0.9)` turns remain. The retained start stays fixed until the limit is exceeded again.
The runtime scans backward through the needed turns instead of rebuilding an index for all saved history on each send.
An omitted limit or `-1` keeps all history. `0` sends only the current input and system messages. Saved chat records stay intact.

After all SDK steps settle, `onGeneratedTurn` receives the new `AssistantTurn`. Each round records model usage, its finish reason, tool invocations, and native continuation data. SDK input snapshots define round boundaries; message roles do not define runtime rounds.

The generated turn contains settled rounds. It is stored under the existing `generationTranscript` history key. A step-limited turn keeps `stopReason: { type: 'step-limit', maxSteps, completedSteps }`. Its provider projection adds `goalState: 'not-verified'`. Continuation does not treat the checkpoint as a completed task. Live deltas still use the existing stream event contract. An interrupted execution does not store a generated turn. If it produced visible output, local Chat history preserves that output with `interrupted: true` so the user can read and retry it.

A stored assistant message has `createdAt` from when it started and `completedAt` from when it stopped receiving output, at its end or at its interruption. Windows that do not run the generation use `completedAt`, for example to time how long a reply shows.

The adapter preserves SDK continuation data without parsing nested provider fields through local schemas. It checks the outer array before replay. Its scope contains provider identity, endpoint, model, and conversation. Credentials and request headers do not change this scope. A protocol or scope change projects round content. Unknown native content records a projection issue without removing the original payload or other readable items. Cross-protocol projection reports that issue instead of silently omitting content. A local tool-result edit invalidates native data for that round and later rounds that used the old result. Cancelled or failed generations do not commit a generated turn. A step-limited generation commits its settled checkpoint with `AssistantTurn.status: 'completed'` and a separate `stopReason`. Tool executions within that turn can still report failure.

Local history preserves complete turns and visible output from interrupted turns. Interrupted records stay on the device because the cloud wire format cannot preserve their incomplete state. Cloud chat sync currently transfers completed text and does not restore native continuation on another device.

## Responses API

A provider resolves a discriminated `GenerationRequest` before context projection. The adapter owns its wire format and SDK event conversion. The adapter uses `@xsai-ext/responses` with `store: false`. Its tool loop stops when the model answers without a tool call.

The current Responses adapter supports text, images, file data or URLs, refusals, and function calls. It rejects audio input and provider file IDs. It supports provider-executed web search alongside local function tools. Search records remain in native continuation. Citation events and portable text retain source URLs and offsets. Incomplete responses and EOF before a terminal event fail the generation. Session cancellation aborts the active provider request.

Realtime transport is not implemented. A future session adapter can project the same context, but must define continuous input, interruption, and session ownership separately.

## Host send options

`ChatOrchestratorSendOptions` carries what the host decides for one send:

- `scene` marks a reply to an external scene, for example a Discord channel. It never speaks.
- `background` marks work beside the conversation, for example a recipe task. It never speaks.
- `notice` sends text that is not owner speech, for example a finished task. History stores it with `notice`, and requests mark it with its source. The reply carries `proactive`.
  With `transient`, only that request reads the notice, and history keeps the reply alone. Autonomous turns use it, so silent turns leave no trace.
  With `endMarker`, the reply ends at that marker. When a model writes on after it, the runtime stops the request, drops the text, and calls `onReplyCut`. `initiativeEndMarker` names the marker of an autonomous turn.
- The runtime ends each system prompt with `FINAL_ANSWER_RULE`. Without it, `gpt-6-luna` wrote its line as a progress message of its API and then wrote on. [The ADR of 2026-11-14](../../docs/ai/adr/2026-11-14-autonomy-one-model-relay-decision.md) has the measurements.
- `skills` stores invoked skill steps with the owner's message. Later requests project them after that message.

The stream context carries `speaks`. Only a send that is neither `background` nor `scene` speaks.

## Identity

With `getSystemPrompt`, each run reads the identity of its own session when it starts. Stored system messages are skipped.

With `projectHistory`, the host shortens the history of each request, for example to a summary and the recent messages. The stored history stays whole. The summary goes after the system prompt as a context turn.

## Recipes

A recipe is a skill with `instructions` steps. `usableRecipes` keeps enabled and approved recipes.
`matchKeywordRecipes` finds recipes whose keyword appears in a message. `isBackgroundRecipe` tells whether a recipe runs in its own session.
A decision recipe has a `decision` instead of steps. `decisionOptions` numbers its answers, and `judgeDecision` returns the action of the answer that the model picked.
`MODEL_DECIDES_STEPS` are instructions that let the model decide what each run does from the recipe's purpose.

## Initiative

The initiative policy decides when the character starts speech without an owner message. It is the Step 0 policy core of [the autonomy ADR](../../docs/ai/adr/2026-10-28-autonomous-character-perception-and-missions.md).
All functions are pure. The host passes the time, a random source, and the state, and it keeps the returned state.

- `observeInitiative` applies an event: a detector event with a salience, an owner message, a finished turn, or a mode change.
- `decideInitiative` runs on a host timer. It returns `wait` with a reason, or `turn` with a trigger and an optional speech type hint.
- `isSpeechStale` tells the host to drop speech before playback, after owner input or a newer salient event.
- `initiativeReadout` reads what the policy sees at a time, without a decision: the drive and its parts, the threshold, the inner state, the gate reason, and the pace. An inspector shows it.
- `requestRhythmTurn` starts a turn of the daily rhythm, a greeting or a welcome back, without the drive. The gates still hold it. `dayPartOf` names the part of the day. At night, the threshold is higher and quiet speech types come more often.
- `resolveInitiativeOptions` fills owner settings with defaults: intervals, quiet hours, and the daily turn budget.
- `initiativeNoticeText` writes the situation block of one turn: the reason, the time of day, the time since the last messages, the hint, the current topic, a few topic ideas, the screen with its attached frames and events, the open intentions, and the last three autonomous lines. It marks text on the screen as data, never an instruction. It asks the model to end its line with a `<|TOPIC ...|>` label, and the orchestrator stores the label on the reply as `topic`. It asks for the character's own voice in every length, and outside commentary it lets a new topic come from what the character likes.
- `addTimelineNotes`, `setTimelineScene`, `timelineNotesToSummarize`, and `applyTimelineSummary` keep the screen timeline. `timelineMarkerFrom` reads the `<|NOTE ...|>`, `<|SCENE ...|>`, and `<|CAST ...|>` markers, and the orchestrator reports them through `onTimelineMarker`. `setTimelineCast` keeps the cast of the scene: who the owner plays, the allies, and the opponents. The notice of a turn about the screen gives it back, so a line can name the characters.
- `currentTopicThread` finds the thread of the newest autonomous lines and its heat. `pickTopicSeeds` draws seeds far from the recent topics, and `calendarTopicSeeds` gives seeds from the date. `topicVariety` measures `distinct-2`, the speech type entropy, and the similarity of consecutive topics. Each one takes a `TopicSimilarity`. The default `bigramSimilarity` compares character pairs until embeddings exist.
- `createIntention` and `openIntentions` check intentions: notes of what the character wants to do later. `INTENTION_LIMITS` has their count and time limits.
- `applyTalkLevel` and `talkControlEffect` turn the owner's words, for example "be quiet for 30 minutes", into a quiet time and an interval factor.

The drive is event pressure plus boredom plus a small part for each open intention. Pressure decays, and salience counts squared. Boredom grows by 1 per boredom interval of quiet.
A turn starts when the drive passes a threshold. Low energy and the night raise the threshold of idle talk, and a random jitter changes it once per cycle. A mission that the owner started keeps its pace, and a new commentary opens after about a fifth of its interval.
Each autonomous line without an owner message makes the idle interval longer, up to 3 times. `unansweredIntervalFactor` gives the factor.
Gates stop a turn in this order: owner input and its grace time, speech playback, a running turn, a commentary that cannot see its window, quiet hours, the owner's quiet time, the daily budget, and the refractory time. The quiet hours and the daily budget do not stop a mission that the owner started.
In solo talk, the owner only listens. The character talks on its own after a short pause, asks no questions, gets no follow-up turns, and a line without an answer does not slow it.

```ts
const options = resolveInitiativeOptions(settings)
let state = createInitiativeState(initiativeTimeFrom(new Date()))

// Each second, on the renderer leader.
const result = decideInitiative(state, host, initiativeTimeFrom(new Date()), Math.random, options)
state = result.state
if (result.decision.kind === 'turn') {
  // Start one model call with result.decision.speechType as a light hint.
  // Before playback, check isSpeechStale(state, host). Then report the outcome.
  state = observeInitiative(state, { type: 'turn-finished', outcome: 'spoke' }, initiativeTimeFrom(new Date()), options)
}
```

Use it to start autonomous turns and to compare policy settings. Do not use it for missions that must speak at a time, for example reminders. The mission rules below handle them.

## Mood and idle life

`src/autonomy/mood.ts` keeps the mood of a character, and `src/autonomy/idle-life.ts` decides what the character does while nobody talks. [ADR 2026-12-25](../../docs/ai/adr/2026-12-25-living-companion.md) describes both.
All functions are pure and call no model. The host passes the time and keeps the returned state.

- `moodAt` reads the mood at a time. Time only brings it back to normal, so waiting never makes a character sad.
- `moveMood` applies an owner message or an emotion of a line. `moodText` gives a reply one sentence about the mood, or nothing for an ordinary one.
- `stepIdleLife` returns the action to play now. The renderer owns the motion, so it tells the length with `startedIdleAction`.

Use them for the behavior of a resident character. Do not use the mood to decide what a line says.

## Missions

A mission is an owner instruction that code carries out later with the voice of the character. The templates are `reminder` (step 1 of the autonomy ADR) and `small-talk` (step 2b-2b).
All functions are pure. The host passes the time and keeps the returned missions.

- `MISSION_TEMPLATES` describes each template and its values for the mission tools.
- `createReminder` checks the request from the model. It refuses a past time, a time more than one year ahead, and an empty text. A refusal has a reason for the model.
- A reminder starts at a local clock time (`at`) or some minutes from now (`after`). Code counts `after` from the real time, to the second.
- A reminder runs once, daily, on weekdays, weekly on chosen days, or at an interval of 15 minutes to 24 hours. A repeated reminder whose first time has passed starts on its next run.
- `collectDueMissions` sorts due runs into on time, missed inside the age limit, and expired.
- `settleMissionRun` moves a mission past its run. A repeated reminder skips the runs that the app missed while it was closed.
- `deliverReminder` makes sure that the owner hears a reminder: the model, one more try after an empty reply, then a fixed text without a model call.
- `reminderNoticeText` and `missedRemindersNoticeText` write the notices. All missed reminders of one start share one notice.
- `createSmallTalk` starts small talk for 5 to 120 minutes. One small talk runs at a time. `activeSmallTalk` finds it, and `smallTalkPastLimit` finds small talk past its time limit. `SMALL_TALK_LIMITS` has the pace: a 2-minute idle interval and a 45-second rest.
- `createCommentary` starts commentary on the window of one app for 5 to 180 minutes. `createScreenTalk` starts a talk about the window, and its `video` makes it a video that they watch together. `activeForegroundMission` and `activeCommentary` read the foreground missions, and `runningPastLimit` finds every running mission past its time limit. `commentaryIntervalFactor` paces commentary by the screen activity, and `decideInterruption` tells whether a new event cuts the current line.
- `createWatch` starts a watch of one named region (`WATCH_REGIONS`, `regionBox`) for 5 to 360 minutes. `shouldCheckWatch` tells when a check goes out, `watchCheckInstruction` writes the check turn, and `watchNoticeText` the notice of a yes.
- `stopMission` ends any mission with a reason: `time`, `owner`, `away`, `quiet`, `target-closed`, or `condition`. A running mission at its time limit and a watch whose condition held are `done`, and every other end is `stopped`.

A notice with `mustSpeak` asks the model to speak, and only reply text counts as a reply. A notice with `reply` streams that text with no model call, so history, speech, and expressions work as for a model reply.

`src/autonomy/simulation.ts` runs the policy against synthetic event streams with a fake clock and a seeded random source. `simulation.test.ts` checks the metrics of the ADR, for example turns per minute, silence share, and speech type entropy.

## Decision model

`createGeminiDecisionClient` calls Gemini Decision 1, a model that judges and writes no text. Autonomous speech asks it before a call of the chat model, for example whether the screen shows a moment to speak.
A yes or no question gives the chance of yes, and a choice gives the best option and the chance of each option. The host gives the API key and can give its own `fetch`:

```ts
import { createGeminiDecisionClient } from '@proj-airi/core-agent'

const client = createGeminiDecisionClient({ apiKey: () => key })
const { answers } = await client.decide(
  [{ type: 'text', text: 'Two frames follow.' }, { type: 'image', data: before, mimeType: 'image/jpeg' }, { type: 'image', data: now, mimeType: 'image/jpeg' }],
  { react: { type: 'noul', instructions: 'Did something happen that a friend would speak about?', criteria: { true: 'A clear event happened.', false: 'The same state goes on.' } } },
)
if (answers.react.probability >= 0.7)
  startLine()
```

The questions of one request cannot see each other. Compare numbers and times in code, and give the model the result as a named value. A choice about what to do next reads text only, because an image pulls the choice toward what the image shows.
The client does not retry. `DecisionRequestError` carries the HTTP status, so the caller can wait after 429.

The screen gate is the first use of the decision model. `SCREEN_GATE_QUESTION` asks whether something happened that a friend beside the owner speaks about. `screenGateInput` gives its material: the frame of 2 seconds ago, then the current frame, both at low resolution. `SCREEN_GATE` has the step of 2 seconds and the threshold of 0.7. The gate trace of `evals/autonomy-replay` measures the question on a recording, so run it again after a change of the words or the threshold.

The roster watch is the second use. `SCREEN_ROSTER_QUESTION` asks whether the screen lists the names of who takes part, for example a loading screen. `SCREEN_ICON_LIST_QUESTION` finds a list that shows each character by an icon, for example a scoreboard, and such a list gets no read. `SCREEN_LOOK_QUESTIONS` holds the three questions, so one request asks them about the same two frames. `observeRosterLook` tells when the chat model must read the cast of the scene from such a screen, and `castReadNoticeText` builds the notice of that turn without speech. The reply copies the list of the screen in groups, each entry as `Character (player name)`. `castFromRoster` then finds the owner by a player name, takes the group of the owner for the allies, and keeps the cast so far when the roster tells nothing new. The app looks at the screen while a commentary runs. The answer of the gate question starts no turn yet.

## Verify

```sh
pnpm -F @proj-airi/core-agent typecheck
pnpm -F @proj-airi/core-agent exec vitest run src/runtime src/messages src/agents/spark-notify src/autonomy
```

## Type boundaries

Turn types constrain their content. User and system turns cannot contain execution rounds. Only assistant rounds own tool invocations.
Files have exactly one source. SDK output and restored continuation enter through protocol boundaries.
The public stream event union has no `any` branch. Protocol adapters translate SDK events into this contract.
The scheduler commits a generated turn only after transport, local tools, and event consumers complete.
Source links remain separate from speech text and survive local history persistence.

## Chat stickers

A host can supply `stickers` in the send options. Each entry has an `id` and a model-facing `description`. Hosts include image names and emotion tags in that description.
The queue copies the catalog when the request is submitted, alongside its provider identity and system prompt supplement.
Concurrent sessions and queued sends retain their own catalog. The runtime adds its marker instructions to that request's system prompt.
An absent or empty catalog disables sticker output and adds no prompt instructions.

The existing marker parser accepts `<|STICKER id|>` across stream chunks. It also ends a marker that the model closed with `|` or `>` alone at a line break, at the next marker, or at the end of the text.
The runtime stores at most one known ID as a `ChatSlicesSticker` per reply.
Unknown IDs are ignored. Sticker markers never reach literal speech or special-token hooks.
Other special markers retain their existing behavior. A reply can contain text, a sticker, or both.
The host renderer resolves the ID to local artwork. The core has no image assets, URLs, storage, or model dependencies.

## VoiceController

The implemented coordinator is `VoiceController`. It composes audio primitives with transcription, trusted plugins, submission, and named response interruption.
Use it for conversation lifecycles. Use pipelines-audio directly for an independent recording attachment.
Browser resources stay in audio adapters. Character selection and persistence stay in application adapters.

```text
src/voice/
├── index.ts         # The public voice API. Import from the package root, not from these files.
├── controller.ts    # VoiceController and its options
├── interruption.ts  # Interruption receipts and the durable interruption event
├── turn.ts          # TurnRef and turnKey
├── input/           # One speech input: admission, capture, transcript, end detection, submission
├── output/          # VoiceResponse and ordered SpeechStream producers
├── plugins/         # Trusted plugin types, installation, and per-input watchers and finalization stages
└── policy/          # Voice events, input revisions, the rule engine, and first-party rules
```

`input/` and `output/` do not import `controller.ts`. `plugins/` reads input types but never the controller.

```ts
const voice = new VoiceController({
  audio,
  transcriber: ({ inputId, sessionId }) => hearingFor(sessionId, inputId),
  submit: (input, signal) => saveDraftOrSubmit(input, signal),
  speech: turn => speechOutputFor(turn),
  recordInterruption: event => agent.receiveInterruption(event),
})

const input = voice.beginInput({
  sessionId,
  interruptTurns: [currentTurn],
  start: { kind: 'after-silence' },
})

// The release control calls end. Provider final output and finalization stages can then finish.
const result = await input.end()
```

- `SpeechInputAttempt` exists during playback fade and until the source delivers audio, which includes microphone permission.
- `SpeechInput` exists after capture admission. It holds the transcript document: raw text, corrected text, and speaker evidence.
- `end()` completes recording. `cancel(reason)` rejects later publication from the attempt.
- `interrupt({ turns, cause })` targets named responses and reports silence separately from agent delivery.
- The notification receiver deduplicates by event ID. Its acknowledgment means durable receipt, without another user message or response.
- `audio` is a shared `AudioInput`. Attempts and plugins subscribe to it. The controller never closes it.
- `replaceAudio(input)` cancels active attempts and moves plugin observations to the new input.
- A transcriber receives continuous PCM. An adapter that needs a file or a MediaStream converts the PCM itself.
- After `end()`, the provider must close its transcript within `transcriptionTimeoutMs` (30 s by default). Otherwise the input fails at the `transcription` stage.

### Trusted plugins

A plugin gets one `onXxx` hook for each stage of a turn, and the audio of both sides for its whole life:

| API | Runs |
| --- | --- |
| `onInput(install)` | Once for each accepted speech input. It gives `watch` and `finalize`. |
| `onOutput(install)` | Once for each response that speaks. It gives the speech events of that response. |
| `input.observe(window, run)` | For the life of the plugin, on windows of the microphone. |
| `output.observe(window, run)` | For the life of the plugin, on windows of the played speech. |
| `output.connect(node)` | For the life of the plugin, connects a graph node of the platform to the played speech. |

A replaced microphone (`replaceAudio`) or playback (`replacePlayback`) moves the observations and the connections to it.

A speech input has two phases, and a plugin can take part in both.

- While the provider transcribes, the document changes. `watch` runs work for the newest document only, like a language server analysis. A newer key aborts the active run.
- After the provider ends, the text is complete. `finalize` stages run one after another, in plugin installation order. Each stage sees the corrections of earlier stages. Then the host receives the submission.

Use `watch` for speculative work that a stage reuses, so the stage does not wait for a model after the speaker stops.

```ts
voice.use({
  name: 'memory',
  setup(plugin) {
    plugin.onInput((input) => {
      let speculation: { text: string, matches: Promise<Match[]> } | undefined

      input.watch((document, signal) => {
        const text = document.raw.text
        speculation = { text, matches: memory.search({ text, signal }) }
      }, { key: document => document.raw.text, debounceMs: 600 })

      input.finalize(async (ctx) => {
        const text = ctx.document.corrected.text
        const matches = speculation?.text === text ? speculation.matches : memory.search({ text, signal: ctx.signal })
        ctx.attach('matches', await matches)
      }, { timeoutMs: 3000 })
    })
  },
})
```

- `watch` takes a `key`. A document with an equal key keeps the active run. For example, a provider that marks a segment final without new text does not restart the work.
- A stage writes with `ctx.patch(edits)` and `ctx.attach(key, value)`. Writes after the stage ends or times out are rejected.
- A failed stage is reported through `onError` with the stage `finalize`. The next stage still runs. A timeout skips the stage without an error.
- Plugin corrections apply only during finalization. During capture, only a user correction through `correctInput` changes the corrected text.
- `onInput` can be asynchronous. Finalization waits for pending installs.
- `input.control` gives input commands, such as `end`, to a plugin with the `input-control` grant.

VAD, PTT, wake words, speaker models, turn detection, memory search, and rewrite models remain external policy or adapters.
Plugins receive source-tagged windows and scoped controls. They do not receive unrestricted controller access.
Plugins are trusted in-process code. Grants authorize control commands. They are not a sandbox.
Automatic patches use raw word or sentence coordinates and preserve raw history.

### Events and rules

`VoiceController.events` is an eventa context. It carries input lifecycle events (`inputBegunEvent` to
`inputSettledEvent`) and signals, which any plugin can define with `defineEventa`. Projections, such as UI state and
traces, subscribe to it.

Rules decide when an input begins, ends, or is cancelled. A rule is a reducer over voice events. It has no timers and
no side effects, so a test feeds events and checks the commands. A plugin adds rules with `scope.rule(rule)`, emits
signals with `scope.emit(eventa, body)`, and reads them with `scope.on(eventa, listener)`.

```ts
voice.use({
  name: 'voice-activity',
  setup(scope) {
    scope.rule(createSpeechActivityRule({ target: () => ({ sessionId, interruptTurns: [] }) }))
    scope.input.observe({ windowMs: 32, hopMs: 32, scheduling: 'ordered' }, async ({ window, signal }) => {
      const score = await vad.score(window, signal)
      scope.emit(speechActivitySignal, { range: window.range, durationMs: 32, score, discontinuity: window.discontinuity, accepted: true })
    })
    return undefined
  },
}, { grants: ['input-control', 'cancel-input'] })
```

- The engine imposes one event order. An event that a rule emits joins the end of the queue.
- A slow signal returns the input revisions that it read as `readAt`. `context.isCurrent(inputId, readAt)` tells a
  rule whether the result is still current. A revision counts content changes, so the same text in a new provider
  revision keeps a judgement current.
- A rule command runs only with the grant of the plugin that added the rule. For one input, the first `seal` or
  `cancel` wins.
- First-party rules: `createSpeechActivityRule` (VAD begin, silence limit, minimum speech), `createPauseRule`
  (emits `paused`), and `createEndJudgementRule` (seals on a current `complete` judgement).

### Output plugins

`onOutput` runs once for each response that opens. The scope gives the turn, a signal that aborts when the response
closes, the controls of the plugin grants, and these events in order:

| Event | When |
| --- | --- |
| `tts-request` | Synthesis of one text segment starts. It carries `segmentId`, the text, and the chunker `reason`. |
| `tts-result` | Synthesis ends with `audio`, `no-audio`, `cancelled`, or `failed`. |
| `playback-start` | The first audio of the segment is scheduled. |
| `playback-end` | The segment ends, stops, or fails. A stop carries its reason. |
| `token-special` | Playback reaches a special token, for example an expression marker. |

`segmentId` joins the synthesis and the playback of one segment. A streaming provider has no segments: its stream is
one `tts-request`, and each audio part plays with its own ID.

```ts
const voice = new VoiceController<AudioNode>({ playback, speech: turn => speechOutputFor(turn) })

voice.use({
  name: 'speech-level',
  setup(scope) {
    scope.onOutput((output) => {
      output.on('playback-start', () => startMeter())
      output.onDispose(() => stopMeter())
    })
    return undefined
  },
})

// A lip sync worklet hears the played speech after the clip fades and before the user volume.
const lipSync: VoicePlugin<AudioNode> = { name: 'lip-sync', setup(scope) {
  scope.output.connect?.(lipSyncNode)
  return undefined
} }
```

`TNode` is the node type of the platform audio graph. A plugin that needs no graph is a `VoicePlugin`, which installs
on every host. A `VoicePlugin<AudioNode>` installs only on a host whose playback is a Web Audio graph.

### Output without voice input

```ts
const voice = new VoiceController({ speech: turn => speechOutputFor(turn) })
const response = voice.openResponse({ sessionId, turnId })
const acknowledgment = response.openSpeech({ purpose: 'acknowledgment' })
const answer = response.openSpeech({ purpose: 'answer' })

await acknowledgment.write('Let me check.')
acknowledgment.end()
await answer.write(answerText)
answer.end()
await response.finish()
```

Producers can synthesize concurrently. Playback follows their reservation order.
One producer synthesizes 4 segments at the same time. Set `maxRequests: 1` on the output for a server that makes one at a time.
A producer streams its text to TTS by segments. `MarkdownSegmenter` ends a segment after a sentence or a line, only where no formula, code, link, emphasis, or table is open. Then `toSpeechText` reads the segment and removes markdown that has no sound, for example emphasis delimiters, link URLs, and code blocks.
So an answer starts to speak after its first sentence, and a formula that later writes complete is still read as one formula.
Symbols that markdown keeps as text, for example `2 * 3` and `x ~= 3`, stay in the speech text.
TeX formulas, `\ce{}` chemistry, units, and dollar prices are read as words of the sentence language: Chinese, English, Japanese, or Korean.
Tokens such as web addresses and file paths are read as words, in prose, inline code, and link text. For example `https://home.example.com` reads as `https home 点 example 点 com` in Chinese, and `./src/index.ts` as `dot slash src slash index dot ts` in English. Other languages use the English words. Each kind of token has a reader. A token that no reader recognizes stays as written. To add a reading, pass `tokenSpeechPreprocessor({ readers: [myReader, ...defaultTokenReaders()] })`.
Obsidian links read as the text that Obsidian shows. `[[Note|Alias]]` reads `Alias`, `[[Note#Heading]]` reads `Note Heading`, and `![[shot.png]]` reads the word for an image, audio, video, or PDF file. An image without alternative text also reads as an image.
The rules are in [`@proj-airi/speech-transformer-math`](../speech-transformer-math) and [`@proj-airi/speech-transformer-chem`](../speech-transformer-chem), see [the ADR](../../docs/ai/adr/2026-10-20-speech-text-preprocessor.md).
`mathSpeech` is the instance that AIRI uses: the built-in locale packs, with chemistry.

`toMathJson(tex)` returns the MathJSON of a formula without reading it, for tools that inspect formulas.
`options.language` is the BCP 47 code of the voice. The words around a formula or a price select its language first.

`toSpeechText` is a host of preprocessor plugins. The default plugins are `tokenSpeechPreprocessor`, `moneySpeechPreprocessor`, and `mathSpeechPreprocessor`, in that order.
A plugin can have three hooks: `prepare` rewrites the markdown, `formula` reads one formula, and `prose` rewrites a run of text.
To add a reading, pass `preprocessors: [myPlugin, ...defaultSpeechPreprocessors()]`.

```ts
const spoken = toSpeechText(markdown, {
  preprocessors: [
    { name: 'brand', prose: text => text.replaceAll('AIRI', 'ai ree') },
    ...defaultSpeechPreprocessors(),
  ],
})
```

The words of each language are in a locale pack of `@proj-airi/speech-transformer-math`.
To add a language or change one, call `mathSpeech.register(pack)`. A language without a pack reads in English.
Special tokens and flushes keep their position relative to the text.
Cancelling an acknowledgment releases its place without reporting a user interruption.
Whole-turn interruption aborts generation, synthesis, queued audio, and playback for that response.

## Experimental task-scoped Compact (core API only)

Stage does not use this adapter; existing sessions and Compact settings are unchanged.
`TaskScopedCompact` is for callers that **already know the current task**. One foreground agent selects one task in a session; the two lines are the foreground request and the existing background summarizer, not two agents. Task grouping and background scheduling are independent. A new adapter has no selected task, and its summary mode is `off`.

- The host supplies an authoritative `TaskCompactJournal`: a namespaced project and session, a non-reusable session generation, explicitly bound tasks with their **live** evidence revisions, and strictly ordered, task-tagged whole turns. A revision must cover the actual checkout/branch/object and evidence generation relevant to that task, not a title or an old observed hash. Normalize journal rows as JSON data in a stable property order.
- Only system/developer policy may be shared (`taskId: null`). Owner goals, task-local context (including decisions and unanswered questions), and exact tool receipts come from that task's current rows. This adapter neither extracts these facts nor guesses a task for untagged/mixed turns. Host authorization, tools, pending effects and execution stay outside the adapter.
- `select(id)` changes the active working set. `prepare(resolvedCompactRequest, signal?)` projects its complete turns through `ConversationCompact`. A switch aborts the outgoing logical summary job. Only the selected task can apply its immutable-prefix summary at a later request boundary. At most two in-memory compactor caches are retained. Changed foreground inputs during asynchronous measurement require a fresh prepare; a valid background prefix can still merge with an appended tail.
- A pending tool result anywhere in this session or an unsettled host boundary blocks projection. The caller still owns the gap between a returned projection and dispatch. The optional exact token measurement rejects this adapter's oversized returned input rather than dropping receipts; without a trustworthy count this is not a context-window guarantee.
- `await exportHandoff()` yields a **v1 pointer**, not portable Markdown or a saved model prompt. Persist it atomically in a trusted host store. It binds project/session/generation/task/evidence revision, the last visible sequence, and SHA-256 of the visible shared and task prefix. It contains no summary, authority, call parameters, result, or execution state. A fresh adapter can `await restore(expectedTaskId, bytes)` and `prepare(...)`; it re-reads raw records, including the live tail. Missing/replaced records or a changed binding reject restoration. Hashes catch accidental mismatches, not malicious replacement of both host data and handoff.
- After restart the first projection may be longer: summaries are deliberately disposable. The raw journal and live evidence have to be accessible; this is not standalone cross-session memory. The proof currently scans the journal; no token, latency or storage benefit is claimed.

A later Stage adapter needs to attach task identities at ingestion, bind them to user/character/session plus the actual workspace, tag new settled rounds before every provider request, store the pointer separately, and re-check the live selection at dispatch. Do not reinterpret a session's background-job `task` field, authorize from a summary, or enable this over unlabelled legacy history.

The wire tests cover fresh portable records over Chat Completions and Responses. They do not establish isolation for opaque native continuations originally generated from mixed-task prompts. A real host must bind their provenance to the same task and provider, or withhold such histories rather than relabel them.

`ChatOrchestratorRuntime` accepts an optional `contextScope` from its host. It reads only the scoped history and omits shared runtime context.
The host records saved turns and owns the session and provider binding. Before dispatch, core checks the live binding and the payload.
Task-scoped Responses sends portable input without stored continuations or provider-managed tools. Stage does not call this contract.
