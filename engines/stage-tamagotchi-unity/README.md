# `@proj-airi/stage-tamagotchi-unity`

Unity display sidecar for `stage-tamagotchi`. The target is the Sony ELF-MN1 spatial reality display. [The ADR](../../docs/ai/adr/2026-11-06-unity-stage-sidecar.md) has the design and the steps.

## What It Does

- Holds the Unity side of the display sidecar. Electron stays the brain, and Unity only draws.
- Holds `Assets/Airi/Core`, the part with no Unity reference: the protocol, the WebSocket client, the frame conversion, and the logic of the character.
- Tests `Core` through `dotnet`. The tests need no Unity install and no Unity license.

## Current State

Steps U0 to U4 are done. A VRM model or a PMX model that you select in AIRI shows in a Unity window. It plays the idle, the gestures, the expressions, the mouth, the blink, and the procedural layer, and a chat reply with TTS moves it.

Step U5a is done: the models page of Settings has a choice of the output, the window or the spatial reality display (ELF-MN1). AIRI gives it to the player as `--airi-output`, and to the Editor in `attach.json`. A build without the Sony plugin uses the window, and Settings shows a warning.

Step U5b is done, except the packaging: a build with the Sony plugin shows the character in 3D on the ELF-MN1.

1. Download the plugin from Sony and accept its terms. Install Spatial Reality Display Settings, which has the runtime.
2. Import `srdisplay-unity-plugin_*.unitypackage` into this project. It goes to `Assets/SRDisplayUnityPlugin`, which Git ignores.
3. Open the project once. `StageSrDisplaySwitch` then writes `Assets/csc.rsp`, and `Assets/Airi/SrDisplay` compiles.
4. Build the player. Keep this build on your PC, because the Sony plugin is in it.

The stage cannot show a PMD model, because the MMD loader reads only PMX files. AIRI shows an error for such a model, and the old model stays.

The window also has prototypes: a lilToon look, light presets, a mouse camera, and rooms from local packages. Each one stays off until you turn it on. The Settings page has no control for them.

## Run the Stage

These steps need Unity 6000.3.28f1, with a license in Unity Hub.

Build the player:

```bash
pnpm -F @proj-airi/stage-tamagotchi-unity build:player
```

Set `AIRI_UNITY_STAGE_EXECUTABLE` to `Builds/Windows/airi-unity-stage.exe`, with its absolute path. Then start `pnpm dev:tamagotchi`, and select the Unity Stage button on the model page of Settings.

## Try the Prototypes

The player reads these variables from the environment of AIRI. Set them before you start `pnpm dev:tamagotchi`.

| Variable | Player argument | Effect |
| --- | --- | --- |
| `AIRI_UNITY_STAGE_LOOK=liltoon` | `--airi-look=liltoon` | Replaces the materials of the model with lilToon. |
| `AIRI_UNITY_STAGE_GRADE=backlit`, `live`, or `cinema` | `--airi-grade=...` | Sets the light and the camera effects. |
| `AIRI_UNITY_STAGE_ROOM=<folder>` | `--airi-room=<folder>` | Shows the character in an imported room. |
| `AIRI_UNITY_STAGE_DISPLAY=<number>` | `--airi-display=<number>` | Moves the window to a display, for example a second monitor beside a game. The player log lists the numbers. |
| `AIRI_UNITY_STAGE_WANDER=1` | `--airi-wander` | Lets the character walk through the room. It needs a room with a NavMesh. While AIRI thinks or speaks, and for 15 seconds after that, she stops and turns to the camera. One rest in three goes to a place of the room, where she sits or stands. During a commentary, she watches the first screen place of the room. Then only her upper body turns, while AIRI speaks and for 2 seconds after that. |
| `AIRI_UNITY_STAGE_PLACE=<name>` | `--airi-place=<name>` | Sends the walking character to a place of `room.json` after her first rest, for example for a check of a seat. |
| `AIRI_UNITY_STAGE_CHAT=1`, `left`, or `right` | `--airi-chat`, `--airi-chat=left`, or `--airi-chat=right` | Shows the newest lines of the chat of AIRI at the bottom of the window. `1` gives the left edge. The key C hides the panel and shows it again. |

Move the camera with the mouse in the Unity window:

- Left drag: goes around the character.
- Right drag: moves across the view.
- Wheel: comes closer or goes back.
- Keys 1, 2, and 3: the full body, the upper body, and the face.
- Double click: back to the full body.

The player keeps the last camera and the last window size for the next start. A window larger than about 1060x1550 gets fewer pixels for each picture, so a game beside it keeps its speed. The argument `--airi-camera=full|upper|face|custom:...` fixes the camera, for example for captures.

In a room, the camera stops in front of walls and doors. When a wall leaves too little room, or furniture hides the legs of the character, the camera moves around her, and it returns to your angle later. Furniture does not stop the camera.

At a place with a screen, for example the desk, the camera moves to a view of the character and the screen. The mouse moves this view in the same way. Keys 1, 2, and 3 or a double click return to your camera until she leaves the place.

The desk of the commentary gets a second monitor and a webcam. While she sits there, the second monitor shows her face from the front. During a commentary, she looks into the webcam for each line, and the first monitor shows the game. The frames of the game stay in memory.

## Move the Clothes as Cloth

The switch "Unity Stage: Cloth simulation" on the models page of Settings moves the skirt and the sleeves of an MMD model with a cloth solver. [The ADR of the cloth](../../docs/ai/adr/2026-12-23-unity-stage-cloth.md) has the design. It moves a skirt or a coat that goes around both legs, down to below the knees. On a model with such clothes, it also moves the hem of a jacket and each sleeve that is wide enough. The player log names each piece that moves as cloth, and the reason for each piece that does not. The MMD physics moves the other clothes. When the stage draws fewer than 43 pictures each second, the MMD physics moves all clothes for a time, because a slow stage breaks the cloth.

The solver takes about 12.5 ms of GPU time for each picture on an RTX 5080, so a game beside it runs slower. While the character sits or crosses her arms, the solver stops.

## Import a Room

A room is a Unity package of a world, for example a VRChat world from BOOTH. Read its license first. Most such licenses forbid redistribution, so the package and each imported file stay on your PC.

1. Put the package in its own folder, `.cache/rooms/<name>/<file>.unitypackage`, at the root of the repository. The name has only letters, digits, `-`, and `_`.
2. Close the Unity Editor, and run this command. It imports each room folder.

   ```bash
   pnpm -F @proj-airi/stage-tamagotchi-unity import:room
   ```

3. Set `AIRI_UNITY_STAGE_ROOM` to the absolute path of the room folder.

The folder then has `room.bundle` and `room.json`. The import chooses a stand point and a facing. To change them, edit `stand` and `facing` in `room.json`. The next import keeps them.

The import also opens the doors that cut off a room, so the character can walk into it. It hides these doors and lists them in `openDoors` of `room.json`. To open or close another door, edit this list, and import the room again.

The import takes only data files. It removes the scripts of the VRChat SDK, moves the materials to URP, and keeps the baked light. It also bakes the walkable area of the room, a NavMesh, for the walk of the character. Seats are not walkable, so she does not walk over a bed or a sofa. The [ADR](../../docs/ai/adr/2026-11-06-unity-stage-sidecar.md) lists each step.

The import also finds places from the names of objects. These are screens, for example a monitor or a TV, and seats, for example a chair, a sofa, or a bed. It lists them in `places` of `room.json`. A place has a stand point, a facing, a seat point at the front edge of its seat, and the surface of its screen. The player reads the list at each start, so an edit needs no new import. The next import keeps the list. To find the places again, delete `places`, and import the room again. The [ADR of the places](../../docs/ai/adr/2026-11-11-unity-stage-room-places-commentary.md) describes the search.

During a walk, the character sits on the seat of a place for 20 to 60 seconds. At a place without a seat, she stands and faces it. When she sits in a wrong spot, move `seat` or change `facing` of the place in `room.json`.

A chair at a desk or a table moves back before she sits down or gets up, so she does not go through the desk. The import writes the chair in `chair` of the place. To change the way, edit `back`, in meters. If you imported a room before this chair came, import it again.

In a room, the character gets a light of her own from the side of the camera, because a world bakes its lights. Only the character receives it. If you imported a room before this light came, import it again. Otherwise the light also brightens the room.

## Convert the Walk and Sit Clips

The walk of the character is `Assets/StreamingAssets/AiriMotions/walk.vrma`. It is the clip `Walk_Loop` of the [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) by Quaternius. The four sit clips `sit-enter.vrma`, `sit-idle.vrma`, `sit-talk.vrma`, and `sit-exit.vrma` come from `Sitting_Enter`, `Sitting_Idle_Loop`, `Sitting_Talking_Loop`, and `Sitting_Exit` of the same pack. Its license is CC0, so the repository keeps the files.

To convert the clips again, put `UAL1_Standard.fbx` of the pack in `.cache/motions/<name>/`. Close the Unity Editor, and run this command:

```bash
pnpm -F @proj-airi/stage-tamagotchi-unity import:motion
```

The [ADR of the walk](../../docs/ai/adr/2026-11-10-unity-stage-room-walking.md) describes the walk, the paths, and the camera.

## Work in the Editor

1. Open this folder with Unity Hub, and open `Assets/Airi/Scenes/Stage.unity`.
2. Set the variable `AIRI_UNITY_STAGE_ATTACH` to `1`, and start `pnpm dev:tamagotchi`.
3. Select the Unity Stage button on the model page of Settings.
4. Start Play mode.

Play mode can stop and start again while AIRI waits. Close the Editor before you run a command that starts Unity, because one project accepts one Editor.

## Check the Electron Side Without Unity

The script `apps/stage-tamagotchi/scripts/fake-stage-sidecar.mjs` obeys the protocol and prints each message. Use it in place of Play mode, from `apps/stage-tamagotchi`:

```bash
node scripts/fake-stage-sidecar.mjs --attach=<userData>/unity-stage/attach.json
```

## Change the Project Settings

`Assets/Airi/Editor/StageProjectSetup.cs` writes the settings and the scene. Change this file, and run this command. Do not change these settings by hand, because the next run replaces them.

```bash
pnpm -F @proj-airi/stage-tamagotchi-unity setup:project
```

Unity runs only one `-executeMethod` in a batch run, so the setup and the build are two commands.

## When To Use It

- Use it for the Unity scene, the model loading, and the display output.
- Use it when the character must show on a spatial reality display.

## When Not To Use It

- Do not put chat, speech, memory, or settings logic here. These stay in Electron.
- Do not define the protocol here. `packages/stage-shared/src/stage-sidecar` owns it, and `Core` obeys it.
- Do not use it for a transparent desktop mascot. The three.js stage serves the desktop.

## Directory Layout

- `Assets/Airi/Core/`: code with no `UnityEngine` reference. It must compile with C# 9 on .NET Standard 2.1, as in Unity.
- `Assets/Airi/Stage/`: the connection, the VRM and MMD avatars, the `.vrma` clips, the display output, the looks, the rooms, and the walk.
- `Assets/Airi/Editor/`: the project setup, the player build, the room import, and the motion import.
- `Assets/Airi/Core/Cloth/`: makes the plain cloth and the capsules from the mesh of a model, and watches for a broken cloth.
- `Assets/Airi/Cloth/Resources/AiriCloth/`: the compute shader that dresses the real clothes on the plain cloth.
- `Assets/Airi/Looks/Resources/AiriLooks/`: material templates of the lilToon look. `setup:project` writes them.
- `Assets/Airi/Room/Resources/AiriRoom/`: the unlit material of the screens that the stage adds to a room. `setup:project` writes it.
- `Assets/StreamingAssets/AiriMotions/`: the clips that the player carries, for now the walk and the four sit clips.
- `Assets/LocalRooms/`: the files of imported rooms. Git ignores this folder.
- `Assets/LocalMotions/`: the FBX files of the motion import. Git ignores this folder.
- `tools/run-unity.ps1`: runs Unity in batch mode, also with the Microsoft Store version of Unity Hub.
- `tests/stage-tamagotchi-unity.core/`: compiles `Core` with these limits, outside Unity.
- `tests/stage-tamagotchi-unity.tests/`: the verification host. It reads the fixtures of `stage-sidecar`, also the output of the TypeScript code in `character-fixtures`.
- `Packages/com.yohawing.mmd-loader/`: a vendored package with patches. [`docs/vendor-patches.md`](docs/vendor-patches.md) lists them.

`apps/stage-tamagotchi/src/main/services/airi/unity-stage/player.integration.test.ts` tests a real player. It runs when `AIRI_UNITY_STAGE_PLAYER` names one. Each test also expects the exit code 0 from the player. The test of a real MMD model also needs `AIRI_UNITY_STAGE_PMX_SAMPLE`, with the folder of an unpacked model. The repository has no MMD model, because MMD models have terms of their own.

## Commands

These commands need the .NET 10 SDK.

```bash
pnpm -F @proj-airi/stage-tamagotchi-unity typecheck
```

```bash
pnpm -F @proj-airi/stage-tamagotchi-unity test
```

From this folder, this command checks the format:

```bash
dotnet format stage-tamagotchi-unity.slnx --verify-no-changes
```

## Dependencies

`Core` uses Newtonsoft.Json. `dotnet` gets it from NuGet, and Unity gets it from the `com.unity.nuget.newtonsoft-json` package. `Stage` uses UniVRM v0.131.4, lilToon 2.4.1, NeuralClothUnity 0.1.0, AI Navigation 2.0.16, and URP, which `Packages/manifest.json` pins, and the vendored unity-mmd-loader v0.5.1.

The stage makes lilToon materials at runtime. So `setup:project` sets `LILTOON_DISABLE_OPTIMIZATION`, and a build keeps each feature of lilToon.

MMD files use Shift_JIS, and a Mono player has no tables for it. So `StageBuild` copies `I18N.dll` and `I18N.CJK.dll` from the Editor to each player.

NeuralClothUnity is under Apache-2.0. `StageBuild` copies its license and its notice to `Licenses/NeuralClothUnity` beside each player.

A `dotnet` build cannot see a name that collides with `UnityEngine`, for example `HumanPose`. So build the player after a change of `Core`.

Sony does not give its plugin under the license of this repository, so `.gitignore` excludes `Assets/SRDisplayUnityPlugin/`. Model files and rooms also stay out of Git.
