using System;
using System.Collections.Generic;
using Airi.Stage.Core;
using UnityEngine;

namespace Airi.Stage
{
    /// <summary>
    /// The chat of AIRI over the picture of the window: the newest lines, with the newest at the bottom. The panel only
    /// shows them. The owner writes in the chat of AIRI.
    ///
    /// Use it through the argument <c>--airi-chat</c>, <c>--airi-chat=left</c>, or <c>--airi-chat=right</c> of the player,
    /// or the environment variable AIRI_UNITY_STAGE_CHAT. Without them, the window shows no chat. The key C hides the
    /// panel and shows it again, for example before the owner shares the window.
    ///
    /// The letters come from the fonts of Windows, so the project and the build hold no font file. IMGUI draws them,
    /// because it needs no asset and no setting of the project.
    ///
    /// State: the lines of the last feed, whether the owner hid the panel, and the rows that fit one window size. The
    /// lines stay in memory, and the log gets no text of them.
    /// </summary>
    internal sealed class StageChatPanel : MonoBehaviour
    {
        /// <summary>The first installed font draws the text. Each of them has the letters of Japanese.</summary>
        private static readonly string[] FontNames = { "Yu Gothic UI", "Meiryo UI", "Meiryo", "MS UI Gothic" };

        private static readonly Color BubbleColor = new Color(0.04f, 0.05f, 0.08f, 0.62f);
        private static readonly Color TextColor = new Color(0.96f, 0.96f, 0.96f);
        private static readonly Color CharacterNameColor = new Color(1f, 0.72f, 0.83f);
        private static readonly Color OwnerNameColor = new Color(0.66f, 0.84f, 1f);

        /// <summary>The window height divided by this value gives the text size, so a window of 1080 pixels has letters of 19 pixels.</summary>
        private const float WindowHeightPerTextSize = 56f;

        private const float SmallestTextSize = 13f;
        private const float LargestTextSize = 28f;

        /// <summary>The name of the speaker is this much smaller than the text.</summary>
        private const float NameSizeShare = 0.8f;

        /// <summary>
        /// The panel takes this share of the window width. The two limits count in letters of the text size: a narrow
        /// panel breaks each sentence into many lines, and a wide panel covers the room of a wide window.
        /// </summary>
        private const float WidthShare = 0.5f;

        private const float SmallestWidthInLetters = 14f;
        private const float LargestWidthInLetters = 30f;

        /// <summary>The panel takes this share of the window height, so the face of the character stays free.</summary>
        private const float HeightShare = 0.45f;

        private ChatPanelSide _side;
        private IReadOnlyList<ChatFeedEntry> _entries = Array.Empty<ChatFeedEntry>();
        private GUIContent[] _names = Array.Empty<GUIContent>();
        private GUIContent[] _texts = Array.Empty<GUIContent>();
        private bool _hidden;
        private Font _font;
        private GUIStyle _nameStyle;
        private GUIStyle _textStyle;

        /// <summary>The rows for <see cref="_entries"/> in a window of <see cref="_rowsWindow"/>, or null before the next measure.</summary>
        private List<ChatPanelRow> _rows;

        private Vector2Int _rowsWindow;

        /// <summary>
        /// Makes the panel when the arguments or the environment ask for it.
        ///
        /// Returns:
        /// - The panel, or null. Then the feed of the host goes nowhere.
        /// </summary>
        public static StageChatPanel Create(string[] arguments, Transform parent)
        {
            ChatPanelSide? side = StageLaunch.FindChatSide(arguments, Environment.GetEnvironmentVariable("AIRI_UNITY_STAGE_CHAT"));
            if (side == null)
            {
                return null;
            }

            StageChatPanel panel = new GameObject("Airi Chat Panel").AddComponent<StageChatPanel>();
            panel.transform.SetParent(parent, false);
            panel._side = side.Value;
            Debug.Log($"[Airi] The chat panel shows at the {(side.Value == ChatPanelSide.Left ? "left" : "right")} edge. The key C hides it.");
            return panel;
        }

        /// <summary>Replaces the lines of the panel. The oldest line comes first.</summary>
        public void Show(IReadOnlyList<ChatFeedEntry> entries)
        {
            _entries = entries;
            _names = new GUIContent[entries.Count];
            _texts = new GUIContent[entries.Count];
            for (int index = 0; index < entries.Count; index++)
            {
                _names[index] = new GUIContent(ChatPanelLayout.DrawableText(entries[index].Name));
                _texts[index] = new GUIContent(ChatPanelLayout.DrawableText(entries[index].Text));
            }

            _rows = null;
        }

        private void Awake()
        {
            // The panel places each rectangle itself, so the layout pass of IMGUI has no work.
            useGUILayout = false;
            _font = Font.CreateDynamicFontFromOSFont(FontNames, Mathf.RoundToInt(LargestTextSize));
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.C))
            {
                _hidden = !_hidden;
            }
        }

        private void OnGUI()
        {
            if (Event.current.type != EventType.Repaint || _hidden || _entries.Count == 0)
            {
                return;
            }

            int textSize = Mathf.RoundToInt(Mathf.Clamp(Screen.height / WindowHeightPerTextSize, SmallestTextSize, LargestTextSize));
            float margin = textSize * 0.8f;
            float padding = textSize * 0.55f;
            float wanted = Mathf.Clamp(Screen.width * WidthShare, textSize * SmallestWidthInLetters, textSize * LargestWidthInLetters);
            float width = Mathf.Min(wanted, Screen.width - (2 * margin));
            float height = Screen.height * HeightShare;
            float left = _side == ChatPanelSide.Left ? margin : Screen.width - margin - width;
            float textWidth = width - (2 * padding);
            ApplyTextSize(textSize);
            float nameHeight = _nameStyle.lineHeight;

            var window = new Vector2Int(Screen.width, Screen.height);
            if (_rows == null || _rowsWindow != window)
            {
                var heights = new float[_entries.Count];
                for (int index = 0; index < heights.Length; index++)
                {
                    heights[index] = (2 * padding) + nameHeight + _textStyle.CalcHeight(_texts[index], textWidth);
                }

                _rows = ChatPanelLayout.Stack(heights, height, padding);
                _rowsWindow = window;
            }

            // The group cuts the start of a newest line that is higher than the panel.
            GUI.BeginGroup(new Rect(left, Screen.height - margin - height, width, height));
            foreach (ChatPanelRow row in _rows)
            {
                ChatFeedEntry line = _entries[row.Index];
                GUI.DrawTexture(new Rect(0, row.Top, width, row.Height), Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0f, BubbleColor, 0f, padding);
                _nameStyle.normal.textColor = line.FromCharacter ? CharacterNameColor : OwnerNameColor;
                GUI.Label(new Rect(padding, row.Top + padding, textWidth, nameHeight), _names[row.Index], _nameStyle);
                GUI.Label(new Rect(padding, row.Top + padding + nameHeight, textWidth, row.Height - (2 * padding) - nameHeight), _texts[row.Index], _textStyle);
            }

            GUI.EndGroup();
        }

        /// <summary>
        /// Makes the two styles at the first draw, and gives them the size for the window. The text shows as it is, so
        /// a line with a tag such as <c>&lt;b&gt;</c> cannot change the look of the panel.
        /// </summary>
        private void ApplyTextSize(int textSize)
        {
            if (_textStyle == null)
            {
                _textStyle = new GUIStyle { font = _font, wordWrap = true, richText = false, alignment = TextAnchor.UpperLeft };
                _textStyle.normal.textColor = TextColor;
                _nameStyle = new GUIStyle { font = _font, fontStyle = FontStyle.Bold, wordWrap = false, richText = false, clipping = TextClipping.Clip, alignment = TextAnchor.UpperLeft };
            }

            _textStyle.fontSize = textSize;
            _nameStyle.fontSize = Mathf.RoundToInt(textSize * NameSizeShare);
        }
    }
}
