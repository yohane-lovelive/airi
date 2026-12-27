# Living companion

Status: accepted

Japanese version: [2026-12-25-living-companion.ja-JP.md](2026-12-25-living-companion.ja-JP.md)

## Context

The owner keeps AIRI on the screen all day. On 2026-12-25, the owner said that AIRI satisfies less than other AI companions in this use.

A resident character is silent for most of the day. Before this ADR, AIRI had little to show in that time:

- The body had one idle motion, breath, blinks, and a gaze. In one minute without a talk, the posture stayed the same.
- The character noticed the owner only with words, and only about each 15 minutes.
- [ADR 2026-10-28](2026-10-28-autonomous-character-perception-and-missions.md) computed a mood. It changed the time and the type of a line only, and a restart cleared it.
- Only a Live2D model moved to music.
- The memory kept facts, and the owner had nothing of the shared days to read.

The owner accepted five parts: life in silence, reactions without words, a mood that shows and lasts, a diary, and time together.

## Decision

### Rules for all parts

- A part that needs no model call and hears nothing is on by default. These are the idle life and the mood.
- The diary calls a model, and the music setting listens to the sound of the PC. Both are off by default.
- The character never gets sad or blames the owner because the owner was away. Time only brings the mood back to normal.
- A commentary does not change. The idle life rests while a commentary runs.
- Model files and motion files stay out of the repository. All new motions are code.

### Idle life

- `stepIdleLife` of `core-agent` decides once each second. It is a pure function, and it calls no model.
- While nobody talks, the character does one small thing after a pause of 20 to 60 seconds. The owner can make the pauses longer or shorter.
- She chooses from ten actions: stretch, yawn, look around, tilt the head, cross the arms, read, look at a phone, hold the hands behind the back, hum, and doze.
- The time of day, the energy, the mood, and the work of the owner change the weights. The last three actions do not come again.
- Speech, a thought, a commentary, and an owner who types in the chat stop an action. The character then stands for 6 seconds before the next one.

She reacts to the owner without words:

| Trigger | Reaction |
| --- | --- |
| No input for 10 minutes, or a screen lock | Yawns, then sleeps |
| The owner comes back | Wakes and waves |
| One hour of use without a break of 5 minutes | Leans forward and looks worried |
| The app in front or the scene changes, while the screen perception is on | Glances at it, at most once in 3 minutes |

- `stage-shared/body-motion` holds the actions as key poses (`idle-actions.ts`) with a face and a hand prop. The VRM and MMD renderers play them through the gesture layer.
- A Live2D model has no action of this kind.

### Mood

- `mood.ts` of `core-agent` replaces the mood of the inner state. It holds a `feeling` and a `temper`, both from -1 to 1.
- The feeling is the mood of now. Its distance from the mood of the day halves in one hour.
- The temper is the mood of these days. It halves in 48 hours.
- Each day also moves the character by at most 0.25. The number comes from the character and the date, so it is stable for the day.
- An owner message and the emotions of her own lines move the mood. No model call reads it.
- `useMoodStore` keeps the mood of each character on the device, so it goes on after a restart.
- Four things show the mood: the resting face, the posture (`BodyBearing`), the choice of idle actions, and one sentence in the context of a reply. An ordinary mood adds no text.
- The sentence tells the model not to name the mood without a question, and never to make the owner feel guilty.

### Diary

- A diary has one entry for each character and day at most. A day ends at 4:00.
- `useDiaryWorkStore` checks once each minute on the leader. From 22:00, the character writes after 30 quiet minutes. A day that ended gets its entry at the next start of the app, for two days.
- A day without words of the owner gets no entry.
- The request holds the conversations of the day and the shared missions, 16 000 characters at most. Lines of a commentary fill only the rest of the space.
- The prompt allows only what the log holds. It forbids invented events, blame, loneliness, and secrets.
- The model answers with the `write_diary` tool: a text, and one topic for the next talk.
- The system prompt of the owner's conversations holds the two newest entries. The topics also become seeds for lines that the character starts.
- The entries stay on the device. The owner can read and delete them in Settings > Modules > Diary.
- The work needs the switch for automatic responses, because the owner uses it to stop model calls.

### Time together

- **Video.** The mission `watch-together` is a screen talk with `video: true`, see [ADR 2026-12-21](2026-12-21-screen-talk-mission.md). The talk interval is two times longer, and a rest of 90 seconds follows a line. The notice asks for reactions with the face and the body, and for few words. It adds no topics from outside the video.
- **Work.** After 10 minutes of work of the owner, reading gets more likely and humming gets less likely.
- **Music.** `MusicSway` reads the tempo from the beats of Beat Sync, and moves the body with it. It starts after 5 beats that keep time, so speech and game sounds do not start it.
- The setting "Sway to music" keeps Beat Sync on after a restart. Beat Sync analyses the sound on the PC, and it stores and sends nothing.
- The sway stops while the character speaks, so she does not move to her own voice.

## Consequences

- A silent character moves, notices the owner, and shows a mood, at no model cost.
- The diary costs about one model call each day.
- During a video, a missing input does not mean that the owner left. So the character does not sleep, and no welcome back comes.
- The desktop app reads the idle time of the system. The web app reads the input of its own page, so the owner counts as away while another window has the input.
- The Unity stage and a spatial display do not show the actions, the posture, the face of the mood, or the sway yet. Their character walks and sits, and the two motions need one owner first.
- The character cannot sit in the desktop window. Without a seat, the pose looks like floating.
- The speech voice does not follow the mood.

## Test plan

- `packages/core-agent/src/autonomy/idle-life.test.ts`: pauses, weights, no repeat, sleep and return, long work, a glance, a video, and a stop on speech.
- `packages/core-agent/src/autonomy/mood.test.ts`: both half-lives, the swing of a day, and no sad mood from waiting.
- `packages/stage-ui/src/libs/diary.test.ts`: the day limit, the day to write, the log limit, and the entries of the prompt.
- `packages/stage-ui/src/stores/diary-work.browser.test.ts`: one entry each day, a retry after a failure, and no call while automatic responses are off.
- `packages/stage-shared/src/body-motion/body-bearing.test.ts`: the posture changes without a jump, and the sway keeps the tempo and ignores sounds without one.
- `apps/stage-tamagotchi/src/renderer/composables/use-follow-music.browser.test.ts`: the setting starts Beat Sync, and it does not stop a Beat Sync that the owner started.
- Live check: leave the PC for 10 minutes and come back. The character sleeps, wakes, and waves.
- Live check: play a song with a clear beat while "Sway to music" is on. The body moves with it after some seconds.
