using System;
using System.Globalization;

namespace Airi.Stage.Core
{
    /// <summary>
    /// The size of the picture in the window of the player, in pixels.
    ///
    /// The stage keeps the size of the owner itself. Unity also keeps the last size, but the Sony plugin makes the window
    /// as large as the spatial reality display, and Unity then keeps that size.
    /// </summary>
    public readonly struct StageWindowSize : IEquatable<StageWindowSize>
    {
        public StageWindowSize(int width, int height)
        {
            Width = width;
            Height = height;
        }

        public int Width { get; }

        public int Height { get; }

        /// <summary>
        /// Reads a size such as <c>540x1080</c>.
        ///
        /// Returns:
        /// - The size, or null for another text.
        /// </summary>
        public static StageWindowSize? Parse(string text)
        {
            string[] parts = (text ?? string.Empty).Split('x');
            return parts.Length == 2 && TryParseSide(parts[0], out int width) && TryParseSide(parts[1], out int height)
                ? new StageWindowSize(width, height)
                : (StageWindowSize?)null;
        }

        /// <summary>Makes the size fit into an area. Each side gets smaller alone, so a tall window keeps its width.</summary>
        public StageWindowSize Within(int width, int height)
        {
            return new StageWindowSize(Math.Min(Width, width), Math.Min(Height, height));
        }

        public bool Equals(StageWindowSize other)
        {
            return Width == other.Width && Height == other.Height;
        }

        public override bool Equals(object obj)
        {
            return obj is StageWindowSize other && Equals(other);
        }

        public override int GetHashCode()
        {
            return HashCode.Combine(Width, Height);
        }

        public override string ToString()
        {
            return string.Format(CultureInfo.InvariantCulture, "{0}x{1}", Width, Height);
        }

        private static bool TryParseSide(string text, out int side)
        {
            return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out side) && side > 0;
        }
    }
}
