using System.Numerics;
using System.Runtime.InteropServices;

namespace Airi.Stage.Core
{
    /// <summary>
    /// The clothes of one model, ready for the solver and for the picture. <see cref="ClothTailor"/> makes it once for
    /// each model.
    ///
    /// The solver moves a plain cloth with an even mesh: the skirt first, then the left sleeve and the right sleeve. A
    /// model can have only some of them. The real clothes have folds and thin triangles, and the solver breaks on them.
    /// So the real clothes only follow the plain cloth.
    /// </summary>
    public sealed class ClothOutfit
    {
        /// <summary>The plain cloth at rest.</summary>
        public Vector3[] Rest;

        /// <summary>True for a vertex that the bones hold.</summary>
        public bool[] Pinned;

        /// <summary>The triangles of the plain cloth. Their front is the outside of the clothes.</summary>
        public int[] Triangles;

        /// <summary>Four bones and four weights for each vertex of the plain cloth.</summary>
        public int[] Bones;

        public float[] Weights;

        /// <summary>The plain skirt is a closed grid with this number of columns. It starts at vertex 0.</summary>
        public int SkirtColumns;

        /// <summary>The number of rows of the plain skirt.</summary>
        public int SkirtRows;

        /// <summary>The first vertex of each piece of the plain cloth: the skirt and the sleeves that the outfit has.</summary>
        public int[] PieceStarts;

        /// <summary>The parts of the body that push the cloth away: the legs first, then the arms.</summary>
        public ClothCapsule[] Capsules;

        /// <summary>The number of leg capsules at the start of <see cref="Capsules"/>.</summary>
        public int LegCapsules;

        /// <summary>Points on the body under the skirt. The picture of the skirt stays outside them.</summary>
        public ClothSkinPoint[] Skin;

        /// <summary>The real clothes. Each part has one material, and a piece of the plain cloth can carry more than one part.</summary>
        public ClothPart[] Parts;

        /// <summary>True for each triangle of the model that a part replaces.</summary>
        public bool[] Replaced;

        /// <summary>
        /// The bones of the old skirt physics. The hem of the jacket has weights of them, and it follows the hips while the
        /// cloth moves the skirt.
        /// </summary>
        public bool[] SkirtBones;

        /// <summary>True for each vertex of the model that the bones of <see cref="SkirtBones"/> still move, for example in a long ribbon.</summary>
        public bool[] Loose;

        public int HipBone;

        /// <summary>The arms hang this far away from the hips while the cloth runs. Without it, the hands lie inside the skirt.</summary>
        public float ArmOpenDegrees;

        public int SkirtVertices => SkirtColumns * SkirtRows;
    }

    /// <summary>A capsule that follows one bone. The points are in the rest pose of the model.</summary>
    public readonly struct ClothCapsule
    {
        public readonly int Bone;
        public readonly Vector3 From;
        public readonly Vector3 To;
        public readonly float Radius;

        /// <summary>
        /// The real clothes lie outside this radius. It is larger than <see cref="Radius"/> for a thick palm. The solver
        /// cannot use the larger one, because a sleeve then hangs on the hand and slides up.
        /// </summary>
        public readonly float CoveredRadius;

        public ClothCapsule(int bone, Vector3 from, Vector3 to, float radius, float coveredRadius)
        {
            Bone = bone;
            From = from;
            To = to;
            Radius = radius;
            CoveredRadius = coveredRadius;
        }

        public ClothCapsule(int bone, Vector3 from, Vector3 to, float radius)
            : this(bone, from, to, radius, radius)
        {
        }
    }

    /// <summary>
    /// One point on the body. The capsules are round, and the body stands out of them by up to 5 cm in front and behind. The
    /// dress shader has the same struct with the same order, in <c>ClothDress.compute</c>.
    /// </summary>
    [StructLayout(LayoutKind.Sequential)]
    public struct ClothSkinPoint
    {
        public Vector4 Position;
        public Vector4 Normal;
        public int Bone0;
        public int Bone1;
        public int Bone2;
        public int Bone3;
        public Vector4 Weights;
    }

    /// <summary>One piece of the real clothes, with its own mesh.</summary>
    public sealed class ClothPart
    {
        public string Name;

        /// <summary>The material of the model for this part.</summary>
        public int Material;

        /// <summary>The state that the dress shader reads.</summary>
        public ClothVertex[] Vertices;

        public int[] Triangles;

        /// <summary>Three vertices of the model for each vertex of this part. The part takes its texture coordinates from them.</summary>
        public int[] Sources;

        /// <summary>The shares of <see cref="Sources"/>, with a sum of 1.</summary>
        public float[] SourceShares;
    }

    /// <summary>
    /// One vertex of the real clothes. The dress shader has the same struct with the same order, in <c>ClothDress.compute</c>.
    /// </summary>
    [StructLayout(LayoutKind.Sequential)]
    public struct ClothVertex
    {
        /// <summary>The place at rest.</summary>
        public Vector3 Position;

        /// <summary>0 follows the bones only, and 1 follows the cloth only.</summary>
        public float ClothShare;

        public Vector3 Normal;

        /// <summary>1 for a vertex of the skirt. The legs then push it out.</summary>
        public float IsSkirt;

        public int Bone0;
        public int Bone1;
        public int Bone2;
        public int Bone3;

        /// <summary>The weights of the four bones.</summary>
        public Vector4 Weights;

        /// <summary>The triangle of the plain cloth under this vertex.</summary>
        public int Corner0;
        public int Corner1;
        public int Corner2;
        public int Padding0;

        /// <summary>The place on that triangle.</summary>
        public Vector4 Shares;

        /// <summary>
        /// The way from the triangle to this vertex, in the frame of the triangle. The fourth number is the extra
        /// room that a leg leaves for a vertex of the skirt, from <see cref="ClothLayers"/>.
        /// </summary>
        public Vector4 Offset;

        /// <summary>The normal in the frame of the triangle.</summary>
        public Vector4 LocalNormal;
    }
}
