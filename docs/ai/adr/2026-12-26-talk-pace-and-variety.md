# Pace, variety, and memory of the character's own talk

Status: accepted

Japanese version: [2026-12-26-talk-pace-and-variety.ja-JP.md](2026-12-26-talk-pace-and-variety.ja-JP.md)

## Context

On 2026-12-26, the owner asked for a better feel of AIRI in five areas. They are the pace of her own talk, reactions to the screen, commentary, solo talk, and talk from older memories.

Measurements of the behavior before this ADR found these causes:

- **Pace.** The policy did not know whether the owner was at the PC. From half to three quarters of the lines started while the owner typed. A line also came every 14 minutes while nobody was there.
- **Video.** A video changes the screen all the time. So the character talked over it as often as over normal work.
- **Screen.** The notice asked for a remark about the screen, and the owner sees the same screen. So the character read out what was open.
- **Commentary.** 13 of 15 lines started with a cry such as "おおっ", and no line asked a question.
- **Solo talk.** 17 lines had about 4 topics, and nearly all of them gave advice. The seeds were one memory and the calendar.
- **Memory.** Three faults hid the older memories. The memory work was off by default. Its tool schemas were not strict, so the provider refused each call. The search by characters gave weight to shared grammar, so it found wrong entries.
- **Lost lines.** The model sometimes closed a marker with `|` in place of `|>`. The parser then dropped the whole reply.

## Decision

This ADR changes parts of [ADR 2026-10-28](2026-10-28-autonomous-character-perception-and-missions.md) and of [ADR 2026-11-02](2026-11-02-long-term-memory-and-recall.md).

### Pace

- The host tells the policy three things: whether the owner is away, busy, or watching something. The runner reads the idle time of the owner every 2 seconds.
- A due line waits while the owner gives input, for 2 minutes at most. It starts in a pause of 4 seconds.
- Idle talk stops while the owner is away. Boredom then goes down to half of the threshold, so no line comes at the moment of the return.
- The owner counts as watching when the screen moves and no input comes for 30 seconds. Idle talk then takes two times longer, and each line is short.
- A nudge after an unanswered line needs a conversation. The owner wrote in the last 5 minutes, or a mission runs.
- No line continues a nudge that got no answer. Only a mission of the owner goes on.
- The current topic follows the replies to the owner too. So she does not return to an old headline after the owner talked about something else.
- A mission that the owner asked for, for example a commentary, does not wait for the owner's input.
- The lines of a commentary do not count as lines without an answer. So the idle talk after it keeps its interval.

### Screen and commentary

- The notice says that the owner sees the same screen. So a line gives a view or a feeling, and it does not report what is open.
- Code draws an angle for each line, for example `tease`, `predict`, `voice`, `look-back`, or `ask`. The speech type limits the choice, and an angle rests for five lines.
- The angle stands near the end of the notice. In the middle of the notice, the model ignored it.
- A commentary line says no score, no kill count, and no other number.
- A new commentary opens within seconds. The rest of 90 seconds after a line of idle talk does not count for it. Her answer to the request does not delay the first line.
- A commentary goes on 8 seconds after a message of the owner. Idle talk waits 30 seconds.
- When the model names an app that has no window of its own and is not in front, the tool names the app in front. The model can then start again with it.
- While a window of AIRI is in front and no other app came in front yet, the window behind it counts as the app in front. An excluded app does not count.
- A commentary also sees its window while a window of AIRI is in front, when no other window is between them. So the owner can ask in the chat and watch without a click on the game.
- The notice names the openings and endings that the last eight lines share, and it rules them out. Short calls and cries count together.
- Code also draws where each commentary line looks, for example the place, one object, the other side, or something new. A focus rests for five lines.
- The notice names the words that three or more of the last eight lines share. This rule stands near the end, after the focus.

### Solo talk

- Code picks one topic and keeps it for 2 or 3 lines. The first line opens the topic, and the last line closes it. This topic segment replaces the thread, the seeds, and the hint of the speech type.
- The seeds come from seven sources: memories, the diary, recent screens, the calendar, the character herself, about 70 everyday topics, and the web. Each source has a fixed share, so a long list does not push the others out.
- The first line also gets the recent topics, and it leaves them behind.
- Player names of the owner are no topic of a talk.
- A topic from the web needs a search. The first line searches, and it tells one thing from the results. Solo talk gets these topics only while the daily limit of its own searches is not used up.
- A line without a topic label does not name the topic of the next line. The seed names it, because a whole line as the topic made the model repeat it.

### Memory

- The memory work is on by default. It costs one or two small model calls after a finished conversation.
- It also reads the other conversations of the last 7 days. So a conversation that the owner left for a new one is not lost.
- Her own lines do not keep a conversation open, and her unanswered lines are not in the transcript.
- A pass reads 60 messages at most. A longer conversation takes several passes, oldest first, so its beginning is not lost.
- The schemas of `report_memories` and `merge_memories` use `strictObject`, as each strict tool needs.
- The model writes each memory in the language of the owner, because the search by characters compares the text.
- The search by characters gives less weight to hiragana and to pairs that many entries share. A weak match does not count.

### Markers

- A marker with a JSON object ends after the object, also when its close is wrong. The text after it is spoken.
- The parser leaves out the citation marks that the model writes after a web search. The chat does not show them, and the voice does not read them.

## Consequences

The measurements of 2026-12-26 compare the behavior before and after this ADR. The pace comes from a simulation of one day with an interval of 5 minutes. The commentary comes from two replays of a recorded match, 15 lines each.

| Measure | Before | After |
| --- | --- | --- |
| Lines for each hour of work, with app switches | 8.1 | 7.6 |
| Lines for each hour of a video | 7.9 | 4.2 |
| Lines for each hour while the owner is away | 4.4 | 0.4 |
| Lines that start while the owner types | 49 to 76 % | 1 to 7 % |
| Commentary lines that fit the screen, as a judge model says | 80 % | 93 and 100 % |
| Commentary lines that start with a cry or the name of the owner | 93 % | 13 % |
| Topics in 20 lines of solo talk | 4 and 5 | 8 and 9 |
| Searches of 40 that give the right memory first | 21 | 28 |
| Wrong memories for each search | 3.0 | 0.7 |

- A line that waits for a pause comes up to 2 minutes later than its interval.
- The character cannot tell a video from another moving screen without input, for example a game with a controller. The pace is then slower too.
- The memory search still compares characters while the memory sync is off. A word with the same meaning but other characters is not found.
- A profile that stored the memory work as off keeps it off. The owner turns it on in Settings.

## Test plan

- `packages/core-agent/src/autonomy/initiative.test.ts`: the wait for a pause, the stop while the owner is away, and the slower pace during a video.
- `packages/core-agent/src/autonomy/talk-ideas.test.ts`: the angles, the segments, the focus, and the overused openings, endings, and words.
- `packages/core-agent/src/runtime/llm-marker-parser.test.ts`: the text after a marker with a wrong close, and the citation marks.
- `packages/stage-ui/src/libs/memory-index.test.ts`: the weights of the search.
- `packages/stage-ui/src/libs/memory-work.test.ts`: the strict schemas, the transcript, and the passes of a long conversation.
- `packages/stage-ui/src/stores/memory-work.browser.test.ts`: the other conversations.
- `packages/stage-ui/src/stores/initiative-runner.browser.test.ts`: the attention of the owner and the topics of solo talk.
- `packages/stage-ui/src/stores/perception-runner.browser.test.ts`: the app in front in place of an app without a window.
- `evals/autonomy-replay`: the replay of a recorded match gives the numbers of the commentary.
