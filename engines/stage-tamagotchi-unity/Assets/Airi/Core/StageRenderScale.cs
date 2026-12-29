using System;

namespace Airi.Stage.Core
{
    /// <summary>
    /// The render scale of the window. The stage draws more pixels than the window has, for smooth edges. The cost grows
    /// with the window, so a large window gets a lower scale.
    ///
    /// On 2026-12-29 a window of 3776x2031 at a scale of 1.5 used 97% of an RTX 5080, and a game beside it lost half of
    /// its frame rate.
    /// </summary>
    public static class StageRenderScale
    {
        /// <summary>
        /// The most pixels that the stage draws for one picture. A window of 1060x1550 reaches it at the scale of 1.5, so
        /// the usual window of the owner keeps its picture.
        /// </summary>
        public const double MostPixels = 2560d * 1440d;

        /// <summary>
        /// Gives the scale for a window.
        ///
        /// Returns:
        /// - The usual scale, or a lower one that holds <see cref="MostPixels"/>.
        /// </summary>
        public static double ForWindow(int width, int height, double usualScale)
        {
            double pixels = (double)width * height;
            return pixels > 0 ? Math.Min(usualScale, Math.Sqrt(MostPixels / pixels)) : usualScale;
        }
    }
}
