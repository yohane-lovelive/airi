using System;
using System.Linq;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Finds how far the arms of a model open while the cloth runs, so that a hanging hand stays outside its skirt.
    ///
    /// A hand in the skirt pushes the cloth aside with each small move of the idle. The cloth folds there, tangles, and
    /// breaks. A wide skirt needs more room than a narrow one.
    /// </summary>
    public static class ClothArmOpening
    {
        /// <summary>Without it, the forearms and the wide sleeves lie inside the hips.</summary>
        public const float FewestDegrees = 8f;

        /// <summary>The arms of a wider opening look stiff in a walk.</summary>
        public const float MostDegrees = 20f;

        private const string ShoulderBone = "腕";

        /// <summary>The room between the arm and the plain skirt at rest.</summary>
        private const float Room = 0.01f;

        /// <summary>The directions of a hanging arm in the idle clip. The retarget gives each model the same directions.</summary>
        private const double UpperArmFromDown = 7.7;
        private const double ForearmFromDown = 6;
        private const double ForearmForward = 15.5;

        /// <summary>From the wrist to the middle of the fingers.</summary>
        private const float HandLength = 0.09f;

        private const int StepsPerPart = 12;

        /// <summary>
        /// Returns:
        /// - The smallest opening in degrees that keeps both arms outside the skirt. It is <see cref="FewestDegrees"/>
        ///   for a model without shoulder bones, and <see cref="MostDegrees"/> when no opening is enough.
        /// </summary>
        public static float Find(ClothSource source, ClothOutfit outfit)
        {
            if (ClothFinder.Sides.Any(side => Array.IndexOf(source.BoneNames, side + ShoulderBone) < 0))
            {
                return FewestDegrees;
            }

            float degrees = FewestDegrees;
            while (degrees < MostDegrees && ClothFinder.Sides.Any(side => RoomOf(source, outfit, side, degrees) < Room))
            {
                degrees++;
            }

            return degrees;
        }

        /// <summary>The smallest distance between one hanging arm and the skirt. It is negative for an arm in the skirt.</summary>
        private static float RoomOf(ClothSource source, ClothOutfit outfit, string side, float degrees)
        {
            Vector3 Joint(string name) => source.Joints[Array.IndexOf(source.BoneNames, side + name)];

            Vector3 shoulder = Joint(ShoulderBone);
            Vector3 elbow = Joint(ClothFinder.ElbowBone);
            float forearm = Vector3.Distance(elbow, Joint(ClothFinder.WristBone));
            int outward = Math.Sign(elbow.X);
            Vector3 way = Direction(outward, ForearmFromDown + degrees, ForearmForward);
            Vector3 start = shoulder + (Direction(outward, UpperArmFromDown + degrees, 0) * Vector3.Distance(shoulder, elbow));

            float room = float.MaxValue;
            for (int step = 0; step <= StepsPerPart; step++)
            {
                float share = step / (float)StepsPerPart;
                room = Math.Min(room, DistanceFromSkirt(outfit, start + (way * (forearm * share))) - ClothTailor.ForearmRadius);
                room = Math.Min(room, DistanceFromSkirt(outfit, start + (way * (forearm + (HandLength * share)))) - ClothTailor.PalmRadius);
            }

            return room;
        }

        private static Vector3 Direction(int outward, double fromDown, double forward)
        {
            double side = fromDown * Math.PI / 180;
            double front = forward * Math.PI / 180;
            return new Vector3(
                (float)(outward * Math.Sin(side) * Math.Cos(front)),
                (float)(-Math.Cos(side) * Math.Cos(front)),
                (float)Math.Sin(front));
        }

        /// <summary>The distance to the skirt on the way from its axis through the point. It is huge for a point over or under the skirt.</summary>
        private static float DistanceFromSkirt(ClothOutfit outfit, Vector3 point)
        {
            // The first column of the plain skirt lies straight to the side of its axis.
            int columns = outfit.SkirtColumns;
            float middle = outfit.Rest[0].Z;
            double angle = Math.Atan2(point.Z - middle, point.X);
            int column = ((int)Math.Round(angle / (2 * Math.PI) * columns) + columns) % columns;
            for (int row = 1; row < outfit.SkirtRows; row++)
            {
                Vector3 over = outfit.Rest[((row - 1) * columns) + column];
                Vector3 under = outfit.Rest[(row * columns) + column];
                if (point.Y <= over.Y && point.Y >= under.Y)
                {
                    Vector3 skirt = Vector3.Lerp(under, over, (point.Y - under.Y) / Math.Max(over.Y - under.Y, 1e-6f));
                    return new Vector2(point.X, point.Z - middle).Length() - new Vector2(skirt.X, skirt.Z - middle).Length();
                }
            }

            return float.MaxValue;
        }
    }
}
