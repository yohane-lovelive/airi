# Two AIRIs share one character through a home server

Status: accepted

Japanese version: [2026-12-28-two-synced-airis.ja-JP.md](2026-12-28-two-synced-airis.ja-JP.md)

## Context

The owner wants to talk with AIRI from a phone all day. The gaming PC needs much power, so it does not run all day. A small PC with an Intel N100 does.

The gaming PC keeps every feature: the 3D room, the voice on the GPU, and the commentary of games. A thin display on the gaming PC for an AIRI on the small PC needs a new way for each of these features.

The sync of the account already moves chats, cards, memories, settings, and reminders between devices. A test with two AIRIs on one PC found these gaps:

- The first device that started kept the right to speak. The small PC runs all day, so the gaming PC stayed quiet, also in a commentary.
- A new reminder did not reach the other device while it ran, so nobody told it.
- The mood and the diary were different on each device.
- A phone showed the last chat of the small PC, not the last chat of the owner.
- The sign-in chose official models, which a home server does not have.

## Decision

Each PC runs a full AIRI. A server on the small PC syncs them. The [home server](../../../server/docs/ai/adr/2026-12-28-home-server.md) has its own record.

### Who speaks

- One device holds the floor. Only it speaks on its own, comments a game, watches the screen, tells reminders, and writes the diary.
- The place of the character decides, in this order: on the screen of a device, on a phone, put away on the device that the owner uses, put away on another device.
- A change takes about 10 to 20 seconds. The old device stops first, so the two never speak at the same time.
- A device waits for its first answer from the server after a start. Without an answer for 30 seconds, it speaks.
- Each device answers the owner at any time. The floor changes only what she says on her own.

### What both devices know

- The reminders, the intentions, the owner profile, the mood, and the diary are records of the account.
- The account feed tells a running device about a change of these records. The device then reads all of them.
- A device compares its reminders with the account before it tells one. After a start, another device can have told it already.
- Only a home server has these records. On the hosted server, they stay on the device, as before.

### The last chat on the phone

When a phone page comes to the front and the character is put away on that PC, the PC opens the chat with the newest message of any device. It also takes the character of that chat. While the character is on the screen of the PC, its open chat stays.

### The 3D model

A character card names its 3D model by the id of the model, and the card syncs. So each device needs the file under the same id. A new import gets a new id, and a new choice changes the card for all devices. For this reason, a home server also takes the zip of an MMD model. The hosted server refuses it, so AIRI sends an MMD zip only to a home server.

### The first sign-in

The account sync starts enabled on a home server. It started disabled at first, as an experiment. The chat sync from before it then ran between the sign-in and the choice of the owner. It sent the text of each message with the time of the sending, so the order and the tool calls of old chats were lost.

### Official models

A sign-in on a home server chooses no official provider. An empty module stays empty.

## Alternatives

- **One AIRI on the small PC, and a display on the gaming PC.** Each display feature needs a new connection, and a commentary sends each frame over the network.
- **The device that the owner touched last speaks.** Two devices then change the floor often, for example when the owner answers on the phone in front of the PC.
- **A poll for new reminders.** The feed exists already, and it is faster.

## Consequences

- While the gaming PC shows the character, she speaks there, also when the owner is out with the phone. The owner puts her away before leaving.
- Both PCs need the same version of AIRI and of the server.
- Settings of one device do not sync: missions, own talk, and the mood and diary switches.
- A model from before the sign-in stays on its device until the owner uploads it in the model list.
- Two messages that arrive at the same time can have a different order on each device.

## Test plan

- The route tests of the device floor and the tests of the autonomy records on the server.
- `device-floor`, `autonomy-sync`, `document-feed`, `default`, and the phone host in the apps.
- The model directory of the server and the model store of the app with an MMD zip, on a home server and on the hosted server.
- Live check with two AIRIs and a home server: move the character between them, count the times that both hold the floor, make a reminder on the quiet device, and restart a device after the other told a reminder.
