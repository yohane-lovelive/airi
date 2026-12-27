using System;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Finds a stage that is too slow for the cloth. Each run of the solver then covers too much time, and the cloth tears.
    /// In the tests, the cloth was stable at 44 pictures each second. It broke in one of three looks at 40, and in each
    /// look at 30. More runs help only when the GPU has time for them, and a game takes that time.
    /// </summary>
    public sealed class ClothPaceWatch
    {
        /// <summary>The cloth rests below this number of pictures each second.</summary>
        public const float SlowestPace = 43f;

        /// <summary>
        /// The watch judges this many pictures together, so one long picture has no effect. At 30 pictures each second
        /// they end before the new cloth fades in, so a failed start does not show.
        /// </summary>
        public const int PicturesPerLook = 20;

        /// <summary>The first rest. Each next one is twice as long, because a game often runs for an hour.</summary>
        public const float ShortestRestSeconds = 30;

        public const float LongestRestSeconds = 480;

        /// <summary>After this time without a rest, the next rest is short again.</summary>
        public const float SteadySeconds = 60;

        private int _pictures;
        private int _slowPictures;
        private float _steadySeconds;
        private float _nextRest = ShortestRestSeconds;

        /// <summary>The time until the cloth starts again. It is 0 while the cloth can run.</summary>
        public float RestSeconds { get; private set; }

        public bool Rests => RestSeconds > 0;

        /// <summary>
        /// Counts one picture.
        ///
        /// Returns:
        /// - True for the picture that starts a rest.
        /// </summary>
        /// <param name="runs">True when the solver runs in this picture. Without the solver, the pace tells nothing about the cloth.</param>
        public bool Count(float deltaSeconds, bool runs)
        {
            if (Rests)
            {
                RestSeconds = Math.Max(0, RestSeconds - deltaSeconds);
                return false;
            }

            if (!runs)
            {
                _pictures = 0;
                _slowPictures = 0;
                return false;
            }

            _steadySeconds += deltaSeconds;
            _pictures++;
            _slowPictures += deltaSeconds > 1 / SlowestPace ? 1 : 0;
            if (_pictures < PicturesPerLook)
            {
                return false;
            }

            bool isSlow = _slowPictures * 2 > _pictures;
            _pictures = 0;
            _slowPictures = 0;
            if (_steadySeconds >= SteadySeconds)
            {
                _nextRest = ShortestRestSeconds;
            }

            if (!isSlow)
            {
                return false;
            }

            RestSeconds = _nextRest;
            _nextRest = Math.Min(_nextRest * 2, LongestRestSeconds);
            _steadySeconds = 0;
            return true;
        }
    }
}
