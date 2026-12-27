# Cloth simulation in the Unity stage

Status: accepted

Japanese version: [2026-12-23-unity-stage-cloth.ja-JP.md](2026-12-23-unity-stage-cloth.ja-JP.md)

## Context

The Unity stage shows MMD models with the rigid bodies of MMD, see [the ADR of the stage](2026-11-06-unity-stage-sidecar.md). These bodies move bones, and the clothes follow the bones.

The owner wants skirts and sleeves that move like cloth. The model of the owner, ENE of the YYB style, shows the limits of the bones:

- The skirt has 24 bones in 3 rows. It bends in straight pieces.
- Each sleeve has one bone. It moves as a stiff tube.
- In the walk and in the idle, the sleeves lie inside the skirt, because the hips of the model are wide.

A bench compared four solvers on this model on 2026-12-22 and 2026-12-23. It used an RTX 5080 with no game. Each row moves the skirt and both sleeves.

| Option | Time for each picture | Result |
| --- | --- | --- |
| The bones of MMD | Below 1 ms of CPU | The clothes stay stiff, and the legs come through the skirt. |
| XPBD, a classic solver | 3 to 4 ms of CPU | Soft clothes with nearly no cut between sleeve and skirt. It leaves the GPU to a game. |
| NeDO with its official weights | About 7.5 ms of GPU | The smoothest clothes. It runs in Python only, and its weights are for non-commercial research only. |
| **NeuralClothUnity** | About 12.5 ms of GPU | Chosen by the owner. It runs in Unity, and its code and weights are under Apache-2.0. |

## Decision

### The package

- `Packages/manifest.json` takes [NeuralClothUnity](https://github.com/kblood/NeuralClothUnity) from Git at one commit. It is a young project, so a new version needs a new bench run.
- The package needs Direct3D 12 and compute shaders. Without them, the MMD physics moves the clothes.
- The player build copies the license and the notice of the package beside the player.

### Plain cloth under the real clothes

The solver breaks on folds and thin triangles. So it moves a plain cloth with an even mesh, and the real clothes follow it.

- `ClothTailor` makes the plain cloth when the model loads. It measures the real clothes, and nothing of a model is in Git.
- The skirt is a closed grid with 64 columns. A short skirt has 12 rows, and a longer one has a row for each 2.8 cm. Each sleeve has 40 columns and 16 to 24 rings, because a long sleeve needs more. All pieces are in one solver, so they push each other away.
- The solver takes at most 32 capsules, and they push the cloth. 12 are for the hips and the thighs, and 20 are for the forearms, the hands, and the fingers.
- A skirt that covers the knees needs 6 more capsules for the shins. Each hand then leaves out 3 capsules of its fingers.
- `ClothTailor` and the other parts with no picture are in `Core`, so `dotnet` tests them with a simple doll.

### Which clothes move

The names of the bones differ from author to author. So `ClothFinder` uses names only for the standard bones of the body, and it finds the clothes by their shape.

- A skirt is a cloth that goes around both legs, with nearly no surface between them. Shorts have a quarter of their surface there, and a tail does not go around the legs.
- The first search looks at the clothes on the swinging bones of the hips. The next ones also take the bones of the chest and the legs, a skirt with no bones of its own, and a coat that is open in front.
- The other layers of the skirt and its ribbons move with it. The hem of a jacket or a cardigan over the skirt is one more layer.
- A skirt with no bones of its own can be the lining of a long dress. When a longer cloth hangs over it, the MMD physics moves both.
- A sleeve is a tube around the forearm with a radius of at least 4 cm and a length of at least 12 cm. A tight sleeve has no room for the cloth, so the bones move it.
- A skirt without wide sleeves gets the cloth. Sleeves without a skirt do not. They broke on five of seven models, and they cost as much GPU time as a skirt.
- The arm must lie inside its sleeve at rest, because the solver cannot take it back in. The sleeve of a kimono hangs below the arm, so the bones move it.
- A part that hangs farther below the hem than the skirt is long keeps the MMD physics, and the skirt does not. A long ribbon and the long back of a dress are examples. The plain cloth ends at the hem, and it cannot bend such a part.
- A skirt to the feet keeps the MMD physics, because the capsules of the shins end above them. A skirt with less than 8 cm that can swing keeps it too.
- A skirt that hangs below the hip joints keeps it as well. Each step pushes the thigh through the part that the hips hold, and the cloth broke in each test walk.
- A dress that is short on one side and long on the other keeps it too. Its plain cloth had edges of 55 cm, and it broke in a walk.
- The capsules take their sizes from the body of the model. Without a leg mesh under the skirt, the shapes of the MMD physics give the sizes.
- The player log names each piece that moves as cloth, and the reason for each piece that does not.

### Few solver runs

One run of the solver costs about 6 ms. Two runs for each picture are the most that fit into 60 pictures each second. The bench needed 6 runs for a stable cloth. Two changes make 2 runs enough:

- The solver works in a frame that follows 80 percent of the motion of the model. So a walk is a slow pull for the cloth.
- Before the runs, each free vertex moves by 70 percent of the motion of its bones.

The stage holds about 60 pictures each second while the cloth is on, so a fast monitor does not multiply the GPU load.

A slow stage breaks the cloth, because each run then covers too much time. On one model, the cloth was stable at 44 pictures each second. It broke in one of three walks at 40, and in each walk at 30.

- With 4 runs at 30 pictures, the same model did not break. But a game that slows the stage down leaves no GPU time for more runs.
- So below 43 pictures each second, the MMD physics moves the clothes and the solver stops. The game gets the GPU time back.
- `ClothPaceWatch` judges 20 pictures together, so one long picture has no effect.
- The cloth tries again after 30 seconds. Each next rest is twice as long, up to 8 minutes. A failed try ends before the cloth fades in, so it does not show.

### Start and rest

- The cloth starts in the rest pose of the model and moves to the live pose in 1 second. The MMD physics moves the clothes in this time. Then the picture goes over to the cloth in 0.3 seconds.
- A start in the live pose does not work. The hanging sleeves are then inside the skirt, and the solver never pulls them out.
- While she sits, the clothes go back to the MMD physics, and the solver stops. In a sit, the hands and the thighs hold the skirt between them, and the cloth rode up in the bench. The cloth starts again only after the last pose of the exit clip faded out.
- The same rest starts when the arms come nearer to each other than 16 cm, for example for crossed arms. It ends when they part by 20 cm. The solver tangles two sleeves that lie on each other, and the clothes stayed crumpled for seconds after the arms went down.

### Sleeves and skirt

- While the cloth is on, a hanging arm opens by at least 8 degrees. The forearms are otherwise inside the hips, and no cloth fits between them. A raised arm and a sit keep their pose.
- A wide skirt needs more room. A hand in the skirt pushes the cloth aside with each small move of the idle, until the cloth folds and breaks. So `ClothArmOpening` finds the smallest angle up to 20 degrees that keeps the hand 1 cm outside the skirt.
- A compute shader dresses the real clothes. It moves the sleeves over the hands, and it moves the skirt out of the sleeves and the legs.
- The capsules are round, and a body is not. On some models, 2 to 5 cm of the body are outside the capsules. So the shader also keeps the skirt outside points on the surface of the body.
- A push keeps the layers and the folds of a skirt in order, and `ClothLayers` finds the room of each vertex when the model loads. With one room for all, an inner layer showed through the outer one.
- A vertex goes no farther out than at rest, because authors hide the top of an inner layer inside the body.

### A tangled or broken cloth

- The stage reads the cloth back from the GPU every 20 pictures, with no wait.
- After a raised arm drops, a cuff can pass into the skirt between two runs of the solver. The contact then holds it there, and the next bow tore the cloth. So the stage counts the edges of one piece that go through another piece.
- With more than 3 such edges in 2 looks, the clothes fade to the MMD physics. The cloth starts again from the rest pose and fades in. This takes about 1.6 seconds.
- A fast arm can also pass through its own sleeve. The stage looks for an arm bone that cuts the sleeve, and the same new start puts the sleeve back on the arm.
- A pose that always tangles the cloth doubles the time until the next such start, from 2 seconds up to 60 seconds.
- A cloth with more than 2 percent of torn edges starts again at once.
- After more than 3 breaks in one minute, the MMD physics takes over until the next model or the next change of the setting.

### The setting

- The models page of Settings has the switch "Unity Stage: Cloth simulation". It is off by default, because the solver takes most of the GPU time of a picture.
- The device keeps the value, because its GPU does the work.
- The host message `host.character.cloth` with `{ "enabled": boolean }` carries it. Electron sends it on each change, and to a new sidecar only when it is on. A new sidecar starts without the cloth.

## Consequences

- A game on the same GPU loses frames while the cloth is on. When the game slows the stage down, the cloth stops. For game commentary, the cloth is still better off.
- The hair, the ears, and the clothes that the finder leaves out keep the MMD physics.
- Of the 72 PMX models of the owner, 63 get the cloth. The log gives the reason for each other model.
- In the walk and in the idle, the visible part of the sleeves does not cut the skirt. After an arm drops fast from above, a cuff can cut the skirt for up to 1 second, until the cloth starts again.
- A fingertip can show for a moment at the edge of a cuff after such a drop.
- With crossed arms, the sleeves move as they do without the cloth.
- XPBD stays the way out if the GPU time becomes a problem. The plain cloth, the capsules, the shader, and the setting do not depend on the solver.
