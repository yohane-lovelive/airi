using System;
using System.Threading;
using System.Threading.Tasks;
using Airi.Stage.Core;
using UnityEngine;

namespace Airi.Stage
{
    /// <summary>
    /// Where the stage shows the avatar. A normal window and a spatial reality display differ in
    /// their cameras and their scale, so the rest of the stage does not know which one runs.
    /// </summary>
    public interface IStageOutput
    {
        /// <summary>
        /// The eyes of the viewer: the camera of a window, or the head of the person in front of a spatial reality
        /// display. The character turns to it during an attention, and the light comes from its side.
        /// </summary>
        Vector3 ViewerPosition { get; }

        /// <summary>The direction in which the viewer looks into the scene.</summary>
        Vector3 ViewDirection { get; }

        /// <summary>
        /// The head of a real viewer that the output sees now, or null. Without a walk, the character looks at it, so
        /// her eyes follow the owner in front of the display.
        /// </summary>
        Vector3? TrackedViewer { get; }

        /// <summary>Fits the output to a new avatar. It runs when a model loads.</summary>
        void Frame(Bounds avatarBounds);

        /// <summary>
        /// Moves the framing with the avatar, by the move of the avatar since the last <see cref="Frame"/>. The stage
        /// calls it once in each frame, after the avatar moved. The output can smooth the move, and the angles of the
        /// camera stay.
        /// </summary>
        void Follow(Vector3 offset);

        /// <summary>Follows a change of the output, for example a new window size. It runs each frame.</summary>
        void Tick();

        /// <summary>
        /// Shows the character and the screen of her place together, or returns to the usual view with null. The stage
        /// calls it once in each frame, before <see cref="Follow"/>.
        /// </summary>
        void ShowPlace(StagePlaceSubject? subject);
    }

    /// <summary>What the stage gives an output when it creates it.</summary>
    public readonly struct StageOutputContext
    {
        public StageOutputContext(Camera camera, Transform parent, double facingDegrees, string cameraText)
        {
            Camera = camera;
            Parent = parent;
            FacingDegrees = facingDegrees;
            CameraText = cameraText;
        }

        /// <summary>The camera of the scene. It holds the settings of the look, for example the background and the effects.</summary>
        public Camera Camera { get; }

        /// <summary>The object of the stage. The output puts its own objects under it.</summary>
        public Transform Parent { get; }

        /// <summary>The facing of the stage about the vertical axis: the facing of a room, or 0 without a room.</summary>
        public double FacingDegrees { get; }

        /// <summary>
        /// The view of the owner for the window: the argument <c>--airi-camera</c>, or the saved camera, or an empty text.
        /// An output that cannot move its view, such as a spatial reality display, still takes its direction from it.
        /// </summary>
        public string CameraText { get; }
    }

    /// <summary>
    /// The outputs that live in an assembly of their own. <c>Airi.Stage.SrDisplay</c> compiles only with the Sony plugin,
    /// so it sets <see cref="SpatialRealityDisplay"/> when it loads, and this assembly needs no reference to it.
    /// </summary>
    public static class StageOutputs
    {
        /// <summary>
        /// Connects to a spatial reality display and gives its output, or null when the display does not answer. It is
        /// null in a build without the Sony plugin.
        /// </summary>
        public static Func<StageOutputContext, CancellationToken, Task<IStageOutput>> SpatialRealityDisplay { get; set; }
    }
}
