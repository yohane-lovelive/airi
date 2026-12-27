# Screen talk mission

Status: accepted

Japanese version: [2026-12-21-screen-talk-mission.ja-JP.md](2026-12-21-screen-talk-mission.ja-JP.md)

## Context

The owner wants to chat with the character while the character sees a game that the owner plays. Before this ADR, only the `commentary` mission let the character see one window, see [ADR 2026-10-28](2026-10-28-autonomous-character-perception-and-missions.md). Commentary is built for live game commentary:

- Each line picks one event of the scene, for example a skill or the state of the two sides.
- A new topic does not come from the profile of the character or from a web search.
- A turn with images of the screen cannot search the web.
- A reply to the owner does not see the screen.

On 2026-12-21, the owner asked "let's chat while you see the screen", and the model started a commentary. The lines described the screen and did not chat. A search for the abilities of the game was not possible in the turns with the screen.

The owner asked for a new mode that does not change commentary.

## Decision

### The template

- A new foreground template, `screen-talk`, sits beside `small-talk` and `commentary`. It takes the values of commentary: the app of the window, or an empty string for the app in front, and 5 to 180 minutes, 60 by default.
- One foreground mission runs at a time. Screen talk refuses to start beside small talk or commentary, and they refuse to start beside it.
- The mission tool keeps one value shape for commentary and screen talk. The template tells them apart.
- The template descriptions tell the model which one fits. Commentary is for "commentary or reactions". Screen talk is for "chat or talk while you see the screen".
- Screen talk ends like a commentary: at its time limit, on a request to stop or for quiet, and when no window of the app is open for 5 minutes.

### The screen

- The perception runner captures the window of the app, as for a commentary. Frames come only while the window is in front.
- The decision model does not look at the screen. Screen talk has no cast and no event interruption, so it pays for no looks.
- The frame policy and the image budget are those of idle talk, not of commentary.

### The talk

- The policy stays in the idle mode with the pace of small talk. Screen events still push the drive.
- The notice names the mode, the app, and the time left. It says that the screen is one topic among others, and that the talk can move to related or new things. It asks the model not to describe each change of the screen.
- The idle rules for new topics stay: a topic can come from the profile, or from a web search.
- Since 2026-12-25, the template `watch-together` starts a screen talk for a video, with fewer words and no other topics. See [ADR 2026-12-25](2026-12-25-living-companion.md).

### Web search

- A turn with images of the screen can search the web while a screen talk runs. Commentary keeps its rule: a commentary line must come fast, so its turns cannot search.
- The query is text that the model writes. It can contain text from the screen. The owner accepted this for screen talk on 2026-12-21.
- A turn that the character starts still uses the daily limit of autonomous searches.

### Replies to the owner

- During a screen talk, a reply to an owner message gets the newest frame of the ring. So the owner can ask about the screen, for example "what is this?".
- The owner types in the chat of AIRI, so the window of the game is not in front at that moment. The frame is the last one before the owner moved to the chat, at most one minute old. The text of the frame tells its age.
- `ChatOrchestratorSendOptions.screen` carries the frame. It joins the last user turn of that request only. History never stores it, so the frame stays off the disk, like the frames of a notice.
- The frame counts toward the image budget. A reply gets no frame when the budget is empty, or when the window in front matches the exclusion list.

## Consequences

- Commentary works as before. Its notice, its pace, and its looks do not change. Only the template description and the value description of the mission tool changed, so the model can choose between the two.
- A reply during a screen talk costs one more image.
- The sidecar room of the Unity stage shows the game on its monitor during a commentary only. Screen talk does not send frames to it yet.

## Test plan

- `packages/core-agent/src/autonomy/missions.test.ts`: screen talk starts on the named app or the app in front, refuses bad minutes and a second foreground mission, and ends at its limit or when its window closes.
- `packages/core-agent/src/autonomy/initiative-notice.test.ts`: the notice of screen talk names the app and the time, keeps the screen one topic, and keeps the idle topic rules.
- `packages/core-agent/src/runtime/chat-orchestrator-host-options.test.ts`: the screen of a request joins that request only, and history does not keep it.
- `packages/stage-ui/src/tools/missions.test.ts`: the tool starts screen talk with the values of commentary, and commentary refuses to start beside it.
- `packages/stage-ui/src/stores/initiative-runner.browser.test.ts`: the capture takes the window of a screen talk, and the decision model gets no look.
- `packages/stage-ui/src/libs/perception/screen-turn.browser.test.ts`: the reply screen holds the whole newest frame, its app, and its age.
- Live check: ask "let's chat while you see the screen" during a game. The mission list shows "Talk while seeing" the game, the lines chat about the game and other things, and a question about the screen gets an answer about it.
