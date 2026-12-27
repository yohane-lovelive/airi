using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;
using Airi.Stage.Core;

/// <summary>Tests of the clothes for the cloth solver. The model is a simple doll, because no real model is in Git.</summary>
public static partial class Program
{
    private static void TestCloth()
    {
        ClothOutfit outfit = ClothTailor.TryMake(ClothDoll.Make(), out string report);
        Check(report.Length == 0 && outfit != null, $"the doll gets clothes: {report}");
        TestPlainCloth(outfit);
        TestClothCapsules(outfit);
        TestClothParts(outfit);
        TestClothWithoutBones();
        TestClothOfOtherModels(outfit);
        TestSkirtSearch(outfit);
        TestLongSkirt(outfit);
        TestCoats(outfit);
        TestClothBodies();
        TestClothSkin(outfit);
        TestClothLayers(outfit);
        TestClothWatch(outfit);
        TestClothTangle(outfit);
        TestClothArms();
        TestClothFrame();
        TestClothPacing();
        TestClothPaceWatch();
        TestArmOpening();
        TestArmOpeningOfSkirts();
    }

    private static void TestPlainCloth(ClothOutfit outfit)
    {
        // 12 rows of 64 for the skirt, and 16 rings of 40 for each sleeve.
        Check(outfit.Rest.Length == 2048, $"the plain cloth has {outfit.Rest.Length} vertices");
        Check(outfit.SkirtVertices == 768, "the skirt comes first");
        Check(outfit.Pinned.Count(pinned => pinned) == (2 * 64) + (2 * 2 * 40), "the bones hold two rows of each part");
        Check(outfit.Rest.All(IsFinite), "each vertex of the plain cloth has a place");

        Vector3[] skirt = outfit.Rest.Take(outfit.SkirtVertices).ToArray();
        CheckNear(skirt.Min(point => point.Y), ClothDoll.SkirtBottom, 0.002, "the plain skirt ends at the bottom of the real skirt");
        Check(outfit.Pinned.Take(outfit.SkirtVertices).Zip(skirt, (pinned, point) => !pinned || point.Y > ClothDoll.HemBottom).All(under => under), "the hem of the jacket hides the held rows");

        for (int vertex = 0; vertex < outfit.Rest.Length; vertex++)
        {
            float sum = outfit.Weights.Skip(vertex * 4).Take(4).Sum();
            if (Math.Abs(sum - 1) > 1e-4)
            {
                Check(false, $"the weights of the cloth vertex {vertex} have the sum {sum}");
                return;
            }
        }

        // The solver and the dress shader take the front of a triangle as the outside of the clothes.
        for (int triangle = 0; triangle < outfit.Triangles.Length; triangle += 3)
        {
            Vector3 a = outfit.Rest[outfit.Triangles[triangle]];
            Vector3 b = outfit.Rest[outfit.Triangles[triangle + 1]];
            Vector3 c = outfit.Rest[outfit.Triangles[triangle + 2]];
            Vector3 center = (a + b + c) / 3;
            Vector3 outward = center - ClothDoll.NearestAxisPoint(center, outfit.Triangles[triangle] < outfit.SkirtVertices);
            if (Vector3.Dot(Vector3.Cross(b - a, c - a), outward) <= 0)
            {
                Check(false, $"the triangle {triangle / 3} of the plain cloth faces inward");
                return;
            }
        }
    }

    private static void TestClothCapsules(ClothOutfit outfit)
    {
        Check(outfit.Capsules.Length == 32, $"the solver takes 32 capsules at most, and the doll has {outfit.Capsules.Length}");
        Check(outfit.LegCapsules == 12, "the legs come first");
        Check(outfit.Capsules.All(capsule => capsule.Radius > 0.005f && capsule.Radius < 0.12f), "each capsule has the size of a body part");

        // A capsule that touches the cloth at rest pushes it away at once.
        float room = float.MaxValue;
        foreach (ClothCapsule capsule in outfit.Capsules.Take(outfit.LegCapsules))
        {
            for (int vertex = 0; vertex < outfit.SkirtVertices; vertex++)
            {
                if (!outfit.Pinned[vertex])
                {
                    room = Math.Min(room, DistanceToSegment(outfit.Rest[vertex], capsule.From, capsule.To) - capsule.Radius);
                }
            }
        }

        Check(room > 0, $"the legs of the rest pose are inside the skirt: {room}");
    }

    private static void TestClothParts(ClothOutfit outfit)
    {
        Check(outfit.Parts.Select(part => part.Name).SequenceEqual(new[] { "Skirt", "Left Sleeve", "Right Sleeve" }), "the parts of the clothes");
        Check(outfit.Parts[0].Material == ClothDoll.SkirtMaterial, "the skirt takes the material that hangs lowest");
        Check(outfit.Parts[1].Material == ClothDoll.JacketMaterial, "the sleeve takes the material of the jacket");

        foreach (ClothPart part in outfit.Parts)
        {
            bool isSkirt = part.Name == "Skirt";
            Check(part.Vertices.All(vertex => vertex.IsSkirt == (isSkirt ? 1 : 0)), $"{part.Name}: each vertex knows its part");
            Check(part.Triangles.All(vertex => vertex >= 0 && vertex < part.Vertices.Length), $"{part.Name}: the triangles have their vertices");
            Check(part.Sources.Length == part.Vertices.Length * 3 && part.SourceShares.Length == part.Sources.Length, $"{part.Name}: each vertex has its sources");
            Check(part.Vertices.All(vertex => Math.Abs(vertex.Shares.X + vertex.Shares.Y + vertex.Shares.Z - 1) < 1e-3f), $"{part.Name}: each vertex has one place on the cloth");
            Check(part.Vertices.All(vertex => (vertex.Corner0 < outfit.SkirtVertices) == isSkirt), $"{part.Name}: the clothes follow their own cloth");
        }

        Check(outfit.Parts[0].Vertices.All(vertex => vertex.ClothShare == 1 || vertex.Position.Y > ClothDoll.HemBottom), "the skirt under the hem follows the cloth");
        Check(outfit.Parts[0].Vertices.All(vertex => vertex.ClothShare == 0 || vertex.Position.Y < ClothDoll.HemBottom + 0.02f), "the skirt on the hips follows the bones");
        Check(outfit.Parts[1].Vertices.Min(vertex => vertex.ClothShare) < 0.01f, "the sleeve starts at the bones without a step");
        Check(outfit.Parts[1].Vertices.Max(vertex => vertex.ClothShare) == 1, "the cuff follows the cloth");

        // The part replaces the triangles of the model, so both together have the area of the old model.
        int skirtTriangles = Enumerable.Range(0, outfit.Replaced.Length).Count(triangle => outfit.Replaced[triangle] && ClothDoll.MaterialOf(triangle) == ClothDoll.SkirtMaterial);
        Check(skirtTriangles == ClothDoll.TrianglesOf(ClothDoll.SkirtMaterial), "the part replaces the whole skirt");
        Check(Enumerable.Range(0, outfit.Replaced.Length).All(triangle => !outfit.Replaced[triangle] || ClothDoll.MaterialOf(triangle) != ClothDoll.BodyMaterial), "the body stays in the model");
    }

    private static void TestClothWithoutBones()
    {
        ClothSource source = ClothDoll.Make();
        source.BoneNames = source.BoneNames.Select(name => name == "右手首" ? "右手" : name).ToArray();
        Check(ClothTailor.TryMake(source, out string report) == null && report.Contains("右手首"), $"the tailor names the missing bone: {report}");

        source = ClothDoll.Make(new DollClothes { Skirt = false, SleeveRadius = 0.03f });
        Check(ClothTailor.TryMake(source, out report) == null && report.Length > 0, $"a model without wide clothes gets no cloth: {report}");
    }

    private static void TestClothOfOtherModels(ClothOutfit first)
    {
        ClothOutfit Make(DollClothes clothes, out string report)
        {
            ClothOutfit outfit = ClothTailor.TryMake(ClothDoll.Make(clothes), out report);
            Check(outfit != null, $"the clothes fit: {report}");
            Check(outfit.Rest.All(IsFinite) && outfit.Capsules.All(capsule => IsFinite(capsule.From) && IsFinite(capsule.To)), "each place of the clothes is a number");
            Check(outfit.Capsules.Length <= 32, "the solver takes 32 capsules at most");
            return outfit;
        }

        ClothOutfit renamed = Make(new DollClothes { SkirtBone = "skirt", SleeveBone = "cuff" }, out _);
        Check(renamed.Rest.SequenceEqual(first.Rest), "the names of the skirt bones and of the sleeve bones have no effect");

        ClothOutfit skirtOnly = Make(new DollClothes { SleeveRadius = 0.03f }, out string tight);
        Check(skirtOnly.Rest.Length == skirtOnly.SkirtVertices && skirtOnly.Parts.Length == 1, "with tight sleeves, only the skirt is a cloth");
        Check(tight.Contains("radius"), $"the report tells why the sleeves stay: {tight}");
        Check(skirtOnly.Rest.SequenceEqual(first.Rest.Take(first.SkirtVertices)), "the skirt does not need the sleeves");

        ClothOutfit narrow = Make(new DollClothes { SleeveRadius = 0.043f }, out _);
        Check(narrow.Parts.Length == 3, "a sleeve with a radius of 4.3 cm is a cloth");

        ClothOutfit kimono = Make(new DollClothes { SleeveSag = 0.09f }, out string low);
        Check(kimono.Parts.Length == 1 && low.Contains("at rest"), $"a sleeve that hangs below its arm is no cloth: {low}");

        ClothOutfit ribbon = Make(new DollClothes { Ribbon = 0.35f }, out _);
        Check(ribbon.Parts.Length == 4, "a ribbon can hang a little below the skirt");
        Check(ribbon.Loose.All(loose => !loose), "the cloth moves the whole ribbon");
        ClothOutfit longRibbon = Make(new DollClothes { Ribbon = 0.5f }, out _);
        Check(longRibbon.Parts.Length == 3 && longRibbon.Loose.Any(loose => loose), "a ribbon that hangs farther below the skirt than the skirt is long keeps the MMD physics, and the skirt does not");

        Check(ClothTailor.TryMake(ClothDoll.Make(new DollClothes { HipJoint = 0.96f }), out string tooLow) == null && tooLow.Contains("raised leg"), $"a skirt that hangs low on the hips stays with the MMD physics: {tooLow}");

        Check(ClothTailor.TryMake(ClothDoll.Make(new DollClothes { Skirt = false }), out string noSkirt) == null && noSkirt.Contains("skirt"), $"sleeves without a skirt stay with the MMD physics: {noSkirt}");

        // The legs come from the shapes of the physics when the author left out the hidden mesh.
        ClothOutfit withoutLegs = Make(new DollClothes { LegMesh = false }, out _);
        Check(withoutLegs.LegCapsules == first.LegCapsules, "the shapes of the physics give the legs");
        CheckNear(withoutLegs.Capsules.Take(withoutLegs.LegCapsules).Max(capsule => capsule.Radius), first.Capsules.Take(first.LegCapsules).Max(capsule => capsule.Radius), 0.01, "both ways give the same size of a leg");
        ClothSource noLegs = ClothDoll.Make(new DollClothes { LegMesh = false, SleeveRadius = 0.03f });
        noLegs.Bodies = Array.Empty<ClothBody>();
        Check(ClothTailor.TryMake(noLegs, out string report) == null && report.Contains("leg"), $"a skirt without any legs stays with the MMD physics: {report}");

        // The front of this skirt ends 4 cm over its back.
        ClothOutfit sloped = Make(new DollClothes { HemSlope = 0.04f }, out _);
        Vector3[] hem = sloped.Rest.Skip((sloped.SkirtRows - 1) * sloped.SkirtColumns).Take(sloped.SkirtColumns).ToArray();
        CheckNear(hem.Max(point => point.Y) - hem.Min(point => point.Y), 0.04, 0.01, "the plain skirt follows a sloped hem");
        Vector3[] even = first.Rest.Skip((first.SkirtRows - 1) * first.SkirtColumns).Take(first.SkirtColumns).ToArray();
        CheckNear(even.Max(point => point.Y), even.Min(point => point.Y), 1e-5, "an even hem stays even");

        ClothOutfit layered = Make(new DollClothes { Layer = true }, out _);
        Check(layered.Parts.Select(part => part.Name).SequenceEqual(new[] { "Skirt", "Skirt 2", "Left Sleeve", "Right Sleeve" }), "a second layer is one more part");
        Check(layered.Rest.Length == first.Rest.Length, "a second layer needs no more cloth");

        ClothOutfit longSleeves = Make(new DollClothes { SleeveLength = 0.42f }, out _);
        Check(longSleeves.Rest.Length > first.Rest.Length, $"a long sleeve gets more rings: {longSleeves.Rest.Length}");
        ClothOutfit coarse = Make(new DollClothes { SleeveRows = 3 }, out _);
        Check(coarse.Parts[1].Vertices.Length > 1000, $"a sleeve with large triangles gets a finer picture: {coarse.Parts[1].Vertices.Length}");

        Check(first.Capsules.All(capsule => capsule.CoveredRadius == capsule.Radius), "a thin palm has one radius");
        ClothOutfit thick = Make(new DollClothes { PalmRadius = 0.035f }, out _);
        Check(thick.Capsules.Any(capsule => capsule.CoveredRadius > capsule.Radius + 0.005f), "the sleeve covers a thick palm");
        Check(thick.Capsules.Select(capsule => capsule.Radius).SequenceEqual(first.Capsules.Select(capsule => capsule.Radius)), "a thick palm does not hold the cloth of the solver");
    }

    /// <summary>The finder looks for a cloth around both legs, on each bone that can carry one.</summary>
    private static void TestSkirtSearch(ClothOutfit first)
    {
        ClothOutfit onChest = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtRoot = "上半身" }), out string report);
        Check(onChest != null && onChest.Rest.SequenceEqual(first.Rest), $"a skirt can hang on the chest: {report}");

        ClothOutfit stiff = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtSwings = false }), out report);
        Check(stiff != null && stiff.Parts[0].Material == ClothDoll.SkirtMaterial, $"a skirt does not need bones of its own: {report}");
        Check(stiff != null && stiff.SkirtBones.All(bone => !bone), "a skirt without bones holds no bones");

        // An outline mesh has a small gap at each edge of its faces.
        ClothOutfit outlined = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtSwings = false, Outline = true }), out report);
        Check(outlined != null && outlined.Parts.Count(part => part.Name.StartsWith("Skirt", StringComparison.Ordinal)) == 2, $"the outline of a skirt without bones moves with it: {report}");

        Check(ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtSwings = false, Dress = true }), out report) == null && report.Contains("longer cloth"), $"the lining of a long dress is no skirt: {report}");

        foreach ((DollClothes clothes, string name) in new[]
        {
            (new DollClothes { Skirt = false, Tail = true }, "a tail"),
            (new DollClothes { Skirt = false, Shorts = true }, "shorts"),
        })
        {
            Check(ClothTailor.TryMake(ClothDoll.Make(clothes), out report) == null && report.Contains("both legs"), $"{name} is no skirt: {report}");
        }

        ClothOutfit withTail = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { Tail = true }), out report);
        Check(withTail != null && withTail.Rest.SequenceEqual(first.Rest), $"a tail does not change the skirt: {report}");

        Check(ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtFlare = 2.5f }), out report) == null && report.Contains("even tube"), $"a plain cloth with long edges cannot swing: {report}");

        // The trim ends 1 cm below the skirt.
        ClothOutfit trimmed = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { Trim = true }), out report);
        Check(trimmed != null && trimmed.Parts[0].Material == ClothDoll.SkirtMaterial && trimmed.Parts[1].Material != ClothDoll.SkirtMaterial, $"a trim along the hem is a layer: {report}");
    }

    private static void TestLongSkirt(ClothOutfit first)
    {
        // The knees of the doll are at 0.44 m.
        ClothOutfit outfit = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtBottom = 0.36f }), out string report);
        Check(outfit != null, $"a skirt can go below the knees: {report}");
        Check(outfit.Capsules.Length == 32 && outfit.LegCapsules == 18, $"the shins of a long skirt have capsules: {outfit.LegCapsules} of {outfit.Capsules.Length}");
        Check(outfit.Capsules.Take(outfit.LegCapsules).Min(capsule => capsule.To.Y) < 0.36f, "the capsules of the legs reach below the skirt");
        Check(outfit.SkirtRows > first.SkirtRows, $"a long skirt has more rows: {outfit.SkirtRows}");
        CheckNear(outfit.Rest.Take(outfit.SkirtVertices).Min(point => point.Y), 0.36, 0.002, "the plain skirt ends at the hem of a long skirt");

        ClothSource source = ClothDoll.Make(new DollClothes { SkirtBottom = 0.36f });
        string[] shins = outfit.Capsules.Take(outfit.LegCapsules).Where(capsule => capsule.From.Y < 0.43f).Select(capsule => source.BoneNames[capsule.Bone]).Distinct().ToArray();
        Check(shins.OrderBy(name => name).SequenceEqual(new[] { "右ひざ", "左ひざ" }.OrderBy(name => name)), $"the knees move the capsules of the shins: {string.Join(" ", shins)}");
        Check(ClothTailor.TryMake(ClothDoll.Make(new DollClothes { SkirtBottom = 0.1f }), out report) == null && report.Contains("feet"), $"a skirt to the feet keeps the MMD physics: {report}");
    }

    private static void TestCoats(ClothOutfit first)
    {
        // No jacket ends below the hips, so this one is the upper layer of a dress.
        ClothOutfit dress = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { JacketBottom = 0.77f, HipJoint = 0.88f }), out string dressReport);
        Check(dress != null && dress.Parts.Count(part => part.Name.StartsWith("Skirt", StringComparison.Ordinal)) == 2, $"a jacket that ends below the hips is a layer: {dressReport}");

        // A coat with no skirt under it is open in front.
        ClothOutfit open = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { FrontGap = 1.6f }), out string report);
        Check(open != null && open.Rest.All(IsFinite), $"a coat that is open in front is a skirt: {report}");
        Check(ClothTailor.TryMake(ClothDoll.Make(new DollClothes { FrontGap = 4 }), out report) == null, "a cloth only behind the legs is no skirt");

        ClothOutfit coat = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { CoatRadius = 0.23f }), out report);
        Check(coat != null && coat.Parts.Count(part => part.Name.StartsWith("Skirt", StringComparison.Ordinal)) == 2, $"the skirts of a coat are one more layer: {report}");
        Check(coat.Rest.SequenceEqual(first.Rest), "a coat does not change the plain skirt");
        Check(coat.SkirtBones.Count(bone => bone) > first.SkirtBones.Count(bone => bone), "the hips hold the bones of the coat while the cloth runs");
        ClothOutfit wide = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { CoatRadius = 0.34f }), out _);
        Check(wide.Parts.Count(part => part.Name.StartsWith("Skirt", StringComparison.Ordinal)) == 1, "a cape far outside the skirt keeps the MMD physics");
        ClothOutfit under = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { CoatRadius = 0.13f }), out _);
        Check(under.Parts.Count(part => part.Name.StartsWith("Skirt", StringComparison.Ordinal)) == 1, "clothes under the skirt belong to the body");
    }

    private static void TestClothSkin(ClothOutfit outfit)
    {
        Vector3 Place(ClothSkinPoint point) => new Vector3(point.Position.X, point.Position.Y, point.Position.Z);
        Vector3 Way(ClothSkinPoint point) => new Vector3(point.Normal.X, point.Normal.Y, point.Normal.Z);

        Check(outfit.Skin.Length > 200 && outfit.Skin.Length < 3000, $"the body under the skirt has {outfit.Skin.Length} points");
        Check(outfit.Skin.All(point => Math.Abs(Math.Abs(Place(point).X) - 0.075f) < 0.063f), "each point lies on a leg");
        Check(outfit.Skin.All(point => Vector3.Dot(Way(point), Place(point) - new Vector3(Math.Sign(Place(point).X) * 0.075f, Place(point).Y, 0)) > 0), "each point looks away from its leg");
        Check(outfit.Skin.All(point => Math.Abs(point.Weights.X + point.Weights.Y + point.Weights.Z + point.Weights.W - 1) < 1e-3f), "each point has its bones");
        Check(outfit.Skin.Min(point => point.Position.Y) < ClothDoll.SkirtBottom - 0.05f, "the points reach below the skirt, because a step lifts the leg");

        ClothOutfit belted = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { Belt = true }), out _);
        Check(belted.Skin.Length == outfit.Skin.Length, "a belt over the skirt does not push the skirt");
    }

    private static void TestClothLayers(ClothOutfit first)
    {
        ClothOutfit layered = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { Layer = true }), out _);
        ClothVertex[] outer = layered.Parts[0].Vertices.Where(IsFree).ToArray();
        ClothVertex[] inner = layered.Parts[1].Vertices.Where(IsFree).ToArray();
        Check(layered.Parts[0].Material == ClothDoll.SkirtMaterial, "the first part is the outer layer");
        Check(inner.All(vertex => vertex.Offset.W < 0.004f), $"the inner layer is the lowest: {inner.Max(vertex => vertex.Offset.W)}");
        Check(outer.Min(vertex => vertex.Offset.W) > inner.Max(vertex => vertex.Offset.W) + 0.002f, $"the outer layer lies over it: {outer.Min(vertex => vertex.Offset.W)}");

        // The folds of the doll are 1 cm deep.
        ClothVertex[] single = first.Parts[0].Vertices.Where(IsFree).ToArray();
        Check(Math.Abs(single.Min(vertex => vertex.Offset.W)) < 0.002f, $"a skirt with one layer starts at its own lowest folds: {single.Min(vertex => vertex.Offset.W)}");
        Check(single.Max(vertex => vertex.Offset.W) > 0.006f && single.Max(vertex => vertex.Offset.W) < 0.015f, $"the folds keep their depth: {single.Max(vertex => vertex.Offset.W)}");
        Check(first.Parts[1].Vertices.All(vertex => vertex.Offset.W == 0), "a sleeve has no layers");

        // At rest, the legs do not move the skirt. The top of an inner layer can lie inside the body, and it stays there.
        foreach (ClothOutfit outfit in new[] { first, layered })
        {
            float push = outfit.Parts.SelectMany(part => part.Vertices).Where(vertex => vertex.IsSkirt > 0)
                .Max(vertex => outfit.Capsules.Take(outfit.LegCapsules).Max(leg => leg.Radius + ClothLayers.LegRoom + vertex.Offset.W - DistanceToSegment(vertex.Position, leg.From, leg.To)));
            Check(push < 1e-5f, $"the legs push the skirt at rest: {push}");
        }

        ClothOutfit hidden = ClothTailor.TryMake(ClothDoll.Make(new DollClothes { Layer = true, LayerRadius = 0.06f }), out _);
        Check(hidden.Parts[1].Vertices.Min(vertex => vertex.Offset.W) < -0.02f, "a layer inside the body stays inside");

        static bool IsFree(ClothVertex vertex) => vertex.Position.Y < ClothDoll.HemBottom - 0.02f && vertex.Position.Y > ClothDoll.SkirtBottom + 0.03f;
    }

    private static void TestClothBodies()
    {
        var upright = new ClothBody(0, ClothBodyShape.Capsule, new Vector3(0.05f, 0.2f, 0), new Vector3(0, 1, 0), Quaternion.Identity);
        Check(upright.OutlineAt(1.05f).Any() && upright.OutlineAt(1.05f).All(point => Math.Abs(new Vector2(point.X, point.Z).Length() - 0.05f) < 1e-4f), "a capsule has its radius along its straight part");
        Check(upright.OutlineAt(1.14f).All(point => new Vector2(point.X, point.Z).Length() < 0.04f), "the end of a capsule is round");
        Check(!upright.OutlineAt(1.16f).Any(), "there is nothing over a capsule");

        var ball = new ClothBody(0, ClothBodyShape.Ball, new Vector3(0.1f, 0, 0), Vector3.Zero, Quaternion.Identity);
        Check(ball.OutlineAt(0.06f).Any() && ball.OutlineAt(0.06f).All(point => Math.Abs(new Vector2(point.X, point.Z).Length() - 0.08f) < 1e-4f), "a ball gets narrow with the height");
        var box = new ClothBody(0, ClothBodyShape.Box, new Vector3(0.06f, 0.2f, 0.04f), Vector3.Zero, Quaternion.Identity);
        Check(box.OutlineAt(0.1f).Any() && box.OutlineAt(0.1f).All(point => Math.Abs(new Vector2(point.X, point.Z).Length() - 0.04f) < 1e-4f), "a box counts as the capsule inside it");
    }

    private static void TestClothWatch(ClothOutfit outfit)
    {
        float[] atRest = outfit.Rest.SelectMany(point => new[] { point.X, point.Y, point.Z, 0f }).ToArray();
        Vector3[] ends = outfit.Capsules.SelectMany(capsule => new[] { capsule.From, capsule.To }).ToArray();
        var watch = new ClothWatch(outfit);
        Check(watch.TornEdges(atRest) == 0, "a cloth at rest has no torn edge");
        Check(watch.Judge(atRest, ends, 0) == ClothVerdict.Fine, "a cloth at rest is fine");

        float[] broken = atRest.Select((value, index) => index % 4 == 1 && index / 4 % 8 == 0 ? value + 1 : value).ToArray();
        Check(watch.TornEdges(broken) > ClothWatch.TornShare, "a cloth with long edges is broken");
        float[] notFinite = atRest.Select((value, index) => index < 800 ? float.NaN : value).ToArray();
        Check(watch.TornEdges(notFinite) > ClothWatch.TornShare, "a cloth without places is broken");

        for (int restart = 0; restart < ClothWatch.MostRestarts; restart++)
        {
            Check(watch.Judge(broken, ends, restart * 10) == ClothVerdict.StartAgain, $"the break {restart + 1} starts the cloth again");
        }

        Check(watch.Judge(broken, ends, 40) == ClothVerdict.GiveUp, "one more break in the same minute ends the cloth");

        var rare = new ClothWatch(outfit);
        bool alwaysStarts = Enumerable.Range(0, 10).All(index => rare.Judge(broken, ends, index * 25) == ClothVerdict.StartAgain);
        Check(alwaysStarts, "a rare break does not end the cloth");
    }

    private static void TestClothTangle(ClothOutfit outfit)
    {
        float[] atRest = outfit.Rest.SelectMany(point => new[] { point.X, point.Y, point.Z, 0f }).ToArray();
        Vector3[] ends = outfit.Capsules.SelectMany(capsule => new[] { capsule.From, capsule.To }).ToArray();
        var tangle = new ClothTangle(outfit);
        Check(tangle.Count(atRest, ends) == (0, 0), "the pieces of a cloth at rest do not cut each other");

        // The left sleeve moves into the wall of the skirt, and then far away from it.
        int sleeve = (outfit.Rest.Length - outfit.SkirtVertices) / 2;
        Vector3 Center(int first, int count)
        {
            return outfit.Rest.Skip(first).Take(count).Aggregate(Vector3.Zero, (sum, point) => sum + point) / count;
        }

        float[] MoveSleeve(Vector3 move)
        {
            var moved = (float[])atRest.Clone();
            for (int vertex = outfit.SkirtVertices; vertex < outfit.SkirtVertices + sleeve; vertex++)
            {
                moved[vertex * 4] += move.X;
                moved[(vertex * 4) + 1] += move.Y;
                moved[(vertex * 4) + 2] += move.Z;
            }

            return moved;
        }

        float[] tangled = MoveSleeve(outfit.Rest[outfit.SkirtColumns * (outfit.SkirtRows / 2)] - Center(outfit.SkirtVertices, sleeve));
        Check(tangle.Count(tangled, ends).Pieces > ClothWatch.MostCuts, $"a sleeve in the skirt is a tangle, and it has {tangle.Count(tangled, ends).Pieces} cuts");
        Check(tangle.Count(MoveSleeve(new Vector3(0, 3, 0)), ends) == (0, 0), "a sleeve far away from the skirt has no cut");

        // The sleeve moves forward, so the arm goes through its wall.
        float[] pierced = MoveSleeve(new Vector3(0, 0, 0.09f));
        Check(tangle.Count(pierced, ends).Hands > 0 && tangle.Count(pierced, ends).Pieces == 0, "an arm goes through its sleeve");
        var hands = new ClothWatch(outfit);
        Check(hands.Judge(pierced, ends, 0) == ClothVerdict.Fine, "a hand in the sleeve for one look has no effect");
        Check(hands.Judge(pierced, ends, 0.3) == ClothVerdict.Untangle, "a hand that stays in the sleeve starts the cloth again");

        // A look comes each third of a second.
        var watch = new ClothWatch(outfit);
        List<double> Untangles(double from, double to, float[] positions)
        {
            return Enumerable.Range(0, (int)Math.Round((to - from) * 3))
                .Select(look => from + (look / 3.0))
                .Where(time => watch.Judge(positions, ends, time) == ClothVerdict.Untangle)
                .ToList();
        }

        Check(watch.Judge(tangled, ends, 0) == ClothVerdict.Fine, "a tangle of one look has no effect");
        Check(watch.Judge(atRest, ends, 0.3) == ClothVerdict.Fine, "the tangle went away");
        List<double> always = Untangles(1, 100, tangled);
        double[] waits = always.Zip(always.Skip(1), (first, second) => Math.Round(second - first)).ToArray();
        Check(waits.SequenceEqual(new double[] { 2, 4, 8, 16, 32 }), $"a pose that always tangles waits longer each time: {string.Join(", ", waits)}");
        Check(Untangles(100, 220, atRest).Count == 0, "a cloth without cuts does not start again");
        Check(Untangles(220, 224, tangled).Count == 2, "after a quiet time, the wait is short again");

        // Each gesture leaves a tangle that lasts for one second.
        int gestures = Enumerable.Range(0, 5).Sum(gesture =>
        {
            double start = 300 + (gesture * 5);
            int untangles = Untangles(start, start + 1, tangled).Count;
            return untangles + Untangles(start + 1, start + 5, atRest).Count;
        });
        Check(gestures == 5, $"each of 5 gestures gets its own start, and {gestures} got one");
    }

    private static void TestClothArms()
    {
        Vector3 zero = Vector3.Zero;
        CheckNear(ClothArms.Distance(zero, Vector3.UnitX, new Vector3(0.5f, -1, 0.2f), new Vector3(0.5f, 1, 0.2f)), 0.2, 1e-5, "crossed segments");
        CheckNear(ClothArms.Distance(zero, Vector3.UnitX, new Vector3(0, 0.3f, 0), new Vector3(1, 0.3f, 0)), 0.3, 1e-5, "parallel segments");
        CheckNear(ClothArms.Distance(zero, Vector3.UnitX, new Vector3(2, 0, 0), new Vector3(3, 0, 0)), 1, 1e-5, "segments in one line");
        CheckNear(ClothArms.Distance(zero, Vector3.UnitX, new Vector3(1.3f, 0.4f, 0), new Vector3(3, 0.4f, 0)), 0.5, 1e-5, "segments with near ends");
        CheckNear(ClothArms.Distance(zero, zero, new Vector3(0, 0.5f, -1), new Vector3(0, 0.5f, 1)), 0.5, 1e-5, "a point and a segment");

        // Two forearms side by side, with a hand each.
        Vector3[] Arm(float x)
        {
            return new[] { new Vector3(x, 1, 0), new Vector3(x, 0.8f, 0), new Vector3(x, 0.8f, 0), new Vector3(x, 0.7f, 0) };
        }

        var arms = new ClothArms();
        foreach ((float distance, bool meet) in new[] { (0.4f, false), (0.18f, false), (0.1f, true), (0.18f, true), (0.25f, false), (0.18f, false) })
        {
            arms.Look(Arm(-distance / 2), Arm(distance / 2));
            Check(arms.Meet == meet, $"arms at a distance of {distance} m");
        }
    }

    private static void TestClothFrame()
    {
        var frame = new ClothFrame();
        frame.Reset(new Vector3(5, 0, 5), Quaternion.Identity);
        Check(frame.Follow(new Vector3(5.1f, 0, 5), Quaternion.Identity), "a step of a walk is no jump");
        CheckNear(frame.RootPosition.X, 0.1 * (1 - ClothFrame.FollowShare), 1e-5, "the cloth sees the rest of the step");

        // The frame turns around the root, so a turn on the spot does not move the root in the frame.
        frame.Reset(new Vector3(5, 0, 5), Quaternion.Identity);
        Quaternion turn = Quaternion.CreateFromAxisAngle(Vector3.UnitY, 0.2f);
        Check(frame.Follow(new Vector3(5, 0, 5), turn), "a small turn is no jump");
        CheckNear(frame.RootPosition.Length(), 0, 1e-5, "a turn on the spot keeps the root");
        CheckNear(2 * Math.Acos(Math.Min(1, Math.Abs(frame.RootRotation.W))), 0.2 * (1 - ClothFrame.FollowShare), 1e-3, "the cloth sees the rest of the turn");

        Check(!frame.Follow(new Vector3(6, 0, 5), turn), "a new place is a jump");
        CheckNear(frame.RootPosition.Length(), 0, 1e-6, "after a jump, the frame is on the root");
        Check(!frame.Follow(new Vector3(6, 0, 5), turn * Quaternion.CreateFromAxisAngle(Vector3.UnitY, 1.5f)), "a turn to the other side is a jump");

        // A long walk moves the root away from the frame. The shift brings both together again.
        frame.Reset(Vector3.Zero, Quaternion.Identity);
        Vector3 cloth = Vector3.Zero;
        float farthest = 0;
        int shifts = 0;
        for (int index = 1; index <= 3000; index++)
        {
            Vector3 before = frame.RootPosition;
            Check(frame.Follow(new Vector3(index * 0.02f, 0, 0), Quaternion.Identity), "a long walk has no jump");
            farthest = Math.Max(farthest, frame.RootPosition.Length());
            if (frame.Shift != Vector3.Zero)
            {
                shifts++;
                CheckNear((cloth + frame.Shift - frame.RootPosition).Length(), 0, 0.01, "the shift takes the cloth along");
            }

            cloth = frame.RootPosition;
        }

        Check(farthest <= ClothFrame.LargestDrift + 1e-3f, $"the root stays near the frame: {farthest}");
        Check(shifts == 2, $"a walk of 60 m needs {shifts} shifts");
    }

    private static void TestClothPacing()
    {
        foreach ((double rate, int refreshes) in new[] { (59.94, 1), (60.0, 1), (75.0, 1), (120.0, 2), (143.9, 2), (180.0, 3), (240.0, 4), (500.0, 4), (0.0, 1) })
        {
            Check(ClothPacing.RefreshesPerPicture(rate) == refreshes, $"a monitor of {rate} Hz gets a picture at each refresh number {ClothPacing.RefreshesPerPicture(rate)}");
        }

        CheckNear(ClothPacing.StepSeconds(1f / 60), 1d / 60, 1e-6, "a normal picture gives its time to the cloth");
        CheckNear(ClothPacing.StepSeconds(2), ClothPacing.LongestStep, 1e-6, "a long picture slows the cloth down");
        CheckNear(ClothPacing.StepSeconds(0), ClothPacing.ShortestStep, 1e-6, "a short picture still moves the cloth");
    }

    private static void TestClothPaceWatch()
    {
        const float fast = 1f / 60;
        const float slow = 1f / 30;

        var steady = new ClothPaceWatch();
        Check(RestStarts(steady, fast, 3600) == 0, "a stage with 60 pictures each second keeps the cloth");
        Check(RestStarts(steady, 1f / 45, 3600) == 0, "a stage with 45 pictures each second keeps the cloth");
        Check(!steady.Count(2, true) && RestStarts(steady, fast, 60) == 0, "one long picture does not stop the cloth");

        var game = new ClothPaceWatch();
        Check(RestStarts(game, slow, ClothPaceWatch.PicturesPerLook) == 1 && game.Rests, "a slow stage stops the cloth after one look");
        CheckNear(game.RestSeconds, ClothPaceWatch.ShortestRestSeconds, 1e-3, "the first rest is short");
        Check(ClothPaceWatch.PicturesPerLook * slow < 1, "a look at 30 pictures each second ends in the warm-up of the cloth");
        RestStarts(game, slow, 31 * 30);
        CheckNear(game.RestSeconds, ClothPaceWatch.ShortestRestSeconds * 2, 1, "the next rest is twice as long");
        for (int rest = 0; rest < 8; rest++)
        {
            RestStarts(game, slow, 500 * 30);
        }

        Check(game.RestSeconds <= ClothPaceWatch.LongestRestSeconds, "a rest has a longest time");
        while (game.Rests)
        {
            game.Count(slow, false);
        }

        Check(RestStarts(game, fast, 61 * 60) == 0, "the cloth runs again after the game");
        RestStarts(game, slow, ClothPaceWatch.PicturesPerLook);
        CheckNear(game.RestSeconds, ClothPaceWatch.ShortestRestSeconds, 1, "a rest after a steady time is short again");

        var sitting = new ClothPaceWatch();
        Check(RestStarts(sitting, slow, 3600, runs: false) == 0, "a slow stage without the solver does not start a rest");
    }

    private static int RestStarts(ClothPaceWatch watch, float deltaSeconds, int pictures, bool runs = true)
    {
        return Enumerable.Range(0, pictures).Count(_ => watch.Count(deltaSeconds, runs));
    }

    private static void TestArmOpening()
    {
        // The arm bones of an MMD model in a T-pose, so the direction of an arm is easy to read.
        MmdRigBone[] bones =
        {
            new MmdRigBone("上半身", -1, 0, 10, 0),
            new MmdRigBone("左腕", 0, 1, 14, 0),
            new MmdRigBone("左ひじ", 1, 3, 14, 0),
            new MmdRigBone("右腕", 0, -1, 14, 0),
            new MmdRigBone("右ひじ", 3, -3, 14, 0),
        };
        var retarget = new MmdHumanoidRetarget(bones);

        double AngleFromDown(int bone, int side, double degreesFromDown)
        {
            var pose = new StagePose();
            double half = -side * (90 - degreesFromDown) * Math.PI / 360;
            pose.Rotations[HumanBones.IndexOf(side > 0 ? "leftUpperArm" : "rightUpperArm")] = new StageQuaternion(0, 0, (float)Math.Sin(half), (float)Math.Cos(half));
            var positions = new float[bones.Length * 3];
            var rotations = new float[bones.Length * 4];
            retarget.Apply(pose, 0, 0, positions, rotations);
            float z = rotations[(bone * 4) + 2];
            float w = rotations[(bone * 4) + 3];
            return 90 - (Math.Abs(2 * Math.Atan2(z, w)) * 180 / Math.PI);
        }

        CheckNear(AngleFromDown(1, 1, 15), 15, 0.01, "without a cloth, the arm keeps its pose");
        retarget.ArmOpenDegrees = 8;
        CheckNear(AngleFromDown(1, 1, 15), 23, 0.01, "the left arm opens away from the body");
        CheckNear(AngleFromDown(3, -1, 15), 23, 0.01, "the right arm opens away from the body");
        CheckNear(AngleFromDown(1, 1, 70), 70, 0.01, "a raised arm keeps its pose");
        double middle = AngleFromDown(1, 1, 47.5);
        Check(middle > 48 && middle < 55, $"between both, the arm opens a little: {middle}");
    }

    private static void TestArmOpeningOfSkirts()
    {
        float OpeningOf(DollClothes clothes) => ClothTailor.TryMake(ClothDoll.Make(clothes), out _).ArmOpenDegrees;

        float narrow = OpeningOf(new DollClothes());
        float wide = OpeningOf(new DollClothes { SkirtFlare = 0.12f });
        float wider = OpeningOf(new DollClothes { SkirtFlare = 0.18f });
        Check(narrow == ClothArmOpening.FewestDegrees, $"a narrow skirt needs no more room: {narrow}");
        Check(wide > narrow && wider > wide, $"a wider skirt opens the arms more: {narrow}, {wide}, {wider}");
        Check(OpeningOf(new DollClothes { SkirtFlare = 0.5f }) == ClothArmOpening.MostDegrees, "the arms open up to a limit");
        Check(OpeningOf(new DollClothes { SkirtFlare = 0.18f, ShoulderBones = false }) == ClothArmOpening.FewestDegrees, "a model without the bones of the upper arms still gets its cloth");
    }

    private static bool IsFinite(Vector3 point)
    {
        return float.IsFinite(point.X) && float.IsFinite(point.Y) && float.IsFinite(point.Z);
    }

    private static float DistanceToSegment(Vector3 point, Vector3 from, Vector3 to)
    {
        Vector3 along = to - from;
        float share = Math.Clamp(Vector3.Dot(point - from, along) / along.LengthSquared(), 0, 1);
        return Vector3.Distance(point, from + (along * share));
    }

    /// <summary>The differences between two dolls.</summary>
    private sealed class DollClothes
    {
        public string SkirtBone { get; init; } = "スーカト";

        public string SleeveBone { get; init; } = "袖";

        /// <summary>The bone that carries the bones of the skirt.</summary>
        public string SkirtRoot { get; init; } = "下半身";

        /// <summary>False for a skirt that only the hips move.</summary>
        public bool SkirtSwings { get; init; } = true;

        public float SkirtBottom { get; init; } = ClothDoll.SkirtBottom;

        /// <summary>The angle in front that the skirt leaves open, in radians.</summary>
        public float FrontGap { get; init; }

        /// <summary>A narrow band along the hem, with its own material.</summary>
        public bool Trim { get; init; }

        /// <summary>The radius of a second cloth around the skirt, with its own bones on the chest and a gap in front.</summary>
        public float CoatRadius { get; init; }

        /// <summary>A second skirt of small faces that are apart from each other.</summary>
        public bool Outline { get; init; }

        /// <summary>A cloth to the feet around the skirt, with its own bones on the hips and a gap in front.</summary>
        public bool Dress { get; init; }

        public float JacketBottom { get; init; } = ClothDoll.HemBottom;

        public bool Tail { get; init; }

        public bool Shorts { get; init; }

        public bool Skirt { get; init; } = true;

        public bool Layer { get; init; }

        /// <summary>The radius of the inner layer at its top.</summary>
        public float LayerRadius { get; init; } = 0.14f;

        /// <summary>The length of a ribbon at the side of the skirt.</summary>
        public float Ribbon { get; init; }

        public bool LegMesh { get; init; } = true;

        /// <summary>The height of the hip joints.</summary>
        public float HipJoint { get; init; } = 0.82f;

        /// <summary>A belt on the hips, over the skirt.</summary>
        public bool Belt { get; init; }

        /// <summary>The front of the skirt ends this far above its back.</summary>
        public float HemSlope { get; init; }

        /// <summary>The bottom of the skirt is this much wider than the usual one.</summary>
        public float SkirtFlare { get; init; }

        public bool ShoulderBones { get; init; } = true;

        /// <summary>The radius of the sleeve at the elbow. A wide sleeve gets wider toward the hand.</summary>
        public float SleeveRadius { get; init; } = 0.05f;

        /// <summary>The sleeve hangs this far below the arm.</summary>
        public float SleeveSag { get; init; }

        public float SleeveLength { get; init; } = 0.32f;

        public int SleeveRows { get; init; } = 20;

        public float PalmRadius { get; init; } = 0.01f;
    }

    /// <summary>
    /// A doll with the clothes that <see cref="ClothTailor"/> knows: a pleated skirt under the hem of a jacket, and two
    /// wide sleeves on arms in an A-pose. All lengths are in meters.
    /// </summary>
    private sealed class ClothDoll
    {
        public const int BodyMaterial = 0;
        public const int JacketMaterial = 1;
        public const int SkirtMaterial = 2;
        private const int LayerMaterial = 3;
        public const float HemBottom = 0.86f;
        public const float SkirtBottom = 0.66f;

        private static readonly Vector3 LeftElbow = new Vector3(-0.30f, 1.10f, 0);
        private static readonly Vector3 LeftAxis = Vector3.Normalize(new Vector3(-0.6f, -0.8f, 0));
        private static ClothSource _made;

        private readonly DollClothes _clothes;
        private readonly List<string> _names = new List<string>();
        private readonly List<int> _parents = new List<int>();
        private readonly List<bool> _swings = new List<bool>();
        private readonly List<ClothBody> _bodies = new List<ClothBody>();
        private readonly List<Vector3> _joints = new List<Vector3>();
        private readonly List<Vector3> _positions = new List<Vector3>();
        private readonly List<Vector3> _normals = new List<Vector3>();
        private readonly List<int> _triangles = new List<int>();
        private readonly List<int> _materials = new List<int>();
        private readonly List<int> _bones = new List<int>();
        private readonly List<float> _weights = new List<float>();

        private ClothDoll(DollClothes clothes)
        {
            _clothes = clothes;
        }

        public static ClothSource Make(DollClothes clothes = null)
        {
            var doll = new ClothDoll(clothes ?? new DollClothes());
            doll.AddBody();
            if (doll._clothes.Skirt)
            {
                doll.AddSkirtAndHem();
            }

            doll.AddOtherClothes();
            foreach (int side in new[] { 1, -1 })
            {
                doll.AddArm(side);
            }

            _made = new ClothSource
            {
                Positions = doll._positions.ToArray(),
                Normals = doll._normals.ToArray(),
                Triangles = doll._triangles.ToArray(),
                Materials = doll._materials.ToArray(),
                Bones = doll._bones.ToArray(),
                Weights = doll._weights.ToArray(),
                BoneNames = doll._names.ToArray(),
                Parents = doll._parents.ToArray(),
                Swings = doll._swings.ToArray(),
                Joints = doll._joints.ToArray(),
                Bodies = doll._bodies.ToArray(),
            };
            return _made;
        }

        public static int MaterialOf(int triangle)
        {
            return _made.Materials[triangle];
        }

        public static int TrianglesOf(int material)
        {
            return _made.Materials.Count(candidate => candidate == material);
        }

        /// <summary>The nearest point on the axis of the skirt or of a sleeve.</summary>
        public static Vector3 NearestAxisPoint(Vector3 point, bool isSkirt)
        {
            if (isSkirt)
            {
                return new Vector3(0, point.Y, 0);
            }

            Vector3 elbow = Mirror(LeftElbow, point.X < 0 ? 1 : -1);
            Vector3 axis = Mirror(LeftAxis, point.X < 0 ? 1 : -1);
            return elbow + (axis * Vector3.Dot(point - elbow, axis));
        }

        /// <summary>The left side of a model is at -X in Unity, so 1 keeps the point and -1 gives the one of the right side.</summary>
        private static Vector3 Mirror(Vector3 point, int side)
        {
            return new Vector3(point.X * side, point.Y, point.Z);
        }

        private int AddBone(string name, int parent, Vector3 joint, bool swings = false)
        {
            _names.Add(name);
            _parents.Add(parent);
            _swings.Add(swings);
            _joints.Add(joint);
            return _names.Count - 1;
        }

        private void AddBody()
        {
            int center = AddBone("センター", -1, new Vector3(0, 0.6f, 0));
            AddBone("上半身", center, new Vector3(0, 1.0f, 0));
            int hip = AddBone("下半身", center, new Vector3(0, 0.95f, 0));
            foreach ((string side, int sign) in new[] { ("左", 1), ("右", -1) })
            {
                Vector3 joint = Mirror(new Vector3(-0.075f, _clothes.HipJoint, 0), sign);
                Vector3 kneeJoint = Mirror(new Vector3(-0.075f, 0.44f, 0), sign);
                int leg = AddBone(side + "足", hip, joint);
                int knee = AddBone(side + "ひざ", leg, kneeJoint);
                _bodies.Add(new ClothBody(leg, ClothBodyShape.Capsule, new Vector3(0.062f, 0.38f, 0), (joint + kneeJoint) / 2, Quaternion.Identity));
                if (_clothes.LegMesh)
                {
                    AddTube(BodyMaterial, joint + new Vector3(0, 0.08f, 0), -Vector3.UnitY, 0.6f, 30, 24, (_, _) => 0.062f, (along, _) => along < 0.08f ? hip : along < 0.46f ? leg : knee);
                }
            }
        }

        /// <summary>Adds the clothes that are no skirt.</summary>
        private void AddOtherClothes()
        {
            int hip = _names.IndexOf("下半身");
            if (_clothes.Tail)
            {
                int tail = AddBone("しっぽ", hip, new Vector3(0, 0.9f, -0.12f), swings: true);
                AddTube(LayerMaterial, new Vector3(0, 0.9f, -0.12f), -Vector3.UnitY, 0.6f, 20, 12, (_, _) => 0.03f, (_, _) => tail);
            }

            if (_clothes.Dress)
            {
                int dress = AddBone("ドレス", hip, new Vector3(0, 0.9f, 0), swings: true);
                AddTube(LayerMaterial, new Vector3(0, 0.9f, 0), -Vector3.UnitY, 0.8f, 20, 48, (_, _) => 0.26f, (_, _) => dress, frontGap: 1.6f);
            }

            if (_clothes.Outline)
            {
                AddTube(LayerMaterial, new Vector3(0, 0.90f, 0), -Vector3.UnitY, 0.24f, 8, 48, (_, _) => 0.225f, (_, _) => hip, isApart: true);
            }

            if (_clothes.Shorts)
            {
                int waist = AddBone("ズボン", hip, new Vector3(0, 0.95f, 0), swings: true);
                AddTube(LayerMaterial, new Vector3(0, 0.95f, 0), -Vector3.UnitY, 0.13f, 6, 32, (_, _) => 0.15f, (_, _) => waist);
                foreach (int side in new[] { 1, -1 })
                {
                    AddTube(LayerMaterial, new Vector3(-0.075f * side, 0.82f, 0), -Vector3.UnitY, 0.15f, 6, 24, (_, _) => 0.072f, (_, _) => waist);
                }
            }

            if (_clothes.CoatRadius > 0)
            {
                int coat = AddBone("コート", _names.IndexOf("上半身"), new Vector3(0, 0.98f, 0), swings: true);
                AddTube(LayerMaterial, new Vector3(0, 0.98f, 0), -Vector3.UnitY, 0.98f - SkirtBottom - 0.03f, 10, 48, (_, _) => _clothes.CoatRadius, (_, _) => coat, frontGap: 1.6f);
            }
        }

        private void AddSkirtAndHem()
        {
            int hip = _names.IndexOf("下半身");
            float bottom = _clothes.SkirtBottom;
            if (_clothes.Belt)
            {
                AddTube(BodyMaterial, new Vector3(0, HemBottom - 0.02f, 0), -Vector3.UnitY, 0.03f, 2, 32, (_, _) => 0.21f, (_, _) => hip);
            }

            var skirtBones = new int[8];
            for (int column = 0; column < 8; column++)
            {
                double angle = column * Math.PI / 4;
                skirtBones[column] = AddBone($"{_clothes.SkirtBone}_{column}_0", _names.IndexOf(_clothes.SkirtRoot), new Vector3((float)Math.Cos(angle) * 0.15f, HemBottom, (float)Math.Sin(angle) * 0.15f), swings: _clothes.SkirtSwings);
            }

            int SkirtBone(double angle)
            {
                return skirtBones[(int)Math.Round((angle + (2 * Math.PI)) / (Math.PI / 4)) % 8];
            }

            // 16 folds of 1 cm, as a pleated skirt has them.
            float top = HemBottom + 0.05f;
            int firstVertex = _positions.Count;
            AddTube(
                SkirtMaterial,
                new Vector3(0, top, 0),
                -Vector3.UnitY,
                top - bottom,
                8,
                64,
                (along, angle) => 0.155f + (along * 0.25f) + (along / (top - bottom) * _clothes.SkirtFlare) + (0.005f * (float)Math.Cos(angle * 16)),
                (_, angle) => _clothes.SkirtSwings ? SkirtBone(angle) : hip,
                _clothes.FrontGap);
            if (_clothes.Trim)
            {
                AddTube(LayerMaterial, new Vector3(0, bottom + 0.02f, 0), -Vector3.UnitY, 0.03f, 2, 64, (_, _) => 0.225f, (_, angle) => SkirtBone(angle));
            }

            if (_clothes.Layer)
            {
                AddTube(LayerMaterial, new Vector3(0, top, 0), -Vector3.UnitY, top - bottom - 0.02f, 8, 64, (along, _) => _clothes.LayerRadius + (along * 0.25f), (_, angle) => SkirtBone(angle));
            }

            if (_clothes.Ribbon > 0)
            {
                AddTube(LayerMaterial, new Vector3(0.2f, HemBottom, 0), -Vector3.UnitY, _clothes.Ribbon, 20, 6, (_, _) => 0.01f, (_, _) => skirtBones[0]);
            }

            for (int vertex = firstVertex; vertex < _positions.Count; vertex++)
            {
                Vector3 place = _positions[vertex];
                float front = 0.5f + (place.Z / (2 * new Vector2(place.X, place.Z).Length()));
                _positions[vertex] = place + new Vector3(0, _clothes.HemSlope * front * (top - place.Y) / (top - bottom), 0);
            }

            AddTube(JacketMaterial, new Vector3(0, 1.0f, 0), -Vector3.UnitY, 1.0f - _clothes.JacketBottom, 6, 32, (_, _) => 0.19f, (along, angle) => along > 0.1f && _clothes.SkirtSwings ? SkirtBone(angle) : hip);
        }

        private void AddArm(int sign)
        {
            string side = sign > 0 ? "左" : "右";
            Vector3 elbow = Mirror(LeftElbow, sign);
            Vector3 axis = Mirror(LeftAxis, sign);
            Vector3 wrist = elbow + (axis * 0.2f);
            int upperArm = _names.IndexOf("上半身");
            if (_clothes.ShoulderBones)
            {
                upperArm = AddBone(side + "腕", upperArm, Mirror(new Vector3(-0.12f, 1.33f, 0), sign));
            }

            int elbowBone = AddBone(side + "ひじ", upperArm, elbow);
            int wristBone = AddBone(side + "手首", elbowBone, wrist);
            int sleeveBone = AddBone(side + _clothes.SleeveBone, elbowBone, elbow + (axis * 0.1f), swings: true);

            string[] fingers = { "親指", "人指", "中指", "薬指", "小指" };
            for (int finger = 0; finger < fingers.Length; finger++)
            {
                int first = fingers[finger] == "親指" ? 0 : 1;
                Vector3 root = wrist + new Vector3(0, 0, (finger - 2) * 0.018f);
                int last = wristBone;
                for (int joint = 0; joint < 3; joint++)
                {
                    last = AddBone($"{side}{fingers[finger]}{"０１２３"[first + joint]}", last, root + (axis * (0.06f + (joint * 0.025f))));
                }

                AddTube(BodyMaterial, root + (axis * 0.06f), axis, 0.07f, 7, 6, (_, _) => 0.006f, (_, _) => last);
            }

            AddTube(BodyMaterial, elbow, axis, 0.2f, 8, 12, (_, _) => 0.022f, (_, _) => elbowBone);
            AddTube(BodyMaterial, wrist, axis, 0.06f, 4, 12, (_, _) => _clothes.PalmRadius, (_, _) => wristBone);
            float widening = _clothes.SleeveRadius < 0.05f ? 0 : 0.15f;
            AddTube(JacketMaterial, elbow - (axis * 0.02f) - new Vector3(0, _clothes.SleeveSag, 0), axis, _clothes.SleeveLength, _clothes.SleeveRows, 24, (along, _) => _clothes.SleeveRadius + (along * widening), (along, _) => along > 0.16f ? sleeveBone : elbowBone);
        }

        private void AddTube(int material, Vector3 start, Vector3 axis, float length, int rows, int columns, Func<float, double, float> radius, Func<float, double, int> bone, float frontGap = 0, bool isApart = false)
        {
            Vector3 across = Vector3.Normalize(Vector3.Cross(Vector3.UnitZ, axis));
            Vector3 around = Vector3.Cross(axis, across);
            int first = _positions.Count;
            for (int row = 0; row <= rows; row++)
            {
                float along = length * row / rows;
                for (int column = 0; column < columns; column++)
                {
                    double angle = column * 2 * Math.PI / columns;
                    Vector3 outward = (across * (float)Math.Cos(angle)) + (around * (float)Math.Sin(angle));
                    _positions.Add(start + (axis * along) + (outward * radius(along, angle)));
                    _normals.Add(outward);

                    // The skirt bones stand around +X in the XZ plane, so the bone comes from the place and not from the column.
                    _bones.AddRange(new[] { bone(along, Math.Atan2(outward.Z, outward.X)), 0, 0, 0 });
                    _weights.AddRange(new[] { 1f, 0f, 0f, 0f });
                }
            }

            for (int row = 0; row < rows; row++)
            {
                for (int column = 0; column < columns; column++)
                {
                    // Forward is +Z.
                    double angle = (column + 0.5) * 2 * Math.PI / columns;
                    float front = ((across * (float)Math.Cos(angle)) + (around * (float)Math.Sin(angle))).Z;
                    if (Math.Acos(front) < frontGap / 2)
                    {
                        continue;
                    }

                    int next = (column + 1) % columns;
                    int here = first + (row * columns);
                    int[] corners = { here + column, here + next, here + columns + next, here + columns + column };
                    if (isApart)
                    {
                        corners = CopyTowardMiddle(corners);
                    }

                    _triangles.AddRange(new[] { corners[0], corners[1], corners[3] });
                    _triangles.AddRange(new[] { corners[1], corners[2], corners[3] });
                    _materials.Add(material);
                    _materials.Add(material);
                }
            }
        }

        /// <summary>Gives a face its own vertices, with a gap of about 1.5 mm to the next face.</summary>
        private int[] CopyTowardMiddle(int[] corners)
        {
            Vector3 middle = corners.Aggregate(Vector3.Zero, (sum, corner) => sum + _positions[corner]) / corners.Length;
            return corners.Select(corner =>
            {
                _positions.Add(Vector3.Lerp(_positions[corner], middle, 0.05f));
                _normals.Add(_normals[corner]);
                _bones.AddRange(_bones.GetRange(corner * 4, 4));
                _weights.AddRange(_weights.GetRange(corner * 4, 4));
                return _positions.Count - 1;
            }).ToArray();
        }
    }
}
