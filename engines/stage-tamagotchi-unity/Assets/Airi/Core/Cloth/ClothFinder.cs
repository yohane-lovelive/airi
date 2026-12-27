using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Finds the skirt and the wide sleeves of a model. The names of the bones differ from author to author, so only the
    /// standard bones of the body have a name here. The clothes come from their shape:
    ///
    /// - The skirt is a cloth below the hips that goes around both legs. A tail or shorts do not.
    /// - A sleeve is a tube around the forearm that is much wider than the arm.
    ///
    /// Before:
    /// - A model with three layers of one skirt, a ribbon on it, and tight sleeves
    ///
    /// After:
    /// - One list of triangles for each layer and for the ribbon, and a reason why it has no sleeves
    /// </summary>
    public sealed class ClothFinder
    {
        public const string HipBone = "下半身";
        public const string ElbowBone = "ひじ";
        public const string WristBone = "手首";
        public const string LegBone = "足";
        public const string KneeBone = "ひざ";

        /// <summary>The sleeve starts this far below the elbow.</summary>
        public const float SleeveStart = 0.044f;

        public static readonly string[] Sides = { "左", "右" };

        /// <summary>The bones above the hips. A model can hang its skirt on one of them.</summary>
        private static readonly string[] BonesOverHips = { "腰", "グルーブ", "センター" };
        private const string ChestBone = "上半身";

        /// <summary>The bones with these names, or with these names after a side, carry no clothes of the legs.</summary>
        private static readonly string[] BonesOverChest = { "首", "頭", "肩", "腕" };
        private const string BreastBone = "胸";

        /// <summary>The outline of a piece is closed when it fills this many of the directions around its axis.</summary>
        private const int Directions = 24;
        private const int ClosedDirections = 21;

        /// <summary>A coat that is open in front fills at least this many directions.</summary>
        private const int OpenDirections = 14;

        /// <summary>
        /// The space between the legs, as a share of the distance from the middle of the body to a leg. A skirt has nearly no
        /// surface in it. Each side of shorts goes around one leg, so about a quarter of their surface is there.
        /// </summary>
        private const float BetweenLegs = 0.8f;
        private const float MostBetweenLegs = 0.17f;

        private const float SampleSpacing = 0.01f;

        /// <summary>The largest gap between two corners of one outline mesh.</summary>
        private const float OutlineGap = 0.004f;

        /// <summary>A second cloth over the skirt is a hem when it ends above this share of the height of the skirt. A longer one swings with the skirt.</summary>
        private const float HemShare = 0.4f;

        /// <summary>The skirts of a coat start at most this far over the joint of the chest. A cape hangs from the shoulders, so it is no coat.</summary>
        private const float HighestCoat = 0.08f;

        /// <summary>A coat goes at least this far below the pin.</summary>
        private const float ShortestCoat = 0.02f;

        /// <summary>The mean distance between the skirt and a coat is at most this. A cape or wings stand farther out.</summary>
        private const float WidestCoat = 0.06f;

        /// <summary>A coat fills at least this many directions around the body. A bag and a belt fill fewer.</summary>
        private const int FewestCoatDirections = 8;

        /// <summary>Without a hem, the skirt swings from this height over the hip joint. The part above it is tight on the hips.</summary>
        private const float PinOverHip = 0.03f;

        /// <summary>The bones hold the skirt in this height over the pin.</summary>
        public const float PinnedHeight = 0.0184f;

        private const float ShortestSkirt = 0.08f;

        /// <summary>The longest skirt below the hip joint, in lengths of the thigh. The capsules of the legs end there.</summary>
        private const float LongestSkirt = 1.8f;

        /// <summary>A narrower sleeve has no room for the arm and for the cloth. The arm has a radius of about 2 cm.</summary>
        private const float NarrowestSleeve = 0.04f;
        private const float ShortestSleeve = 0.12f;

        /// <summary>Another material in the sleeve belongs to it when it has this share of its radius. The arm has less.</summary>
        private const float LiningShare = 0.6f;

        private readonly ClothSource _source;
        private readonly int _hip;
        private readonly int _materials;

        public ClothFinder(ClothSource source)
        {
            _source = source;
            _hip = BoneOf(HipBone);
            _materials = source.Materials.Max() + 1;
        }

        /// <summary>
        /// Finds the skirt. Most skirts hang on the hips, so the first search looks only there. Each later search takes more
        /// clothes for a skirt, and it runs only when the earlier ones find none.
        ///
        /// Returns:
        /// - The skirt, or null when the model has none that fits. <paramref name="reason"/> then tells the cause.
        /// </summary>
        /// <param name="hasJacket">True to look for a jacket whose hem holds the skirt, or false to take such clothes as layers of the skirt.</param>
        /// <param name="reason">The cause of a missing skirt, or null.</param>
        public ClothSkirt FindSkirt(bool hasJacket, out string reason)
        {
            bool[] onHips = SwingingBones(place => place == BodyPlace.Hips);
            bool[] onBody = SwingingBones(place => place != BodyPlace.Other);
            reason = null;
            foreach ((bool[] bones, int directions) in new[] { (onHips, ClosedDirections), (onBody, ClosedDirections), (null, ClosedDirections), (onBody, OpenDirections) })
            {
                ClothSkirt skirt = FindSkirt(bones, directions, hasJacket, out string missing);
                if (skirt != null && bones == null && HasLongerCloth(skirt, onBody))
                {
                    // The skirt without bones is then the lining of a long dress.
                    missing = "a longer cloth hangs over the skirt";
                    skirt = null;
                }

                if (skirt != null)
                {
                    AddCoat(skirt, onBody, bones == null);
                    reason = null;
                    return skirt;
                }

                reason ??= missing;
            }

            reason ??= "no cloth goes around both legs";
            return null;
        }

        /// <summary>
        /// Finds the skirt on one group of bones.
        /// </summary>
        /// <param name="hanging">The bones that can move the skirt, or null for a skirt that has no bones of its own.</param>
        /// <param name="directions">The number of directions around each leg that the skirt fills.</param>
        /// <param name="hasJacket">See the public method.</param>
        /// <param name="reason">Null when no cloth is a skirt, or the reason why the skirt does not fit.</param>
        private ClothSkirt FindSkirt(bool[] hanging, int directions, bool hasJacket, out string reason)
        {
            reason = null;
            float hipHeight = Joint(Sides[0] + LegBone).Y;
            float thigh = Vector3.Distance(Joint(Sides[0] + LegBone), Joint(Sides[0] + KneeBone));
            float highest = hipHeight + PinOverHip;
            float[] weight = hanging == null ? null : WeightOf(hanging);
            List<int>[] pieces = hanging == null ? StiffPieces(highest + PinnedHeight) : TrianglesByMaterial(vertex => weight[vertex] > 0, all: false);
            int[] closed = Enumerable.Range(0, _materials)
                .Where(material => pieces[material].Count > 0 && IsSkirt(pieces[material], highest, directions))
                .OrderBy(material => HeightsOf(pieces[material]).Low)
                .ToArray();
            if (closed.Length == 0 || HeightsOf(pieces[closed[0]]).Low > hipHeight)
            {
                // A jacket that ends over the hips can also have a bone at its hem.
                return null;
            }

            // A trim or a petticoat can end lower than the skirt itself, but it does not reach the hips.
            int main = closed.OrderByDescending(material => HeightsOf(pieces[material]).High > hipHeight).First();

            // The bones of a tail or of a cape also hang on the hips. Only the chains of the skirt count from here on.
            var bones = new bool[_source.BoneNames.Length];
            if (hanging != null)
            {
                bones = ChainsOf(pieces[main].Where(triangle => _source.CornersOf(triangle).Any(vertex => _source.Positions[vertex].Y < highest)).ToList(), hanging);
                weight = WeightOf(bones);
                pieces = TrianglesByMaterial(vertex => weight[vertex] > 0, all: false);
            }

            (float bottom, float top) = HeightsOf(pieces[main]);
            float hemLimit = bottom + ((top - bottom) * HemShare);
            int[] hems = closed.Where(material => material != main && pieces[material].Count > 0 && HeightsOf(pieces[material]).Low > hemLimit).ToArray();
            if (!hasJacket || (hems.Length > 0 && hems.Min(material => HeightsOf(pieces[material]).Low) - bottom < ShortestSkirt))
            {
                // The upper layers of a short skirt also end over it.
                hems = Array.Empty<int>();
            }

            float pin = hems.Length > 0
                ? hems.Min(material => HeightsOf(pieces[material]).Low)
                : Math.Min(highest, top - PinnedHeight);
            if (pin - bottom < ShortestSkirt)
            {
                reason = $"the skirt has only {(pin - bottom) * 100:0} cm that can swing";
                return null;
            }

            if (hipHeight - bottom > thigh * LongestSkirt)
            {
                reason = "the skirt goes down to the feet";
                return null;
            }

            var skirt = new ClothSkirt { Bones = bones, Bottom = bottom, Pin = pin, Hems = hems };
            skirt.Pieces.Add(pieces[main]);
            for (int material = 0; material < _materials; material++)
            {
                if (material != main && !hems.Contains(material) && pieces[material].Count > 0
                    && ((weight != null && SwingsWithSkirt(pieces[material], weight, pin)) || IsSkirt(pieces[material], highest, OpenDirections)))
                {
                    List<List<int>> parts = ConnectedParts(pieces[material]);
                    List<int> layer = parts.Where(part => !IsTooLong(part, skirt)).SelectMany(part => part).OrderBy(triangle => triangle).ToList();
                    if (layer.Count > 0)
                    {
                        skirt.Pieces.Add(layer);
                    }

                    skirt.Loose.AddRange(parts.Where(part => IsTooLong(part, skirt)).SelectMany(part => part));
                }
            }

            return skirt;
        }

        /// <summary>
        /// True for a part that hangs farther below the hem than the skirt is long. The plain cloth ends at the hem, and all
        /// that hangs below it turns with the hem like a stiff board. A long ribbon then goes around the legs.
        /// </summary>
        private bool IsTooLong(List<int> triangles, ClothSkirt skirt)
        {
            return skirt.Bottom - HeightsOf(triangles).Low > skirt.Pin - skirt.Bottom;
        }

        private bool HasLongerCloth(ClothSkirt skirt, bool[] onBody)
        {
            float[] weight = WeightOf(onBody);
            return TrianglesByMaterial(vertex => weight[vertex] > 0, all: false)
                .Any(piece => piece.Count > 0 && IsTooLong(piece, skirt) && IsSkirt(piece, Joint(Sides[0] + LegBone).Y + PinOverHip, OpenDirections));
        }

        /// <summary>
        /// Adds the skirts of a coat over the skirt. They move with the plain skirt as one more layer, so they never cut the
        /// real one.
        /// </summary>
        private void AddCoat(ClothSkirt skirt, bool[] onBody, bool isStiff)
        {
            float[] weight = WeightOf(onBody);
            List<int>[] pieces = TrianglesByMaterial(vertex => weight[vertex] > 0, all: false);
            List<int>[] stiff = isStiff ? StiffPieces(skirt.Pin + PinnedHeight) : null;
            var taken = new HashSet<int>(skirt.Pieces.SelectMany(piece => piece).Concat(skirt.Loose));
            float highest = Joint(ChestBone).Y + HighestCoat;
            var middle = new Vector3(0, 0, (PointsOf(skirt.Pieces[0]).Min(point => point.Z) + PointsOf(skirt.Pieces[0]).Max(point => point.Z)) / 2);
            Vector3[] surface = PointsOf(skirt.Pieces[0]).Where(point => point.Y < skirt.Pin).Distinct().ToArray();
            for (int material = 0; material < _materials; material++)
            {
                if (skirt.Hems.Contains(material))
                {
                    continue;
                }

                IEnumerable<int> candidates = isStiff ? pieces[material].Union(stiff[material]) : pieces[material];
                List<List<int>> parts = ConnectedParts(candidates.Where(triangle => !taken.Contains(triangle)).ToList());
                List<int> coat = parts.Where(IsCoat).SelectMany(part => part).OrderBy(triangle => triangle).ToList();
                if (CountDirections(SamplesBelowPin(coat).Select(sample => Math.Atan2(sample.Position.Z - middle.Z, sample.Position.X))) < FewestCoatDirections)
                {
                    continue;
                }

                bool[] chains = ChainsOf(coat, onBody);
                skirt.Bones = skirt.Bones.Zip(chains, (first, second) => first || second).ToArray();
                skirt.Pieces.Add(coat);
                skirt.Loose.AddRange(parts.Where(part => !IsCoat(part)).SelectMany(part => part));
            }

            List<SurfaceSample> SamplesBelowPin(List<int> triangles)
            {
                return ClothGeometry.SampleSurface(_source.Positions, CornersOf(triangles), SampleSpacing).Where(sample => sample.Position.Y < skirt.Pin).ToList();
            }

            bool IsCoat(List<int> part)
            {
                (float low, float high) = HeightsOf(part);
                if (low > skirt.Pin - ShortestCoat || high > highest || IsTooLong(part, skirt))
                {
                    return false;
                }

                List<SurfaceSample> samples = SamplesBelowPin(part);
                if (samples.Count == 0)
                {
                    return false;
                }

                // Clothes under the skirt belong to the body.
                (Vector3 Way, float Distance)[] ways = samples.Select(sample =>
                {
                    Vector3 nearest = surface.OrderBy(point => Vector3.DistanceSquared(point, sample.Position)).First();
                    return (sample.Position - nearest, Vector3.Dot(sample.Position - nearest, FromAxis(nearest)));
                }).ToArray();
                return ways.Average(way => way.Distance) > 0 && ways.Average(way => way.Way.Length()) < WidestCoat;
            }

            Vector3 FromAxis(Vector3 point)
            {
                return Vector3.Normalize(new Vector3(point.X, 0, point.Z - middle.Z));
            }
        }

        /// <summary>
        /// Finds the sleeve of one side.
        ///
        /// Returns:
        /// - The triangles of the sleeve in one list for each material, with the sleeve itself first. The list is null when
        ///   the sleeve does not fit, and <paramref name="reason"/> tells the cause.
        /// </summary>
        public List<List<int>> FindSleeve(string side, out string reason)
        {
            float[] weight = WeightOf(BonesBelow(BoneOf(side + ElbowBone)));
            Vector3 elbow = Joint(side + ElbowBone);
            Vector3 toWrist = Joint(side + WristBone) - elbow;
            float forearm = toWrist.Length();
            Vector3 axis = toWrist / forearm;
            List<int>[] pieces = TrianglesByMaterial(
                vertex => weight[vertex] > 0.5f && Vector3.Dot(_source.Positions[vertex] - elbow, axis) > SleeveStart,
                all: true);

            float[] radii = pieces.Select(piece => TubeRadius(piece, elbow, axis, forearm / 2, forearm)).ToArray();
            if (radii.Max() < NarrowestSleeve)
            {
                reason = $"the clothes on the forearm have a radius of {radii.Max() * 100:0.0} cm";
                return null;
            }

            // A trim can be wider than its sleeve, so the largest piece is the sleeve.
            int main = Enumerable.Range(0, _materials)
                .Where(material => radii[material] >= NarrowestSleeve)
                .OrderByDescending(material => ClothGeometry.SampleSurface(_source.Positions, CornersOf(pieces[material]), SampleSpacing).Sum(sample => sample.Area))
                .First();

            float length = CornersOf(pieces[main]).Max(vertex => Vector3.Dot(_source.Positions[vertex] - elbow, axis)) - SleeveStart;
            if (length < ShortestSleeve)
            {
                reason = $"the sleeve has only {length * 100:0} cm below the elbow";
                return null;
            }

            reason = null;
            var sleeve = new List<List<int>> { pieces[main] };
            sleeve.AddRange(pieces.Where((piece, material) => material != main && piece.Count > 0
                && MeanRadius(piece, elbow, axis, SleeveStart, float.MaxValue) > radii[main] * LiningShare));
            return sleeve;
        }

        private int BoneOf(string name)
        {
            return Array.IndexOf(_source.BoneNames, name);
        }

        private Vector3 Joint(string name)
        {
            return _source.Joints[BoneOf(name)];
        }

        /// <summary>
        /// The bones that the MMD physics moves on the matching places of the body. A bone at the end of a chain counts with
        /// its chain.
        /// </summary>
        private bool[] SwingingBones(Func<BodyPlace, bool> matches)
        {
            return Enumerable.Range(0, _source.BoneNames.Length)
                .Select(bone => PlaceOf(bone, out bool swings) is BodyPlace place && swings && matches(place))
                .ToArray();
        }

        /// <summary>The part of the body that a bone hangs on. <paramref name="swings"/> tells if the MMD physics moves it there.</summary>
        private BodyPlace PlaceOf(int bone, out bool swings)
        {
            swings = false;
            foreach (int ancestor in WayUp(bone))
            {
                swings |= _source.Swings[ancestor];
                string name = _source.BoneNames[ancestor];
                if (ancestor == _hip || BonesOverHips.Contains(name))
                {
                    return BodyPlace.Hips;
                }

                if (name == ChestBone)
                {
                    return BodyPlace.Chest;
                }

                if (Sides.Any(side => name.StartsWith(side + LegBone, StringComparison.Ordinal)))
                {
                    return BodyPlace.Legs;
                }

                if (name.Contains(BreastBone) || BonesOverChest.Any(over => name == over || Sides.Any(side => name == side + over)))
                {
                    return BodyPlace.Other;
                }
            }

            return BodyPlace.Other;
        }

        /// <summary>The whole chain of each bone that moves one of these triangles.</summary>
        private bool[] ChainsOf(List<int> triangles, bool[] hanging)
        {
            var roots = new HashSet<int>();
            foreach (int vertex in CornersOf(triangles).Distinct())
            {
                for (int slot = vertex * 4; slot < (vertex * 4) + 4; slot++)
                {
                    if (_source.Weights[slot] > 0 && hanging[_source.Bones[slot]])
                    {
                        roots.Add(RootOf(_source.Bones[slot]));
                    }
                }
            }

            return Enumerable.Range(0, hanging.Length).Select(bone => hanging[bone] && roots.Contains(RootOf(bone))).ToArray();

            int RootOf(int bone)
            {
                return WayUp(bone).TakeWhile(ancestor => hanging[ancestor]).Last();
            }
        }

        private bool[] BonesBelow(int root)
        {
            return Enumerable.Range(0, _source.BoneNames.Length).Select(bone => WayUp(bone).Contains(root)).ToArray();
        }

        /// <summary>A bone and its ancestors. A broken file can have a circle, so the way has an end.</summary>
        private IEnumerable<int> WayUp(int bone)
        {
            for (int step = 0; bone >= 0 && step < _source.Parents.Length; step++)
            {
                yield return bone;
                bone = _source.Parents[bone];
            }
        }

        /// <summary>True for a cloth that goes around both legs.</summary>
        private bool IsSkirt(List<int> triangles, float highest, int directions)
        {
            (float bottom, float top) = HeightsOf(triangles);
            top = Math.Min(top, highest);
            if (top - bottom < ShortestSkirt / 2)
            {
                // A short piece is a hem at most. One look at its middle is enough.
                (bottom, top) = HeightsOf(triangles);
            }

            List<SurfaceSample> samples = ClothGeometry.SampleSurface(_source.Positions, CornersOf(triangles), SampleSpacing);
            float band = Math.Max((top - bottom) / 8, SampleSpacing);
            List<SurfaceSample> RingAt(float share)
            {
                return samples.Where(sample => Math.Abs(sample.Position.Y - bottom - ((top - bottom) * share)) < band).ToList();
            }

            // The legs of shorts part in the lower half.
            if (new[] { 0.2f, 0.35f, 0.5f, 0.65f, 0.8f }.Select(RingAt).Any(ring => AreaBetweenLegs(ring) > ring.Sum(sample => sample.Area) * MostBetweenLegs))
            {
                return false;
            }

            // The front of a skirt is often shorter than its back, so this look starts at the middle of the height.
            Vector3[] legs = Sides.Select(side => Joint(side + LegBone)).ToArray();
            var middle = new Vector3(0, 0, (PointsOf(triangles).Min(point => point.Z) + PointsOf(triangles).Max(point => point.Z)) / 2);
            return new[] { 0.5f, 0.65f, 0.8f }.Select(RingAt).All(ring => legs.Append(middle).All(axis =>
                CountDirections(ring.Select(sample => Math.Atan2(sample.Position.Z - axis.Z, sample.Position.X - axis.X))) >= directions));
        }

        private float AreaBetweenLegs(IEnumerable<SurfaceSample> samples)
        {
            Vector3 leg = Joint(Sides[0] + LegBone);
            float inside = Math.Abs(leg.X) * BetweenLegs;
            return samples.Where(sample => new Vector2(sample.Position.X, sample.Position.Z - leg.Z).Length() < inside).Sum(sample => sample.Area);
        }

        /// <summary>
        /// The clothes below a height that only the bones of the body move, in one list for each material. A part that does
        /// not cross the middle of the body does not count: a sock can have the same material as the skirt.
        /// </summary>
        private List<int>[] StiffPieces(float highest)
        {
            bool[] stiff = Enumerable.Range(0, _source.BoneNames.Length).Select(bone => PlaceOf(bone, out bool swings) != BodyPlace.Other && !swings).ToArray();
            float[] weight = WeightOf(stiff);
            List<int>[] pieces = TrianglesByMaterial(vertex => weight[vertex] > 0.5f && _source.Positions[vertex].Y < highest, all: false);
            float middle = Math.Abs(Joint(Sides[0] + LegBone).X) / 2;
            return pieces.Select(piece =>
            {
                List<List<int>> parts = ConnectedParts(piece).Where(CrossesMiddle).ToList();
                if (parts.Count == 0)
                {
                    // Each face of an outline mesh is apart from the next one.
                    parts = ConnectedParts(piece, OutlineGap).Where(CrossesMiddle).ToList();
                }

                return parts.SelectMany(part => part).OrderBy(triangle => triangle).ToList();
            }).ToArray();

            bool CrossesMiddle(List<int> part)
            {
                return PointsOf(part).Min(point => point.X) < -middle && PointsOf(part).Max(point => point.X) > middle;
            }
        }

        /// <summary>
        /// Splits triangles into parts that hang together. Two vertices at one place count as one, because a seam of the
        /// texture has both.
        /// </summary>
        /// <param name="gap">Parts with a smaller gap between them count as one. An outline mesh has such gaps at its corners.</param>
        private List<List<int>> ConnectedParts(List<int> triangles, float gap = 0)
        {
            var parents = new Dictionary<Vector3, Vector3>();
            Vector3 PlaceOf(int vertex)
            {
                Vector3 position = _source.Positions[vertex];
                return gap > 0 ? new Vector3((float)Math.Floor(position.X / gap), (float)Math.Floor(position.Y / gap), (float)Math.Floor(position.Z / gap)) : position;
            }

            Vector3 RootOf(Vector3 place)
            {
                while (parents[place] != place)
                {
                    parents[place] = parents[parents[place]];
                    place = parents[place];
                }

                return place;
            }

            foreach (int triangle in triangles)
            {
                Vector3[] corners = _source.CornersOf(triangle).Select(PlaceOf).ToArray();
                foreach (Vector3 corner in corners)
                {
                    parents.TryAdd(corner, corner);
                    parents[RootOf(corner)] = RootOf(corners[0]);
                }
            }

            if (gap > 0)
            {
                foreach (Vector3 place in parents.Keys.ToArray())
                {
                    for (int cell = 0; cell < 27; cell++)
                    {
                        Vector3 beside = place + new Vector3((cell % 3) - 1, (cell / 3 % 3) - 1, (cell / 9) - 1);
                        if (parents.ContainsKey(beside))
                        {
                            parents[RootOf(beside)] = RootOf(place);
                        }
                    }
                }
            }

            return triangles.GroupBy(triangle => RootOf(PlaceOf(_source.Triangles[triangle * 3]))).Select(part => part.ToList()).ToList();
        }

        /// <summary>True for a layer or for a ribbon that hangs on the bones of the skirt.</summary>
        private bool SwingsWithSkirt(List<int> triangles, float[] weight, float pin)
        {
            return HeightsOf(triangles).Low < pin && CornersOf(triangles).Average(vertex => weight[vertex]) > 0.5f;
        }

        /// <summary>The mean radius of a tube between two places of its axis, or 0 when the piece does not go around the axis there.</summary>
        private float TubeRadius(List<int> triangles, Vector3 origin, Vector3 axis, float from, float to)
        {
            if (triangles.Count == 0)
            {
                return 0;
            }

            Vector3 across = Vector3.Normalize(Vector3.Cross(Vector3.UnitZ, axis));
            Vector3 around = Vector3.Cross(axis, across);
            IEnumerable<double> angles = ClothGeometry.SampleSurface(_source.Positions, CornersOf(triangles), SampleSpacing)
                .Select(sample => sample.Position - origin)
                .Where(way => Vector3.Dot(way, axis) > from && Vector3.Dot(way, axis) < to)
                .Select(way => Math.Atan2(Vector3.Dot(way, around), Vector3.Dot(way, across)));
            return CountDirections(angles) < ClosedDirections ? 0 : MeanRadius(triangles, origin, axis, from, to);
        }

        private float MeanRadius(List<int> triangles, Vector3 origin, Vector3 axis, float from, float to)
        {
            float sum = 0;
            float area = 0;
            foreach (SurfaceSample sample in ClothGeometry.SampleSurface(_source.Positions, CornersOf(triangles), SampleSpacing))
            {
                Vector3 way = sample.Position - origin;
                float along = Vector3.Dot(way, axis);
                if (along > from && along < to)
                {
                    sum += (way - (axis * along)).Length() * sample.Area;
                    area += sample.Area;
                }
            }

            return area > 0 ? sum / area : 0;
        }

        private static int CountDirections(IEnumerable<double> angles)
        {
            return angles.Select(angle => (int)Math.Floor((angle + Math.PI) / (2 * Math.PI) * Directions) % Directions).Distinct().Count();
        }

        /// <summary>The weight of each vertex on the marked bones.</summary>
        private float[] WeightOf(bool[] marked)
        {
            var result = new float[_source.Positions.Length];
            for (int slot = 0; slot < _source.Bones.Length; slot++)
            {
                if (marked[_source.Bones[slot]])
                {
                    result[slot / 4] += _source.Weights[slot];
                }
            }

            return result;
        }

        /// <summary>The triangles with a matching vertex, or with three of them for <paramref name="all"/>, in one list for each material.</summary>
        private List<int>[] TrianglesByMaterial(Func<int, bool> matches, bool all)
        {
            var result = new List<int>[_materials];
            for (int material = 0; material < result.Length; material++)
            {
                result[material] = new List<int>();
            }

            for (int triangle = 0; triangle < _source.Materials.Length; triangle++)
            {
                int[] corners = _source.CornersOf(triangle);
                if (all ? corners.All(matches) : corners.Any(matches))
                {
                    result[_source.Materials[triangle]].Add(triangle);
                }
            }

            return result;
        }

        private List<int> CornersOf(List<int> triangles)
        {
            return triangles.SelectMany(_source.CornersOf).ToList();
        }

        private IEnumerable<Vector3> PointsOf(List<int> triangles)
        {
            return triangles.SelectMany(_source.CornersOf).Select(vertex => _source.Positions[vertex]);
        }

        private (float Low, float High) HeightsOf(List<int> triangles)
        {
            return (PointsOf(triangles).Min(point => point.Y), PointsOf(triangles).Max(point => point.Y));
        }
    }

    /// <summary>A part of the body that can carry clothes.</summary>
    internal enum BodyPlace
    {
        /// <summary>The head, the arms, and the breast.</summary>
        Other,
        Hips,
        Chest,
        Legs,
    }

    /// <summary>The skirt of a model, as <see cref="ClothFinder"/> finds it.</summary>
    public sealed class ClothSkirt
    {
        /// <summary>The triangles of the skirt in one list for each material. The first list is the layer that the plain cloth takes its shape from.</summary>
        public List<List<int>> Pieces { get; } = new List<List<int>>();

        /// <summary>The triangles that hang on the bones of the skirt but do not fit on the plain cloth. The MMD physics still moves them.</summary>
        public List<int> Loose { get; } = new List<int>();

        /// <summary>The materials of a jacket that ends over the skirt. The bones of the skirt also move its hem.</summary>
        public int[] Hems;

        /// <summary>True for each bone of the old skirt physics.</summary>
        public bool[] Bones;

        /// <summary>The skirt swings below this height, and the hips hold it above.</summary>
        public float Pin;

        public float Bottom;
    }
}
