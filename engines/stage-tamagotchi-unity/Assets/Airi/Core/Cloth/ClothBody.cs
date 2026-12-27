using System.Collections.Generic;
using System.Numerics;

namespace Airi.Stage.Core
{
    public enum ClothBodyShape
    {
        Ball,
        Box,
        Capsule,
    }

    /// <summary>
    /// One shape of the MMD physics that follows a bone. The author of a model puts such shapes into the legs, so a model
    /// without a leg mesh under its skirt still has the size of its legs.
    /// </summary>
    public readonly struct ClothBody
    {
        /// <summary>The number of points around a round shape.</summary>
        private const int PointsAround = 16;

        public readonly int Bone;
        public readonly ClothBodyShape Shape;

        /// <summary>
        /// As the PMX file has it: the radius of a ball, half of each edge of a box, or the radius and the straight length
        /// of a capsule. The capsule stands along Y.
        /// </summary>
        public readonly Vector3 Size;
        public readonly Vector3 Center;
        public readonly Quaternion Turn;

        public ClothBody(int bone, ClothBodyShape shape, Vector3 size, Vector3 center, Quaternion turn)
        {
            Bone = bone;
            Shape = shape;
            Size = size;
            Center = center;
            Turn = turn;
        }

        /// <summary>The outline of the shape at one height, as points. It is empty when the shape does not reach this height.</summary>
        public IEnumerable<Vector3> OutlineAt(float height)
        {
            // A ball and a capsule are a segment with a radius. A box counts as the largest capsule inside it.
            float radius = Shape == ClothBodyShape.Box ? System.Math.Min(Size.X, Size.Z) : Size.X;
            float half = Shape == ClothBodyShape.Ball ? 0 : Shape == ClothBodyShape.Box ? System.Math.Max(0, Size.Y - radius) : Size.Y / 2;
            Vector3 along = Vector3.Transform(Vector3.UnitY, Turn) * half;
            float share = System.Math.Abs(along.Y) < 1e-4f ? 0 : System.Math.Clamp((height - Center.Y) / along.Y, -1, 1);
            Vector3 middle = Center + (along * share);
            float left = (radius * radius) - ((height - middle.Y) * (height - middle.Y));
            for (int point = 0; left > 0 && point < PointsAround; point++)
            {
                double angle = ClothGeometry.ColumnAngle(point, PointsAround);
                float reach = (float)System.Math.Sqrt(left);
                yield return new Vector3(middle.X + ((float)System.Math.Cos(angle) * reach), height, middle.Z + ((float)System.Math.Sin(angle) * reach));
            }
        }
    }
}
