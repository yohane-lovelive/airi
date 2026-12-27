using System;
using System.Collections.Generic;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Counts the places where one piece of the plain cloth goes through another piece, and where a hand goes through its
    /// sleeve. A sleeve that falls fast can pass into the skirt or through the hand between two runs of the solver. The
    /// contact then holds it on the wrong side, and the next move of the arm tears the cloth.
    /// </summary>
    public sealed class ClothTangle
    {
        // The vertices of the cloth, and after them the two ends of each capsule of the arms.
        private readonly Vector3[] _points;
        private readonly int _vertexCount;
        private readonly int _firstArm;
        private readonly int[] _armLines;
        private readonly int[][] _corners;
        private readonly int[][] _edges;
        private readonly Vector3[] _low;
        private readonly Vector3[] _high;
        private readonly float[] _bottoms;
        private readonly Triangle[] _near;

        public ClothTangle(ClothOutfit outfit)
        {
            _vertexCount = outfit.Rest.Length;
            _firstArm = outfit.LegCapsules;
            _armLines = new int[(outfit.Capsules.Length - _firstArm) * 2];
            for (int index = 0; index < _armLines.Length; index++)
            {
                _armLines[index] = _vertexCount + index;
            }

            _points = new Vector3[_vertexCount + _armLines.Length];
            _bottoms = new float[outfit.Triangles.Length / 3];
            _near = new Triangle[_bottoms.Length];
            int pieces = outfit.PieceStarts.Length;
            _corners = new int[pieces][];
            _edges = new int[pieces][];
            _low = new Vector3[pieces];
            _high = new Vector3[pieces];
            var corners = new List<int>[pieces];
            var edges = new List<int>[pieces];
            for (int piece = 0; piece < pieces; piece++)
            {
                corners[piece] = new List<int>();
                edges[piece] = new List<int>();
            }

            var seen = new HashSet<long>();
            for (int index = 0; index < outfit.Triangles.Length; index++)
            {
                int from = outfit.Triangles[index];
                int to = outfit.Triangles[index % 3 == 2 ? index - 2 : index + 1];
                int piece = Array.FindLastIndex(outfit.PieceStarts, start => start <= from);
                corners[piece].Add(from);
                if (seen.Add(((long)Math.Min(from, to) << 32) | (uint)Math.Max(from, to)))
                {
                    edges[piece].Add(from);
                    edges[piece].Add(to);
                }
            }

            for (int piece = 0; piece < _corners.Length; piece++)
            {
                _corners[piece] = corners[piece].ToArray();
                _edges[piece] = edges[piece].ToArray();
            }
        }

        /// <summary>
        /// The number of edges of one piece that go through a triangle of another piece, and the number of times that the
        /// middle line of an arm or a finger goes through a sleeve.
        /// </summary>
        /// <param name="positions">Four numbers for each vertex, as the solver keeps them.</param>
        /// <param name="ends">The two ends of each capsule of the outfit at the same moment.</param>
        public (int Pieces, int Hands) Count(ReadOnlySpan<float> positions, ReadOnlySpan<Vector3> ends)
        {
            for (int index = 0; index < _vertexCount; index++)
            {
                _points[index] = new Vector3(positions[index * 4], positions[(index * 4) + 1], positions[(index * 4) + 2]);
            }

            for (int index = 0; index < _armLines.Length; index++)
            {
                _points[_armLines[index]] = ends[(_firstArm * 2) + index];
            }

            for (int piece = 0; piece < _corners.Length; piece++)
            {
                _low[piece] = new Vector3(float.MaxValue);
                _high[piece] = new Vector3(float.MinValue);
                foreach (int corner in _corners[piece])
                {
                    _low[piece] = Vector3.Min(_low[piece], _points[corner]);
                    _high[piece] = Vector3.Max(_high[piece], _points[corner]);
                }
            }

            int cuts = 0;
            for (int first = 0; first < _corners.Length; first++)
            {
                for (int second = first + 1; second < _corners.Length; second++)
                {
                    // Two pieces can only cut each other where their boxes lie over each other.
                    Vector3 low = Vector3.Max(_low[first], _low[second]);
                    Vector3 high = Vector3.Min(_high[first], _high[second]);
                    if (low.X <= high.X && low.Y <= high.Y && low.Z <= high.Z)
                    {
                        cuts += CountThrough(_edges[first], _corners[second], low, high);
                        cuts += CountThrough(_edges[second], _corners[first], low, high);
                    }
                }
            }

            // The skirt is the first piece.
            int hands = 0;
            for (int piece = 1; piece < _corners.Length; piece++)
            {
                hands += CountThrough(_armLines, _corners[piece], _low[piece], _high[piece]);
            }

            return (cuts, hands);
        }

        private int CountThrough(int[] edges, int[] corners, Vector3 low, Vector3 high)
        {
            int count = 0;
            float tallest = 0;
            for (int index = 0; index < corners.Length; index += 3)
            {
                var triangle = new Triangle(_points[corners[index]], _points[corners[index + 1]], _points[corners[index + 2]]);
                if (Overlap(triangle.Low, triangle.High, low, high))
                {
                    _bottoms[count] = triangle.Low.Y;
                    _near[count++] = triangle;
                    tallest = Math.Max(tallest, triangle.High.Y - triangle.Low.Y);
                }
            }

            // In the order of their height, an edge needs only a look at the triangles beside it.
            Array.Sort(_bottoms, _near, 0, count);
            int cuts = 0;
            for (int index = 0; index < edges.Length; index += 2)
            {
                Vector3 from = _points[edges[index]];
                Vector3 to = _points[edges[index + 1]];
                Vector3 bottom = Vector3.Min(from, to);
                Vector3 top = Vector3.Max(from, to);
                if (!Overlap(bottom, top, low, high))
                {
                    continue;
                }

                int start = Array.BinarySearch(_bottoms, 0, count, bottom.Y - tallest);
                for (int near = start < 0 ? ~start : start; near < count && _bottoms[near] <= top.Y; near++)
                {
                    if (Overlap(bottom, top, _near[near].Low, _near[near].High) && _near[near].IsCutBy(from, to))
                    {
                        cuts++;
                    }
                }
            }

            return cuts;
        }

        private static bool Overlap(Vector3 low, Vector3 high, Vector3 otherLow, Vector3 otherHigh)
        {
            return low.X <= otherHigh.X && high.X >= otherLow.X
                && low.Y <= otherHigh.Y && high.Y >= otherLow.Y
                && low.Z <= otherHigh.Z && high.Z >= otherLow.Z;
        }

        private readonly struct Triangle
        {
            public readonly Vector3 Low;
            public readonly Vector3 High;
            private readonly Vector3 _corner;
            private readonly Vector3 _side;
            private readonly Vector3 _otherSide;

            public Triangle(Vector3 corner, Vector3 second, Vector3 third)
            {
                Low = Vector3.Min(corner, Vector3.Min(second, third));
                High = Vector3.Max(corner, Vector3.Max(second, third));
                _corner = corner;
                _side = second - corner;
                _otherSide = third - corner;
            }

            /// <summary>The test of Möller and Trumbore, for the part of the line between the two points.</summary>
            public bool IsCutBy(Vector3 from, Vector3 to)
            {
                Vector3 way = to - from;
                Vector3 across = Vector3.Cross(way, _otherSide);
                float size = Vector3.Dot(_side, across);
                if (Math.Abs(size) < 1e-12f)
                {
                    return false;
                }

                Vector3 start = from - _corner;
                float u = Vector3.Dot(start, across) / size;
                Vector3 other = Vector3.Cross(start, _side);
                float v = Vector3.Dot(way, other) / size;
                float along = Vector3.Dot(_otherSide, other) / size;
                return u >= 0 && v >= 0 && u + v <= 1 && along >= 0 && along <= 1;
            }
        }
    }
}
