using System;

namespace Airi.Stage.Core
{
    /// <summary>
    /// The rate of the stage while the cloth runs. Each picture needs about 12 ms of cloth work on an RTX 5080, so a
    /// monitor of 180 Hz gets a new picture at each third refresh.
    /// </summary>
    public static class ClothPacing
    {
        public const int PicturesPerSecond = 60;

        /// <summary>Unity takes a value from 1 to 4.</summary>
        private const int MostRefreshes = 4;

        /// <summary>The shortest and the longest time that one picture gives to the cloth. A longer picture slows the cloth down for a moment.</summary>
        public const float ShortestStep = 1f / 240f;

        public const float LongestStep = 1f / 30f;

        /// <summary>The number of refreshes of the monitor for one picture, so that the stage draws about 60 pictures each second.</summary>
        public static int RefreshesPerPicture(double refreshRate)
        {
            // The allowance keeps 59.94 Hz and 143 Hz at the count of 60 Hz and 144 Hz.
            int refreshes = (int)Math.Round(refreshRate / PicturesPerSecond);
            return Math.Max(1, Math.Min(MostRefreshes, refreshes));
        }

        public static float StepSeconds(float deltaSeconds)
        {
            return Math.Max(ShortestStep, Math.Min(LongestStep, deltaSeconds));
        }
    }
}
