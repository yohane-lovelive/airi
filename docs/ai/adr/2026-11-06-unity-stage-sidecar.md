# Unity stage sidecar

Status: accepted

Japanese version: [2026-11-06-unity-stage-sidecar.ja-JP.md](2026-11-06-unity-stage-sidecar.ja-JP.md)

## Context

The owner wants to show the AIRI character in 3D on the Sony ELF-MN1 spatial reality display. Sony gives a Unity plugin for this display. The agent, speech, and memory code stays in the Electron app. A move of the whole app to Unity discards this code.

### The precedent

`engines/stage-tamagotchi-godot` is a display sidecar. `apps/stage-tamagotchi/src/main/services/airi/godot-stage/index.ts` starts the process and opens a local WebSocket. The sidecar connects back with a token.

The Godot path carries only the model and the camera. `Stage.vue` shows a text panel for the `godot` renderer, and every signal of the character stops there:

- The emotion queue has no `godot` branch.
- The `ACT` marker plays gestures only for `vrm` and `mmd`.
- The mouth, the speech level, and the procedural layer are in the three.js and MMD components.

So this ADR must define a new path for these signals. It cannot copy this part from Godot.

### What Sony states

These facts come from the Sony developer pages, read on 2026-11-06.

| Item | ELF-MN1 | ELF-SR1 and ELF-SR2 |
| --- | --- | --- |
| Plugin | "Coming soon". The display goes on sale on 2026-12-11. | v2.6.0 |
| Unity version | Not stated | 2022.3, Unity 6, Unity 6.3 |
| Render pipeline | URP recommended | BRP, URP, HDRP |
| Windows build | Intel 64-bit. A built `.exe` shows content on the display. | Intel 64-bit, Mono only |
| Android build | ARM64, IL2CPP | Not available |
| Main prefab | `PortraitSRDisplayManager` | `SRDisplayManager` |

These facts about the prefab change the design:

- The prefab holds `LeftEyeCamera` and `RightEyeCamera`. It has no `MainCamera`. So the scene cannot assume one camera, and camera settings do not apply to this display.
- Only one manager can be in a scene.
- `SRD View Space Scale` sets the scale. The manager overrides the scale of its own GameObject.
- The real view space is "0.4x0.2x0.2m at most". The pages do not state which axis is vertical on the portrait display.
- Sony tells developers to keep objects in the view space. Spatial Clipping handles objects that extend out of it.
- The pages do not state whether the app can run without focus or must be fullscreen.

On 2026-12-13, the plugin 3.0.0 (`srdisplay-unity-plugin_v3.0.0.11040.unitypackage`) and the display gave these facts:

- The plugin supports Unity 6.0 and 6.3, and it needs the built-in module `com.unity.modules.physics2d`.
- At a scale of 1, the view space of the ELF-MN1 is 6.8 x 12.3 x 5.8 cm: a panel of 6.804 x 13.608 cm that leans back by 25 degrees. The y axis is vertical, and the viewer is on the side of negative z.
- A `PortraitSRDManager` on an empty object creates its presence, its watcher, and its eye cameras. Each eye camera is a copy of the watcher camera, with its URP data.
- The plugin puts the window of the player on the display. Windows lists the ELF-MN1 as a display of 3840 x 2160, and the plugin draws the portrait picture of 1080 x 2160 in its middle.
- Without a display, the plugin shows an error box and ends the player by default.

### This PC

Neither Unity Hub nor a Unity Editor is installed. The .NET SDK 10.0.401 is installed. No ELF-MN1 is available until the sale date.

## Decision

### Electron stays the brain, and Unity only draws

Unity gets no chat, speech, memory, or settings logic. Electron plays the audio, so Unity does not touch audio.

The scope is `apps/stage-tamagotchi` on Windows. The smartphone path of the ELF-MN1 is out of scope, because the brain runs on the PC.

The feature stays off by default and is experimental, like Godot Stage.

### Engine and project settings

- The project is at `engines/stage-tamagotchi-unity`, next to the Godot engine.
- The Editor version is Unity 6.3 LTS. This is the newest version that Sony lists. `unity-mmd-loader` needs 6000.0 or later, and UniVRM needs 2022.3 or later.
- The render pipeline is URP, the backend is Mono, and the architecture is Intel 64-bit.
- Active Input Handling stays on the old Input Manager, the default of the project. Sony requires the old Input Manager or `Both` for ELF-SR1 and ELF-SR2, and `Both` needs one more package that the stage does not use.
- `Application.runInBackground` is `true`. The owner uses the Electron window while the character moves.
- One character fills the window, so the picture spends its budget on edges and shadows. It has MSAA 8x, a render scale of 1.5, and a 64-bit HDR buffer. Soft shadows use a 4096 map over 8 m, and SSAO runs after the opaque pass. The camera effects use ACES for VRM models and Neutral for MMD models, like the three.js stage.
- The cost of this picture grows with the window. So `StageRenderScale` limits one picture to 3.7 million pixels, and a window that is larger than about 1060x1550 gets a lower render scale. On 2026-12-29 a window of 3776x2031 at a scale of 1.5 used 97% of an RTX 5080.
- `StageProjectSetup.Apply` writes these settings through the Unity API, so a review can read each choice in one file.

`tools/run-unity.ps1` runs Unity in batch mode. The Microsoft Store version of Unity Hub keeps its license in a virtualized folder of its package. So a plain `Unity.exe` run fails with "No valid Unity Editor license found". The script starts Unity inside the package of the Hub, and the license files stay as they are. A start inside a package gives no exit code, so the script reads the result from the log. `EditorApplication.Exit(1)` ends Unity with no result in the log, so the script also watches the process of Unity. Such an end gives exit code 1.

Unity keeps packages with a `package.json` in `Library/`, and the workspace glob `engines/**` of pnpm reads them. So `pnpm-workspace.yaml` excludes `Library/` and `Temp/`.

If the ELF-MN1 plugin needs another Unity version, the project changes to that version. This is a settings change, and the design stays the same.

### Project layout

```text
engines/stage-tamagotchi-unity/
  package.json                 # scripts: typecheck, test
  README.md
  Assets/Airi/Core/            # No UnityEngine reference (noEngineReferences)
  Assets/Airi/Stage/           # MonoBehaviours, UniVRM use
  Assets/Airi/SrDisplay/       # Compiled only when the Sony plugin is present
  Assets/Airi/Looks/Resources/ # Material templates of the lilToon look
  Assets/LocalRooms/           # Rooms that a developer imports. Ignored by Git
  Packages/manifest.json
  ProjectSettings/
  tests/                       # dotnet test host that compiles Assets/Airi/Core
```

`Core` has the protocol parser, the WebSocket client loop, the frame conversion, and the logic of the character: gestures, expressions, blink, and the frame stream. `Core` has no Unity reference, so `dotnet` can test it on any PC and in CI, without a Unity license. The Godot engine uses the same approach with its verification host.

`Core` uses Newtonsoft.Json, the choice of the owner. Unity has an official package for it, and `dotnet` gets the same library from NuGet. A separate project compiles `Core` with C# 9 on .NET Standard 2.1, so a build outside Unity fails on the same language limits.

These files stay out of Git: the Sony plugin package, model files, imported rooms, and Unity build output.

### Process start

| Mode | Use | How it starts |
| --- | --- | --- |
| Player | Normal use | Electron main starts the built `.exe` with `--airi-ws-url=<url>` and `--airi-output=<output>`. The path comes from `AIRI_UNITY_STAGE_EXECUTABLE` in development. |
| Attach | Work in the Editor | Electron main does not start a process. It writes the URL with its token and the output to `<userData>/unity-stage/attach.json`. Play mode in the Editor reads this file and connects. |

Godot can start its Editor with a project path, but a Unity Editor start takes too long for this use. Sony also requires the Settings app for Play mode on the display, so the attach mode is the normal development path.

`AIRI_UNITY_STAGE_ATTACH=1` selects the attach mode, and it has priority over the executable. In this mode, `start` returns at once with the status `starting`. The status changes to `running` when the sidecar sends `stage.ready`. When the sidecar disconnects, the status returns to `starting`, and the URL stays valid. So Play mode can stop and start again. A stop deletes `attach.json`, because its socket no longer exists.

In player mode, the host also gives `-force-d3d12-single-pso-disk-cache`. Without this flag, the player can end with the exit code `0xC0000005` after `host.shutdown`. In Unity 6000.3.28f1, `~GfxDeviceD3D12` releases pipeline states. Then `ID3D12PipelineLibrary::Serialize` reads their freed shaders.

The fault needs a loaded `dx12_pso_cache_lib.bin` and a pipeline state that differs from the stored state of the same name. The result also depends on the heap, so it changes with the model, the shader, and the cache file. The flag selects `dx12_pso_cache.bin`, which does not use the library. `boot.config` ignores this flag, so the command line is the only place for it. Ten starts with an old library file gave 10 crashes without the flag and 0 with it, at the same CPU time. Remove the flag when a Unity version calls `Serialize` before it releases the states.

Release packaging is out of scope until step U5. A Unity build needs a license, so CI cannot produce it without extra work.

### Protocol

The envelope is the same as the Godot envelope: `{ type, payload }` as JSON text. The connection stays on `127.0.0.1` with a random token.

Host to sidecar:

| Type | Payload | Rate |
| --- | --- | --- |
| `host.scene.apply` | `format`, `modelId`, `name`, `path` | On a model change |
| `host.character.idle` | `path` of a `.vrma` file | On a model change |
| `host.character.expression` | `name`, `intensity`, `holdMs` | On an `ACT` marker |
| `host.character.gesture` | `kind`, `id`, `part`, and `tracks` with `duration` (`keys`), or `path` of a `.vrma` file (`vrma`) | On an `ACT` marker |
| `host.character.frame` | `mouth` (A, E, I, O, U), `bones` (spine, chest, neck, head), `eyes` | 30 each second |
| `host.character.attention` | `target`: `viewer` or `none` | On a change, and again on a new `running` status. The [walking ADR](2026-11-10-unity-stage-room-walking.md) adds it. |
| `host.character.activity` | `activity`: `watching-screen` or `none` | On a change, and again on a new `running` status. The [ADR of the places](2026-11-11-unity-stage-room-places-commentary.md) adds it. |
| `host.character.cloth` | `enabled`: true or false | On a change, and on a new `running` status when it is on. The [ADR of the cloth](2026-12-23-unity-stage-cloth.md) adds it. |
| `host.room.screen` | `image`: a JPEG in base64 | 8 each second during a commentary, while the watched window is in view. The [ADR of the places](2026-11-11-unity-stage-room-places-commentary.md) adds it. |
| `host.chat.feed` | `entries`: at most 8 lines of `role`, `name`, and `text` | On a change of the chat, at most 5 each second, and again on a new `running` status. The section [Chat panel](#chat-panel) adds it. |
| `host.shutdown` | None | On a stop |

Sidecar to host:

| Type | Payload |
| --- | --- |
| `stage.ready` | `output` and `requestedOutput`, each `window` or `spatial-reality-display`. A sidecar with one output, for example Godot, sends no payload. |
| `stage.fatal` | `message` |
| `stage.alive` | None. The Unity stage sends it every 2 seconds from its main loop. Godot does not send it. |
| `scene.applied` | `modelId`, `avatarBounds` |
| `scene.error` | `message` |
| `character.error` | `message`, `type` of the message that failed |

The Valibot schemas go to `packages/stage-shared/src/stage-sidecar/`. The names have no engine in them, so Godot can use the same messages later. A JSON fixture file in that folder holds one valid example of each message. The TypeScript tests and the C# tests both read this file, so the two sides cannot drift.

Files stay on disk, as in the Godot path. Electron main writes model bytes and `.vrma` bytes to `<userData>/unity-stage/`, and it sends the path. A stop and a start remove the model copies, because each selection writes its copy again. The clips stay.

The value of `format` is `vrm` or `pmx`. A PMX model is a folder of files, so Electron main writes the whole package, and `path` names the PMX file in it.

### Who computes what

| Signal | Computed in | Applied in |
| --- | --- | --- |
| Which emotion and gesture, and the gesture match | Renderer (`Stage.vue`, `useMotionLibraryStore`) | Unity |
| Expression hold and fade | Unity | Unity |
| Gesture clip playback and the mix with the idle | Unity (like `GestureLayer`) | Unity |
| Mouth vowels | Renderer (`createWLipSyncVowelDriver`) | Unity |
| Breath, sway, nods, thinking look-away | Renderer (`ProceduralBodyMotion`) | Unity |
| Spring bones | Unity (UniVRM) | Unity |
| Blink | Unity (`BlinkTimer`). The runtime of UniVRM has no automatic blink. | Unity |
| Physics of a PMX model | Unity (unity-mmd-loader) | Unity |

`CharacterDriver` in `Core` computes the state of each frame, and an avatar host only applies it. So this logic has tests without Unity.

The host sends an emotion name as it is, for example `awkward`. An MMD model shows emotions that a VRM model has no expression for, so `EmotionTable` in `Core` holds one table for each kind of model.

Tests of the TypeScript packages record the emotion tables, the morph names, the gesture keys, and the retarget in `packages/stage-shared/src/stage-sidecar/character-fixtures/`. The C# tests replay these files, so a change on one side fails on the other side. To update them after an intended change, run `vitest run -u` in the package of the test.

These rules differ from the three.js stage on purpose:

| Case | three.js | Unity |
| --- | --- | --- |
| A new gesture starts during a gesture | The old pose jumps. | The old gesture fades out under the new one. |
| An upper-body gesture starts during a clip of the whole body | A VRM model plays both. An MMD model skips the gesture. | Each model skips the gesture. |
| A clip of the whole body ends | The idle starts again from its start. | The idle kept its time under the clip. |
| `happy` on a silent MMD model | Lip sync writes its vowel to 0 in each frame, so the accent does not show. | The accent shows. |
| An expression with an intensity of 0 | An MMD model goes to a face of 0 weights. | Each model ignores it. |

The procedural layer stays in TypeScript and streams its offsets. A C# copy gives two sets of tuning values and two sets of tests. The offsets are small and slow, so 30 frames each second with smoothing in Unity is sufficient.

Clips play in Unity, because a stream of a full body pose has visible jitter and clip data is already in a file or a short list of keys.

The mouth follows the lip sync node only while the character speaks. The node keeps its last values when its input has no audio, and the frames continue. So without this rule, the mouth stays open after the speech ends. The live check of step U1 found this fault, and the Live2D path has the same rule.

The stream has a deadline. If no frame arrives for 500 ms, Unity fades the mouth and the offsets to zero. So a throttled renderer or a stopped app does not freeze the character with an open mouth. The renderer sends frames from a worker timer, not from `requestAnimationFrame`, because a hidden window stops `requestAnimationFrame`.

### `Stage.vue` and the new renderer

`StageModelRenderer` gets the value `unity`. `Stage.vue` stays mounted without a canvas, because it owns the voice output. The branches for `vrm` get a matching branch for `unity`.

`stage-ui` cannot import the Eventa contracts of `stage-tamagotchi`. So `stage-ui` gets a small store with a `StageSidecarOutput` interface. The desktop app registers an implementation that invokes Eventa, and the store has no implementation on the web app.

The stage page sends the model, through `useUnityStageBridge`. This differs from Godot, where the Settings page sends the model. With Godot, a change of the character while Settings is closed does not reach the sidecar. The Unity path must not have this limit, because the agent can change the character at any time.

### Sidecar host in Electron main

`godot-stage/index.ts` has 972 lines, and most of them do not depend on Godot: the process lifecycle, the socket, the ready wait, and the status channel. This ADR moves them to `services/airi/stage-sidecar/`. Godot and Unity each keep a thin file with the executable path, the arguments, and their own messages.

This change touches upstream code, so a rebase can have conflicts in this file. The other choice is a 972-line copy, and the repository rules reject one-off copies. The Godot behavior must not change.

The Godot manager had no tests before this change. So `godot-stage/index.test.ts` passed on the old code first, and it passes on the new code without a change. These tests use a real child process and a real socket, with `apps/stage-tamagotchi/scripts/fake-stage-sidecar.mjs` in place of the engine.

The host can watch a process with `aliveTimeoutMs`. The Unity manager uses 15 seconds. When a running player sends no message for this time, the host ends it and starts a new player with the same output. The status stays `starting` in between, because `error` or `stopped` makes the renderer load the model in its own stage. At the new `running` status, the renderer sends the model and its state again. Each start waits 5 seconds first, and the third failure gives `error`. A player that then shows another output than the request is also a failed start, but the third start keeps it. A stop ends the restart. An attached Editor gets no watch, because a developer can pause it in a debugger. The Godot manager does not use the watch, so its behavior does not change.

### Coordinate frame

Gesture keys rotate the normalized bones of a VRM humanoid. The frame is right-handed, faces +Z, and has +Y up. UniVRM keeps the model facing +Z in the left-handed Unity frame, which mirrors the X axis. So the conversion is `(x, y, z, w)` to `(x, -y, -z, w)`.

This is one pure function in `Core`, with tests.

The live check of step U3 compared the 8 built-in gestures on both stages, with AvatarSample_A, AvatarSample_B, and one PMX model:

- The PMX model matches the three.js stage.
- VRM models differed at first, because the three.js stage did not bend their forearms. `VRMModel.vue` kept its `AnimationMixer` in a deep `ref`. Each read gave a reactive proxy, so each gesture played at half weight over the idle. A later fix keeps the mixer in a `shallowRef`.
- The comparison ran again after that fix. All 8 gestures now show the same pose on both stages, on both VRM models. For example, `cross-arms` crosses the arms at the chest on both stages.
- These comparisons are by eye, from captures. No test compares the final bones of the two stages. The cameras and the lights of the stages differ. The three.js camera is close, at shoulder height. The Unity camera frames the whole body.

### Models

**VRM** uses UniVRM v0.131.4 (MIT). I read these names in its source:

- `Vrm10.LoadPathAsync` with `canLoadVrm0X: true` loads VRM 1.0 files and VRM 0.x files. The Godot path has no VRM 1.0 support at this time.
- `UrpVrm10MaterialDescriptorGenerator` gives the URP materials through the `materialGenerator` parameter.
- `Vrm10RuntimeExpression.SetWeight` sets expressions.
- `VrmAnimationImporter` and `Vrm10AnimationInstance` load and play `.vrma` files.

The README of UniVRM names the backends `.NET` and IL2CPP, and does not name Mono. Step U2 tested a Mono player: it loads and shows VRM 0.x models. No VRM 1.0 file was available for this test.

`Shader.Find` finds the MToon shader at runtime, and no asset of the project uses it. So the project includes the shader through the always-included list of the graphics settings. If a build does not have it, the sidecar reports `stage.fatal` at its start, and each model does not fail one at a time.

A new model replaces the old model only after it loads. So a broken file keeps the old model on the stage. Memory does not grow with each replacement: a measured run gave 614, 700, 703, 707, and 706 MB for each 20 loads. `player.integration.test.ts` runs these cases against a real player, when `AIRI_UNITY_STAGE_PLAYER` names one.

**MMD** uses unity-mmd-loader v0.5.1, after a prototype in step U4. The owner picks a model in the app, so a loader must read a PMX file at runtime. A Unity Editor import does not work in a built player.

These are the results of the prototype with the models of the owner, on a Mono player:

- All 34 PMX models load and show correctly, in a median of 2.7 seconds and at most 5.9 seconds. The check was a view of a capture of each model. 3 of the 1066 textures are missing, because the ZIPs of 2 models do not have them.
- 3 of the 37 models of the owner are PMD files. The loader reads only PMX files, so AIRI shows an error for them, and the old model stays.
- Physics follows the motion and stays stable at 180, 60, and 30 frames each second. The farthest bone stays within 1.3 times the height of the model on all 34 models.
- The vowels and the blink move on all 34 models. 29 models have plain vertex morphs. The other 5 need group morphs or bone morphs, and the loader resolves them. AIRI has no code for this.

A bone that moves after the physics step does not move the physics. So `AiriMmdHostPose` gives the pose to the native session before its step, and the session computes grants, helper IK, and physics. The loader uses this session for its Humanoid path, and the session is internal. So this file is in the package, and it adds only one file. It does not change a file of the loader. Morph weights also go through this file, because the Humanoid path of the loader always sends 0 for them.

`CreateSkinned` still needs a motion, and AIRI has no motion file. So `MmdAvatarHost` gives it a 66-byte VMD file with no keys, and nothing plays this motion.

`MmdHumanoidRetarget` in `Core` is a port of `retargetVRMAnimationToMMD`, and the fixtures check that both give the same result. It writes the rotations of the bones directly, so the model needs no Animator, no Avatar, and no proxy rig. The legs follow the clip directly, because the leg IK has no goal in this path. Without a clip, the model stays in its rest pose with its physics, because the T-pose of the driver looks wrong on an MMD model.

The repository has a copy of the package with three patches and one added file. `engines/stage-tamagotchi-unity/docs/vendor-patches.md` lists them. Without them, the package does not compile on Unity 6000.3, a player does not include its DLL, and a 16-bit texture stays white.

Other facts that a change of this path must keep:

- A player needs `I18N.dll` and `I18N.CJK.dll`, because the loader uses Shift_JIS. `StageBuild` copies them.
- A model change must call `Resources.UnloadUnusedAssets`. Without this call, memory grows with each model change. With it, memory stops at about 2 GB through 40 model changes.
- An MMD model needs the light strength of MMD, 0.6. A VRM model keeps 0.85. `StageRoot` sets the light when a model loads.
- `MmdOutlineRendererFeature` and `MmdSelfShadowRendererFeature` must be on the renderer, for the outlines and the shadows on the model.

The renderer unpacks the ZIP, because `entriesFromZip` already reads Shift_JIS names. It chooses the first model of the package, as the three.js stage does. Electron main writes the files with their folders, because the textures load by paths relative to the model. The paths come from a ZIP that a stranger can write, so `materializePackage` refuses each path that can leave the folder of the model, and it writes nothing in that case.

The table below is the comparison before the prototype. The source of unity-mmd-loader shows that the runtime load exists, although its README describes only the Editor import.

| Library | License | Updated | Unity 6 and URP | Runtime PMX load |
| --- | --- | --- | --- | --- |
| [unity-mmd-loader](https://github.com/yohawing/unity-mmd-loader) v0.5.1 | MIT | 2026-10 | Yes | Yes, through `NativeMmdParser` and `MmdUnityPlaybackBinding`. |
| [mmd-anim](https://github.com/yohawing/mmd-anim) v0.5.4 | MIT | 2026-11 | Host-defined | Yes, from bytes. AIRI must build meshes and materials. The README says "still in an evaluation stage". |
| [UnityPMXRuntimeLoader](https://github.com/hobosore/UnityPMXRuntimeLoader) | MIT | 2020-02 | Not stated | Yes, `PMXModelLoader.LoadPMXModel(path)`. |
| [libmmd-for-unity](https://github.com/OneYoungMean/libmmd-for-unity) | BSD-3-Clause | 2019-08 | Not stated | Yes. Includes PMD and Bullet physics. |

The MMD look of AIRI (the PBR modes, the bloom, and the depth of field) stays in three.js. Step U4 does not port it. Unity has its own optional looks instead, in the next section.

### Looks and light

These are prototypes. Each one stays off until a player argument or an environment variable turns it on. The Settings page has no control for them.

- `--airi-look=liltoon` or `AIRI_UNITY_STAGE_LOOK=liltoon` replaces the materials of the model with lilToon 2.4.1. Without it, VRM models keep MToon, and PMX models keep MMD Toon Lit.
- `StageLook` reads the values of each source material and writes them to a clone of a template in `Assets/Airi/Looks/Resources/AiriLooks`. A player keeps only the shader variants of its assets, and these templates are the assets.
- `LILTOON_DISABLE_OPTIMIZATION` keeps each feature of lilToon in a build, because the stage makes its materials at runtime.
- `--airi-grade=backlit|live|cinema` or `AIRI_UNITY_STAGE_GRADE` sets the key light, the ambient light, and the camera effects: bloom, color, vignette, and grain. With lilToon, a grade also writes the rim and the shade of each material.

The owner compared four looks on about 10 PMX models and the 2 VRM samples: the source materials, lilToon, Unity Toon Shader, and URP Lit. Each look took under 1 ms for each frame on an RTX 5080. The owner chose lilToon. So the other two looks and the package `com.unity.toonshader` left the project. A flat backdrop behind the character also left, because a room replaces it.

### Display output

A small interface, `IStageOutput`, has two implementations:

- `WindowOutput`: one normal camera in a normal window. This is the output for steps U2 to U4. The camera frames the avatar from its bounds. The owner can move it with the mouse in the window: a left drag goes around the character, a right drag moves across the view, and the wheel comes closer. The keys 1, 2, and 3 frame the full body, the upper body, and the face, and a double click returns to the full body. `PlayerPrefs` keeps the last camera. The argument `--airi-camera=full|upper|face|custom:...` fixes the camera and ignores the input.
- `SrDisplayOutput`: places `PortraitSRDisplayManager` in the scene and removes the normal camera.

`--airi-display=<number>` or `AIRI_UNITY_STAGE_DISPLAY` moves the window of the player to a display at its start, for example a second monitor beside a game. The number counts from 1 in the display layout of Unity, and the player log lists the displays. The player starts with the window size of its last run, and it keeps this size itself in `PlayerPrefs`. When this size does not fit the work area of the display, the window gets smaller before the move.

`Assets/Airi/SrDisplay/` has its own assembly definition and a define constraint, so the project compiles without the Sony plugin.

#### Output choice

Step U5a adds the choice of the output in AIRI. It came before the display, because the owner had no cable for the display on 2026-12-11.

- The models page of Settings has a choice next to the Unity Stage button: `window` or `spatial-reality-display`. The device keeps it in `settings/unity-stage/output`, because only this device has the display. The choice applies at a start, so it is locked while the Unity Stage is active.
- The controls Island of the main window has a button for the display, because the owner changes the display often. The first press starts the Unity Stage on the display. The second press brings the character back to the place before: the window of the Unity Stage or the stage of AIRI. `useSpatialDisplaySwitch` also gives the choice in Settings back.
- When the display does not answer, the button brings the character back and shows a message. It does not leave the window that the sidecar opens instead. A packaged app has no button, because the Unity Stage starts only in development.
- `unityStageStart` takes `{ output }`. Electron main checks the value and gives it to the sidecar: `--airi-output=<output>` for a player, and the field `output` of `attach.json` for the Editor. A start while a sidecar runs keeps the output of that sidecar.
- The sidecar reads the output before it builds the scene, because the output decides the cameras. An unknown value gives the window. `AIRI_UNITY_STAGE_OUTPUT` gives the output to a player with no argument.
- A build without the Sony plugin cannot show the display, so it uses the window. `stage.ready` tells both outputs, and the status of the sidecar keeps them while it runs. Settings shows a warning when they differ.

#### Spatial reality display output

Step U5b adds the output for the display in `Assets/Airi/SrDisplay/`.

- `Airi.Stage.SrDisplay` has the define constraint `AIRI_SRDISPLAY`. `StageSrDisplaySwitch` of the Editor writes this define to `Assets/csc.rsp` when `Assets/SRDisplayUnityPlugin` exists, and removes it when the folder is gone. Git ignores the file, so the settings of the project in Git do not change. `StageBuild` stops when the compiled scripts do not match the plugin, and a second run builds.
- The assembly sets `StageOutputs.SpatialRealityDisplay` when it loads, so `Airi.Stage` needs no reference to it. Without the plugin, the value stays null, and the stage uses the window.
- `SrDisplayOutput` creates the manager with no automatic connection, gives the watcher camera the settings of the scene camera, and connects. A display that does not answer in 15 seconds gives the window.
- The plugin makes the window as large as the display before it connects, and it leaves the window so after a failure. Unity then also takes the title bar away. So `MainWindowFrame` restores the place, the size, and the title bar of the window.
- While the output runs, the scene camera is off, and VSync is off, as Sony recommends. A timer holds 60 pictures each second, because the stage drew up to 91 without a limit and took this time from a game.
- The scale comes from the avatar bounds: `SrDisplayFit` in `Core` gives the scale that holds the character with a border of 10%. The box stands on her feet. She stands at least a third of its depth behind its front, and farther when her arms and hair reach farther, but never behind its middle. Spatial Clipping cuts each thing in front of the box, and on 2026-12-13 it cut her sleeves and hair, so the viewer saw into her head. The box follows a walk with no delay for the same reason.
- At a place with a screen, the box turns to show her face and the screen together, as the window shows a place shot. `SrDisplayFit.PlaceView` looks from 125 degrees beside her facing, on the side that sees more of the face of the screen. The box holds her head, her seat, her body around both (35 cm), and the corners of each screen. The turn takes 1.2 seconds, as in the window. The owner asked for it on 2026-12-15, because a commentary on the display showed her back. At 105 degrees, the first try, the screen showed almost its edge, so the view uses 125 degrees as the window does, on the side that sees more of the face of the screen.
- The box looks into the scene in the direction of the window camera: the facing of the room and the saved camera of the owner (`--airi-camera` or `PlayerPrefs`). The output only reads the saved camera. So a walk or a turn of the character does not turn the room. On 2026-12-13 the owner asked for the room and the walk on the display, as in the window.
- In a room, a wall or furniture in front of the character can hide her. The window camera goes around such things, but the viewer of the display is a real head. So she stands near the front of the box, where less of the room is in front of her. Spatial Clipping removes the room in front of the box.
- Without a walk, the eyes of the character follow the head of the viewer while the plugin tracks a face. `IStageOutput` gives the place of the viewer, so the walk and the light also use the head of the viewer.
- The chat panel stays off on the display, because a panel over the picture breaks the 3D picture.
- `Airi.Stage.SrDisplay.Editor` sets the plugin to run with the manager off when no display is connected. Then the stage uses the window and tells AIRI in `stage.ready`.
- The build of the player includes the plugin. The owner allowed such a build only in `Builds/` on the PC of the owner, because the plugin is not under the license of this repository.
- `pnpm-workspace.yaml` leaves out `engines/stage-tamagotchi-unity/Assets/**`, because the plugin has a `package.json`.

Spatial Clipping stays on.

On 2026-12-13 and 2026-12-15 the owner saw double pictures from some angles, and after some time the picture changed in steps when the owner moved. The settings app of Sony shows only the brightness and the volume for the ELF-MN1, and the plugin has no crosstalk control for it. So the output gives these checks:

- Each 10 seconds, the log tells the frame rate, the slowest frame, the share of frames with a tracked face, the share with the player window in front, and the restarts of the tracking.
- Each 2 seconds, the output asks the plugin whether the head tracking runs, and starts it again when it stopped.
- With the player window in front, the key E turns the Easy Fusion Mask on or off, and the key P turns the effects of the look on or off. `AIRI_UNITY_STAGE_SRD_QUALITY=0` turns the High Image Quality Mode off at the start.
- The player writes its log to `<userData>/unity-stage/player.log`, because a player with the plugin wrote no log to the default place of Unity on 2026-12-15.

On 2026-12-15 the player stopped for good after 3.5 minutes on the display, and the log showed the cause of the steps. A debugger showed the main thread in `srd_ax_GetDeviceTemperature`, a call into the Sony runtime that never returned. On the ELF-MN1, the plugin mixes the two eye pictures in Unity, and `MobileSRDCompositer` asks for the temperature of the display in each frame. With a stopped main thread, the display kept the last mixed picture. So a move of the head did not change the view, and the picture changed in steps. The render thread and the D3D12 threads only waited for work, and the runtime process still ran.

The plugin is not in this repository, so the fix is in AIRI: the [watch of the sidecar host](#sidecar-host-in-electron-main) starts a stopped player again. A change of the plugin can lower the rate of these calls, but the owner chose not to change the plugin.

### Chat panel

This is a prototype too. On 2026-11-20 the owner asked for the chat of AIRI in the Unity window. The window only shows the chat, and the owner still writes in the chat of AIRI.

`--airi-chat`, `--airi-chat=left`, or `--airi-chat=right` turns the panel on. The variable `AIRI_UNITY_STAGE_CHAT` does the same with `1`, `left`, or `right`. The argument alone and `1` give the left edge.

- The renderer sends the host message `host.chat.feed`. Its payload is `{ "entries": [{ "role", "name", "text" }] }`, with the oldest line first. The role is `user` or `assistant`.
- Each message holds the whole feed: at most 8 lines, a name of at most 60 UTF-16 code units, and a text of at most 800. So the sidecar keeps no chat state, and one message is sufficient for a new sidecar.
- `useStageSidecarChat` of `stage-ui` makes the feed from the session that the chat shows. It takes the messages of the owner and the replies, also the reply that AIRI writes at that moment. It leaves out notices, tool calls, and images.
- A long text keeps its end, because a reply grows at its end.
- The renderer sends a changed feed at most 5 times each second. `useUnityStageBridge` sends the last feed again on a new `running` status.
- `StageChatPanel` draws the lines with IMGUI at the bottom of the window, at the left or the right edge. The newest line is at the bottom. `ChatPanelLayout` of `Core` leaves out an older line that does not fit as a whole.
- The letters come from the fonts of Windows, with `Yu Gothic UI` first. So the repository and the build hold no font file.
- IMGUI draws an empty box for a character outside the Basic Multilingual Plane, for example for most emoji. So the panel leaves these characters out.
- The panel is at most 30 letters wide, so it does not cover the room in a wide window.
- The key C hides the panel and shows it again, for example before the owner shares the window.
- The lines stay in memory. The sidecar writes no text of them to its log or to a disk.

A live check on 2026-11-20 ran the dev app with the built player, a room, and a second display of 1920x1080:

- The panel showed the last lines of the session at the start of the player.
- A message from the input window of AIRI reached the panel at once. Its reply came in 3 feeds, 200 ms apart.
- A line with a tag showed the tag as text. A reply that was higher than the panel showed its end.
- The key C was not part of this check.

Two other designs were rejected:

- UI Toolkit can also use the fonts of Windows. But a build keeps only the shaders and the settings that its assets use, so a panel made at run time is a risk. Each try needs a build. IMGUI needs one script and no asset.
- Electron can send an image of a hidden chat window. But this design needs a second window and an image for each change. The text also blurs when the Unity window has another size.

### Room state

No room or seat state of the character exists in the repository at this time. This ADR does not add one. When such state arrives, it must be independent of the renderer, so that three.js and Unity can share it.

A prototype shows the Unity character in a room, with no such state. The room is only the scene around the character:

- `pnpm -F @proj-airi/stage-tamagotchi-unity import:room` reads the Unity package in each folder `.cache/rooms/<name>/`, for example a VRChat world from BOOTH. It copies only data files to `Assets/LocalRooms/<name>`, never code or shaders.
- The import removes missing scripts and missing prefabs, for example `VRCWorld`, and turns off the cameras of the world. It moves the materials to URP. A material of a transparent shader that the import left out becomes transparent. A sky from another package becomes `Skybox/Procedural`. The baked lightmaps stay.
- The import builds `room.bundle` and writes `room.json`: the box of the light probes, the stand point, and the facing. The stand point is on the lowest floor, away from the walls, with space for the camera in front. During this search, furniture without colliders gets temporary colliders, and rays also meet back faces. So the point is not in a table or inside a hollow wall. An edited stand point in `room.json` stays through the next import.
- The import also bakes a NavMesh from the render meshes of the room, for [walking in the room](2026-11-10-unity-stage-room-walking.md). The agent has a radius of 0.25 m and a height of 1.7 m. At load, the player logs how many of 20 random points of the floor the stand point reaches.
- A closed door of the world blocks the NavMesh. So the import hides each door that adds at least 1.5 m² of reachable floor, and lists it in `openDoors` of `room.json`.
- `--airi-room=<folder>` or `AIRI_UNITY_STAGE_ROOM` loads the room next to the stage scene. The camera stays inside the box of the room. The stage light turns off, because it would also light the room. A grade keeps only its camera effects and its lilToon values.
- A world bakes its lights. So at run time the character gets only the light probes, and toon shaders draw her dark and flat. So `StageCharacterLight` gives her a directional light of her own:
  - It comes from the side of the camera, 35 degrees down and 30 degrees to the side, and it turns with the camera. It casts no shadow.
  - Its color is the room light at her chest, half way to white. Its strength fills 65% of what the room lacks there, so she looks alike in a bright room and a dark corridor.
  - Only the rendering layer `Character` receives it, so the baked light of the room stays. `setup:project` turns rendering layers on and names this layer, because URP passes only named layers to the shaders.
  - A room bundle from before this change has no shader variant that checks the layer, and the light then also lights the room. So import such a room again.
  - In 2LDK, the pixels outside the character stayed the same. The PMX models with MMD Toon Lit changed most: their gray faces and clothes took their colors.
- The project has no audio module and no particle module, so the sounds and the particles of a world drop.
- A player with a room took 2.1 seconds to exit on an RTX 5080, because it writes a larger shader cache. So the Unity manager gives the sidecar 5 seconds after `host.shutdown`. Other sidecars keep 2 seconds.
- The licenses of such worlds forbid redistribution. So the packages, the bundles, and `Assets/LocalRooms` stay out of Git and out of each build. Each developer imports their own copy.

## Steps

| Step | Content | Needs Unity | Done when |
| --- | --- | --- | --- |
| U0 | Engine folder, `Core` with tests through `dotnet`, `stage-sidecar` schemas, shared fixture | No | TypeScript and C# tests pass on the same fixture. |
| U1 | `stage-sidecar` host, Godot on the new host, Unity service, Eventa contracts, `unity` renderer, settings switch | No | A fake sidecar script receives the model path and the signals. Godot tests still pass. |
| U2 | Unity project, VRM load, window output, attach and player modes | Yes | A VRM model selected in AIRI shows in a Unity window. |
| U3 | Expressions, idle, gestures, mouth, procedural offsets, for VRM and PMX models | Yes | A chat reply with TTS moves the character. The 8 gestures match the three.js stage on PMX and VRM models. |
| U4 | MMD prototype, the choice of a library, and the model path from AIRI. The owner chose this step before U3. | Yes | A PMX model of the owner shows from the button of AIRI. The prototype moved its morphs by name. |
| U5a | The output choice in Settings, `--airi-output`, the output in `attach.json`, and the outputs in `stage.ready` | Yes, for the ready message. No plugin and no display. | A start with the spatial reality display gives the window and a warning in Settings. |
| U5b | `SrDisplayOutput`, scale from bounds, gaze at the viewer, packaging | Yes, plus the plugin and the display | The character shows on a real ELF-MN1 in the view space. |

The ELF-MN1 went on sale on 2026-12-11, and step U5a ended on that day. Step U5b ended on 2026-12-13, except the packaging: the owner saw the character in 3D on the ELF-MN1. The release packaging stays out of scope, because a build with the plugin stays on the PC of the owner.

## What this design does not do

These are differences from the three.js stage. Each one is a choice, not a defect to hide:

- No transparent desktop mascot window. The Unity window is opaque. The target is the ELF-MN1, and the three.js stage still serves the desktop.
- No camera sliders in Settings for Unity. `SrDisplayOutput` has no camera to control. In `WindowOutput`, the owner moves the camera with the mouse in the Unity window.
- No pointer interaction with the Unity character.
- No Live2D, Spine, or tachie in Unity.
- No VMD motions in Unity: neither an idle that the owner chose, nor a motion mapped to an emotion. The pose path and the playback of a VMD file cannot run together.
- No expression tracks of a `.vrma` clip in Unity.
- No idle saccades, no head aim from the gaze, and no gaze at a target in Unity. The thinking look-away moves the eyes. Step U5 adds the gaze at the viewer.

## Risks

| Risk | Result | Action |
| --- | --- | --- |
| The ELF-MN1 plugin has requirements that are not public yet. | Project settings change. | Read the plugin notes on release. All Sony use is in `SrDisplay/`. |
| The plugin needs window focus or fullscreen. | The owner cannot use the chat window at the same time. | The player window covers the display, and the window of AIRI stays on the main monitor. A chat during the output is not checked yet. |
| UniVRM does not work on Mono. | Step U2 stops. | Test it first in step U2. If it fails, check the IL2CPP support of the Windows plugin. |
| A new version of unity-mmd-loader changes its API. The project is before version 1.0. | An update of the package fails. | The repository keeps a copy of v0.5.1, and it updates only by a decision. |
| `AiriMmdHostPose` uses internal API of the loader. | An update of the package can break it. | The file is in the copy of the package, and `vendor-patches.md` names it in the update steps. |
| The 30 Hz JSON stream causes garbage collection pauses in Unity. | Small stutters. | Step U3 measured about 450 KB each second, 0 or 1 collections in 10 seconds, and a largest frame of 17.1 ms at 60 frames each second. So the stream stays JSON. If pauses become visible, change this message to a binary frame. |
| A call into the Sony runtime does not return, and the player stops. It happened once after 3.5 minutes on 2026-12-15. | The display shows one picture for good. | The host starts the player again after 15 seconds without `stage.alive`. |
| The Sony runtime refuses the start after an ended player. It happened on 2026-12-29, 0.3 seconds after the end of a silent player. In tests, a start 1 second after the end of a working player failed, and starts after 3 and 5 seconds connected. | The new player shows a window during a game, or the plugin shows an error window and the player waits for it. | The host waits 5 seconds before each start, and it tries up to three starts. A player with the error window sends no `stage.ready`, so its start fails after 20 seconds. |
| Sony warns that content outside the view space can harm comfort. | The owner can feel discomfort. | Scale from bounds, keep Spatial Clipping on, and check on the real display. |

## Sources

- [ELF-MN1 download (smartphone)](https://xyn.sony.net/en/developer/setup/spatial-reality-display-mini/download-info) and [ELF-MN1 download (Windows)](https://xyn.sony.net/en/developer/setup/spatial-reality-display-mini/download-info2)
- [ELF-MN1 prefab](https://xyn.sony.net/en/developer/setup/spatial-reality-display-mini/unity/srdmanagerprefab), [World Scaling](https://xyn.sony.net/en/developer/setup/spatial-reality-display-mini/unity/worldscaling), [Spatial Clipping](https://xyn.sony.net/en/developer/setup/spatial-reality-display-mini/unity/spatialclipping), [Android builds](https://xyn.sony.net/en/developer/setup/spatial-reality-display-mini/unity/builds-for-android)
- [ELF-SR Unity quickstart](https://xyn.sony.net/en/developer/setup/spatial-reality-display/unity/quickstart)
- [UniVRM](https://github.com/vrm-c/UniVRM)
