# Tasks for the hermes agent

Status: accepted

Japanese version: [2026-12-26-hermes-agent-tasks.ja-JP.md](2026-12-26-hermes-agent-tasks.ja-JP.md)

## Context

The owner has the [hermes agent](https://github.com/NousResearch/hermes-agent) on the same PC. hermes uses files, programs, and the web to do work. The owner wants to ask for such work in the chat of AIRI, and AIRI hands it to hermes.

The first idea was MCP. It does not fit, for three reasons:

- The MCP server of hermes sends messages and searches. It has no tool that takes a complete task.
- AIRI ends an MCP call after 10 to 15 seconds. A task takes minutes.
- An approval of hermes has no way through an MCP call.

hermes also has an HTTP API with runs. A client starts a run, reads its state, answers its approvals and questions, and stops it.

## Decision

### The connection

- The main process of the desktop app talks to the runs API of hermes. The code is in `apps/stage-tamagotchi/src/main/services/airi/hermes-agent`.
- The address is on this PC only. AIRI refuses an address that is not a loopback address, and follows no redirect.
- The main process keeps the key. A window sees only if a key exists, and its last characters.
- The feature is off by default. The tools exist only while the switch is on and a key is stored.

### Who can start work

- A task starts only in a reply to a message that the owner wrote in the chat of AIRI. `answersOwnerRequest` of the chat store decides this for each tool call.
- Solo talk, a commentary, a notice, a card, and a message from another program cannot start a task. They also cannot answer a question of hermes.
- Text on the screen or on a web page can ask for work. Most of such text reaches the model in turns that the owner did not start, and these turns cannot start a task.
- One gap stays. A reply to the owner can read a web page or the screen, and text there can lead the model to start a task. The chat shows each start, and the approval card still guards dangerous actions.
- Each turn can list and stop tasks.

### The tools

| Tool | Use |
| --- | --- |
| `hermes_start_task` | Starts a task, or goes on with an ended task in the same hermes conversation |
| `hermes_list_tasks` | Tells how the tasks stand |
| `hermes_stop_task` | Stops a task |
| `hermes_answer_question` | Gives the answer of the owner to a question of hermes |

### During a task

- The chat goes on. The main process reads each running task every 2 seconds. At most 3 tasks run at a time.
- When hermes asks for a permission, the approval card of the desktop tools shows the task, the command, and the reason of hermes. Only the owner answers the card.
- hermes waits 5 minutes for a decision. Then it refuses the action, and the card closes.
- The approval, the question, and the result reach the chat as notices of the source `hermes-agent`. The character tells the owner in its own words.
- A notice names the report as data. The model gets the first 4,000 characters. The settings page shows up to 20,000 characters.

### After a restart

- The tasks are on the disk. After a restart, AIRI reads the running tasks again and tells the results that the chat did not store yet.
- A task ends as `lost` when hermes no longer knows it, or when hermes does not answer for 15 minutes.

## Consequences

- hermes decides which actions ask for a permission. AIRI cannot make that rule stricter. With `approvals.mode: smart`, the default of hermes, a model of hermes allows a low-risk action without a card. With `manual`, each dangerous action shows a card. An entry in `command_allowlist` runs without a card in both modes.
- hermes runs with the model and the account that the owner set there, and each task costs what that model costs.
- The owner must turn on the API server of hermes and set a key. AIRI does not change the settings of hermes.
- The web app and the mobile app do not have this feature.

## Test plan

- `hermes-agent/client.test.ts`: the address rules, the key, and each refusal of hermes.
- `hermes-agent/tasks.test.ts`: a task against a stand-in server, with approvals, questions, a stop, a restart, and a chat that is not ready.
- `builtin/hermes-agent.test.ts`: the tools refuse a turn that the owner did not start, and the notices name the report as data.
- `chat.contract.test.ts`: only a message that the owner wrote here counts as a request of the owner.
- `settings/modules/hermes-agent.browser.test.ts`: the switch and the key control the tools, and a result reaches its conversation.
- Live check: run the API code of hermes with a stand-in model. Ask for a task in the chat, refuse one action, allow one action, and stop one task.
