using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Makes the clothes of a model for the cloth solver: a skirt, and wide sleeves when the model has them. A model without
    /// a skirt that fits gets no cloth and keeps the physics of MMD.
    ///
    /// Call stack:
    ///
    /// MmdCloth.CreateAsync
    ///   -> <see cref="TryMake"/>
    ///     -> <see cref="ClothFinder"/> (the triangles of the skirt and of the sleeves)
    ///     -> <see cref="AddSkirt"/> and <see cref="AddSleeve"/> (the plain cloth)
    ///     -> <see cref="AddLegs"/> and <see cref="AddArm"/> (the capsules)
    ///     -> <see cref="DressPart"/> (the real clothes on the plain cloth)
    /// </summary>
    public sealed class ClothTailor
    {
        private static readonly string[] Sides = ClothFinder.Sides;

        private const int SkirtColumns = 64;

        /// <summary>
        /// The distance between two rows of the plain skirt. Two rows hold the skirt on the hips, and the free rows hang
        /// below them. A short skirt has the fewest rows, so its rows lie nearer to each other.
        /// </summary>
        private const float SkirtRowGap = 0.028f;
        private const int FewestFreeRows = 10;
        private const int MostFreeRows = 20;

        private const int SleeveColumns = 40;

        /// <summary>
        /// The distance between two rings of a plain sleeve. A finger has a radius of 1.2 cm, and it goes through a larger
        /// gap. A longer sleeve gets more rings, up to the limit that the time of the GPU allows.
        /// </summary>
        private const float SleeveRingGap = 0.019f;
        private const int FewestFreeRings = 14;
        private const int MostFreeRings = 22;
        private const int PinnedRings = 2;

        /// <summary>The second pinned row lies this far over the pin, and the first free row lies under the pin.</summary>
        private const float SecondRow = 0.0049f;
        private const float FirstFreeRow = 0.0086f;

        /// <summary>The number of directions in which the length of the skirt is measured.</summary>
        private const int HemDirections = 32;

        /// <summary>A hem with a smaller difference between its lengths counts as even.</summary>
        private const float EvenHem = 0.02f;

        /// <summary>The shortest column of the plain skirt, as a share of the longest one.</summary>
        private const float ShortestColumn = 0.3f;

        /// <summary>The plain skirt lies this far outside the middle of the folds, so few folds lie outside it.</summary>
        private const float SkirtRoom = 0.004f;

        /// <summary>The picture of the skirt has edges of at most this length. The skirt of the model has edges of 3 cm, which bend with corners.</summary>
        private const float LongestEdge = 0.016f;

        /// <summary>A sleeve with a longer edge also gets a finer picture. A finger goes through the middle of a large triangle, because only the corners move over it.</summary>
        private const float CoarseSleeveEdge = 0.08f;

        /// <summary>A step of the walk raises the thigh by about this angle.</summary>
        private const float RaisedThigh = 45;

        /// <summary>
        /// The longest edge of a plain skirt that can swing. The vertices of an open coat are up to 13 cm apart at its gap.
        /// </summary>
        private const float LongestSkirtEdge = 0.2f;

        /// <summary>A raised thigh can go this far into the pinned rows of the skirt.</summary>
        private const float DeepestThigh = 0.005f;

        /// <summary>The distance between two samples of a surface.</summary>
        private const float SampleSpacing = 0.005f;

        /// <summary>The skirt of the rest pose keeps this distance from the leg capsules.</summary>
        private const float LegGap = 0.006f;

        /// <summary>The distance between two points on the body under the skirt.</summary>
        private const float SkinSpacing = 0.015f;

        /// <summary>The points on the body reach this far below the skirt, because a step lifts the leg into the skirt.</summary>
        private const float SkinBelowSkirt = 0.08f;

        /// <summary>A point of the body lies at least this far inside the skirt at rest. A belt over the skirt does not count.</summary>
        private const float SkinInsideSkirt = 0.001f;

        /// <summary>A sample nearer to the middle of the body than this belongs to no leg.</summary>
        private const float LegSideGap = 0.004f;

        /// <summary>The heights of the leg capsules, in lengths of the thigh above the hip joint. The first two capsules follow the hips.</summary>
        private static readonly float[] ThighHeights = { 0.156f, 0.06f, -0.036f, -0.18f, -0.323f, -0.467f, -0.659f };
        private const int HipCapsules = 2;

        /// <summary>The heights of the other capsules for a skirt that ends below <see cref="ShortSkirt"/>. The knee is at -1.</summary>
        private static readonly float[] ShinHeights = { -1, -1.4f, -1.8f };
        private const float ShortSkirt = -0.95f;
        private const float KneeHeight = -1;

        private const float SleeveStart = ClothFinder.SleeveStart;
        private const float SecondRing = 0.016f;
        private const float FirstFreeRing = 0.036f;

        /// <summary>The last ring lies this far inside the edge of the cuff, so its band holds the whole cuff.</summary>
        private const float CuffInset = 0.01f;

        /// <summary>Between these distances from the elbow, the real sleeve goes over from the bones to the cloth.</summary>
        private const float BlendStart = 0.048f;
        private const float BlendEnd = 0.088f;

        private const string RingFinger = "薬指１";

        /// <summary>
        /// The joints of each finger from the palm to the end, and true for the two outer fingers. Only the outer fingers
        /// use their first joint. Some models have no first joint in the thumb.
        /// </summary>
        private static readonly (string[] Joints, bool IsOuter)[] Fingers =
        {
            (new[] { "親指０", "親指１", "親指２" }, false),
            (new[] { "人指１", "人指２", "人指３" }, true),
            (new[] { "中指１", "中指２", "中指３" }, false),
            (new[] { RingFinger, "薬指２", "薬指３" }, false),
            (new[] { "小指１", "小指２", "小指３" }, true),
        };

        /// <summary>The capsules of the arm are about 6 mm larger than the arm, because the cuff is thicker than the plain sleeve.</summary>
        public const float ForearmRadius = 0.024f;
        public const float PalmRadius = 0.017f;
        private const float FingerRadius = 0.012f;

        /// <summary>
        /// The solver keeps the cloth about 8 mm away from a capsule, so a palm can stick out of its capsules a little. When
        /// it sticks out farther than <see cref="ThickPalm"/>, the picture of the sleeve covers it up to <see cref="PalmSkin"/>.
        /// </summary>
        private const float ThickPalm = 0.01f;
        private const float PalmSkin = 0.003f;
        private const float LargestPalmGrowth = 0.012f;

        private readonly ClothSource _source;
        private readonly List<Vector3> _rest = new List<Vector3>();
        private readonly List<bool> _pinned = new List<bool>();
        private readonly List<int> _triangles = new List<int>();
        private readonly List<int> _bones = new List<int>();
        private readonly List<float> _weights = new List<float>();
        private readonly List<ClothCapsule> _capsules = new List<ClothCapsule>();

        /// <summary>True for a skirt that needs capsules in the shins.</summary>
        private readonly bool _isLong;
        private readonly int _freeRows;

        /// <summary>The triangles of the body around the hips and the legs.</summary>
        private List<int> _body;
        private int _legCapsules;
        private readonly List<int> _pieceStarts = new List<int>();
        private readonly int _hip;
        private readonly ClothSkirt _skirt;
        private readonly List<List<int>>[] _sleeves;

        private ClothTailor(ClothSource source, ClothSkirt skirt, List<List<int>>[] sleeves)
        {
            _source = source;
            _hip = BoneOf(ClothFinder.HipBone);
            _skirt = skirt;
            _sleeves = sleeves;
            Vector3 leg = source.Joints[BoneOf(Sides[0] + ClothFinder.LegBone)];
            _isLong = skirt.Bottom < leg.Y + (ShortSkirt * Vector3.Distance(leg, source.Joints[BoneOf(Sides[0] + ClothFinder.KneeBone)]));
            _freeRows = Math.Clamp((int)Math.Round((skirt.Pin - FirstFreeRow - skirt.Bottom) / SkirtRowGap) + 1, FewestFreeRows, MostFreeRows);
        }

        /// <summary>
        /// Makes the clothes. It takes 0.1 to 1.5 seconds, so call it away from the main thread.
        ///
        /// Returns:
        /// - The clothes, or null when the model has no skirt that fits. <paramref name="report"/> tells why each missing
        ///   piece does not fit. It is empty when the model has all pieces.
        /// </summary>
        public static ClothOutfit TryMake(ClothSource source, out string report)
        {
            string missing = FindMissingBone(source);
            if (missing != null)
            {
                report = $"The bone {missing} is missing.";
                return null;
            }

            var finder = new ClothFinder(source);
            ClothSkirt skirt = finder.FindSkirt(hasJacket: true, out string noSkirt);
            if (skirt == null)
            {
                // Sleeves alone take as much time of the GPU as a skirt, and they broke on five of seven models.
                report = $"No skirt: {noSkirt}.";
                return null;
            }

            List<List<int>>[] sleeves = new List<List<int>>[Sides.Length];
            var noSleeve = new string[Sides.Length];
            for (int side = 0; side < Sides.Length; side++)
            {
                sleeves[side] = finder.FindSleeve(Sides[side], out noSleeve[side]);
            }

            ClothOutfit outfit = MakeFrom(source, skirt, sleeves);
            if (outfit != null && skirt.Hems.Length > 0 && IsHeldBelowHips(source, outfit))
            {
                // A jacket does not end that low. It is then the upper layer of a dress.
                skirt = finder.FindSkirt(hasJacket: false, out _) ?? skirt;
                outfit = MakeFrom(source, skirt, sleeves);
            }

            if (outfit == null)
            {
                report = "The model has no legs that can hold the clothes.";
                return null;
            }

            if (IsUneven(outfit))
            {
                // A dress can be short on one side and long on the other. Its plain cloth is no tube, and it broke in a walk.
                report = "No skirt: the clothes do not make an even tube around the legs.";
                return null;
            }

            if (IsHeldBelowHips(source, outfit))
            {
                // Each step then pulls the free rows away from the pinned ones, and the cloth breaks.
                report = "No skirt: a raised leg goes through the part that the hips hold.";
                return null;
            }

            if (sleeves.Any(sleeve => sleeve != null) && IsTangledAtRest(outfit))
            {
                // The solver cannot take an arm back into its sleeve. The sleeve of a kimono is an example: it hangs below the arm.
                Array.Fill(noSleeve, "the arms go through the sleeves at rest");
                outfit = MakeFrom(source, skirt, new List<List<int>>[Sides.Length]);
            }

            report = string.Join(" ", new[] { ("left", noSleeve[0]), ("right", noSleeve[1]) }
                .Where(sleeve => sleeve.Item2 != null)
                .Select(sleeve => $"No {sleeve.Item1} sleeve: {sleeve.Item2}."));
            return outfit;
        }

        /// <summary>Makes the clothes from the pieces that fit, or gives null when the model has no legs.</summary>
        private static ClothOutfit MakeFrom(ClothSource source, ClothSkirt skirt, List<List<int>>[] sleeves)
        {
            var tailor = new ClothTailor(source, skirt, sleeves);
            return tailor.AddLegs() ? tailor.Make() : null;
        }

        /// <summary>True for a skirt that hangs so low on the hips that a step pushes the thigh through its pinned rows.</summary>
        private static bool IsHeldBelowHips(ClothSource source, ClothOutfit outfit)
        {
            // The knee goes forward, and forward is +Z.
            Quaternion raise = Quaternion.CreateFromAxisAngle(Vector3.UnitX, -RaisedThigh * (float)Math.PI / 180);
            Vector3[] lowestPinned = outfit.Rest.Skip((PinnedRings - 1) * SkirtColumns).Take(SkirtColumns).ToArray();
            return Sides.Any(side =>
            {
                int leg = Array.IndexOf(source.BoneNames, side + ClothFinder.LegBone);
                Vector3 joint = source.Joints[leg];
                Vector3 Raise(Vector3 point) => joint + Vector3.Transform(point - joint, raise);
                return outfit.Capsules.Take(outfit.LegCapsules).Where(capsule => capsule.Bone == leg).Any(capsule =>
                    lowestPinned.Min(point => ClothGeometry.DistanceFromAxis(point, Raise(capsule.From), Raise(capsule.To))) < capsule.Radius - DeepestThigh);
            });
        }

        private static bool IsUneven(ClothOutfit outfit)
        {
            // The hips hold the first rows, so the edges between these rows never swing.
            int free = PinnedRings * SkirtColumns;
            return Enumerable.Range(free, outfit.SkirtVertices - free).Any(vertex =>
            {
                int beside = vertex % SkirtColumns == SkirtColumns - 1 ? vertex + 1 - SkirtColumns : vertex + 1;
                int above = vertex - SkirtColumns;
                return Vector3.Distance(outfit.Rest[vertex], outfit.Rest[beside]) > LongestSkirtEdge
                    || Vector3.Distance(outfit.Rest[vertex], outfit.Rest[above]) > LongestSkirtEdge;
            });
        }

        private static bool IsTangledAtRest(ClothOutfit outfit)
        {
            float[] positions = outfit.Rest.SelectMany(position => new[] { position.X, position.Y, position.Z, 0 }).ToArray();
            Vector3[] ends = outfit.Capsules.SelectMany(capsule => new[] { capsule.From, capsule.To }).ToArray();
            return new ClothTangle(outfit).Count(positions, ends) != (0, 0);
        }

        /// <summary>Names the first bone that the clothes need and the model does not have, or gives null.</summary>
        private static string FindMissingBone(ClothSource source)
        {
            var needed = new List<string> { ClothFinder.HipBone };
            foreach (string side in Sides)
            {
                needed.AddRange(new[] { ClothFinder.ElbowBone, ClothFinder.WristBone, ClothFinder.LegBone, ClothFinder.KneeBone }.Select(name => side + name));
                needed.AddRange(Fingers.SelectMany(finger => finger.Joints.Skip(finger.IsOuter ? 0 : 1)).Select(name => side + name));
            }

            return needed.FirstOrDefault(name => Array.IndexOf(source.BoneNames, name) < 0);
        }

        private ClothOutfit Make()
        {
            // The parts of one piece all follow the same triangles of the plain cloth.
            var pieces = new List<(string Name, string Side, List<List<int>> Materials, int First, int End)>();
            AddSkirt();
            pieces.Add(("Skirt", null, _skirt.Pieces, 0, _triangles.Count / 3));
            for (int side = 0; side < Sides.Length; side++)
            {
                if (_sleeves[side] != null)
                {
                    int first = _triangles.Count / 3;
                    AddSleeve(Sides[side], _sleeves[side][0]);
                    pieces.Add((side == 0 ? "Left Sleeve" : "Right Sleeve", Sides[side], _sleeves[side], first, _triangles.Count / 3));
                }
            }

            _legCapsules = _capsules.Count;
            foreach (string side in Sides)
            {
                AddArm(side);
            }

            Vector3[] rest = _rest.ToArray();
            Vector3[] centers = Enumerable.Range(0, _triangles.Count / 3)
                .Select(triangle => (rest[_triangles[triangle * 3]] + rest[_triangles[(triangle * 3) + 1]] + rest[_triangles[(triangle * 3) + 2]]) / 3)
                .ToArray();
            Vector3[] normals = ClothGeometry.SmoothNormals(rest, _triangles);

            var parts = new List<ClothPart>();
            var replaced = new bool[_source.Materials.Length];
            foreach ((string name, string side, List<List<int>> materials, int first, int end) in pieces)
            {
                for (int layer = 0; layer < materials.Count; layer++)
                {
                    PartMesh mesh = ClothGeometry.Extract(_source, materials[layer]);
                    if (side == null || ClothGeometry.LongestEdge(mesh) > CoarseSleeveEdge)
                    {
                        ClothGeometry.Refine(mesh, LongestEdge);
                    }

                    parts.Add(DressPart(layer == 0 ? name : $"{name} {layer + 1}", mesh, materials[layer][0], side, rest, centers, normals, first, end));
                    foreach (int triangle in materials[layer])
                    {
                        replaced[triangle] = true;
                    }
                }
            }

            var outfit = new ClothOutfit
            {
                Rest = rest,
                Pinned = _pinned.ToArray(),
                Triangles = _triangles.ToArray(),
                Bones = _bones.ToArray(),
                Weights = _weights.ToArray(),
                SkirtColumns = SkirtColumns,
                SkirtRows = PinnedRings + _freeRows,
                PieceStarts = _pieceStarts.ToArray(),
                Capsules = _capsules.ToArray(),
                LegCapsules = _legCapsules,
                Skin = MakeSkin(rest, normals),
                Parts = parts.ToArray(),
                Replaced = replaced,
                SkirtBones = _skirt.Bones,
                Loose = MarkLoose(),
                HipBone = _hip,
            };
            outfit.ArmOpenDegrees = ClothArmOpening.Find(_source, outfit);
            ClothLayers.Measure(outfit);
            return outfit;
        }

        private bool[] MarkLoose()
        {
            var loose = new bool[_source.Positions.Length];
            foreach (int vertex in CornersOf(_skirt.Loose))
            {
                loose[vertex] = true;
            }

            return loose;
        }

        private void AddSkirt()
        {
            List<int> triangles = _skirt.Pieces[0];
            List<Vector3> corners = PointsOf(triangles);
            var center = new Vector3(0, 0, (corners.Min(point => point.Z) + corners.Max(point => point.Z)) / 2);
            List<SurfaceSample> surface = ClothGeometry.SampleSurface(_source.Positions, CornersOf(triangles), SampleSpacing);
            float[] hem = HemOf(surface, center);
            var samples = new List<RingSample>();
            foreach (SurfaceSample sample in surface)
            {
                Vector3 outward = sample.Position - center;
                double angle = Math.Atan2(outward.Z, outward.X);
                float drop = _skirt.Pin - sample.Position.Y;
                float height = drop > 0 && hem != null ? _skirt.Pin - (drop / DropShare(hem, angle)) : sample.Position.Y;
                samples.Add(new RingSample((float)angle, new Vector2(outward.X, outward.Z).Length(), height, sample.Area));
            }

            // Under a jacket, the two pinned rows lie above the edge of its hem, where nobody sees them.
            var heights = new List<float> { _skirt.Pin + ClothFinder.PinnedHeight, _skirt.Pin + SecondRow };
            float top = _skirt.Pin - FirstFreeRow;
            for (int row = 0; row < _freeRows; row++)
            {
                heights.Add(top + ((_skirt.Bottom - top) * row / (_freeRows - 1)));
            }

            _pieceStarts.Add(_rest.Count);
            int start = _triangles.Count;
            for (int row = 0; row < heights.Count; row++)
            {
                float[] radii = ClothGeometry.FitRing(samples, heights[row], 0.009f, 4, SkirtColumns);
                for (int column = 0; column < SkirtColumns; column++)
                {
                    double angle = ClothGeometry.ColumnAngle(column, SkirtColumns);
                    float radius = radii[column] + SkirtRoom;
                    float height = row < PinnedRings || hem == null ? heights[row] : _skirt.Pin - ((_skirt.Pin - heights[row]) * hem[column]);
                    AddClothVertex(
                        new Vector3((float)Math.Cos(angle) * radius, height, center.Z + ((float)Math.Sin(angle) * radius)),
                        row < PinnedRings,
                        new[] { _hip, 0, 0, 0 },
                        new[] { 1f, 0f, 0f, 0f });
                }
            }

            ClothGeometry.AddTube(_triangles, 0, SkirtColumns, heights.Count);
            ClothGeometry.FaceOutward(_triangles, start, _rest, center, Vector3.UnitY);
        }

        /// <summary>
        /// The length of the skirt below the pin in each column, as a share of the longest column. The front of a skirt is
        /// often shorter than its back.
        ///
        /// Returns:
        /// - Null for a skirt with an even hem.
        /// </summary>
        private float[] HemOf(List<SurfaceSample> surface, Vector3 center)
        {
            float longest = _skirt.Pin - _skirt.Bottom;
            var lengths = new float[HemDirections];
            foreach (SurfaceSample sample in surface)
            {
                double angle = Math.Atan2(sample.Position.Z - center.Z, sample.Position.X) + (2 * Math.PI);
                int direction = (int)(angle / (2 * Math.PI) * HemDirections) % HemDirections;
                lengths[direction] = Math.Max(lengths[direction], _skirt.Pin - sample.Position.Y);
            }

            if (lengths.Max() - lengths.Min() < EvenHem)
            {
                return null;
            }

            // The smooth line goes down until each point of the hem lies above it. The plain cloth then carries the whole skirt.
            List<RingSample> line = lengths.Select((length, direction) => new RingSample((float)((direction + 0.5) * 2 * Math.PI / HemDirections), length, 0, 1)).ToList();
            float[] smooth = ClothGeometry.FitRing(line, 0, 0.5f, 3, HemDirections);
            float[] columns = ClothGeometry.FitRing(line, 0, 0.5f, 3, SkirtColumns);
            float under = lengths.Select((length, direction) => length - ((smooth[direction] + smooth[(direction + 1) % HemDirections]) / 2)).Max();
            return columns.Select(length => Math.Clamp((length + under) / longest, ShortestColumn, 1)).ToArray();
        }

        /// <summary>The value of <see cref="HemOf"/> between two columns.</summary>
        private static float DropShare(float[] hem, double angle)
        {
            double place = ((angle / (2 * Math.PI)) + 1) * hem.Length;
            int column = (int)Math.Floor(place);
            float share = (float)(place - column);
            return (hem[column % hem.Length] * (1 - share)) + (hem[(column + 1) % hem.Length] * share);
        }

        private void AddSleeve(string side, List<int> triangles)
        {
            (Vector3 elbow, Vector3 axis, _) = ForearmOf(side);
            Vector3 across = Vector3.Normalize(Vector3.Cross(Vector3.UnitZ, axis));
            Vector3 around = Vector3.Cross(axis, across);
            int[] vertices = CornersOf(triangles).Distinct().ToArray();
            var samples = new List<RingSample>();
            foreach (SurfaceSample sample in ClothGeometry.SampleSurface(_source.Positions, CornersOf(triangles), SampleSpacing))
            {
                Vector3 outward = sample.Position - elbow;
                float x = Vector3.Dot(outward, across);
                float y = Vector3.Dot(outward, around);
                samples.Add(new RingSample((float)Math.Atan2(y, x), new Vector2(x, y).Length(), Vector3.Dot(outward, axis), sample.Area));
            }

            var places = new List<float> { SleeveStart, SleeveStart + SecondRing };
            float end = vertices.Max(vertex => Vector3.Dot(_source.Positions[vertex] - elbow, axis)) - CuffInset;
            float first = SleeveStart + FirstFreeRing;
            int freeRings = Math.Clamp((int)Math.Round((end - first) / SleeveRingGap) + 1, FewestFreeRings, MostFreeRings);
            for (int ring = 0; ring < freeRings; ring++)
            {
                places.Add(first + ((end - first) * ring / (freeRings - 1)));
            }

            int start = _triangles.Count;
            int firstVertex = _rest.Count;
            _pieceStarts.Add(firstVertex);
            for (int ring = 0; ring < places.Count; ring++)
            {
                float[] radii = ClothGeometry.FitRing(samples, places[ring], 0.016f, 3, SleeveColumns);
                for (int column = 0; column < SleeveColumns; column++)
                {
                    double angle = ClothGeometry.ColumnAngle(column, SleeveColumns);
                    Vector3 position = elbow + (axis * places[ring])
                        + (((across * (float)Math.Cos(angle)) + (around * (float)Math.Sin(angle))) * radii[column]);
                    (int[] bones, float[] weights) = SleeveWeights(side, position, vertices);
                    AddClothVertex(position, ring < PinnedRings, bones, weights);
                }
            }

            ClothGeometry.AddTube(_triangles, firstVertex, SleeveColumns, places.Count);
            ClothGeometry.FaceOutward(_triangles, start, _rest, elbow, axis);
        }

        /// <summary>
        /// The bones that carry a vertex of the plain sleeve: the mean of the six nearest vertices of the real sleeve. The
        /// physics of MMD moves the bones of the sleeve, so the elbow takes their share.
        /// </summary>
        private (int[] Bones, float[] Weights) SleeveWeights(string side, Vector3 position, int[] vertices)
        {
            int elbow = BoneOf(side + ClothFinder.ElbowBone);
            var shares = new Dictionary<int, float> { [elbow] = 1e-6f };
            foreach (int vertex in vertices.OrderBy(vertex => Vector3.DistanceSquared(_source.Positions[vertex], position)).Take(6))
            {
                for (int slot = vertex * 4; slot < (vertex * 4) + 4; slot++)
                {
                    int bone = _source.Swings[_source.Bones[slot]] ? elbow : _source.Bones[slot];
                    shares.TryGetValue(bone, out float share);
                    shares[bone] = share + _source.Weights[slot];
                }
            }

            return LargestFour(shares);
        }

        /// <summary>The bones of a vertex of the real clothes. A new vertex in the middle of an edge takes a mix.</summary>
        private (int[] Bones, float[] Weights) MixBones(PartMesh mesh, int vertex)
        {
            var shares = new Dictionary<int, float>();
            for (int source = vertex * 3; source < (vertex * 3) + 3; source++)
            {
                int first = mesh.Sources[source] * 4;
                for (int slot = first; slot < first + 4; slot++)
                {
                    shares.TryGetValue(_source.Bones[slot], out float share);
                    shares[_source.Bones[slot]] = share + (_source.Weights[slot] * mesh.Shares[source]);
                }
            }

            return LargestFour(shares);
        }

        private static (int[] Bones, float[] Weights) LargestFour(Dictionary<int, float> shares)
        {
            KeyValuePair<int, float>[] largest = shares.OrderByDescending(share => share.Value).Take(4).ToArray();
            float sum = largest.Sum(share => share.Value);
            var bones = new int[4];
            var weights = new float[4];
            for (int slot = 0; slot < largest.Length; slot++)
            {
                bones[slot] = largest[slot].Key;
                weights[slot] = largest[slot].Value / sum;
            }

            return (bones, weights);
        }

        /// <summary>
        /// Puts capsules into the hips and the thighs, from the shape of the body under the skirt. Some models have no body
        /// there, and then the shapes of the MMD physics give the size.
        ///
        /// Returns:
        /// - False when the model has neither of both.
        /// </summary>
        private bool AddLegs()
        {
            float[] lowerBody = WeightOf(name => name == ClothFinder.HipBone || name.Contains(ClothFinder.LegBone) || name.Contains(ClothFinder.KneeBone));
            var clothes = new HashSet<int>(_sleeves.Append(_skirt.Pieces).Where(piece => piece != null).SelectMany(piece => piece).Select(triangles => _source.Materials[triangles[0]]));
            clothes.UnionWith(_skirt.Hems);
            _body = Enumerable.Range(0, _source.Materials.Length)
                .Where(triangle => !clothes.Contains(_source.Materials[triangle]) && _source.CornersOf(triangle).All(vertex => lowerBody[vertex] > 0.5f))
                .ToList();
            List<SurfaceSample> samples = ClothGeometry.SampleSurface(_source.Positions, CornersOf(_body), SampleSpacing);
            List<Vector3> skirt = PointsOf(_skirt.Pieces[0]).Where(point => point.Y < PinHeight).ToList();

            float[] heights = _isLong ? ThighHeights.Concat(ShinHeights).ToArray() : ThighHeights;

            foreach (string side in Sides)
            {
                Vector3 joint = _source.Joints[BoneOf(side + ClothFinder.LegBone)];
                float thigh = Vector3.Distance(joint, _source.Joints[BoneOf(side + ClothFinder.KneeBone)]);
                (Vector3 Center, float Radius)?[] found = heights
                    .Select(height => LegRing(samples, joint.Y + (height * thigh), Math.Sign(joint.X)) ?? ShapeRing(side, joint.Y + (height * thigh), Math.Sign(joint.X)))
                    .ToArray();
                if (found.All(ring => ring == null))
                {
                    return false;
                }

                // A height without a body takes the ring of the nearest height.
                (Vector3 Center, float Radius)[] rings = Enumerable.Range(0, found.Length).Select(index =>
                {
                    int nearest = Enumerable.Range(0, found.Length).Where(other => found[other] != null).OrderBy(other => Math.Abs(other - index)).First();
                    (Vector3 center, float radius) = found[nearest].Value;
                    return (new Vector3(center.X, joint.Y + (heights[index] * thigh), center.Z), radius);
                }).ToArray();
                for (int index = 0; index < rings.Length - 1; index++)
                {
                    (Vector3 from, float fromRadius) = rings[index];
                    (Vector3 to, float toRadius) = rings[index + 1];
                    float radius = (fromRadius + toRadius) / 2;
                    float room = skirt.Min(point => ClothGeometry.DistanceFromAxis(point, from, to));
                    int bone = index < HipCapsules ? _hip : BoneOf(side + (heights[index] > KneeHeight ? ClothFinder.LegBone : ClothFinder.KneeBone));
                    _capsules.Add(new ClothCapsule(bone, from, to, Math.Min(radius, room - LegGap)));
                }
            }

            return true;
        }

        /// <summary>
        /// Puts points on the body under the skirt. It leaves out what lies over the skirt, and the inner side of a cloth.
        /// </summary>
        private ClothSkinPoint[] MakeSkin(Vector3[] rest, Vector3[] normals)
        {
            float low = _skirt.Bottom - SkinBelowSkirt;
            float high = _skirt.Pin + ClothFinder.PinnedHeight;
            PartMesh mesh = ClothGeometry.Extract(_source, _body.Where(triangle => _source.CornersOf(triangle).Any(vertex => _source.Positions[vertex].Y > low && _source.Positions[vertex].Y < high)));
            ClothGeometry.Refine(mesh, SkinSpacing);

            var points = new List<ClothSkinPoint>();
            var taken = new HashSet<(int, int, int)>();
            int skirtVertices = SkirtColumns * (PinnedRings + _freeRows);
            for (int index = 0; index < mesh.Positions.Count; index++)
            {
                Vector3 position = mesh.Positions[index];
                Vector3 normal = NormalOf(mesh, index);
                ClothCapsule leg = _capsules.Take(_legCapsules).OrderBy(capsule => ClothGeometry.DistanceFromAxis(position, capsule.From, capsule.To)).First();
                if (position.Y < low || position.Y > high || Vector3.Dot(normal, ClothGeometry.WayFromAxis(position, leg.From, leg.To)) <= 0)
                {
                    continue;
                }

                if (position.Y > _skirt.Bottom)
                {
                    int nearest = Enumerable.Range(0, skirtVertices).OrderBy(vertex => Vector3.DistanceSquared(rest[vertex], position)).First();
                    if (Vector3.Dot(position - rest[nearest], normals[nearest]) > -SkinInsideSkirt)
                    {
                        continue;
                    }
                }

                if (taken.Add(((int)Math.Floor(position.X / SkinSpacing), (int)Math.Floor(position.Y / SkinSpacing), (int)Math.Floor(position.Z / SkinSpacing))))
                {
                    (int[] bones, float[] weights) = MixBones(mesh, index);
                    points.Add(new ClothSkinPoint
                    {
                        Position = new Vector4(position, 1),
                        Normal = new Vector4(normal, 0),
                        Bone0 = bones[0],
                        Bone1 = bones[1],
                        Bone2 = bones[2],
                        Bone3 = bones[3],
                        Weights = new Vector4(weights[0], weights[1], weights[2], weights[3]),
                    });
                }
            }

            return points.ToArray();
        }

        private Vector3 NormalOf(PartMesh mesh, int vertex)
        {
            Vector3 normal = Vector3.Zero;
            for (int slot = vertex * 3; slot < (vertex * 3) + 3; slot++)
            {
                normal += _source.Normals[mesh.Sources[slot]] * mesh.Shares[slot];
            }

            return Vector3.Normalize(normal);
        }

        /// <summary>
        /// The center and the radius of one leg at one height. Three quarters of the outline lie inside the radius. The
        /// ring is null when the body has no closed outline there.
        /// </summary>
        private static (Vector3 Center, float Radius)? LegRing(List<SurfaceSample> samples, float height, int side)
        {
            List<SurfaceSample> ring = samples
                .Where(sample => Math.Abs(sample.Position.Y - height) < 0.012f && sample.Position.X * side > LegSideGap)
                .ToList();
            if (ring.Count == 0)
            {
                return null;
            }

            var center = new Vector3(
                (ring.Min(sample => sample.Position.X) + ring.Max(sample => sample.Position.X)) / 2,
                height,
                (ring.Min(sample => sample.Position.Z) + ring.Max(sample => sample.Position.Z)) / 2);
            if (ring.Select(sample => (sample.Position.X > center.X, sample.Position.Z > center.Z)).Distinct().Count() < 4)
            {
                return null;
            }

            float left = ring.Sum(sample => sample.Area) * 0.75f;
            foreach ((float distance, float area) in ring
                .Select(sample => (new Vector2(sample.Position.X - center.X, sample.Position.Z - center.Z).Length(), sample.Area))
                .OrderBy(pair => pair.Item1))
            {
                left -= area;
                if (left <= 0)
                {
                    return (center, distance);
                }
            }

            return null;
        }

        /// <summary>The same ring from the shapes of the MMD physics in this leg and in the hips.</summary>
        private (Vector3 Center, float Radius)? ShapeRing(string side, float height, int sign)
        {
            List<Vector3> outline = _source.Bodies
                .Where(body => body.Bone == _hip || _source.BoneNames[body.Bone].StartsWith(side + ClothFinder.LegBone, StringComparison.Ordinal))
                .SelectMany(body => body.OutlineAt(height))
                .Where(point => point.X * sign > LegSideGap)
                .ToList();
            if (outline.Count == 0)
            {
                return null;
            }

            var low = new Vector2(outline.Min(point => point.X), outline.Min(point => point.Z));
            var high = new Vector2(outline.Max(point => point.X), outline.Max(point => point.Z));
            return (new Vector3((low.X + high.X) / 2, height, (low.Y + high.Y) / 2), (high.X - low.X + high.Y - low.Y) / 4);
        }

        /// <summary>
        /// Puts capsules into the forearm and the hand. The solver takes 32 capsules, and the legs have 12. So the palm is
        /// two capsules, and only the outer fingers have one near the knuckle. Under a long skirt, the legs have 18, and the
        /// hand leaves out these two and the ring finger.
        /// </summary>
        private void AddArm(string side)
        {
            (Vector3 elbow, Vector3 axis, Vector3 wrist) = ForearmOf(side);
            int firstOfArm = _capsules.Count;
            _capsules.Add(new ClothCapsule(BoneOf(side + ClothFinder.ElbowBone), elbow + (axis * 0.03f), wrist, ForearmRadius));
            foreach ((string[] joints, bool isOuter) in Fingers)
            {
                int first = BoneOf(side + joints[0]);
                int second = BoneOf(side + joints[1]);
                if (isOuter)
                {
                    _capsules.Add(new ClothCapsule(BoneOf(side + ClothFinder.WristBone), wrist, _source.Joints[first], PalmRadius));
                    if (!_isLong)
                    {
                        _capsules.Add(new ClothCapsule(first, _source.Joints[first], _source.Joints[second], FingerRadius));
                    }
                }

                if (_isLong && joints[0] == RingFinger)
                {
                    continue;
                }

                _capsules.Add(new ClothCapsule(second, _source.Joints[second], FingerTip(second, BoneOf(side + joints[2])), FingerRadius));
            }

            float outside = PalmOutside(side, _capsules.Skip(firstOfArm).ToList());
            float growth = outside > ThickPalm ? Math.Min(outside - PalmSkin, LargestPalmGrowth) : 0;
            for (int index = firstOfArm; index < _capsules.Count; index++)
            {
                ClothCapsule capsule = _capsules[index];
                if (capsule.Bone == BoneOf(side + ClothFinder.WristBone))
                {
                    _capsules[index] = new ClothCapsule(capsule.Bone, capsule.From, capsule.To, capsule.Radius, capsule.Radius + growth);
                }
            }
        }

        /// <summary>How far the palm sticks out of the capsules of its arm.</summary>
        private float PalmOutside(string side, List<ClothCapsule> arm)
        {
            float[] weight = WeightOf(name => name == side + ClothFinder.WristBone);
            var sleeve = new HashSet<int>(_sleeves.Where(pieces => pieces != null).SelectMany(pieces => pieces).SelectMany(CornersOf));
            return Enumerable.Range(0, weight.Length)
                .Where(vertex => weight[vertex] > 0.5f && !sleeve.Contains(vertex))
                .Select(vertex => arm.Min(capsule => ClothGeometry.DistanceFromAxis(_source.Positions[vertex], capsule.From, capsule.To) - capsule.Radius))
                .DefaultIfEmpty(0)
                .Max();
        }

        /// <summary>The center of the end of a finger. The last joint of a finger lies about 1.5 cm before its end.</summary>
        private Vector3 FingerTip(int second, int last)
        {
            Vector3 joint = _source.Joints[last];
            Vector3 axis = Vector3.Normalize(joint - _source.Joints[second]);
            float length = 0;
            for (int slot = 0; slot < _source.Bones.Length; slot++)
            {
                if (_source.Bones[slot] == last && _source.Weights[slot] > 0.5f)
                {
                    length = Math.Max(length, Vector3.Dot(_source.Positions[slot / 4] - joint, axis));
                }
            }

            return joint + (axis * Math.Max(0, length - (FingerRadius / 2)));
        }

        /// <summary>
        /// Ties the real clothes to the plain cloth.
        /// </summary>
        /// <param name="side">The side of a sleeve, or null for the skirt.</param>
        private ClothPart DressPart(string name, PartMesh mesh, int anyTriangle, string side, Vector3[] rest, Vector3[] centers, Vector3[] normals, int firstTriangle, int endTriangle)
        {
            var vertices = new ClothVertex[mesh.Positions.Count];
            (Vector3 elbow, Vector3 axis, _) = side == null ? default : ForearmOf(side);
            for (int index = 0; index < vertices.Length; index++)
            {
                var vertex = new ClothVertex { Position = mesh.Positions[index], Normal = NormalOf(mesh, index) };
                vertex.IsSkirt = side == null ? 1 : 0;
                vertex.ClothShare = side == null
                    ? 1 - ClothGeometry.SmoothStep(_skirt.Pin + SecondRow, _skirt.Pin + ClothFinder.PinnedHeight, vertex.Position.Y)
                    : ClothGeometry.SmoothStep(BlendStart, BlendEnd, Vector3.Dot(vertex.Position - elbow, axis));
                (int[] bones, float[] weights) = MixBones(mesh, index);
                (vertex.Bone0, vertex.Bone1, vertex.Bone2, vertex.Bone3) = (bones[0], bones[1], bones[2], bones[3]);
                vertex.Weights = new Vector4(weights[0], weights[1], weights[2], weights[3]);
                ClothGeometry.Tie(ref vertex, rest, _triangles, centers, normals, firstTriangle, endTriangle);
                vertices[index] = vertex;
            }

            return new ClothPart
            {
                Name = name,
                Material = _source.Materials[anyTriangle],
                Vertices = vertices,
                Triangles = mesh.Triangles.ToArray(),
                Sources = mesh.Sources.ToArray(),
                SourceShares = mesh.Shares.ToArray(),
            };
        }

        /// <summary>The skirt above this height lies under the hem, so it follows the hips.</summary>
        private float PinHeight => _skirt.Pin + 0.004f;

        private void AddClothVertex(Vector3 position, bool pinned, int[] bones, float[] weights)
        {
            _rest.Add(position);
            _pinned.Add(pinned);
            _bones.AddRange(bones);
            _weights.AddRange(weights);
        }

        private int BoneOf(string name)
        {
            return Array.IndexOf(_source.BoneNames, name);
        }

        private (Vector3 Elbow, Vector3 Axis, Vector3 Wrist) ForearmOf(string side)
        {
            Vector3 elbow = _source.Joints[BoneOf(side + ClothFinder.ElbowBone)];
            Vector3 wrist = _source.Joints[BoneOf(side + ClothFinder.WristBone)];
            return (elbow, Vector3.Normalize(wrist - elbow), wrist);
        }

        /// <summary>The weight of each vertex on the bones with a matching name.</summary>
        private float[] WeightOf(Func<string, bool> matches)
        {
            bool[] hit = _source.BoneNames.Select(matches).ToArray();
            var result = new float[_source.Positions.Length];
            for (int slot = 0; slot < _source.Bones.Length; slot++)
            {
                if (hit[_source.Bones[slot]])
                {
                    result[slot / 4] += _source.Weights[slot];
                }
            }

            return result;
        }

        private List<int> CornersOf(List<int> triangles)
        {
            return triangles.SelectMany(_source.CornersOf).ToList();
        }

        private List<Vector3> PointsOf(List<int> triangles)
        {
            return CornersOf(triangles).Distinct().Select(vertex => _source.Positions[vertex]).ToList();
        }
    }
}
