using System;
using System.Threading;
using System.Threading.Tasks;
using Airi.Stage.Core;
using SRD.Core;
using UnityEngine;
using UnityEngine.Rendering.Universal;

namespace Airi.Stage.SrDisplay
{
    /// <summary>
    /// Shows the stage on a Sony spatial reality display, for example the ELF-MN1, through the Sony plugin.
    ///
    /// The plugin renders one camera for each eye of the viewer and follows the head of the viewer. This output puts the
    /// view space of the display around the character: the box stands on her feet, near its front. The box looks into
    /// the scene from the side of the window camera of the owner, so a walk or a turn of her does not turn the room.
    ///
    /// Lifecycle:
    /// - <see cref="CreateAsync"/> connects at the start of the stage. A display that does not answer gives no output,
    ///   and the stage uses the window.
    /// - The normal camera of the scene stays off while this output runs. The plugin draws the picture of the display.
    ///
    /// Checks of the picture (the owner saw double pictures on 2026-12-13): each 10 seconds, the log tells the frame rate,
    /// the slowest frame, and the share of frames with a tracked face. With the window of the player in front, the key E
    /// turns the Easy Fusion Mask on or off, and the key P turns the effects of the look on or off. The variable
    /// AIRI_UNITY_STAGE_SRD_QUALITY=0 turns the High Image Quality Mode of the plugin off at the start.
    ///
    /// This assembly compiles only with the Sony plugin, because <c>Assets/csc.rsp</c> defines AIRI_SRDISPLAY then.
    /// </summary>
    internal sealed class SrDisplayOutput : IStageOutput
    {
        /// <summary>The plugin needs about a second to find the display. A display that does not answer here is gone.</summary>
        private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(15);

        /// <summary>Unity applies a change of the window in a later frame, so the way back to the window waits between its steps.</summary>
        private static readonly TimeSpan WindowChangeWait = TimeSpan.FromSeconds(0.3);

        /// <summary>
        /// The near plane of the eye cameras, in world units at a scale of 1. The viewer sits about 30 cm from the panel,
        /// so this keeps the whole box in view at each scale.
        /// </summary>
        private const float NearClipAtScaleOne = 0.01f;

        /// <summary>The log tells the frame rate and the tracking once in this many seconds.</summary>
        private const float ReportSeconds = 10f;

        /// <summary>
        /// The most pictures in a second. Without a limit, the stage draws up to 91, and a game beside it loses that time.
        /// The cloth uses the same rate.
        /// </summary>
        private const int PicturesPerSecond = ClothPacing.PicturesPerSecond;

        /// <summary>The output asks the plugin once in this many seconds whether the head tracking runs.</summary>
        private const float TrackingCheckSeconds = 2f;

        private readonly PortraitSRDManager _manager;
        private readonly SRDCameras _cameras;

        /// <summary>The turn of the box. The viewer looks along its forward.</summary>
        private readonly Quaternion _view;

        /// <summary>The width, the height, and the depth of the box at a scale of 1, in meters.</summary>
        private readonly Vector3 _box;

        /// <summary>The place of the manager at the last <see cref="Frame"/>.</summary>
        private Vector3 _framedPosition;

        /// <summary>The scale at the last <see cref="Frame"/>, for her usual view.</summary>
        private float _framedScale = 1f;

        /// <summary>The view of the current place with a screen, and the name of that place, or null away from it.</summary>
        private SrDisplayView? _placeView;
        private string _placeName;

        /// <summary>How far the box moved from her usual view to the view of the place, from 0 to 1.</summary>
        private float _placeWeight;

        private float _trackingCheckSeconds;
        private int _focusedFrames;
        private int _trackingRestarts;

        private bool _faceTracked;

        private float _reportSeconds;
        private int _reportFrames;
        private int _trackedFrames;
        private float _slowestFrame;

        private SrDisplayOutput(PortraitSRDManager manager, Quaternion view)
        {
            _manager = manager;
            _cameras = new SRDCameras(manager);
            _view = view;
            _box = MeasureBox(manager);
            _manager.OnFaceTrackStateEvent ??= new SRDManagerBase.SRDFaceTrackStateEvent();
            _manager.OnFaceTrackStateEvent.AddListener(tracked => _faceTracked = tracked);
            Debug.Log($"[Airi] The spatial reality display runs. Its view space is {_box.x * 100:F1} x {_box.y * 100:F1} x {_box.z * 100:F1} cm at a scale of 1.");
        }

        public Vector3 ViewerPosition => _cameras.AnchorTransform.position;

        /// <summary>The viewer looks at the panel, so the view goes along the depth of the box.</summary>
        public Vector3 ViewDirection => _manager.transform.forward;

        public Vector3? TrackedViewer => _faceTracked ? _cameras.AnchorTransform.position : (Vector3?)null;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]
        private static void Register()
        {
            StageOutputs.SpatialRealityDisplay = CreateAsync;
        }

        /// <summary>
        /// Connects to the display.
        ///
        /// Returns:
        /// - The output, or null when the plugin finds no display, finds no runtime, or does not answer in time.
        /// </summary>
        private static async Task<IStageOutput> CreateAsync(StageOutputContext context, CancellationToken token)
        {
            var root = new GameObject("Airi SR Display");
            root.SetActive(false);
            root.transform.SetParent(context.Parent, false);
            PortraitSRDManager manager = root.AddComponent<PortraitSRDManager>();
            manager.IsAutoConnectEnabled = false;
            string quality = Environment.GetEnvironmentVariable("AIRI_UNITY_STAGE_SRD_QUALITY");
            manager.IsHighImageQualityMode = quality != "0" && quality != "off";
            Debug.Log($"[Airi] The High Image Quality Mode of the Sony plugin is {(manager.IsHighImageQualityMode ? "on" : "off")}.");
            PrepareWatcherCamera(root.transform, context.Camera);
            // The plugin changes both before it connects, and a failed connection leaves them changed.
            int queuedFrames = QualitySettings.maxQueuedFrames;
            MainWindowFrame windowFrame = MainWindowFrame.Read();
            root.SetActive(true);

            Task<bool> connect = manager.ConnectAsync();
            Task finished = await Task.WhenAny(connect, Task.Delay(ConnectTimeout, token));
            if (finished != connect || !connect.Result)
            {
                Debug.LogWarning(finished == connect
                    ? "[Airi] The Sony plugin could not connect to a spatial reality display."
                    : $"[Airi] The Sony plugin did not connect in {ConnectTimeout.TotalSeconds:F0} seconds.");
                UnityEngine.Object.Destroy(root);
                QualitySettings.maxQueuedFrames = queuedFrames;
                await LeaveFullScreenAsync(windowFrame);
                return null;
            }

            // The plugin draws the display, so the normal camera only costs time. Sony also turns VSync off for the
            // display, because a wait for VSync delays the picture after a move of the head. So a timer holds the rate.
            context.Camera.enabled = false;
            QualitySettings.vSyncCount = 0;
            Application.targetFrameRate = PicturesPerSecond;
            return new SrDisplayOutput(manager, ViewOf(context));
        }

        /// <summary>
        /// Gives the window back as it was before the plugin started. The order counts: a full screen that still waits in
        /// Unity must not come last, and Unity takes the title bar away when it leaves the full screen.
        /// </summary>
        private static async Task LeaveFullScreenAsync(MainWindowFrame windowFrame)
        {
            await Task.Delay(WindowChangeWait);
            Screen.fullScreenMode = FullScreenMode.Windowed;
            await Task.Delay(WindowChangeWait);
            windowFrame.Restore();
            await Task.Delay(WindowChangeWait);
        }

        /// <summary>
        /// Gives the watcher camera the look of the scene camera: the background, the layers, and the effects. The plugin
        /// copies the watcher camera, with its URP data, for each eye.
        /// </summary>
        private static void PrepareWatcherCamera(Transform root, Camera scene)
        {
            Transform presence = Child(root, "Presence");
            Transform anchor = Child(presence, "WatcherAnchor");
            Transform cameraObject = Child(anchor, "WatcherCamera");
            Camera watcher = cameraObject.gameObject.AddComponent<Camera>();
            watcher.CopyFrom(scene);
            watcher.enabled = true;
            watcher.targetDisplay = 0;
            watcher.nearClipPlane = NearClipAtScaleOne;

            UniversalAdditionalCameraData source = scene.GetUniversalAdditionalCameraData();
            UniversalAdditionalCameraData target = watcher.GetUniversalAdditionalCameraData();
            target.renderPostProcessing = source.renderPostProcessing;
            target.antialiasing = source.antialiasing;
            target.antialiasingQuality = source.antialiasingQuality;
            target.renderShadows = source.renderShadows;
            target.volumeLayerMask = source.volumeLayerMask;
            target.volumeTrigger = null;
        }

        /// <summary>Gives the turn of the box from the saved view of the owner. A broken text gives the full view.</summary>
        private static Quaternion ViewOf(StageOutputContext context)
        {
            var rig = new StageCameraRig(StageCameraLimits.Free);
            if (!string.IsNullOrEmpty(context.CameraText) && !rig.TryLoad(context.CameraText))
            {
                Debug.LogWarning($"[Airi] The saved camera {context.CameraText} is broken, so the display uses the full view.");
            }

            float yaw = (float)SrDisplayFit.ViewYawDegrees(rig, context.FacingDegrees);
            Debug.Log($"[Airi] The display looks into the stage at {yaw:F0} degrees, from the view {rig.Save()}.");
            return Quaternion.Euler(0f, yaw, 0f);
        }

        private static Transform Child(Transform parent, string name)
        {
            Transform child = parent.Find(name);
            if (child != null)
            {
                return child;
            }

            child = new GameObject(name).transform;
            child.SetParent(parent, false);
            return child;
        }

        /// <summary>Reads the box from the edges of the panel, so a display with another panel gets its own box.</summary>
        private static Vector3 MeasureBox(PortraitSRDManager manager)
        {
            Vector3 scale = manager.Presence.localScale;
            Vector3 leftBottom = Vector3.Scale(manager.DisplayEdges.LeftBottom.localPosition, scale);
            Vector3 rightBottom = Vector3.Scale(manager.DisplayEdges.RightBottom.localPosition, scale);
            Vector3 leftUp = Vector3.Scale(manager.DisplayEdges.LeftUp.localPosition, scale);
            return new Vector3(
                Mathf.Abs(rightBottom.x - leftBottom.x),
                Mathf.Abs(leftUp.y - leftBottom.y),
                Mathf.Abs(leftUp.z - leftBottom.z));
        }

        public void Frame(Bounds avatarBounds)
        {
            float scale = (float)SrDisplayFit.Scale(
                avatarBounds.size.x,
                avatarBounds.size.y,
                avatarBounds.size.z,
                _box.x,
                _box.y,
                _box.z,
                SrDisplayFit.Margin);
            _manager.SRDViewSpaceScale = scale;
            _framedScale = scale;

            // The front of the box is on the side of the viewer, and she stands near it.
            var feet = new Vector3(avatarBounds.center.x, avatarBounds.min.y, avatarBounds.center.z);
            float feetDepth = (float)SrDisplayFit.FeetDepth(avatarBounds.size.x, avatarBounds.size.z, _box.z * scale);
            _framedPosition = feet - (_view * new Vector3(0f, 0f, feetDepth));
            _manager.transform.SetPositionAndRotation(_framedPosition, _view);
            Debug.Log($"[Airi] The view space holds a character of {avatarBounds.size.y:F2} m at a scale of {scale:F2}.");
        }

        /// <summary>
        /// Moves the box with her, with no delay. A delay lets her walk toward the front of the box, and Spatial Clipping
        /// would cut her there. At a place with a screen, the box turns to the view of the place over
        /// <see cref="StagePlaceShot.BlendSeconds"/>, and back when she leaves.
        /// </summary>
        public void Follow(Vector3 offset)
        {
            Vector3 usual = _framedPosition + offset;
            float goal = _placeView != null ? 1f : 0f;
            _placeWeight = Mathf.MoveTowards(_placeWeight, goal, Time.deltaTime / (float)StagePlaceShot.BlendSeconds);
            if (_placeWeight <= 0f || _placeView == null)
            {
                _manager.SRDViewSpaceScale = _framedScale;
                _manager.transform.SetPositionAndRotation(usual, _view);
                return;
            }

            SrDisplayView place = _placeView.Value;
            float weight = Mathf.SmoothStep(0f, 1f, _placeWeight);
            var placePosition = new Vector3((float)place.X, (float)place.Y, (float)place.Z);
            Quaternion placeRotation = Quaternion.Euler(0f, (float)place.YawDegrees, 0f);
            _manager.SRDViewSpaceScale = Mathf.Lerp(_framedScale, (float)place.Scale, weight);
            _manager.transform.SetPositionAndRotation(
                Vector3.Lerp(usual, placePosition, weight),
                Quaternion.Slerp(_view, placeRotation, weight));
        }

        public void Tick()
        {
            ReadCheckKeys();
            KeepTracking();
            Report();
        }

        /// <summary>
        /// Starts the head tracking again when it stopped. Without it, the picture changes only in large steps when the
        /// viewer moves, as the owner saw after some time on 2026-12-15.
        /// </summary>
        private void KeepTracking()
        {
            _trackingCheckSeconds += Time.unscaledDeltaTime;
            if (_trackingCheckSeconds < TrackingCheckSeconds)
            {
                return;
            }

            _trackingCheckSeconds = 0f;
            if (_manager.IsHeadTrackingActive(out bool active) && !active)
            {
                bool restarted = _manager.RestartHeadTracking();
                _trackingRestarts++;
                Debug.LogWarning($"[Airi] The head tracking stopped, so the display starts it again: {(restarted ? "done" : "failed")}.");
            }
        }

        private void ReadCheckKeys()
        {
            if (Input.GetKeyDown(KeyCode.E))
            {
                _manager.EFMSettings.Enabled = !_manager.EFMSettings.Enabled;
                Debug.Log($"[Airi] The Easy Fusion Mask is {(_manager.EFMSettings.Enabled ? "on" : "off")}.");
            }

            if (Input.GetKeyDown(KeyCode.P))
            {
                UniversalAdditionalCameraData left = _cameras.LeftEyeCamera.GetUniversalAdditionalCameraData();
                UniversalAdditionalCameraData right = _cameras.RightEyeCamera.GetUniversalAdditionalCameraData();
                left.renderPostProcessing = !left.renderPostProcessing;
                right.renderPostProcessing = left.renderPostProcessing;
                Debug.Log($"[Airi] The effects of the look are {(left.renderPostProcessing ? "on" : "off")} on the display.");
            }
        }

        private void Report()
        {
            _reportSeconds += Time.unscaledDeltaTime;
            _reportFrames++;
            _trackedFrames += _faceTracked ? 1 : 0;
            _focusedFrames += Application.isFocused ? 1 : 0;
            _slowestFrame = Mathf.Max(_slowestFrame, Time.unscaledDeltaTime);
            if (_reportSeconds < ReportSeconds)
            {
                return;
            }

            Debug.Log($"[Airi] Display: {_reportFrames / _reportSeconds:F0} fps, the slowest frame {_slowestFrame * 1000:F0} ms, a face in {100f * _trackedFrames / _reportFrames:F0}% of the frames, the window in front in {100f * _focusedFrames / _reportFrames:F0}%, {_trackingRestarts} restarts of the tracking.");
            _reportSeconds = 0f;
            _reportFrames = 0;
            _trackedFrames = 0;
            _focusedFrames = 0;
            _slowestFrame = 0f;
        }

        /// <summary>
        /// Turns the box to show her face and the screen of her place, as the window shows them in a shot. The view of a
        /// place stays while she is there, so a small move of her head does not move the box.
        /// </summary>
        public void ShowPlace(StagePlaceSubject? subject)
        {
            if (subject == null)
            {
                if (_placeName != null)
                {
                    Debug.Log($"[Airi] The display leaves the view of the place {_placeName}.");
                }

                _placeView = null;
                _placeName = null;
                return;
            }

            if (subject.Value.Name == _placeName)
            {
                return;
            }

            // The box stands on the floor where she stood at the load. The usual view moves down with her hips while she
            // sits, so it is not the floor.
            float floor = _framedPosition.y;
            _placeName = subject.Value.Name;
            _placeView = SrDisplayFit.PlaceView(subject.Value, floor, _box.x, _box.y, _box.z);
            Debug.Log($"[Airi] The display shows her and the screen at {_placeName}: a view at {_placeView.Value.YawDegrees:F0} degrees, a scale of {_placeView.Value.Scale:F2}.");
        }
    }
}
