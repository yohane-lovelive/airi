using System;
using System.Runtime.InteropServices;

namespace Airi.Stage.SrDisplay
{
    /// <summary>
    /// The place, the size, and the borders of the main window.
    ///
    /// The Sony plugin asks Unity twice for a full screen. When the window then returns, Unity gives it no title bar, and
    /// the owner cannot move it. So the output reads the frame before the plugin starts, and restores it after a failure.
    /// </summary>
    internal readonly struct MainWindowFrame
    {
        private const int StyleIndex = -16;

        /// <summary>The window keeps its order, does not take the focus, and draws its new borders.</summary>
        private const uint DrawBorders = 0x0004 | 0x0010 | 0x0020;

        private readonly IntPtr _window;
        private readonly IntPtr _style;
        private readonly Edges _edges;

        private MainWindowFrame(IntPtr window, IntPtr style, Edges edges)
        {
            _window = window;
            _style = style;
            _edges = edges;
        }

        private delegate bool WindowVisitor(IntPtr window, IntPtr parameter);

        /// <summary>Reads the frame. Call it on the main thread, because the window belongs to this thread.</summary>
        public static MainWindowFrame Read()
        {
            IntPtr window = IntPtr.Zero;
            EnumThreadWindows(
                GetCurrentThreadId(),
                (candidate, _) =>
                {
                    if (!IsWindowVisible(candidate))
                    {
                        return true;
                    }

                    window = candidate;
                    return false;
                },
                IntPtr.Zero);
            return window != IntPtr.Zero && GetWindowRect(window, out Edges edges)
                ? new MainWindowFrame(window, GetWindowLongPtr(window, StyleIndex), edges)
                : default;
        }

        /// <summary>Restores the frame. It does nothing when <see cref="Read"/> found no window.</summary>
        public void Restore()
        {
            if (_window == IntPtr.Zero)
            {
                return;
            }

            SetWindowLongPtr(_window, StyleIndex, _style);
            SetWindowPos(_window, IntPtr.Zero, _edges.Left, _edges.Top, _edges.Right - _edges.Left, _edges.Bottom - _edges.Top, DrawBorders);
        }

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool EnumThreadWindows(uint thread, WindowVisitor visitor, IntPtr parameter);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr window);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr window, out Edges edges);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        private static extern IntPtr GetWindowLongPtr(IntPtr window, int index);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        private static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

        /// <summary>The outer edges of a window on the desktop, in pixels. The layout is the one of <c>RECT</c>.</summary>
        [StructLayout(LayoutKind.Sequential)]
        private struct Edges
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }
    }
}
