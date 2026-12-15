using System;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Fits a character into the view space of a Sony spatial reality display.
    ///
    /// The view space is a box that holds the panel of the display. At a scale of 1, one world unit is one real meter,
    /// and the ELF-MN1 gives a box of about 7 x 12 x 6 cm. The manager of the Sony plugin multiplies the box by
    /// <c>SRDViewSpaceScale</c>, so a scale of 14 holds a character of about 1.6 m. Sony tells developers to keep
    /// objects in the box, because an object outside it can make the viewer feel unwell.
    /// </summary>
    public static class SrDisplayFit
    {
        /// <summary>The free border around the character: 10% of the box, for the arms and the hair that move.</summary>
        public const double Margin = 1.1;

        /// <summary>
        /// The nearest place of the character in the depth of the box, as a share from its front. In a room, a wall or a
        /// piece of furniture in front of her can hide her, and the viewer cannot go around it as the camera of a window
        /// does. So she stands near the front, and the room behind her fills the rest of the box.
        /// </summary>
        public const double NearestDepthShare = 1.0 / 3.0;

        /// <summary>
        /// Gives the distance from the front of the box to the feet of the character, in world units.
        ///
        /// Spatial Clipping cuts each thing in front of the box, also a part of her. Her arms, her hair, and her skirt
        /// reach out by up to half of her width or depth, also when she turns. So she stands at least that far behind the
        /// front, with <see cref="Margin"/>, and never behind the middle of the box.
        ///
        /// Expects:
        /// - The sizes of the character and the box are in world units, at the scale of the box.
        /// </summary>
        public static double FeetDepth(double width, double depth, double boxDepth)
        {
            double reach = Math.Max(width, depth) / 2 * Margin;
            return Math.Min(Math.Max(reach, boxDepth * NearestDepthShare), boxDepth / 2);
        }

        /// <summary>
        /// Gives the direction in which the viewer of the display looks into the scene, as the turn about the vertical
        /// axis. It is the direction of the camera of a window with the same saved view, so the display shows the room from
        /// the side that the owner chose for the window.
        ///
        /// Expects:
        /// - <paramref name="rig"/> holds the saved view of the owner.
        /// - <paramref name="facingDegrees"/> is the facing of the stage: the facing of a room, or 0 without a room.
        ///
        /// Returns:
        /// - Degrees in the convention of Unity: 0 looks along +Z, and 90 looks along +X.
        /// </summary>
        public static double ViewYawDegrees(StageCameraRig rig, double facingDegrees)
        {
            var frame = new StageCameraFrame(0, 1, 0, 1, 0, 3, 30, facingDegrees);
            StageCameraPose pose = rig.Resolve(frame);
            double degrees = Math.Atan2(pose.TargetX - pose.X, pose.TargetZ - pose.Z) * 180 / Math.PI;
            return degrees < 0 ? degrees + 360 : degrees;
        }

        /// <summary>
        /// Gives the scale that holds the whole character in the box, with <paramref name="margin"/>.
        ///
        /// Expects:
        /// - The sizes of the character are in world units, as its bounds give them. The sizes of the box are at a scale
        ///   of 1.
        /// - The character faces the viewer, so her width goes along the width of the box.
        ///
        /// Returns:
        /// - The scale. The tightest of the three axes sets it. A character with no size gives 1.
        /// </summary>
        public static double Scale(
            double width,
            double height,
            double depth,
            double boxWidth,
            double boxHeight,
            double boxDepth,
            double margin)
        {
            double scale = Math.Max(
                Math.Max(Ratio(width, boxWidth), Ratio(height, boxHeight)),
                Ratio(depth, boxDepth)) * margin;
            return scale > 0 && !double.IsInfinity(scale) && !double.IsNaN(scale) ? scale : 1;
        }

        /// <summary>
        /// The turn of the view from her facing at a place, to her right or to her left. It is the first turn of the place
        /// shot of the window: the viewer sees her face from the side and the screen over her shoulder. At 105 degrees on
        /// 2026-12-15, the screen showed almost its edge.
        /// </summary>
        public const double PlaceTurnDegrees = 125;

        /// <summary>
        /// How far her body reaches around her head and her low point at a place, in meters: her shoulders, her arms on the
        /// desk, and her knees. The head joint and the seat point alone left half of her out of the box.
        /// </summary>
        public const double PlaceBodyReach = 0.35;

        /// <summary>
        /// Gives the view of the box at a place with a screen, so the viewer sees her face and the screen together.
        ///
        /// The box turns to look from <see cref="PlaceTurnDegrees"/> beside her facing, on the side that sees more of the
        /// face of the screen. When both sides see it alike, the side where her head and the screen stand farther apart wins. Its scale holds the top of her head, her low point, the corners of each
        /// screen, and the floor, with <see cref="Margin"/>. The points sit in the middle of the depth of the box.
        ///
        /// Expects:
        /// - <paramref name="floorY"/> is the height of the floor under her. The box stands on it.
        /// - The sizes of the box are at a scale of 1.
        /// </summary>
        public static SrDisplayView PlaceView(in StagePlaceSubject subject, double floorY, double boxWidth, double boxHeight, double boxDepth)
        {
            StagePoint[] points = WithBody(subject);
            SrDisplayView right = ViewFrom(points, subject.FacingDegrees + PlaceTurnDegrees, floorY, boxWidth, boxHeight, boxDepth);
            SrDisplayView left = ViewFrom(points, subject.FacingDegrees - PlaceTurnDegrees, floorY, boxWidth, boxHeight, boxDepth);
            double rightFace = ScreenFace(subject, subject.FacingDegrees + PlaceTurnDegrees);
            double leftFace = ScreenFace(subject, subject.FacingDegrees - PlaceTurnDegrees);
            if (Math.Abs(rightFace - leftFace) > 1e-6)
            {
                return rightFace > leftFace ? right : left;
            }

            return Spread(subject, right) >= Spread(subject, left) ? right : left;
        }

        /// <summary>How much the screen faces a viewer in the direction of <paramref name="cameraDegrees"/>: 1 when it faces straight.</summary>
        private static double ScreenFace(in StagePlaceSubject subject, double cameraDegrees)
        {
            double camera = cameraDegrees * Math.PI / 180;
            double screen = subject.Screen.FacingDegrees * Math.PI / 180;
            return (Math.Sin(camera) * Math.Sin(screen)) + (Math.Cos(camera) * Math.Cos(screen));
        }

        /// <summary>The points of the place, with her body around her head and her low point.</summary>
        private static StagePoint[] WithBody(in StagePlaceSubject subject)
        {
            var points = new System.Collections.Generic.List<StagePoint>(StagePlaceShot.PointsOf(subject));
            foreach (StagePoint center in new[] { subject.Head, subject.Low })
            {
                points.Add(new StagePoint(center.X + PlaceBodyReach, center.Y, center.Z));
                points.Add(new StagePoint(center.X - PlaceBodyReach, center.Y, center.Z));
                points.Add(new StagePoint(center.X, center.Y, center.Z + PlaceBodyReach));
                points.Add(new StagePoint(center.X, center.Y, center.Z - PlaceBodyReach));
            }

            return points.ToArray();
        }

        /// <summary>How far apart her head and the center of the screen stand across the view.</summary>
        private static double Spread(in StagePlaceSubject subject, in SrDisplayView view)
        {
            double radians = view.YawDegrees * Math.PI / 180;
            double rightX = Math.Cos(radians);
            double rightZ = -Math.Sin(radians);
            StagePoint screen = subject.Screen.Center;
            return Math.Abs(((screen.X - subject.Head.X) * rightX) + ((screen.Z - subject.Head.Z) * rightZ));
        }

        /// <param name="cameraDegrees">The direction from the subject to the viewer, as a facing.</param>
        private static SrDisplayView ViewFrom(StagePoint[] points, double cameraDegrees, double floorY, double boxWidth, double boxHeight, double boxDepth)
        {
            // The viewer looks from the camera side toward the subject, so the view turns by half a circle.
            double yaw = cameraDegrees + 180;
            double radians = yaw * Math.PI / 180;
            double forwardX = Math.Sin(radians);
            double forwardZ = Math.Cos(radians);
            double rightX = Math.Cos(radians);
            double rightZ = -Math.Sin(radians);

            double minAcross = double.MaxValue, maxAcross = double.MinValue;
            double minAlong = double.MaxValue, maxAlong = double.MinValue;
            double top = floorY;
            foreach (StagePoint point in points)
            {
                double across = (point.X * rightX) + (point.Z * rightZ);
                double along = (point.X * forwardX) + (point.Z * forwardZ);
                minAcross = Math.Min(minAcross, across);
                maxAcross = Math.Max(maxAcross, across);
                minAlong = Math.Min(minAlong, along);
                maxAlong = Math.Max(maxAlong, along);
                top = Math.Max(top, point.Y);
            }

            double scale = Scale(maxAcross - minAcross, top - floorY, maxAlong - minAlong, boxWidth, boxHeight, boxDepth, Margin);
            double middleAcross = (minAcross + maxAcross) / 2;
            double front = ((minAlong + maxAlong) / 2) - (boxDepth * scale / 2);
            return new SrDisplayView(
                (yaw % 360 + 360) % 360,
                scale,
                (middleAcross * rightX) + (front * forwardX),
                floorY,
                (middleAcross * rightZ) + (front * forwardZ));
        }

        private static double Ratio(double size, double boxSize)
        {
            return boxSize > 0 && size > 0 ? size / boxSize : 0;
        }
    }

    /// <summary>A place of the box: its turn, its scale, and the middle of its front edge on the floor.</summary>
    public readonly struct SrDisplayView
    {
        public SrDisplayView(double yawDegrees, double scale, double x, double y, double z)
        {
            YawDegrees = yawDegrees;
            Scale = scale;
            X = x;
            Y = y;
            Z = z;
        }

        /// <summary>The direction of the view, in the convention of Unity: 0 looks along +Z, and 90 looks along +X.</summary>
        public double YawDegrees { get; }

        public double Scale { get; }

        public double X { get; }

        public double Y { get; }

        public double Z { get; }
    }
}
