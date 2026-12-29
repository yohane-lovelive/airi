using System;
using Airi.Stage.Core;

/// <summary>Tests of the size of the window, and of its render scale.</summary>
public static partial class Program
{
    private static void TestWindow()
    {
        TestWindowSize();
        TestRenderScale();
    }

    private static void TestWindowSize()
    {
        var size = new StageWindowSize(524, 1041);
        Check(size.ToString() == "524x1041", "a size has a short text");
        Check(StageWindowSize.Parse("524x1041")?.Equals(size) == true, "the text gives the size back");
        foreach (string broken in new[] { null, string.Empty, "524", "0x1041", "-524x1041", "524x1041x2", "524 x 1041", "wide" })
        {
            Check(StageWindowSize.Parse(broken) == null, $"the text {broken ?? "null"} gives no size");
        }

        Check(size.Within(1840, 960).Equals(new StageWindowSize(524, 960)), "a window that is too tall gets less high and keeps its width");
        Check(size.Within(3760, 2040).Equals(size), "a window that fits keeps its size");
    }

    private static void TestRenderScale()
    {
        CheckNear(StageRenderScale.ForWindow(524, 1041, 1.5), 1.5, 0, "the usual window keeps the scale");
        CheckNear(StageRenderScale.ForWindow(1000, 1600, 1.5), 1.5, 0, "a window under the limit keeps the scale");

        // The window after the failed connection of 2026-12-29.
        double large = StageRenderScale.ForWindow(3776, 2031, 1.5);
        Check(large < 1, "a window of a 4K monitor draws fewer pixels than it has");
        CheckNear(3776 * large * 2031 * large, StageRenderScale.MostPixels, 1, "a large window draws the most pixels and no more");

        CheckNear(StageRenderScale.ForWindow(0, 0, 1.5), 1.5, 0, "a window with no size keeps the scale");
    }
}
