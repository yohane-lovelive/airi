using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Airi.Stage.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace Airi.Stage
{
    /// <summary>
    /// The entry of the sidecar. It connects to Electron main and applies its messages.
    ///
    /// Lifecycle:
    /// - The sidecar lives as long as its host. It exits when the host stops it or disappears, so
    ///   Electron cannot leave a stage window behind.
    /// - In the Editor, an exit ends Play mode. Electron main then waits for the next Play mode.
    /// </summary>
    public sealed class StageRoot : MonoBehaviour
    {
        /// <summary>UniVRM finds this shader by name at runtime, so a build must include it.</summary>
        private const string MToonShader = "VRM10/Universal Render Pipeline/MToon10";

        /// <summary>
        /// The light of MMD itself. MMD materials expect this value, and a stronger light turns a pale
        /// skin texture white, with its blush and its mouth gone.
        /// </summary>
        private const float MmdLightIntensity = 0.6f;

        /// <summary>The light that shows MToon materials of VRM models with no white areas.</summary>
        private const float VrmLightIntensity = 0.85f;

        /// <summary>A window that moves to a display keeps this far from the edges of its work area, in pixels.</summary>
        private const int WindowMargin = 40;

        /// <summary>The space for the title bar and the borders of the window, in pixels. The picture is this much smaller.</summary>
        private const int WindowFrame = 40;

        /// <summary>Unity applies a new size of the window in a later frame, and the stage reads the result after this time.</summary>
        private static readonly TimeSpan WindowSizeWait = TimeSpan.FromSeconds(0.3);

        private const int WindowSizeAttempts = 3;

        [SerializeField]
        private Camera _camera;

        [SerializeField]
        private Light _light;

        [SerializeField]
        private Volume _look;

        [SerializeField]
        private VolumeProfile _vrmLook;

        [SerializeField]
        private VolumeProfile _mmdLook;

        private readonly CancellationTokenSource _lifetime = new CancellationTokenSource();
        private StageSocketClient _socket;
        private IStageOutput _output;

        /// <summary>
        /// The time between two <c>stage.alive</c> messages. AIRI waits 15 seconds, so a slow frame of a few seconds,
        /// for example during a model load, does not look like a stop.
        /// </summary>
        private const float AliveSeconds = 2f;

        /// <summary>The real time of the next <c>stage.alive</c>, or null before <c>stage.ready</c>.</summary>
        private float? _nextAliveAt;

        /// <summary>The output that AIRI asked for.</summary>
        private StageOutput _requestedOutput;

        /// <summary>The output that this build shows. It differs from the request when the build cannot show the request.</summary>
        private StageOutput _usedOutput;
        private StageLook _stageLook;
        private StageGrade _grade;
        private StageRoom _room;
        private VrmAvatarHost _vrm;
        private MmdAvatarHost _mmd;
        private StageCharacter _character;

        /// <summary>The parent of the avatars. A walk moves it, and the stage under it stays.</summary>
        private Transform _avatarRoot;

        /// <summary>The place of <see cref="_avatarRoot"/> at the last framing. The camera follows the walk from it.</summary>
        private Vector3 _framedAt;

        private StageWalker _walker;

        /// <summary>The second monitor and the webcam at the desk of the commentary, or null.</summary>
        private StageWebcam _webcam;

        /// <summary>The game of a commentary on the first screen of the screen place, or null.</summary>
        private StageGameScreen _gameScreen;

        /// <summary>The chat of AIRI over the picture of the window, or null when no argument asks for it.</summary>
        private StageChatPanel _chatPanel;

        /// <summary>The last attention of the host: true for the viewer. Only a walking character acts on it.</summary>
        private bool _attention;

        /// <summary>The light that only the character receives in a room, or null without a room.</summary>
        private StageCharacterLight _characterLight;

        /// <summary>The number of the newest scene. An older scene drops its model when it finishes.</summary>
        private int _newestScene;

        private async void Start()
        {
            Application.runInBackground = true;
            string[] arguments = Environment.GetCommandLineArgs();

            // The output decides the cameras, so the stage reads where AIRI wants it before it builds the scene. In the
            // Editor, this waits for the attach file.
            AttachTarget? target = await FindTargetAsync(arguments);
            if (target == null)
            {
                if (!_lifetime.IsCancellationRequested)
                {
                    Debug.LogError("[Airi] Start this player from AIRI: the argument --airi-ws-url is missing.");
                    Exit(2);
                }

                return;
            }

            _requestedOutput = target.Value.Output;
            _grade = StageGrade.FromArguments(arguments);
            try
            {
                _room = await StageRoom.LoadAsync(arguments, _lifetime.Token);
            }
            catch (OperationCanceledException)
            {
                // The sidecar exits during the load, and nobody sees the room.
                return;
            }

            _avatarRoot = new GameObject("Avatar Root").transform;
            _avatarRoot.SetParent(transform, false);
            _stageLook = StageLook.FromArguments(arguments, _grade);
            if (_room != null)
            {
                PrepareRoom();
            }
            else
            {
                _grade.PrepareStage(_light);
            }

            // This comes before the output, because the Sony plugin makes the window as large as the display.
            StageWindowSize windowSize = WindowOutput.LoadSize();
            // The output copies the settings of the camera, so it comes after the room and the grade set them.
            _output = await CreateOutputAsync();
            if (_lifetime.IsCancellationRequested)
            {
                return;
            }

            if (_output == null)
            {
                await PlaceWindowAsync(
                    windowSize,
                    StageLaunch.FindDisplay(arguments, Environment.GetEnvironmentVariable("AIRI_UNITY_STAGE_DISPLAY")));
                if (_lifetime.IsCancellationRequested)
                {
                    return;
                }

                _output = new WindowOutput(
                    _camera,
                    _room?.CameraLimits ?? StageCameraLimits.Free,
                    StageCameraRig.FindInArguments(arguments),
                    _room != null ? (float)_room.Manifest.FacingDegrees : 0f,
                    _avatarRoot);
            }

            _vrm = new VrmAvatarHost(_avatarRoot, _stageLook);
            _mmd = new MmdAvatarHost(_avatarRoot, _stageLook);
            _character = new StageCharacter(transform, (message, type) => _socket?.Send(StageProtocol.CharacterError(message, type)));
            _walker = StageWalker.Create(arguments, _avatarRoot, _room, _character);
            // The display shows the picture of the plugin, and a panel over it would break the 3D picture.
            _chatPanel = _usedOutput == StageOutput.Window ? StageChatPanel.Create(arguments, transform) : null;
            if (_walker != null)
            {
                string motions = Path.Combine(Application.streamingAssetsPath, "AiriMotions");
                _ = _character.SetWalkAsync(Path.Combine(motions, StageWalk.FileName));
                _ = _character.SetSeatAsync(motions);
                _webcam = StageWebcam.Create(_room, _walker.ScreenPlace, transform);
                _gameScreen = StageGameScreen.Create(_walker.ScreenPlace, transform);
            }

            await ConnectAsync(target.Value.Url);
        }

        /// <summary>
        /// Connects to the spatial reality display when AIRI asks for it.
        ///
        /// Returns:
        /// - The output of the display, or null for the window. A build without the Sony plugin and a display that does
        ///   not answer both give the window, and the ready message tells AIRI which output the stage uses.
        /// </summary>
        private async Task<IStageOutput> CreateOutputAsync()
        {
            _usedOutput = StageLaunch.ResolveOutput(_requestedOutput, StageOutputs.SpatialRealityDisplay != null);
            if (_usedOutput != _requestedOutput)
            {
                Debug.LogWarning($"[Airi] This build has no output {StageOutputNames.ToName(_requestedOutput)}, so the stage uses {StageOutputNames.ToName(_usedOutput)}.");
            }

            if (_usedOutput != StageOutput.SpatialRealityDisplay)
            {
                return null;
            }

            // The display shows the room from the side that the owner chose for the window. This only reads the saved camera.
            string cameraText = StageCameraRig.FindInArguments(Environment.GetCommandLineArgs())
                ?? PlayerPrefs.GetString(WindowOutput.SavedCameraKey, string.Empty);
            var context = new StageOutputContext(
                _camera,
                transform,
                _room != null ? _room.Manifest.FacingDegrees : 0,
                cameraText);
            IStageOutput output = await StageOutputs.SpatialRealityDisplay(context, _lifetime.Token);
            if (output == null)
            {
                _usedOutput = StageOutput.Window;
                Debug.LogWarning("[Airi] The spatial reality display did not answer, so the stage uses the window.");
            }

            return output;
        }

        /// <summary>
        /// Gives the window its size and moves it to a display, for example a second monitor beside a game. The log lists
        /// the displays, so the owner can find the number. In the Editor, the Game view has no window of its own, so nothing
        /// moves.
        ///
        /// A size from a larger display does not fit a smaller one, and the bottom of the window, with the chat panel, is
        /// then off the display. So such a window gets smaller first.
        /// </summary>
        private static async Task PlaceWindowAsync(StageWindowSize size, int? number)
        {
            var displays = new List<DisplayInfo>();
            Screen.GetDisplayLayout(displays);
            Debug.Log($"[Airi] Displays: {string.Join(", ", displays.Select((display, index) => $"{index + 1} = {display.name} at ({display.workArea.x}, {display.workArea.y}), {display.width}x{display.height}"))}.");
            if (Application.isEditor)
            {
                return;
            }

            DisplayInfo? display = null;
            if (number > displays.Count)
            {
                Debug.LogWarning($"[Airi] Display {number} does not exist, so the window stays.");
            }
            else if (number != null)
            {
                RectInt area = displays[number.Value - 1].workArea;
                display = displays[number.Value - 1];
                size = size.Within(area.width - (2 * WindowMargin), area.height - (2 * WindowMargin) - WindowFrame);
            }

            await ResizeWindowAsync(size);
            if (display != null)
            {
                // The margin keeps the title bar on the display, so the owner can still drag the window.
                Screen.MoveMainWindowTo(display.Value, new Vector2Int(WindowMargin, WindowMargin));
            }
        }

        /// <summary>
        /// Gives the window its size. A move of the window in the same frame can drop the new size, so this waits for the
        /// result and asks again.
        /// </summary>
        private static async Task ResizeWindowAsync(StageWindowSize size)
        {
            for (int attempt = 1; attempt <= WindowSizeAttempts; attempt++)
            {
                var current = new StageWindowSize(Screen.width, Screen.height);
                if (size.Equals(current) && Screen.fullScreenMode == FullScreenMode.Windowed)
                {
                    return;
                }

                Debug.Log($"[Airi] The window of {current} gets {size}.");
                Screen.SetResolution(size.Width, size.Height, FullScreenMode.Windowed);
                await Task.Delay(WindowSizeWait);
            }
        }

        /// <summary>
        /// Puts the avatars into the room. The light of the stage would light the room too, so it goes off. A world bakes
        /// its lights, so the character gets a light of her own instead.
        /// </summary>
        private void PrepareRoom()
        {
            _room.PlaceAvatars(transform);
            _light.enabled = false;
            _characterLight = new StageCharacterLight(transform);
            _camera.clearFlags = CameraClearFlags.Skybox;
            _camera.fieldOfView = StageRoom.FieldOfView;
            _grade.PrepareRoom();
        }

        private void Update()
        {
            _output?.Tick();

            if (_socket == null)
            {
                return;
            }

            while (_socket.TryReceive(out string text))
            {
                HandleMessage(text);
            }

            // The socket sends from its own thread, so only a message from this loop shows that the loop runs. On
            // 2026-12-15 a call of the Sony plugin never returned, and the main thread stopped for good.
            if (_nextAliveAt is float aliveAt && Time.realtimeSinceStartup >= aliveAt)
            {
                _socket.Send(StageProtocol.StageAlive());
                _nextAliveAt = Time.realtimeSinceStartup + AliveSeconds;
            }

            if (_socket.IsClosed)
            {
                Debug.Log($"[Airi] {_socket.CloseReason}");
                Exit(0);
            }
        }

        /// <summary>The cloth holds GPU buffers, and Unity warns about each buffer that is left at the end.</summary>
        private void OnApplicationQuit()
        {
            _mmd?.Clear();
        }

        private void OnDestroy()
        {
            _lifetime.Cancel();
            _socket?.Dispose();
        }

        /// <summary>
        /// Finds the socket and the output. A player reads its arguments. Play mode in the Editor has no such arguments,
        /// so it waits for the attach file of Electron main.
        ///
        /// Returns:
        /// - The socket and the output, or null when nothing gives a socket.
        /// </summary>
        private async Task<AttachTarget?> FindTargetAsync(string[] arguments)
        {
            string url = StageLaunch.FindUrlInArguments(arguments);
            if (url != null)
            {
                return new AttachTarget(url, StageLaunch.FindOutput(arguments, Environment.GetEnvironmentVariable("AIRI_UNITY_STAGE_OUTPUT")));
            }

#if UNITY_EDITOR
            return await WaitForAttachFileAsync();
#else
            await Task.CompletedTask;
            return null;
#endif
        }

        private async Task ConnectAsync(string url)
        {
            var socket = new StageSocketClient();
            try
            {
                await socket.ConnectAsync(new Uri(url), _lifetime.Token);
            }
            catch (Exception error) when (!_lifetime.IsCancellationRequested)
            {
                socket.Dispose();
                Debug.LogError($"[Airi] Could not connect to AIRI: {error.Message}");
                Exit(1);
                return;
            }

            _socket = socket;

            string fatal = FindStartupFault();
            if (fatal != null)
            {
                Debug.LogError($"[Airi] {fatal}");
                _socket.Send(StageProtocol.StageFatal(fatal));
                return;
            }

            _socket.Send(StageProtocol.StageReady(_requestedOutput, _usedOutput));
            _nextAliveAt = Time.realtimeSinceStartup + AliveSeconds;
        }

#if UNITY_EDITOR
        /// <summary>
        /// Waits for the file of Electron main. Play mode can start first, so the file can come later.
        /// AIRI_UNITY_STAGE_ATTACH_FILE has priority, for a host with another data folder.
        /// </summary>
        private async Task<AttachTarget?> WaitForAttachFileAsync()
        {
            string path = Environment.GetEnvironmentVariable("AIRI_UNITY_STAGE_ATTACH_FILE");
            if (string.IsNullOrEmpty(path))
            {
                path = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "@proj-airi",
                    "stage-tamagotchi",
                    "unity-stage",
                    "attach.json");
            }

            Debug.Log($"[Airi] Waiting for {path}. Select the Unity Stage button in AIRI.");

            while (!_lifetime.IsCancellationRequested)
            {
                if (File.Exists(path))
                {
                    AttachTarget? target = StageLaunch.ReadAttachFile(File.ReadAllText(path));
                    if (target != null)
                    {
                        return target;
                    }
                }

                await Task.Delay(500);
            }

            return null;
        }
#endif

        /// <summary>Finds a project fault that makes each model fail, so the owner reads its cause once.</summary>
        private static string FindStartupFault()
        {
            if (GraphicsSettings.currentRenderPipeline == null)
            {
                return "The Unity stage has no render pipeline asset.";
            }

            if (Shader.Find(MToonShader) == null)
            {
                return $"The build of the Unity stage does not include the shader {MToonShader}.";
            }

            return null;
        }

        private void HandleMessage(string text)
        {
            HostMessage message;
            try
            {
                message = StageProtocol.ParseHostMessage(text);
            }
            catch (StageProtocolException error)
            {
                _socket.Send(StageProtocol.CharacterError(error.Message, string.Empty));
                return;
            }

            switch (message)
            {
                case SceneApplyMessage scene:
                    _ = ApplySceneAsync(scene);
                    break;
                case ShutdownMessage:
                    Exit(0);
                    break;

                case CharacterIdleMessage idle:
                    _ = _character.SetIdleAsync(idle.Path);
                    break;
                case CharacterExpressionMessage expression:
                    _character.SetExpression(expression);
                    break;
                case CharacterGestureKeysMessage keys:
                    _character.PlayKeys(keys);
                    break;
                case CharacterGestureVrmaMessage vrma:
                    _ = _character.PlayVrmaAsync(vrma);
                    break;
                case CharacterFrameMessage frame:
                    _character.ReceiveFrame(frame);
                    break;
                case CharacterAttentionMessage attention:
                    _attention = attention.ToViewer;
                    Debug.Log($"[Airi] Attention: {(attention.ToViewer ? "viewer" : "none")}.");
                    break;
                case CharacterClothMessage cloth:
                    Debug.Log($"[Airi] Cloth: {(cloth.Enabled ? "on" : "off")}.");
                    _mmd.SetCloth(cloth.Enabled);
                    break;
                case RoomScreenMessage screen:
                    // Electron sends frames only during a commentary. Without a screen place, they go nowhere.
                    _gameScreen?.Show(screen.Image);
                    break;
                case ChatFeedMessage feed:
                    // Electron sends the feed to each sidecar. Without the panel, it goes nowhere.
                    _chatPanel?.Show(feed.Entries);
                    break;
                case CharacterActivityMessage activity:
                    Debug.Log($"[Airi] Activity: {(activity.WatchingScreen ? "watching-screen" : "none")}.");
                    if (_walker != null)
                    {
                        _walker.SetActivity(activity.WatchingScreen);
                    }
                    else if (activity.WatchingScreen)
                    {
                        Debug.Log("[Airi] The character does not walk, so she does not go to a screen.");
                    }

                    if (!activity.WatchingScreen)
                    {
                        _gameScreen?.Hide();
                    }

                    break;
                default:
                    break;
            }
        }

        /// <summary>
        /// Applies the character after the clips of this frame. UniVRM reads the result later in
        /// this frame, because its execution order comes after the default order. The NavMesh agent
        /// moved the avatars before this call, so the camera follows them here.
        ///
        /// The attention of the viewer acts only while she walks through a room, as each part of W1 in
        /// the walking ADR stays off without its argument. Without it, the stage looks as before.
        /// </summary>
        private void LateUpdate()
        {
            if (_character == null)
            {
                return;
            }

            bool attending = _attention && _walker != null;
            Vector3 camera = _output.ViewerPosition;
            _walker?.Tick(Time.deltaTime, attending, camera);

            _gameScreen?.Tick();

            // The webcam films her while she sits at its desk.
            StagePlaceSubject? subject = _walker?.PlaceSubject;
            bool atWebcam = _webcam != null && _walker.Sits && subject?.Name == _webcam.PlaceName;
            _webcam?.Tick(Time.deltaTime, atWebcam ? subject.Value.Head : (StagePoint?)null);

            // During a commentary at the desk, she speaks to the webcam, as a streamer does.
            // Without a walk, her eyes follow the owner in front of a spatial reality display.
            Vector3 viewer = atWebcam && _walker.WatchingScreen ? _webcam.Position : camera;
            _character.LookAt(_walker != null ? _walker.GazeTarget(attending, viewer) : _output.TrackedViewer, _avatarRoot);
            _character.Tick(Time.deltaTime);

            // At a place with a screen, the camera shows her and the screen, also the second one. Elsewhere, it follows her.
            _output.ShowPlace(_webcam != null && subject?.Name == _webcam.PlaceName ? subject.Value.WithSecondScreen(_webcam.Screen) : subject);

            // When she sits, her head moves down and back with her hips, so the target of the camera moves too.
            _output.Follow(_avatarRoot.position - _framedAt + (_avatarRoot.rotation * _character.SeatShift));

            // The camera moved in the line above, so the light comes from its side of this frame. At the desk, the light
            // moves to the side of the webcam, as the light of a monitor.
            Vector3 view = _output.ViewDirection;
            if (_webcam != null)
            {
                view = Vector3.Slerp(view, _webcam.Forward, _webcam.Weight);
            }

            _characterLight?.Tick(Time.deltaTime, _avatarRoot.position, view);
        }

        private async Task ApplySceneAsync(SceneApplyMessage scene)
        {
            int current = ++_newestScene;
            IAvatarHost host = scene.Format == "pmx" ? _mmd : _vrm;
            IAvatarHost other = scene.Format == "pmx" ? _vrm : _mmd;

            try
            {
                Bounds? bounds = await host.LoadAsync(scene.Path, _lifetime.Token);
                if (bounds == null)
                {
                    return;
                }

                // Two formats have two hosts, so a host alone cannot see that a newer scene replaced it.
                if (current != _newestScene)
                {
                    host.Clear();
                    return;
                }

                other.Clear();
                _character.ShowAvatar(host);

                // The new model stands, so it leaves a seat. The bounds came from the old place of the root.
                Bounds framed = bounds.Value;
                framed.center += _walker?.ModelChanged() ?? Vector3.zero;
                if (_room != null)
                {
                    StageCharacterLight.Mark(_avatarRoot);
                    _look.sharedProfile = _grade.IsActive ? _grade.Profile : scene.Format == "pmx" ? _mmdLook : _vrmLook;
                }
                else if (_grade.IsActive)
                {
                    _light.intensity = _grade.KeyIntensity;
                    _look.sharedProfile = _grade.Profile;
                }
                else
                {
                    _light.intensity = _stageLook.LightIntensity(scene.Format == "pmx" ? MmdLightIntensity : VrmLightIntensity);
                    _look.sharedProfile = scene.Format == "pmx" ? _mmdLook : _vrmLook;
                }

                _framedAt = _avatarRoot.position;
                _output.Frame(framed);
                _socket.Send(StageProtocol.SceneApplied(scene.ModelId, ToProtocol(framed)));
            }
            catch (OperationCanceledException)
            {
                // The sidecar is exiting, and nobody reads the result.
            }
            catch (Exception error)
            {
                Debug.LogError($"[Airi] Could not load {scene.Path}: {error}");
                _socket.Send(StageProtocol.SceneError($"Could not load the model {scene.Name}: {error.Message}"));
            }
        }

        private static AvatarBounds ToProtocol(Bounds bounds)
        {
            return new AvatarBounds(
                bounds.center.x,
                bounds.center.y,
                bounds.center.z,
                bounds.size.x,
                bounds.size.y,
                bounds.size.z,
                Mathf.Max(bounds.size.x, bounds.size.y, bounds.size.z));
        }

        private static void Exit(int code)
        {
#if UNITY_EDITOR
            UnityEditor.EditorApplication.ExitPlaymode();
#else
            Application.Quit(code);
#endif
        }
    }
}
