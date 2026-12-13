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
