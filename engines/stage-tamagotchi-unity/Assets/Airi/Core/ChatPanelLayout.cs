using System.Collections.Generic;
using System.Text;

namespace Airi.Stage.Core
{
    /// <summary>The edge of the window that holds the chat panel.</summary>
    public enum ChatPanelSide
    {
        Left,
        Right,
    }

    /// <summary>The place of one line in the chat panel.</summary>
    public readonly struct ChatPanelRow
    {
        /// <summary>The index of the line in the feed.</summary>
        public readonly int Index;

        /// <summary>
        /// The top of the line, in pixels down from the top of the panel. It is under 0 only for a newest line that is
        /// higher than the panel. The panel then cuts the start of that line.
        /// </summary>
        public readonly float Top;

        public readonly float Height;

        public ChatPanelRow(int index, float top, float height)
        {
            Index = index;
            Top = top;
            Height = height;
        }
    }

    /// <summary>
    /// Places the lines of the chat panel. The newest line stands at the bottom, as in a chat window, and the older
    /// lines stand over it while they fit.
    /// </summary>
    public static class ChatPanelLayout
    {
        private const char VariationSelector = '\uFE0F';
        private const char ZeroWidthJoiner = '\u200D';

        /// <summary>
        /// Removes the characters that the panel cannot draw. IMGUI draws an empty box for each character outside the
        /// Basic Multilingual Plane, for example for most emoji. A selector or a joiner of an emoji has no picture of its
        /// own, so it goes too.
        ///
        /// A live check on 2026-11-20 saw two boxes for two emoji, also with the emoji fonts of Windows in the font list.
        /// </summary>
        public static string DrawableText(string text)
        {
            var drawable = new StringBuilder(text.Length);
            foreach (char unit in text)
            {
                if (!char.IsSurrogate(unit) && unit != VariationSelector && unit != ZeroWidthJoiner)
                {
                    drawable.Append(unit);
                }
            }

            return drawable.ToString();
        }

        /// <summary>
        /// Stacks the lines from the bottom of the panel up.
        ///
        /// Expects:
        /// - <paramref name="heights"/>: the height of each line of the feed, the oldest first.
        /// - <paramref name="gap"/>: the free space between two lines.
        ///
        /// Returns:
        /// - The lines that show, the oldest first. An older line that does not fit as a whole is left out, and each
        ///   line before it too. The newest line always shows. When it is higher than the panel, its end shows,
        ///   because a reply grows at its end while AIRI writes it.
        /// </summary>
        public static List<ChatPanelRow> Stack(IReadOnlyList<float> heights, float panelHeight, float gap)
        {
            var rows = new List<ChatPanelRow>();
            float bottom = panelHeight;
            for (int index = heights.Count - 1; index >= 0; index--)
            {
                float top = bottom - heights[index];
                bool newest = index == heights.Count - 1;
                if (top < 0 && !newest)
                {
                    break;
                }

                rows.Add(new ChatPanelRow(index, top, heights[index]));
                bottom = top - gap;
            }

            rows.Reverse();
            return rows;
        }
    }
}
