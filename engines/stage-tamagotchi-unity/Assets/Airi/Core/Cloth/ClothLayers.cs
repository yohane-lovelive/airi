using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Finds the room between the body and each vertex of a skirt. A leg pushes the skirt out, and two rules keep the
    /// picture clean:
    ///
    /// - The layers and the folds keep their order. Otherwise all of them land on one surface, and the inner layer shows
    ///   through the outer one.
    /// - A vertex goes no farther out than at rest. The top of an inner layer is often inside the body, where nobody sees it.
    /// </summary>
    public static class ClothLayers
    {
        /// <summary>The usual room of the skirt over the capsules of the legs and over the points on the body. ClothDress.compute has the same numbers.</summary>
        public const float LegRoom = 0.006f;
        public const float SkinRoom = 0.004f;

        /// <summary>ClothDress.compute finds the surface of the body with the same two numbers.</summary>
        private const float DeepestSkin = 0.05f;
        private const float SkinBlend = 0.01f;

        /// <summary>
        /// The room gets near these limits, but two heights never get the same room. The upper limit is for a ribbon that
        /// stands far out. The lower one keeps the lowest folds outside the body.
        /// </summary>
        private const float MostRoom = 0.04f;
        private const float LeastRoom = -0.002f;

        /// <summary>
        /// Writes the room beyond the usual one into the fourth number of <see cref="ClothVertex.Offset"/>. It is negative for
        /// a vertex that lies inside the body at rest.
        /// </summary>
        public static void Measure(ClothOutfit outfit)
        {
            ClothPart[] skirts = outfit.Parts.Where(part => part.Vertices.Any(vertex => vertex.IsSkirt > 0)).ToArray();
            var lowest = new Dictionary<int, float>();
            foreach (ClothVertex vertex in skirts.SelectMany(part => part.Vertices))
            {
                lowest[vertex.Corner0] = Math.Min(vertex.Offset.Z, lowest.TryGetValue(vertex.Corner0, out float known) ? known : float.MaxValue);
            }

            // The mean over the places around each place keeps the surface even. Their lowest height is no good: the edge of an
            // inner layer then gets the room of the outer layer, and it shows through.
            float[] smooth = MeanAround(outfit, lowest);
            ILookup<(int X, int Y, int Z), ClothSkinPoint> skin = outfit.Skin.ToLookup(point => CellOf(point.Position.X, point.Position.Y, point.Position.Z));
            foreach (ClothPart part in skirts)
            {
                for (int index = 0; index < part.Vertices.Length; index++)
                {
                    ref ClothVertex vertex = ref part.Vertices[index];
                    float height = vertex.Offset.Z - smooth[vertex.Corner0];
                    float limit = height > 0 ? MostRoom : LeastRoom;
                    float layer = limit * (1 - (float)Math.Exp(-height / limit));
                    vertex.Offset.W = Math.Min(layer, ExtraRoomAtRest(outfit, skin, vertex.Position));
                }
            }
        }

        /// <summary>The mean of the known heights around each vertex of the plain skirt. A place with none of them gets 0.</summary>
        private static float[] MeanAround(ClothOutfit outfit, Dictionary<int, float> heights)
        {
            int columns = outfit.SkirtColumns;
            var result = new float[outfit.SkirtVertices];
            for (int vertex = 0; vertex < result.Length; vertex++)
            {
                int row = vertex / columns;
                int column = vertex % columns;
                result[vertex] = Enumerable.Range(row - 1, 3)
                    .SelectMany(near => Enumerable.Range(column - 1, 3).Select(beside => (near * columns) + ((beside + columns) % columns)))
                    .Where(heights.ContainsKey)
                    .Select(place => heights[place])
                    .DefaultIfEmpty(0)
                    .Average();
            }

            return result;
        }

        /// <summary>The room beyond the usual one that a point of the skirt has at rest. It is negative inside the body.</summary>
        private static float ExtraRoomAtRest(ClothOutfit outfit, ILookup<(int X, int Y, int Z), ClothSkinPoint> skin, Vector3 position)
        {
            float room = float.MaxValue;
            for (int index = 0; index < outfit.LegCapsules; index++)
            {
                ClothCapsule leg = outfit.Capsules[index];
                room = Math.Min(room, ClothGeometry.DistanceFromAxis(position, leg.From, leg.To) - leg.Radius - LegRoom);
            }

            // OutsideSkin in ClothDress.compute finds the surface of the body in the same way.
            Vector3 surface = Vector3.Zero;
            Vector3 normal = Vector3.Zero;
            float sum = 0;
            (int x, int y, int z) = CellOf(position.X, position.Y, position.Z);
            for (int cell = 0; cell < 27; cell++)
            {
                foreach (ClothSkinPoint point in skin[(x + (cell % 3) - 1, y + (cell / 3 % 3) - 1, z + (cell / 9) - 1)])
                {
                    var place = new Vector3(point.Position.X, point.Position.Y, point.Position.Z);
                    float distance = Vector3.DistanceSquared(position, place);
                    if (distance < DeepestSkin * DeepestSkin)
                    {
                        float weight = (float)Math.Exp(distance / (-2 * SkinBlend * SkinBlend));
                        surface += place * weight;
                        normal += new Vector3(point.Normal.X, point.Normal.Y, point.Normal.Z) * weight;
                        sum += weight;
                    }
                }
            }

            return sum > 0 && normal.LengthSquared() > 1e-12f * sum * sum
                ? Math.Min(room, Vector3.Dot(position - (surface / sum), Vector3.Normalize(normal)) - SkinRoom)
                : room;
        }

        /// <summary>The cube of space around a place. All points in the reach of a place are in its cube or in the next ones.</summary>
        private static (int X, int Y, int Z) CellOf(float x, float y, float z)
        {
            return ((int)Math.Floor(x / DeepestSkin), (int)Math.Floor(y / DeepestSkin), (int)Math.Floor(z / DeepestSkin));
        }
    }
}
