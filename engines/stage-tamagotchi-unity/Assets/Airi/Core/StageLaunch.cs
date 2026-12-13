using System;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Airi.Stage.Core
{
    /// <summary>Where the stage shows the character.</summary>
    public enum StageOutput
    {
        /// <summary>One normal camera in a normal window.</summary>
        Window,

        /// <summary>A Sony spatial reality display, for example the ELF-MN1. It needs the Sony plugin in the build.</summary>
        SpatialRealityDisplay,
    }

    /// <summary>The names of <see cref="StageOutput"/> in the protocol and in the launch of the stage.</summary>
    public static class StageOutputNames
    {
        public const string Window = "window";
        public const string SpatialRealityDisplay = "spatial-reality-display";

        public static string ToName(StageOutput output)
        {
            return output == StageOutput.SpatialRealityDisplay ? SpatialRealityDisplay : Window;
        }

        /// <summary>
        /// Reads a name of an output.
        ///
        /// Returns:
        /// - The output, or null for a name that is not an output.
        /// </summary>
        public static StageOutput? Parse(string name)
        {
            switch (name)
            {
                case Window:
                    return StageOutput.Window;
                case SpatialRealityDisplay:
                    return StageOutput.SpatialRealityDisplay;
                default:
                    return null;
            }
        }
    }

    /// <summary>
    /// Finds the socket of Electron main, in the two ways that a sidecar can start, the output and the display of the
    /// window, and a place for a check.
    ///
    /// - Player mode: Electron main starts the player with <c>--airi-ws-url=&lt;url&gt;</c> and
    ///   <c>--airi-output=&lt;name&gt;</c>.
    /// - Attach mode: Electron main writes <c>attach.json</c> with the URL and the output, and Play mode in the Editor
    ///   reads it.
    /// </summary>
    public static class StageLaunch
    {
        private const string UrlArgument = "--airi-ws-url=";
        private const string OutputArgument = "--airi-output=";
        private const string DisplayArgument = "--airi-display=";
        private const string PlaceArgument = "--airi-place=";
        private const string ChatArgument = "--airi-chat";

        /// <summary>
        /// Reads the output that AIRI asks for. The argument <c>--airi-output=&lt;name&gt;</c> wins over the environment
        /// variable AIRI_UNITY_STAGE_OUTPUT.
        ///
        /// Returns:
        /// - The output, or <see cref="StageOutput.Window"/> when neither gives a known name.
        /// </summary>
        public static StageOutput FindOutput(string[] arguments, string environmentValue)
        {
            string argument = arguments.LastOrDefault(value => value.StartsWith(OutputArgument, StringComparison.Ordinal));
            string name = argument != null ? argument.Substring(OutputArgument.Length) : environmentValue;
            return StageOutputNames.Parse(name) ?? StageOutput.Window;
        }

        /// <summary>
        /// Chooses the output that the stage uses. A build without the Sony plugin cannot show the spatial reality
        /// display, so it uses the window. The ready message tells AIRI both outputs, and AIRI tells the owner.
        /// </summary>
        public static StageOutput ResolveOutput(StageOutput requested, bool spatialRealityDisplayAvailable)
        {
            return requested == StageOutput.SpatialRealityDisplay && !spatialRealityDisplayAvailable
                ? StageOutput.Window
                : requested;
        }

        /// <summary>
        /// Reads the place of the room where the character goes after her first rest, for example for a check of a
        /// seat. The argument <c>--airi-place=&lt;name&gt;</c> wins over the environment variable AIRI_UNITY_STAGE_PLACE.
        ///
        /// Returns:
        /// - The name of the place, or null when neither gives one.
        /// </summary>
        public static string FindPlace(string[] arguments, string environmentValue)
        {
            string argument = arguments.LastOrDefault(value => value.StartsWith(PlaceArgument, StringComparison.Ordinal));
            string name = argument != null ? argument.Substring(PlaceArgument.Length) : environmentValue;
            return string.IsNullOrWhiteSpace(name) ? null : name.Trim();
        }

        /// <summary>
        /// Reads whether the window shows the chat panel, and at which edge. The argument <c>--airi-chat</c>,
        /// <c>--airi-chat=left</c>, or <c>--airi-chat=right</c> wins over the environment variable AIRI_UNITY_STAGE_CHAT,
        /// which takes <c>1</c>, <c>left</c>, or <c>right</c>.
        ///
        /// Returns:
        /// - The edge, or null when neither asks for the panel. The argument with no value and <c>1</c> give the left
        ///   edge. Another value gives no panel, so a wrong word does not show the chat by accident.
        /// </summary>
        public static ChatPanelSide? FindChatSide(string[] arguments, string environmentValue)
        {
            string argument = arguments.LastOrDefault(value => value == ChatArgument || value.StartsWith(ChatArgument + "=", StringComparison.Ordinal));
            string text = argument == null ? environmentValue : argument == ChatArgument ? "1" : argument.Substring(ChatArgument.Length + 1);
            switch (text)
            {
                case "1":
                case "left":
                    return ChatPanelSide.Left;
                case "right":
                    return ChatPanelSide.Right;
                default:
                    return null;
            }
        }

        /// <summary>
        /// Reads the display for the window of the player, for example a second monitor beside a game. The number counts
        /// from 1, in the order of the display layout of Unity, which the player logs at its start. The argument
        /// <c>--airi-display=&lt;number&gt;</c> wins over the environment variable AIRI_UNITY_STAGE_DISPLAY.
        ///
        /// Returns:
        /// - The number, or null when neither gives a whole number of 1 or more. The window then stays where the system
        ///   puts it.
        /// </summary>
        public static int? FindDisplay(string[] arguments, string environmentValue)
        {
            string argument = arguments.LastOrDefault(value => value.StartsWith(DisplayArgument, StringComparison.Ordinal));
            string text = argument != null ? argument.Substring(DisplayArgument.Length) : environmentValue;
            return int.TryParse(text, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out int number) && number >= 1
                ? number
                : (int?)null;
        }

        /// <summary>
        /// Reads the socket URL from the arguments of the process.
        ///
        /// Returns:
        /// - The URL, or null when the arguments have none. Then the caller tries attach mode.
        /// </summary>
        public static string FindUrlInArguments(string[] arguments)
        {
            string argument = arguments.FirstOrDefault(value => value.StartsWith(UrlArgument, StringComparison.Ordinal));
            if (argument == null || argument.Length == UrlArgument.Length)
            {
                return null;
            }

            return argument.Substring(UrlArgument.Length);
        }

        /// <summary>
        /// Reads the socket URL and the output from the text of <c>attach.json</c>.
        ///
        /// Returns:
        /// - The URL and the output, or null when the text has no URL. Electron main can write the file at the same
        ///   moment, so the caller reads it again later. A file without a known output gives
        ///   <see cref="StageOutput.Window"/>.
        /// </summary>
        public static AttachTarget? ReadAttachFile(string text)
        {
            try
            {
                JObject file = JObject.Parse(text);
                JToken url = file["url"];
                if (url?.Type != JTokenType.String)
                {
                    return null;
                }

                JToken output = file["output"];
                string name = output?.Type == JTokenType.String ? (string)output : null;
                return new AttachTarget((string)url, StageOutputNames.Parse(name) ?? StageOutput.Window);
            }
            catch (JsonException)
            {
                return null;
            }
        }
    }

    /// <summary>The socket and the output that Electron main writes to <c>attach.json</c>.</summary>
    public readonly struct AttachTarget
    {
        public AttachTarget(string url, StageOutput output)
        {
            Url = url;
            Output = output;
        }

        public string Url { get; }

        public StageOutput Output { get; }
    }

    /// <summary>Places a camera so that an avatar fits a window.</summary>
    public static class StageFraming
    {
        /// <summary>
        /// Gives the distance from the center of an avatar to a camera that shows the whole avatar.
        ///
        /// Expects:
        /// - The camera looks at the center, along the depth axis of the avatar.
        /// - <paramref name="margin"/> is more than 1, for example 1.1 for a free border of 10%.
        ///
        /// Returns:
        /// - A distance in world units. The tighter of the height and the width sets it, so a tall
        ///   avatar fits a wide window and a wide avatar fits a tall window.
        /// </summary>
        public static double DistanceToFit(
            double height,
            double width,
            double depth,
            double verticalFovDegrees,
            double aspect,
            double margin)
        {
            double halfFov = verticalFovDegrees * Math.PI / 360.0;
            double tangent = Math.Tan(halfFov);
            double forHeight = height * margin / 2.0 / tangent;
            double forWidth = width * margin / 2.0 / (tangent * aspect);

            // The fit above is true for the plane through the center. The front of the avatar is
            // nearer to the camera by half of its depth.
            return Math.Max(forHeight, forWidth) + depth / 2.0;
        }
    }
}
