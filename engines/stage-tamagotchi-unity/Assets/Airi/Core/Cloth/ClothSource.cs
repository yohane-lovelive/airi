using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// The mesh of a model at rest, as <see cref="ClothTailor"/> reads it. All lengths are in meters of a person of about
    /// 1.6 m, because the cloth solver learned its motion at this size. The frame is the frame of the model root.
    /// </summary>
    public sealed class ClothSource
    {
        public Vector3[] Positions;

        public Vector3[] Normals;

        /// <summary>Three vertices for each triangle, for all materials in order.</summary>
        public int[] Triangles;

        /// <summary>The material of each triangle.</summary>
        public int[] Materials;

        /// <summary>Four bones for each vertex.</summary>
        public int[] Bones;

        /// <summary>Four weights for each vertex, with a sum of 1.</summary>
        public float[] Weights;

        public string[] BoneNames;

        /// <summary>The parent of each bone, or -1.</summary>
        public int[] Parents;

        /// <summary>True for each bone that the MMD physics moves.</summary>
        public bool[] Swings;

        /// <summary>The joint of each bone.</summary>
        public Vector3[] Joints;

        /// <summary>The shapes of the MMD physics that follow a bone.</summary>
        public ClothBody[] Bodies;

        /// <summary>The three vertices of one triangle.</summary>
        public int[] CornersOf(int triangle)
        {
            return new[] { Triangles[triangle * 3], Triangles[(triangle * 3) + 1], Triangles[(triangle * 3) + 2] };
        }
    }
}
