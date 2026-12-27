using System;
using System.Collections.Generic;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Tells when the arms come so near to each other that the sleeves tangle, for example for crossed arms. The solver
    /// pushes the two sleeves apart, but it cannot pull a tangled sleeve out again. The clothes stayed crumpled for seconds
    /// after the arms went down.
    /// </summary>
    public sealed class ClothArms
    {
        /// <summary>The arms meet below this distance, in meters. A sleeve is about 9 cm wide around the arm.</summary>
        public const float MeetDistance = 0.16f;

        /// <summary>The arms part above this distance. The gap to <see cref="MeetDistance"/> stops a fast change between both.</summary>
        public const float PartDistance = 0.2f;

        /// <summary>True from the time when the arms meet until they part.</summary>
        public bool Meet { get; private set; }

        /// <summary>Looks at the arms of one frame.</summary>
        /// <param name="left">Two points for each capsule of the left arm.</param>
        /// <param name="right">Two points for each capsule of the right arm.</param>
        public void Look(IReadOnlyList<Vector3> left, IReadOnlyList<Vector3> right)
        {
            float nearest = float.MaxValue;
            for (int first = 0; first < left.Count; first += 2)
            {
                for (int second = 0; second < right.Count; second += 2)
                {
                    nearest = Math.Min(nearest, Distance(left[first], left[first + 1], right[second], right[second + 1]));
                }
            }

            Meet = nearest < (Meet ? PartDistance : MeetDistance);
        }

        /// <summary>The distance between two line segments.</summary>
        public static float Distance(Vector3 from, Vector3 to, Vector3 otherFrom, Vector3 otherTo)
        {
            Vector3 axis = to - from;
            Vector3 other = otherTo - otherFrom;
            Vector3 between = from - otherFrom;
            float axisSquared = Math.Max(axis.LengthSquared(), 1e-12f);
            float otherSquared = Math.Max(other.LengthSquared(), 1e-12f);
            float along = Vector3.Dot(axis, other);
            float start = Vector3.Dot(axis, between);
            float otherStart = Vector3.Dot(other, between);

            // Parallel segments have no single nearest pair, and the start of the first one is as good as each other point.
            float spread = (axisSquared * otherSquared) - (along * along);
            float share = spread > 1e-12f ? ClothGeometry.Clamp01(((along * otherStart) - (start * otherSquared)) / spread) : 0;
            float otherShare = ((along * share) + otherStart) / otherSquared;

            // The nearest point can lie past an end of the second segment. Then that end decides the point of the first one.
            if (otherShare < 0 || otherShare > 1)
            {
                otherShare = ClothGeometry.Clamp01(otherShare);
                share = ClothGeometry.Clamp01(((along * otherShare) - start) / axisSquared);
            }

            return Vector3.Distance(from + (axis * share), otherFrom + (other * otherShare));
        }
    }
}
