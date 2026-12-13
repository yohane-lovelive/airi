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
    }
}
