using System;
using System.Collections.Generic;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>A point on the surface of the clothes, seen from an axis: its angle, its distance, and its place along the axis.</summary>
    internal readonly struct RingSample
    {
        public readonly float Angle;
        public readonly float Radius;
        public readonly float Along;

        /// <summary>The area that this point stands for.</summary>
        public readonly float Area;

        public RingSample(float angle, float radius, float along, float area)
        {
            Angle = angle;
            Radius = radius;
            Along = along;
            Area = area;
        }
    }

    /// <summary>A point on the surface of a mesh, with the area that it stands for.</summary>
    internal readonly struct SurfaceSample
    {
        public readonly Vector3 Position;
        public readonly float Area;

        public SurfaceSample(Vector3 position, float area)
        {
            Position = position;
            Area = area;
        }
    }

    /// <summary>
    /// A mesh that starts as a part of the model. A split puts new vertices on the edges of the model triangles, so each
    /// vertex stays a mix of at most three vertices of the model.
    /// </summary>
    internal sealed class PartMesh
    {
        public readonly List<int> Sources = new List<int>();
        public readonly List<float> Shares = new List<float>();
        public readonly List<Vector3> Positions = new List<Vector3>();
        public List<int> Triangles = new List<int>();
    }

    /// <summary>The geometry of <see cref="ClothTailor"/>. Each method is pure.</summary>
    internal static class ClothGeometry
    {
        /// <summary>The nearest triangle of the plain cloth is among this many triangles with the nearest centers.</summary>
        private const int NearestCenters = 12;

        /// <summary>
        /// Puts points on each triangle with about one point for each <paramref name="spacing"/> squared. A large and a small
        /// triangle then count by their area, and not by their number of vertices.
        /// </summary>
        public static List<SurfaceSample> SampleSurface(Vector3[] positions, IReadOnlyList<int> triangles, float spacing)
        {
            var samples = new List<SurfaceSample>();
            for (int index = 0; index < triangles.Count; index += 3)
            {
                Vector3 a = positions[triangles[index]];
                Vector3 b = positions[triangles[index + 1]];
                Vector3 c = positions[triangles[index + 2]];
                float longest = Math.Max((b - a).Length(), Math.Max((c - b).Length(), (a - c).Length()));
                int steps = Math.Max(1, (int)Math.Ceiling(longest / spacing));
                float area = Vector3.Cross(b - a, c - a).Length() / (2 * steps * steps);
                for (int row = 0; row < steps; row++)
                {
                    // Each row of small triangles has upward and downward ones. The point is the center of each.
                    for (int column = 0; column < (2 * (steps - row)) - 1; column++)
                    {
                        bool upward = column % 2 == 0;
                        float v = (row + (upward ? 1f / 3 : 2f / 3)) / steps;
                        float u = ((column / 2) + (upward ? 1f / 3 : 2f / 3)) / steps;
                        samples.Add(new SurfaceSample(a + ((b - a) * u) + ((c - a) * v), area));
                    }
                }
            }

            return samples;
        }

        /// <summary>
        /// Fits a smooth closed outline to the samples near one place of the axis. The radius is a sum of
        /// <paramref name="harmonics"/> waves around the axis, so folds and cuffs of the real clothes disappear.
        ///
        /// Returns:
        /// - The radius at each of <paramref name="columns"/> even angles.
        /// </summary>
        public static float[] FitRing(IReadOnlyList<RingSample> samples, float along, float halfWidth, int harmonics, int columns)
        {
            int size = (2 * harmonics) + 1;
            var basis = new double[size];
            var matrix = new double[size, size + 1];
            double total = 0;

            // Near the end of a sleeve, the band can be empty. Then it grows until it holds samples.
            for (float width = halfWidth; total <= 0 && width < 1f; width *= 2)
            {
                foreach (RingSample sample in samples)
                {
                    if (Math.Abs(sample.Along - along) > width)
                    {
                        continue;
                    }

                    FillBasis(basis, sample.Angle);
                    total += sample.Area;
                    for (int row = 0; row < size; row++)
                    {
                        for (int column = 0; column < size; column++)
                        {
                            matrix[row, column] += sample.Area * basis[row] * basis[column];
                        }

                        matrix[row, size] += sample.Area * basis[row] * sample.Radius;
                    }
                }
            }

            // A gap in the samples makes a wave free. This small pull keeps such a wave at zero.
            for (int row = 1; row < size; row++)
            {
                matrix[row, row] += total * 1e-3;
            }

            double[] waves = Solve(matrix, size);
            var radii = new float[columns];
            for (int column = 0; column < columns; column++)
            {
                FillBasis(basis, ColumnAngle(column, columns));
                double radius = 0;
                for (int row = 0; row < size; row++)
                {
                    radius += waves[row] * basis[row];
                }

                radii[column] = (float)radius;
            }

            return radii;
        }

        public static double ColumnAngle(int column, int columns)
        {
            return column * 2 * Math.PI / columns;
        }

        /// <summary>
        /// Adds the triangles of a closed grid. The diagonals change their direction from cell to cell, so the cloth bends
        /// the same way to both sides.
        /// </summary>
        public static void AddTube(List<int> triangles, int first, int columns, int rows)
        {
            for (int row = 0; row < rows - 1; row++)
            {
                for (int column = 0; column < columns; column++)
                {
                    int next = (column + 1) % columns;
                    int a = first + (row * columns) + column;
                    int b = first + (row * columns) + next;
                    int c = first + ((row + 1) * columns) + column;
                    int d = first + ((row + 1) * columns) + next;
                    triangles.AddRange((column + row) % 2 == 1
                        ? new[] { a, b, c, b, d, c }
                        : new[] { a, b, d, a, d, c });
                }
            }
        }

        /// <summary>Turns the front of each triangle of a tube away from its axis.</summary>
        public static void FaceOutward(List<int> triangles, int start, IReadOnlyList<Vector3> positions, Vector3 origin, Vector3 axis)
        {
            for (int index = start; index < triangles.Count; index += 3)
            {
                Vector3 a = positions[triangles[index]];
                Vector3 b = positions[triangles[index + 1]];
                Vector3 c = positions[triangles[index + 2]];
                Vector3 outward = ((a + b + c) / 3) - origin;
                outward -= axis * Vector3.Dot(outward, axis);
                if (Vector3.Dot(outward, Vector3.Cross(b - a, c - a)) < 0)
                {
                    (triangles[index + 1], triangles[index + 2]) = (triangles[index + 2], triangles[index + 1]);
                }
            }
        }

        /// <summary>The normal of each vertex. A larger triangle has a larger share, as in the shader of the solver.</summary>
        public static Vector3[] SmoothNormals(IReadOnlyList<Vector3> positions, IReadOnlyList<int> triangles)
        {
            var normals = new Vector3[positions.Count];
            for (int index = 0; index < triangles.Count; index += 3)
            {
                int a = triangles[index];
                int b = triangles[index + 1];
                int c = triangles[index + 2];
                Vector3 normal = Vector3.Cross(positions[b] - positions[a], positions[c] - positions[a]);
                normals[a] += normal;
                normals[b] += normal;
                normals[c] += normal;
            }

            for (int index = 0; index < normals.Length; index++)
            {
                normals[index] = Vector3.Normalize(normals[index]);
            }

            return normals;
        }

        /// <summary>Copies triangles of the model to a mesh of their own.</summary>
        public static PartMesh Extract(ClothSource source, IEnumerable<int> triangles)
        {
            var part = new PartMesh();
            var copies = new Dictionary<int, int>();
            foreach (int triangle in triangles)
            {
                for (int corner = 0; corner < 3; corner++)
                {
                    int vertex = source.Triangles[(triangle * 3) + corner];
                    if (!copies.TryGetValue(vertex, out int copy))
                    {
                        copy = part.Positions.Count;
                        copies.Add(vertex, copy);
                        part.Positions.Add(source.Positions[vertex]);
                        part.Sources.AddRange(new[] { vertex, vertex, vertex });
                        part.Shares.AddRange(new[] { 1f, 0f, 0f });
                    }

                    part.Triangles.Add(copy);
                }
            }

            return part;
        }

        public static float LongestEdge(PartMesh part)
        {
            float longest = 0;
            for (int index = 0; index < part.Triangles.Count; index++)
            {
                int next = part.Triangles[index % 3 == 2 ? index - 2 : index + 1];
                longest = Math.Max(longest, Vector3.DistanceSquared(part.Positions[part.Triangles[index]], part.Positions[next]));
            }

            return (float)Math.Sqrt(longest);
        }

        /// <summary>
        /// Splits each edge that is longer than <paramref name="longest"/>, until none is left. The split depends only on
        /// the length of the edge. So the two sides of a texture seam split at the same places, and no gap opens.
        /// </summary>
        public static void Refine(PartMesh part, float longest)
        {
            // Each round halves the edges, so 8 rounds are enough for an edge of 256 times the limit.
            for (int round = 0; round < 8; round++)
            {
                var middles = new Dictionary<long, int>();
                var result = new List<int>();
                for (int index = 0; index < part.Triangles.Count; index += 3)
                {
                    int a = part.Triangles[index];
                    int b = part.Triangles[index + 1];
                    int c = part.Triangles[index + 2];
                    AddSplit(part, result, a, b, c, Middle(part, middles, a, b, longest), Middle(part, middles, b, c, longest), Middle(part, middles, c, a, longest));
                }

                part.Triangles = result;
                if (middles.Count == 0)
                {
                    return;
                }
            }
        }

        /// <summary>
        /// Ties a vertex of the real clothes to the plain cloth: the triangle under it, the place on this triangle, and the
        /// offset and the normal in the frame of this triangle.
        /// </summary>
        public static void Tie(ref ClothVertex vertex, Vector3[] rest, IReadOnlyList<int> triangles, Vector3[] centers, Vector3[] normals, int firstTriangle, int endTriangle)
        {
            Span<int> nearest = stackalloc int[NearestCenters];
            Span<float> distances = stackalloc float[NearestCenters];
            int count = 0;
            for (int triangle = firstTriangle; triangle < endTriangle; triangle++)
            {
                float distance = Vector3.DistanceSquared(centers[triangle], vertex.Position);
                if (count == NearestCenters && distance >= distances[count - 1])
                {
                    continue;
                }

                int slot = count < NearestCenters ? count++ : count - 1;
                for (; slot > 0 && distances[slot - 1] > distance; slot--)
                {
                    distances[slot] = distances[slot - 1];
                    nearest[slot] = nearest[slot - 1];
                }

                distances[slot] = distance;
                nearest[slot] = triangle;
            }

            float best = float.MaxValue;
            for (int index = 0; index < count; index++)
            {
                int first = nearest[index] * 3;
                Vector3 a = rest[triangles[first]];
                Vector3 b = rest[triangles[first + 1]];
                Vector3 c = rest[triangles[first + 2]];
                Vector3 shares = PlaceOnTriangle(vertex.Position, a, b, c);
                float distance = Vector3.DistanceSquared((a * shares.X) + (b * shares.Y) + (c * shares.Z), vertex.Position);
                if (distance < best)
                {
                    best = distance;
                    vertex.Corner0 = triangles[first];
                    vertex.Corner1 = triangles[first + 1];
                    vertex.Corner2 = triangles[first + 2];
                    vertex.Shares = new Vector4(shares, 0);
                }
            }

            // The dress shader builds the same frame from the moved cloth.
            Vector3 corner0 = rest[vertex.Corner0];
            Vector3 corner1 = rest[vertex.Corner1];
            Vector3 place = (corner0 * vertex.Shares.X) + (corner1 * vertex.Shares.Y) + (rest[vertex.Corner2] * vertex.Shares.Z);
            Vector3 up = Vector3.Normalize((normals[vertex.Corner0] * vertex.Shares.X) + (normals[vertex.Corner1] * vertex.Shares.Y) + (normals[vertex.Corner2] * vertex.Shares.Z));
            Vector3 side = corner1 - corner0;
            side = Vector3.Normalize(side - (up * Vector3.Dot(side, up)));
            Vector3 front = Vector3.Cross(up, side);
            Vector3 offset = vertex.Position - place;
            vertex.Offset = new Vector4(Vector3.Dot(offset, side), Vector3.Dot(offset, front), Vector3.Dot(offset, up), 0);
            vertex.LocalNormal = new Vector4(Vector3.Dot(vertex.Normal, side), Vector3.Dot(vertex.Normal, front), Vector3.Dot(vertex.Normal, up), 0);
        }

        /// <summary>The distance of a point from the axis of a capsule.</summary>
        public static float DistanceFromAxis(Vector3 point, Vector3 from, Vector3 to)
        {
            return WayFromAxis(point, from, to).Length();
        }

        /// <summary>The way from the nearest point of a segment to this point.</summary>
        public static Vector3 WayFromAxis(Vector3 point, Vector3 from, Vector3 to)
        {
            Vector3 axis = to - from;
            float share = Vector3.Dot(point - from, axis) / Math.Max(axis.LengthSquared(), 1e-12f);
            return point - (from + (axis * Clamp01(share)));
        }

        public static float Clamp01(float value)
        {
            return Math.Max(0, Math.Min(1, value));
        }

        /// <summary>0 before <paramref name="from"/>, 1 after <paramref name="to"/>, and a soft change between them.</summary>
        public static float SmoothStep(float from, float to, float value)
        {
            float share = Clamp01((value - from) / (to - from));
            return share * share * (3 - (2 * share));
        }

        private static void FillBasis(double[] basis, double angle)
        {
            basis[0] = 1;
            for (int wave = 1; (2 * wave) < basis.Length; wave++)
            {
                basis[(2 * wave) - 1] = Math.Cos(wave * angle);
                basis[2 * wave] = Math.Sin(wave * angle);
            }
        }

        /// <summary>Solves a small linear system. The last column holds the right side.</summary>
        private static double[] Solve(double[,] matrix, int size)
        {
            for (int pivot = 0; pivot < size; pivot++)
            {
                int best = pivot;
                for (int row = pivot + 1; row < size; row++)
                {
                    if (Math.Abs(matrix[row, pivot]) > Math.Abs(matrix[best, pivot]))
                    {
                        best = row;
                    }
                }

                for (int column = pivot; column <= size; column++)
                {
                    (matrix[pivot, column], matrix[best, column]) = (matrix[best, column], matrix[pivot, column]);
                }

                for (int row = 0; row < size; row++)
                {
                    if (row == pivot || matrix[pivot, pivot] == 0)
                    {
                        continue;
                    }

                    double factor = matrix[row, pivot] / matrix[pivot, pivot];
                    for (int column = pivot; column <= size; column++)
                    {
                        matrix[row, column] -= factor * matrix[pivot, column];
                    }
                }
            }

            var result = new double[size];
            for (int row = 0; row < size; row++)
            {
                result[row] = matrix[row, row] == 0 ? 0 : matrix[row, size] / matrix[row, row];
            }

            return result;
        }

        /// <summary>The place on a triangle near a point, as three shares with a sum of 1.</summary>
        private static Vector3 PlaceOnTriangle(Vector3 point, Vector3 a, Vector3 b, Vector3 c)
        {
            Vector3 ab = b - a;
            Vector3 ac = c - a;
            Vector3 ap = point - a;
            float d00 = Vector3.Dot(ab, ab);
            float d01 = Vector3.Dot(ab, ac);
            float d11 = Vector3.Dot(ac, ac);
            float d20 = Vector3.Dot(ap, ab);
            float d21 = Vector3.Dot(ap, ac);
            float scale = (d00 * d11) - (d01 * d01);
            float v = ((d11 * d20) - (d01 * d21)) / scale;
            float w = ((d00 * d21) - (d01 * d20)) / scale;
            var shares = new Vector3(Clamp01(1 - v - w), Clamp01(v), Clamp01(w));
            return shares / (shares.X + shares.Y + shares.Z);
        }

        /// <summary>The new vertex in the middle of an edge, or -1 for an edge that is short enough.</summary>
        private static int Middle(PartMesh part, Dictionary<long, int> middles, int a, int b, float longest)
        {
            if (Vector3.Distance(part.Positions[a], part.Positions[b]) <= longest)
            {
                return -1;
            }

            long key = ((long)Math.Min(a, b) << 32) | (uint)Math.Max(a, b);
            if (middles.TryGetValue(key, out int middle))
            {
                return middle;
            }

            middle = part.Positions.Count;
            middles.Add(key, middle);
            part.Positions.Add((part.Positions[a] + part.Positions[b]) / 2);
            MixSources(part, a, b);
            return middle;
        }

        /// <summary>Adds the sources of a middle. Both ends lie on one triangle of the model, so three sources are enough.</summary>
        private static void MixSources(PartMesh part, int a, int b)
        {
            Span<int> sources = stackalloc int[3];
            Span<float> shares = stackalloc float[3];
            int count = 0;
            foreach (int vertex in new[] { a, b })
            {
                for (int slot = 0; slot < 3; slot++)
                {
                    float share = part.Shares[(vertex * 3) + slot] / 2;
                    if (share == 0)
                    {
                        continue;
                    }

                    int source = part.Sources[(vertex * 3) + slot];
                    int place = 0;
                    while (place < count && sources[place] != source)
                    {
                        place++;
                    }

                    if (place == count)
                    {
                        sources[count++] = source;
                    }

                    shares[place] += share;
                }
            }

            for (int slot = 0; slot < 3; slot++)
            {
                part.Sources.Add(slot < count ? sources[slot] : sources[0]);
                part.Shares.Add(slot < count ? shares[slot] : 0);
            }
        }

        /// <summary>Adds the triangles of one split triangle. <paramref name="ab"/> is the middle of its first edge, or -1.</summary>
        private static void AddSplit(PartMesh part, List<int> result, int a, int b, int c, int ab, int bc, int ca)
        {
            int splits = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
            if (splits == 0)
            {
                result.AddRange(new[] { a, b, c });
                return;
            }

            if (splits == 3)
            {
                result.AddRange(new[] { a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca });
                return;
            }

            // The other cases turn the triangle until its first edge is the one that differs from the other two.
            bool whole = splits == 2;
            if (whole == (bc < 0) && (bc >= 0 || whole))
            {
                (a, b, c, ab, bc, ca) = (b, c, a, bc, ca, ab);
            }
            else if (whole == (ca < 0) && (ca >= 0 || whole))
            {
                (a, b, c, ab, bc, ca) = (c, a, b, ca, ab, bc);
            }

            if (!whole)
            {
                result.AddRange(new[] { a, ab, c, ab, b, c });
                return;
            }

            // Two middles leave a corner and a part with four sides. The shorter diagonal cuts this part.
            result.AddRange(new[] { bc, c, ca });
            result.AddRange(Vector3.Distance(part.Positions[a], part.Positions[bc]) < Vector3.Distance(part.Positions[b], part.Positions[ca])
                ? new[] { a, b, bc, a, bc, ca }
                : new[] { a, b, ca, b, bc, ca });
        }
    }
}
