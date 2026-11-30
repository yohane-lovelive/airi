using System.Collections.Generic;
using System.Linq;
using Airi.Stage.Core;
using Newtonsoft.Json.Linq;

/// <summary>The checks of the chat feed and of the places of its lines in the chat panel.</summary>
public static partial class Program
{
    /// <summary>Compares each line with the fixture, so no line and no field gets lost on the way.</summary>
    private static void CheckChatFeed(ChatFeedMessage feed, JArray entries)
    {
        Check(feed.Entries.Count == entries.Count, $"chat lines: {feed.Entries.Count}");

        for (int index = 0; index < feed.Entries.Count && index < entries.Count; index++)
        {
            ChatFeedEntry line = feed.Entries[index];
            Check(line.FromCharacter == ((string)entries[index]["role"] == "assistant"), $"chat role of line {index}");
            Check(line.Name == (string)entries[index]["name"], $"chat name of line {index}");
            Check(line.Text == (string)entries[index]["text"], $"chat text of line {index}");
        }
    }

    private static void TestChatPanel()
    {
        // A panel of 100 with a gap of 10: the lines stand at the bottom, the newest last.
        List<ChatPanelRow> fits = ChatPanelLayout.Stack(new[] { 20f, 30f }, 100, 10);
        Check(fits.Select(row => row.Index).SequenceEqual(new[] { 0, 1 }), "both lines show, the oldest first");
        Check(fits[1].Top == 70 && fits[1].Height == 30, $"the newest line stands at the bottom: {fits[1].Top}");
        Check(fits[0].Top == 40 && fits[0].Height == 20, $"the older line stands over it, past the gap: {fits[0].Top}");

        // 40 + 10 + 40 fill 90 of 100, so the third line from the bottom would start over the top.
        List<ChatPanelRow> full = ChatPanelLayout.Stack(new[] { 15f, 40f, 40f, 40f }, 100, 10);
        Check(full.Select(row => row.Index).SequenceEqual(new[] { 2, 3 }), $"a line that does not fit as a whole is left out: {full.Count}");
        Check(full[0].Top == 10, $"the oldest shown line keeps its place: {full[0].Top}");

        // The short line 0 would fit above, but the lines must stay in one piece of the chat.
        Check(full.All(row => row.Index != 0), "no line shows before a line that is left out");

        List<ChatPanelRow> tall = ChatPanelLayout.Stack(new[] { 20f, 250f }, 100, 10);
        Check(tall.Count == 1 && tall[0].Index == 1, "a newest line that is too high shows alone");
        Check(tall[0].Top == -150, $"its end shows, so its top is over the panel: {tall[0].Top}");

        List<ChatPanelRow> exact = ChatPanelLayout.Stack(new[] { 45f, 45f }, 100, 10);
        Check(exact.Count == 2 && exact[0].Top == 0, "a line that ends at the top of the panel shows");

        Check(ChatPanelLayout.Stack(new float[0], 100, 10).Count == 0, "no lines give no rows");

        Check(ChatPanelLayout.DrawableText("こんにちは、Hello ★♪") == "こんにちは、Hello ★♪", "text of the Basic Multilingual Plane stays");
        Check(ChatPanelLayout.DrawableText("やった\U0001F600\U0001F3AE！") == "やった！", "an emoji outside the plane goes");
        Check(ChatPanelLayout.DrawableText("ok \u2764\uFE0F") == "ok \u2764", "the selector of an emoji goes, and its sign stays");
        Check(ChatPanelLayout.DrawableText("\U0001F468\u200D\U0001F469") == string.Empty, "a joined emoji leaves no joiner");
    }
}
