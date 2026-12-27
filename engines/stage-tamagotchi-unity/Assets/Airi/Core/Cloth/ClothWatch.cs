using System;
using System.Collections.Generic;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>What the stage does after a look at the cloth.</summary>
    public enum ClothVerdict
    {
        Fine,

        /// <summary>A sleeve hangs in the skirt or in the other sleeve, or a hand goes through its sleeve. The cloth fades out, and it starts again from the rest pose.</summary>
        Untangle,

        /// <summary>The cloth broke. It starts again from the pose of the bones.</summary>
        StartAgain,

        /// <summary>The cloth broke too often. The model returns to the physics of MMD.</summary>
        GiveUp,
    }

    /// <summary>
    /// Finds a tangled cloth from its cuts, and a broken cloth from its edges. A healthy cloth of the bench had 1 percent of its edges longer than 1.5 times
    /// their rest length at its worst frame. A broken cloth had edges of 6 to 14 times.
    /// </summary>
    public sealed class ClothWatch
    {
        /// <summary>An edge that is longer than this many rest lengths counts as torn.</summary>
        public const float TornLength = 2.2f;

        /// <summary>A cloth with more than this share of torn edges is broken.</summary>
        public const float TornShare = 0.02f;

        /// <summary>The cloth starts again this many times in one <see cref="WindowSeconds"/>. The next break ends it.</summary>
        public const int MostRestarts = 3;

        public const double WindowSeconds = 60;

        /// <summary>
        /// A cloth with more cuts than this is tangled. In 91 recordings of 65 models, a healthy cloth had no cut, and a
        /// sleeve in the skirt had 4 to 76. A cloth with 10 cuts tore after 4 looks.
        /// </summary>
        public const int MostCuts = 3;

        /// <summary>A sleeve can touch the skirt or the hand for a moment, so one tangled look has no effect.</summary>
        public const int TangledLooks = 2;

        /// <summary>
        /// The shortest time between two starts of a tangled cloth. A pose that always tangles the cloth doubles it each
        /// time, up to <see cref="LongestWaitSeconds"/>, so the clothes do not change all the time.
        /// </summary>
        public const double ShortestWaitSeconds = 2;

        public const double LongestWaitSeconds = 60;

        /// <summary>
        /// A pose that tangles the cloth does it again soon after the wait. A tangle that comes later than this after the
        /// wait has another cause, for example a new gesture, and the wait is short again.
        /// </summary>
        public const double SamePoseSeconds = 1.5;

        private readonly List<(int From, int To, float Length)> _edges = new List<(int, int, float)>();
        private readonly Queue<double> _breaks = new Queue<double>();
        private readonly ClothTangle _tangle;
        private int _tangledLooks;
        private double _untangledAt = double.NegativeInfinity;
        private double _wait = ShortestWaitSeconds;

        public ClothWatch(ClothOutfit outfit)
        {
            _tangle = new ClothTangle(outfit);
            var seen = new HashSet<long>();
            for (int index = 0; index < outfit.Triangles.Length; index++)
            {
                int from = outfit.Triangles[index];
                int to = outfit.Triangles[index % 3 == 2 ? index - 2 : index + 1];
                long key = ((long)Math.Min(from, to) << 32) | (uint)Math.Max(from, to);
                if (seen.Add(key) && !(outfit.Pinned[from] && outfit.Pinned[to]))
                {
                    _edges.Add((from, to, Vector3.Distance(outfit.Rest[from], outfit.Rest[to])));
                }
            }
        }

        /// <summary>
        /// Judges the cloth.
        /// </summary>
        /// <param name="positions">Four numbers for each vertex, as the solver keeps them.</param>
        /// <param name="ends">The two ends of each capsule of the outfit at the same moment.</param>
        /// <param name="seconds">The time of this look.</param>
        public ClothVerdict Judge(ReadOnlySpan<float> positions, ReadOnlySpan<Vector3> ends, double seconds)
        {
            if (TornEdges(positions) <= TornShare)
            {
                return JudgeTangle(positions, ends, seconds);
            }

            while (_breaks.Count > 0 && seconds - _breaks.Peek() > WindowSeconds)
            {
                _breaks.Dequeue();
            }

            _breaks.Enqueue(seconds);
            return _breaks.Count > MostRestarts ? ClothVerdict.GiveUp : ClothVerdict.StartAgain;
        }

        private ClothVerdict JudgeTangle(ReadOnlySpan<float> positions, ReadOnlySpan<Vector3> ends, double seconds)
        {
            (int cuts, int hands) = _tangle.Count(positions, ends);
            if (cuts <= MostCuts && hands == 0)
            {
                _tangledLooks = 0;
                return ClothVerdict.Fine;
            }

            _tangledLooks++;
            if (_tangledLooks < TangledLooks || seconds - _untangledAt < _wait)
            {
                return ClothVerdict.Fine;
            }

            _wait = seconds - _untangledAt < _wait + SamePoseSeconds ? Math.Min(_wait * 2, LongestWaitSeconds) : ShortestWaitSeconds;
            _untangledAt = seconds;
            _tangledLooks = 0;
            return ClothVerdict.Untangle;
        }

        /// <summary>The share of torn edges. An edge with a number that is not finite is torn.</summary>
        public float TornEdges(ReadOnlySpan<float> positions)
        {
            int torn = 0;
            foreach ((int from, int to, float length) in _edges)
            {
                float x = positions[from * 4] - positions[to * 4];
                float y = positions[(from * 4) + 1] - positions[(to * 4) + 1];
                float z = positions[(from * 4) + 2] - positions[(to * 4) + 2];
                float limit = length * TornLength;

                // The comparison is false for NaN, so the negation also finds it.
                if (!((x * x) + (y * y) + (z * z) <= limit * limit))
                {
                    torn++;
                }
            }

            return (float)torn / _edges.Count;
        }
    }
}
