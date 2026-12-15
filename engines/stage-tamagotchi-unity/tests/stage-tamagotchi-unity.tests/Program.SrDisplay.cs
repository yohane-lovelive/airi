using System;
using Airi.Stage.Core;

/// <summary>Tests of the fit of a character into the view space of a spatial reality display.</summary>
public static partial class Program
{
    /// <summary>The box of the ELF-MN1 at a scale of 1: a panel of 6.804 x 13.608 cm, tilted back by 25 degrees.</summary>
    private static readonly double MiniBoxWidth = 0.06804;
    private static readonly double MiniBoxHeight = 0.13608 * Math.Cos(25 * Math.PI / 180);
    private static readonly double MiniBoxDepth = 0.13608 * Math.Sin(25 * Math.PI / 180);

    private static void TestSrDisplayFit()
    {
        // A character of 1.6 m in an A-pose: the height sets the scale.
        double scale = SrDisplayFit.Scale(0.6, 1.6, 0.3, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth, SrDisplayFit.Margin);
        CheckNear(scale, 1.6 / MiniBoxHeight * SrDisplayFit.Margin, 1e-9, "the height of a standing character sets the scale");
        Check(0.6 * SrDisplayFit.Margin <= MiniBoxWidth * scale, "her width fits the box");
        Check(0.3 * SrDisplayFit.Margin <= MiniBoxDepth * scale, "her depth fits the box");

        // Arms out to the sides make her wider than the box allows at that height.
        double wide = SrDisplayFit.Scale(1.6, 1.6, 0.3, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth, SrDisplayFit.Margin);
        CheckNear(wide, 1.6 / MiniBoxWidth * SrDisplayFit.Margin, 1e-9, "the widest axis sets the scale");

        // A long tail or a skirt that reaches far back.
        double deep = SrDisplayFit.Scale(0.6, 1.6, 1.2, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth, SrDisplayFit.Margin);
        CheckNear(deep, 1.2 / MiniBoxDepth * SrDisplayFit.Margin, 1e-9, "the deepest axis sets the scale");

        CheckNear(SrDisplayFit.Scale(0, 0, 0, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth, SrDisplayFit.Margin), 1, 0, "a character with no size keeps the scale of 1");
        CheckNear(SrDisplayFit.Scale(0.6, 1.6, 0.3, 0, 0, 0, SrDisplayFit.Margin), 1, 0, "a box with no size keeps the scale of 1");
        CheckNear(SrDisplayFit.Scale(double.NaN, 1.6, 0.3, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth, SrDisplayFit.Margin), 1.6 / MiniBoxHeight * SrDisplayFit.Margin, 1e-9, "a size that is not a number does not count");

        TestSrDisplayViewYaw();
        TestSrDisplayFeetDepth();
        TestSrDisplayPlaceView();
    }

    private static void TestSrDisplayPlaceView()
    {
        // She sits and faces +Z. The monitor stands 60 cm in front of her and faces her.
        var screen = new StageRoomScreen("monitor", "screen", new StagePoint(0.1, 1.0, 0.6), 180, 0.6, 0.35);
        var subject = new StagePlaceSubject("desk", new StagePoint(0, 1.2, 0), new StagePoint(0, 0.5, 0), 0, screen);

        SrDisplayView view = SrDisplayFit.PlaceView(subject, 0, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth);

        // The viewer looks at her side, a little from behind, so the view goes across her facing.
        double turn = Math.Abs(((view.YawDegrees - 180 + 540) % 360) - 180);
        CheckNear(turn, SrDisplayFit.PlaceTurnDegrees, 1e-9, "the view turns by the place turn from the back of her facing");

        // The screen faces her, so both sides see it alike. It stands a little to her right. From her right side, her head
        // and the screen stand 0.55 m apart across the view, and from her left side 0.43 m, so the view comes from her right.
        CheckNear(view.YawDegrees, 305, 1e-9, "the view takes the side where her head and the screen stand apart");

        // A screen that faces to her left (-X) shows its face to a viewer on her left.
        var turned = new StageRoomScreen("monitor", "screen", new StagePoint(0.1, 1.0, 0.6), 270, 0.6, 0.35);
        var side = new StagePlaceSubject("desk", new StagePoint(0, 1.2, 0), new StagePoint(0, 0.5, 0), 0, turned);
        CheckNear(SrDisplayFit.PlaceView(side, 0, MiniBoxWidth, MiniBoxHeight, MiniBoxDepth).YawDegrees, 55, 1e-9, "the view takes the side that sees the face of the screen");

        double radians = view.YawDegrees * Math.PI / 180;
        double forwardX = Math.Sin(radians), forwardZ = Math.Cos(radians);
        double rightX = Math.Cos(radians), rightZ = -Math.Sin(radians);
        // ROOT CAUSE:
        //
        // If the box held only her head joint and her seat point, her shoulders and her arms left it at its edge.
        //
        // We fixed this by her reach around both points.
        var body = new System.Collections.Generic.List<StagePoint>(StagePlaceShot.PointsOf(subject))
        {
            new StagePoint(SrDisplayFit.PlaceBodyReach, 1.2, 0),
            new StagePoint(-SrDisplayFit.PlaceBodyReach, 1.2, 0),
            new StagePoint(0, 0.5, SrDisplayFit.PlaceBodyReach),
            new StagePoint(0, 0.5, -SrDisplayFit.PlaceBodyReach),
        };
        foreach (StagePoint point in body)
        {
            double across = ((point.X - view.X) * rightX) + ((point.Z - view.Z) * rightZ);
            double along = ((point.X - view.X) * forwardX) + ((point.Z - view.Z) * forwardZ);
            double up = point.Y - view.Y;
            Check(Math.Abs(across) <= MiniBoxWidth * view.Scale / 2, $"the box holds the point across: {across:F3}");
            Check(along >= 0 && along <= MiniBoxDepth * view.Scale, $"the box holds the point in depth: {along:F3}");
            Check(up >= 0 && up <= MiniBoxHeight * view.Scale, $"the box holds the point in height: {up:F3}");
        }
    }

    private static void TestSrDisplayFeetDepth()
    {
        // A box of 1.4 m in depth, as the ELF-MN1 gives at a scale of 24.
        CheckNear(SrDisplayFit.FeetDepth(0.4, 0.3, 1.4), 1.4 / 3, 1e-9, "a slim character stands at a third of the depth");

        // ROOT CAUSE:
        //
        // If she stood at a third of the depth, her sleeves and hair crossed the front of the box when she turned.
        // Spatial Clipping then cut them, and the viewer saw into her head and her clothes.
        //
        // We fixed this by keeping her reach behind the front.
        double wide = SrDisplayFit.FeetDepth(0.9, 0.3, 1.4);
        CheckNear(wide, 0.45 * SrDisplayFit.Margin, 1e-9, "a wide character stands back by her reach");
        Check(wide > 1.4 / 3, "her reach is more than a third of the depth");

        CheckNear(SrDisplayFit.FeetDepth(2.0, 0.3, 1.4), 0.7, 1e-9, "she never stands behind the middle of the box");
    }

    private static void TestSrDisplayViewYaw()
    {
        // The window camera of the full view stands in front of her, so the viewer looks at her face, along -Z.
        var rig = new StageCameraRig(StageCameraLimits.Free);
        CheckNear(SrDisplayFit.ViewYawDegrees(rig, 0), 180, 1e-9, "the full view looks at her front");

        // A room turns the stage, and the view turns with it.
        CheckNear(SrDisplayFit.ViewYawDegrees(rig, 90), 270, 1e-9, "the facing of a room turns the view");

        // The owner turned the window camera to her left side: the view turns with the saved camera.
        Check(rig.TryLoad("custom:90,0,1.5,0,0.25,0"), "a saved camera to the side loads");
        CheckNear(SrDisplayFit.ViewYawDegrees(rig, 0), 270, 1e-9, "a saved camera to the side turns the view");

        // The upper body and the face views keep the front, as the window does.
        var face = new StageCameraRig(StageCameraLimits.Free);
        Check(face.TryLoad("face"), "the face view loads");
        CheckNear(SrDisplayFit.ViewYawDegrees(face, 0), 180, 1e-6, "the face view looks at her front");
    }
}
