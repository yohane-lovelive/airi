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

        private static double Ratio(double size, double boxSize)
        {
            return boxSize > 0 && size > 0 ? size / boxSize : 0;
        }
    }
}
