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
    /// This assembly compiles only with the Sony plugin, because <c>Assets/csc.rsp</c> defines AIRI_SRDISPLAY then.
    /// </summary>
    internal sealed class SrDisplayOutput : IStageOutput
    {
        /// <summary>The plugin needs about a second to find the display. A display that does not answer here is gone.</summary>
        private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(15);

        /// <summary>
        /// The near plane of the eye cameras, in world units at a scale of 1. The viewer sits about 30 cm from the panel,
        /// so this keeps the whole box in view at each scale.
        /// </summary>
        private const float NearClipAtScaleOne = 0.01f;

        private readonly PortraitSRDManager _manager;
        private readonly SRDCameras _cameras;
        private readonly StageCameraFollow _follow = new StageCameraFollow();

        /// <summary>The turn of the box. The viewer looks along its forward.</summary>
        private readonly Quaternion _view;

        /// <summary>The width, the height, and the depth of the box at a scale of 1, in meters.</summary>
        private readonly Vector3 _box;

        /// <summary>The place of the manager at the last <see cref="Frame"/>.</summary>
        private Vector3 _framedPosition;

        private bool _faceTracked;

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
            PrepareWatcherCamera(root.transform, context.Camera);
            root.SetActive(true);

            Task<bool> connect = manager.ConnectAsync();
            Task finished = await Task.WhenAny(connect, Task.Delay(ConnectTimeout, token));
            if (finished != connect || !connect.Result)
            {
                Debug.LogWarning(finished == connect
                    ? "[Airi] The Sony plugin could not connect to a spatial reality display."
                    : $"[Airi] The Sony plugin did not connect in {ConnectTimeout.TotalSeconds:F0} seconds.");
                UnityEngine.Object.Destroy(root);
                return null;
            }

            // The plugin draws the display, so the normal camera only costs time. Sony also turns VSync off for the
            // display, because a wait for VSync delays the picture after a move of the head.
            context.Camera.enabled = false;
            QualitySettings.vSyncCount = 0;
            return new SrDisplayOutput(manager, ViewOf(context));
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

            // The front of the box is on the side of the viewer, and she stands near it.
            var feet = new Vector3(avatarBounds.center.x, avatarBounds.min.y, avatarBounds.center.z);
            _framedPosition = feet - (_view * new Vector3(0f, 0f, _box.z * scale * (float)SrDisplayFit.FeetDepthShare));
            _manager.transform.SetPositionAndRotation(_framedPosition, _view);
            _follow.Reset(0, 0, 0);
            Debug.Log($"[Airi] The view space holds a character of {avatarBounds.size.y:F2} m at a scale of {scale:F2}.");
        }

        public void Follow(Vector3 offset)
        {
            _follow.FollowTarget(Time.deltaTime, offset.x, offset.y, offset.z);
            _manager.transform.position = _framedPosition + new Vector3((float)_follow.TargetX, (float)_follow.TargetY, (float)_follow.TargetZ);
        }

        public void Tick()
        {
        }

        /// <summary>The box stays on the character, because a screen beside her would leave the view space.</summary>
        public void ShowPlace(StagePlaceSubject? subject)
        {
        }
    }
}
