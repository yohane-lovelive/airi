using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Airi.Stage.Core;
using Mmd.UnityIntegration;
using NeuralCloth;
using NeuralCloth.Unity;
using UnityEngine;
using UnityEngine.Rendering;
using Debug = UnityEngine.Debug;
using Object = UnityEngine.Object;

namespace Airi.Stage
{
    /// <summary>
    /// Moves the skirt and the sleeves of an MMD model with a cloth solver on the GPU, in place of the bones of the MMD
    /// physics. The solver is TinyNeDO v3, from the package NeuralClothUnity.
    ///
    /// Lifecycle: <see cref="CreateAsync"/> takes the clothes out of the skinned mesh and gives them meshes of their own.
    /// <see cref="Step"/> runs once in each frame, after the bones moved. <see cref="Dispose"/> puts the clothes back, so
    /// the MMD physics moves them again.
    ///
    /// Call stack:
    ///
    /// MmdAvatarHost.ApplyCharacter
    ///   -> <see cref="Step"/>
    ///     -> <see cref="ReadPose"/> (the pinned cloth and the capsules)
    ///     -> <see cref="Solve"/> (NeuralClothUnity)
    ///     -> <see cref="DressParts"/> (<c>ClothDress.compute</c>)
    ///     -> <see cref="Look"/> (a broken cloth starts again)
    /// </summary>
    internal sealed class MmdCloth : IDisposable
    {
        /// <summary>A PMX unit is 8 cm of a person, and the loader makes it 10 cm. The solver learned the motion of cloth at the size of a person.</summary>
        private const float MetersPerUnit = 0.8f;

        /// <summary>
        /// The solver runs this many times for each picture. One run is about 6 ms on an RTX 5080. With one run, the sleeves
        /// slide off the hands when the arms go up.
        /// </summary>
        private const int RunsPerPicture = 2;

        /// <summary>
        /// The cloth first moves by this share of the motion of its bones, and then the solver runs. Without this step, two
        /// runs are not enough for a fast arm.
        /// </summary>
        private const float CarryShare = 0.7f;

        /// <summary>The mass of the cloth in kilograms for each square meter.</summary>
        private const float Density = 0.2f;

        private const float Bending = 1.2e-4f;

        /// <summary>
        /// The cloth starts at the rest pose and moves to the pose of the model in this time. In the rest pose, the arms are
        /// away from the hips. A start in a pose with hanging arms has the sleeves inside the skirt, and the solver cannot
        /// pull them apart.
        /// </summary>
        private const float WarmUpSeconds = 1f;

        /// <summary>The clothes go over from the MMD physics to the cloth, or back, in this time.</summary>
        private const float FadeSeconds = 0.3f;

        /// <summary>The stage looks for a broken cloth once in this many frames.</summary>
        private const int FramesPerLook = 20;

        /// <summary>
        /// The new meshes of the clothes lie over the old clothes for this many frames. A new mesh can miss its first frame,
        /// and without the overlap the model lost its clothes for that frame.
        /// </summary>
        private const int OverlapFrames = 3;

        private static readonly int ClothVerticesId = Shader.PropertyToID("_ClothVertices");
        private static readonly int SkirtColumnsId = Shader.PropertyToID("_SkirtColumns");
        private static readonly int SkirtRowsId = Shader.PropertyToID("_SkirtRows");
        private static readonly int PinnedRowsId = Shader.PropertyToID("_PinnedRows");
        private static readonly int SolverPositionsId = Shader.PropertyToID("_SolverPositions");
        private static readonly int MovesId = Shader.PropertyToID("_Moves");
        private static readonly int PositionsId = Shader.PropertyToID("_Positions");
        private static readonly int NormalsId = Shader.PropertyToID("_Normals");
        private static readonly int RoomId = Shader.PropertyToID("_Room");
        private static readonly int FoundRoomId = Shader.PropertyToID("_FoundRoom");
        private static readonly int DressedId = Shader.PropertyToID("_Dressed");
        private static readonly int ClothId = Shader.PropertyToID("_Cloth");
        private static readonly int VerticesId = Shader.PropertyToID("_Vertices");
        private static readonly int BonesId = Shader.PropertyToID("_Bones");
        private static readonly int VertexCountId = Shader.PropertyToID("_VertexCount");
        private static readonly int CapsulesId = Shader.PropertyToID("_Capsules");
        private static readonly int CapsuleCountId = Shader.PropertyToID("_CapsuleCount");
        private static readonly int LegCountId = Shader.PropertyToID("_LegCount");
        private static readonly int SkinPointsId = Shader.PropertyToID("_SkinPoints");
        private static readonly int SkinCountId = Shader.PropertyToID("_SkinCount");
        private static readonly int MovedSkinId = Shader.PropertyToID("_MovedSkin");
        private static readonly int SkinId = Shader.PropertyToID("_Skin");
        private static readonly int ClothWeightId = Shader.PropertyToID("_ClothWeight");
        private static readonly int ToModelId = Shader.PropertyToID("_ToModel");
        private static readonly int OutputId = Shader.PropertyToID("_Output");
        private static readonly int StrideId = Shader.PropertyToID("_Stride");
        private static readonly int PositionOffsetId = Shader.PropertyToID("_PositionOffset");
        private static readonly int NormalOffsetId = Shader.PropertyToID("_NormalOffset");

        private readonly SimulationSettings _settings = new SimulationSettings
        {
            Mu = 30,
            Ka = 30,
            Damping = 0.3f,
            ContactRadius = 0.008f,
            QueryRadius = 0.024f,

            // The stage has no cloth on the floor, so the floor lies far below the feet.
            FloorY = -5,
        };

        private readonly ClothOutfit _outfit;
        private readonly Transform _root;
        private readonly Transform[] _boneTransforms;
        private readonly Matrix4x4[] _bindposes;
        private readonly Vector3[] _joints;
        private readonly int[] _usedBones;
        private readonly int[] _skirtBones;
        private readonly ClothFrame _frame = new ClothFrame();
        private readonly ClothWatch _watch;
        private readonly ClothArms _arms = new ClothArms();
        private readonly System.Numerics.Vector3[] _leftArm;
        private readonly System.Numerics.Vector3[] _rightArm;
        private readonly Pace _pace = new Pace();
        private readonly ClothPaceWatch _paceWatch = new ClothPaceWatch();
        private readonly SkinnedMeshRenderer _model;
        private readonly List<Part> _parts = new List<Part>();
        private readonly List<GraphicsBuffer> _buffers = new List<GraphicsBuffer>();
        private readonly List<CapsuleInput> _capsules = new List<CapsuleInput>();
        private readonly Matrix4x4[] _boneMatrices;

        /// <summary>The same matrices on their way from the rest pose, for the start of the cloth.</summary>
        private readonly Matrix4x4[] _clothMatrices;
        private readonly Vector4[] _moves;
        private readonly Vector4[] _capsuleData;
        private readonly float[] _targets;
        private readonly int _pinnedRows;
        private float[] _pose;
        private float[] _lastPose;
        private Vector3[] _ends;

        // The capsules at the moment of the look, because the numbers of the solver come some pictures later.
        private readonly System.Numerics.Vector3[] _looked;
        private Vector3[] _lastEnds;
        private CutClothes _cut;
        private int _framesUntilCut = OverlapFrames;
        private GpuCloth _solver;
        private ComputeShader _shader;
        private int _carryKernel;
        private int _coverArmsKernel;
        private int _findRoomKernel;
        private int _makeRoomKernel;
        private int _moveSkinKernel;
        private int _dressKernel;
        private GraphicsBuffer _moveBuffer;
        private GraphicsBuffer _roomBuffer;
        private GraphicsBuffer _dressedBuffer;
        private GraphicsBuffer _boneBuffer;
        private GraphicsBuffer _capsuleBuffer;

        /// <summary>The time since the start of the cloth, or a negative number before the start.</summary>
        private float _age = -1f;
        private bool _untangles;

        /// <summary>0 while the MMD physics moves the clothes, and 1 while the cloth does.</summary>
        private float _share;
        private bool _looking;
        private bool _disposed;
        private int _framesUntilLook = FramesPerLook;

        private MmdCloth(ClothOutfit outfit, MmdUnityModelInstance instance)
        {
            _outfit = outfit;
            _root = instance.Root.transform;
            _model = instance.SkinnedMeshRenderer;
            _boneTransforms = instance.BoneTransforms;
            _bindposes = instance.Mesh.bindposes;
            _joints = Array.ConvertAll(_bindposes, bind => (Vector3)bind.inverse.GetColumn(3) * MetersPerUnit);
            _watch = new ClothWatch(outfit);
            _usedBones = outfit.Bones
                .Append(outfit.HipBone)
                .Concat(outfit.Capsules.Select(capsule => capsule.Bone))
                .Concat(outfit.Skin.SelectMany(point => new[] { point.Bone0, point.Bone1, point.Bone2, point.Bone3 }))
                .Concat(outfit.Parts.SelectMany(part => part.Vertices).SelectMany(vertex => new[] { vertex.Bone0, vertex.Bone1, vertex.Bone2, vertex.Bone3 }))
                .Distinct()
                .ToArray();
            _skirtBones = _usedBones.Where(bone => outfit.SkirtBones[bone]).ToArray();
            _boneMatrices = new Matrix4x4[_boneTransforms.Length];
            Array.Fill(_boneMatrices, Matrix4x4.identity);
            _clothMatrices = new Matrix4x4[_boneTransforms.Length];
            _moves = new Vector4[outfit.Rest.Length];
            _capsuleData = new Vector4[outfit.Capsules.Length * 2];
            _targets = new float[outfit.Rest.Length * 3];
            _pose = new float[_targets.Length];
            _lastPose = new float[_targets.Length];
            _ends = new Vector3[outfit.Capsules.Length * 2];
            _looked = new System.Numerics.Vector3[_ends.Length];
            _lastEnds = new Vector3[_ends.Length];
            _leftArm = new System.Numerics.Vector3[outfit.Capsules.Length - outfit.LegCapsules];
            _rightArm = new System.Numerics.Vector3[_leftArm.Length];
            _pinnedRows = outfit.Pinned.Take(outfit.SkirtVertices).Count(pinned => pinned) / outfit.SkirtColumns;
            try
            {
                CreateSolver();
                foreach (ClothPart part in outfit.Parts)
                {
                    _parts.Add(new Part(part, _model, _root));
                }
            }
            catch
            {
                Dispose();
                throw;
            }
        }

        /// <summary>The angle that the arms open by. A model with a wide skirt needs a larger one.</summary>
        public float ArmOpenDegrees => _outfit.ArmOpenDegrees * ArmOpening;

        /// <summary>How far the arms are open: 0 at the first start of the cloth, and 1 after its warm-up. A later start keeps them open.</summary>
        private float ArmOpening { get; set; }

        /// <summary>True after the cloth broke too often. The owner of this object then disposes it.</summary>
        public bool Failed { get; private set; }

        /// <summary>
        /// Makes the cloth of a model. The model can already move, because the rest pose comes from its mesh.
        ///
        /// Returns:
        /// - The cloth, or null when the model has no clothes that fit, or when this GPU cannot run the solver. The log
        ///   then tells the cause.
        /// </summary>
        /// <param name="isCurrent">Tells whether the model is still on the stage after the slow part.</param>
        public static async Task<MmdCloth> CreateAsync(MmdUnityModelInstance instance, IReadOnlyList<string> boneNames, Func<bool> isCurrent)
        {
            if (instance.SkinnedMeshRenderer == null)
            {
                return null;
            }

            if (!GpuCloth.Supported)
            {
                Debug.LogWarning($"[Airi] The cloth needs Direct3D 12 with compute shaders, and this stage runs on {SystemInfo.graphicsDeviceType}. The MMD physics moves the clothes.");
                return null;
            }

            ClothSource source = ReadSource(instance, boneNames);
            string report = null;
            ClothOutfit outfit = await Task.Run(() => ClothTailor.TryMake(source, out report));
            if (!isCurrent())
            {
                return null;
            }

            if (outfit == null)
            {
                Debug.Log($"[Airi] This model has no clothes for the cloth solver. {report} The MMD physics moves the clothes.");
                return null;
            }

            var cloth = new MmdCloth(outfit, instance);
            Debug.Log($"[Airi] The cloth moves {string.Join(", ", outfit.Parts.Select(part => $"{part.Name} ({part.Vertices.Length} vertices)"))} with {outfit.Rest.Length} cloth vertices and {outfit.Capsules.Length} capsules. {report}");
            return cloth;
        }

        /// <summary>Moves the clothes to the pose of this frame. Call it after the bones moved.</summary>
        /// <param name="rests">
        /// True for a pose that the cloth cannot take, for example a sit with the hands on the skirt. The clothes then go
        /// over to the MMD physics, and the solver stops. Arms that meet and a slow stage have the same effect.
        /// </param>
        public void Step(float deltaSeconds, bool rests)
        {
            rests |= (_arms.Meet && _outfit.Rest.Length > _outfit.SkirtVertices) || _untangles || _paceWatch.Rests;
            if (_paceWatch.Count(deltaSeconds, _age >= 0))
            {
                Debug.Log($"[Airi] The stage draws fewer than {ClothPaceWatch.SlowestPace} pictures each second. The MMD physics moves the clothes for {_paceWatch.RestSeconds} seconds.");
            }

            if (_cut == null && --_framesUntilCut < 0)
            {
                _cut = new CutClothes(_model, _outfit);
            }

            float seconds = ClothPacing.StepSeconds(deltaSeconds);
            float scale = MetersPerUnit / _root.lossyScale.x;
            if (!_frame.Follow(ToCore(_root.position * scale), ToCore(_root.rotation)))
            {
                StartAgain();
            }

            _share = Mathf.MoveTowards(_share, !rests && _age >= WarmUpSeconds ? 1 : 0, seconds / FadeSeconds);
            if (rests && _share == 0)
            {
                _age = -1f;
                _untangles = false;
                ReadPose(1);
                DressParts();
                return;
            }

            bool starts = _age < 0;
            _age = starts ? 0 : _age + seconds;
            float warmth = Mathf.SmoothStep(0, 1, _age / WarmUpSeconds);
            ArmOpening = Mathf.Max(ArmOpening, warmth);
            ReadPose(warmth);
            if (starts)
            {
                _solver.ResetPositions(_pose);
            }
            else
            {
                Carry();
                Solve(seconds);
            }

            DressParts();
            Look();
            (_pose, _lastPose) = (_lastPose, _pose);
            (_ends, _lastEnds) = (_lastEnds, _ends);
        }

        /// <summary>Hands the clothes to the MMD physics at once. The next step starts the cloth from the rest pose.</summary>
        private void StartAgain()
        {
            _age = -1f;
            _share = 0;
        }

        public void Dispose()
        {
            _disposed = true;
            foreach (Part part in _parts)
            {
                part.Dispose();
            }

            foreach (GraphicsBuffer buffer in _buffers)
            {
                buffer.Dispose();
            }

            _parts.Clear();
            _buffers.Clear();
            _solver?.Dispose();
            _solver = null;
            if (_shader != null)
            {
                Object.Destroy(_shader);
                _shader = null;
            }

            _cut?.Dispose();
            _pace.Dispose();
        }

        private static ClothSource ReadSource(MmdUnityModelInstance instance, IReadOnlyList<string> boneNames)
        {
            Mesh mesh = instance.Mesh;
            var triangles = new List<int>();
            var materials = new List<int>();
            for (int material = 0; material < mesh.subMeshCount; material++)
            {
                int[] indices = mesh.GetTriangles(material);
                triangles.AddRange(indices);
                materials.AddRange(Enumerable.Repeat(material, indices.Length / 3));
            }

            BoneWeight[] skin = mesh.boneWeights;
            var bones = new int[skin.Length * 4];
            var weights = new float[skin.Length * 4];
            for (int vertex = 0; vertex < skin.Length; vertex++)
            {
                BoneWeight weight = skin[vertex];
                int slot = vertex * 4;
                (bones[slot], bones[slot + 1], bones[slot + 2], bones[slot + 3]) = (weight.boneIndex0, weight.boneIndex1, weight.boneIndex2, weight.boneIndex3);
                (weights[slot], weights[slot + 1], weights[slot + 2], weights[slot + 3]) = (weight.weight0, weight.weight1, weight.weight2, weight.weight3);
            }

            var bonesByTransform = new Dictionary<Transform, int>();
            for (int bone = 0; bone < instance.BoneTransforms.Length; bone++)
            {
                bonesByTransform[instance.BoneTransforms[bone]] = bone;
            }

            var swings = new bool[boneNames.Count];
            var bodies = new List<ClothBody>();
            foreach (MmdUnityPhysicsBody body in instance.PhysicsBodies.Where(body => body.BoneIndex >= 0 && body.BoneIndex < swings.Length))
            {
                if (body.PhysicsKind == "static")
                {
                    bodies.Add(ToClothBody(body));
                }
                else
                {
                    swings[body.BoneIndex] = true;
                }
            }

            return new ClothSource
            {
                Positions = Array.ConvertAll(mesh.vertices, point => ToCore(point * MetersPerUnit)),
                Normals = Array.ConvertAll(mesh.normals, ToCore),
                Triangles = triangles.ToArray(),
                Materials = materials.ToArray(),
                Bones = bones,
                Weights = weights,
                BoneNames = boneNames.ToArray(),
                Parents = Array.ConvertAll(instance.BoneTransforms, bone => bone.parent != null && bonesByTransform.TryGetValue(bone.parent, out int parent) ? parent : -1),
                Swings = swings,
                Joints = Array.ConvertAll(mesh.bindposes, bind => ToCore((Vector3)bind.inverse.GetColumn(3) * MetersPerUnit)),
                Bodies = bodies.ToArray(),
            };
        }

        /// <summary>The shape at rest in the frame of the model root. The component keeps the numbers of the PMX file.</summary>
        private static ClothBody ToClothBody(MmdUnityPhysicsBody body)
        {
            const float scale = MmdAvatarHost.ImportScale * MetersPerUnit;
            Vector3 angles = body.DescriptorRotation * Mathf.Rad2Deg;
            Quaternion turn = Quaternion.AngleAxis(angles.z, Vector3.forward) * Quaternion.AngleAxis(angles.y, Vector3.up) * Quaternion.AngleAxis(angles.x, Vector3.right);
            return new ClothBody(
                body.BoneIndex,
                body.ShapeType switch
                {
                    "sphere" => ClothBodyShape.Ball,
                    "box" => ClothBodyShape.Box,
                    _ => ClothBodyShape.Capsule,
                },
                ToCore(body.DescriptorSize * scale),
                ToCore(MmdCoordinateSpace.MmdToUnityPosition(body.DescriptorPosition) * scale),
                ToCore(MmdCoordinateSpace.MmdToUnityRotation(turn)));
        }

        private void CreateSolver()
        {
            ClothMesh mesh = ClothMeshBuilder.Build(
                _outfit.Rest.SelectMany(point => new[] { point.X, point.Y, point.Z }).ToArray(),
                Array.ConvertAll(_outfit.Triangles, corner => (uint)corner),
                Array.ConvertAll(_outfit.Pinned, pinned => pinned ? 1f : 0f),
                Density,
                Bending);
            _solver = new GpuCloth(mesh);

            _shader = Object.Instantiate(Resources.Load<ComputeShader>("AiriCloth/ClothDress"));
            _carryKernel = _shader.FindKernel("Carry");
            _coverArmsKernel = _shader.FindKernel("CoverArms");
            _findRoomKernel = _shader.FindKernel("FindRoom");
            _makeRoomKernel = _shader.FindKernel("MakeRoom");
            _moveSkinKernel = _shader.FindKernel("MoveSkin");
            _dressKernel = _shader.FindKernel("Dress");
            _shader.SetInt(ClothVerticesId, _outfit.Rest.Length);
            _shader.SetInt(SkirtColumnsId, _outfit.SkirtColumns);
            _shader.SetInt(SkirtRowsId, _outfit.SkirtRows);
            _shader.SetInt(PinnedRowsId, _pinnedRows);
            _shader.SetInt(LegCountId, _outfit.LegCapsules);
            _shader.SetInt(CapsuleCountId, _outfit.Capsules.Length);
            _shader.SetInt(SkinCountId, _outfit.Skin.Length);

            _moveBuffer = CreateBuffer(_moves.Length, 16);
            _roomBuffer = CreateBuffer(_outfit.SkirtVertices, 16);
            _dressedBuffer = CreateBuffer(_moves.Length, 16);
            _boneBuffer = CreateBuffer(_boneMatrices.Length, 64);
            _capsuleBuffer = CreateBuffer(_capsuleData.Length, 16);
            GraphicsBuffer skinPoints = CreateBuffer(Math.Max(1, _outfit.Skin.Length), Marshal.SizeOf<ClothSkinPoint>());
            skinPoints.SetData(_outfit.Skin);
            GraphicsBuffer movedSkin = CreateBuffer(Math.Max(1, _outfit.Skin.Length) * 2, 16);

            _shader.SetBuffer(_carryKernel, SolverPositionsId, _solver.PositionBuffer);
            _shader.SetBuffer(_carryKernel, MovesId, _moveBuffer);
            _shader.SetBuffer(_coverArmsKernel, PositionsId, _solver.PositionBuffer);
            _shader.SetBuffer(_coverArmsKernel, NormalsId, _solver.NormalBuffer);
            _shader.SetBuffer(_coverArmsKernel, CapsulesId, _capsuleBuffer);
            _shader.SetBuffer(_coverArmsKernel, DressedId, _dressedBuffer);
            _shader.SetBuffer(_findRoomKernel, ClothId, _dressedBuffer);
            _shader.SetBuffer(_findRoomKernel, PositionsId, _solver.PositionBuffer);
            _shader.SetBuffer(_findRoomKernel, NormalsId, _solver.NormalBuffer);
            _shader.SetBuffer(_findRoomKernel, RoomId, _roomBuffer);
            _shader.SetBuffer(_makeRoomKernel, PositionsId, _solver.PositionBuffer);
            _shader.SetBuffer(_makeRoomKernel, FoundRoomId, _roomBuffer);
            _shader.SetBuffer(_makeRoomKernel, DressedId, _dressedBuffer);
            _shader.SetBuffer(_moveSkinKernel, SkinPointsId, skinPoints);
            _shader.SetBuffer(_moveSkinKernel, BonesId, _boneBuffer);
            _shader.SetBuffer(_moveSkinKernel, MovedSkinId, movedSkin);
            _shader.SetBuffer(_dressKernel, SkinId, movedSkin);
            _shader.SetBuffer(_dressKernel, NormalsId, _solver.NormalBuffer);
            _shader.SetBuffer(_dressKernel, ClothId, _dressedBuffer);
            _shader.SetBuffer(_dressKernel, BonesId, _boneBuffer);
            _shader.SetBuffer(_dressKernel, CapsulesId, _capsuleBuffer);
        }

        private GraphicsBuffer CreateBuffer(int count, int stride)
        {
            var buffer = new GraphicsBuffer(GraphicsBuffer.Target.Structured, count, stride);
            _buffers.Add(buffer);
            return buffer;
        }

        /// <summary>Computes where the bones want each cloth vertex and each capsule, in the frame of the solver.</summary>
        /// <param name="warmth">0 for the rest pose, and 1 for the pose of this frame.</param>
        private void ReadPose(float warmth)
        {
            Matrix4x4 toModel = _root.worldToLocalMatrix;
            Matrix4x4 toSolver = Matrix4x4.TRS(ToUnity(_frame.RootPosition), ToUnity(_frame.RootRotation), Vector3.one);
            foreach (int bone in _usedBones)
            {
                Matrix4x4 move = toModel * _boneTransforms[bone].localToWorldMatrix * _bindposes[bone];
                move.m03 *= MetersPerUnit;
                move.m13 *= MetersPerUnit;
                move.m23 *= MetersPerUnit;
                _boneMatrices[bone] = toSolver * move;
                if (warmth < 1)
                {
                    Vector3 joint = _joints[bone];
                    move = Matrix4x4.TRS(
                        Vector3.Lerp(joint, move.MultiplyPoint3x4(joint), warmth),
                        Quaternion.Slerp(Quaternion.identity, move.rotation, warmth),
                        Vector3.one) * Matrix4x4.Translate(-joint);
                }

                _clothMatrices[bone] = toSolver * move;
            }

            // The part of the skirt over the pinned rows follows the bones. While the cloth runs, it must follow the hips, as the
            // pinned rows do, and not the bones of the MMD physics.
            Matrix4x4 hips = _boneMatrices[_outfit.HipBone];
            float onHips = Mathf.SmoothStep(0, 1, _share);
            foreach (int bone in _skirtBones)
            {
                for (int slot = 0; slot < 16; slot++)
                {
                    _boneMatrices[bone][slot] = Mathf.Lerp(_boneMatrices[bone][slot], hips[slot], onHips);
                }
            }

            for (int vertex = 0; vertex < _outfit.Rest.Length; vertex++)
            {
                Vector3 rest = ToUnity(_outfit.Rest[vertex]);
                Vector3 place = Vector3.zero;
                for (int slot = vertex * 4; slot < (vertex * 4) + 4; slot++)
                {
                    if (_outfit.Weights[slot] > 0)
                    {
                        place += _clothMatrices[_outfit.Bones[slot]].MultiplyPoint3x4(rest) * _outfit.Weights[slot];
                    }
                }

                _pose[vertex * 3] = place.x;
                _pose[(vertex * 3) + 1] = place.y;
                _pose[(vertex * 3) + 2] = place.z;
            }

            for (int index = 0; index < _outfit.Capsules.Length; index++)
            {
                ClothCapsule capsule = _outfit.Capsules[index];
                Matrix4x4 bone = _clothMatrices[capsule.Bone];
                _ends[index * 2] = bone.MultiplyPoint3x4(ToUnity(capsule.From));
                _ends[(index * 2) + 1] = bone.MultiplyPoint3x4(ToUnity(capsule.To));
            }

            // The left arm comes first, and each capsule has two ends.
            int firstArm = _outfit.LegCapsules * 2;
            for (int index = 0; index < _leftArm.Length; index++)
            {
                _leftArm[index] = ToCore(_ends[firstArm + index]);
                _rightArm[index] = ToCore(_ends[firstArm + _leftArm.Length + index]);
            }

            _arms.Look(_leftArm, _rightArm);
        }

        /// <summary>Moves the cloth by a share of the motion of its bones, and by the move of the frame.</summary>
        private void Carry()
        {
            Vector3 shift = ToUnity(_frame.Shift);
            for (int index = 0; index < _lastEnds.Length; index++)
            {
                _lastEnds[index] += shift;
            }

            for (int vertex = 0; vertex < _moves.Length; vertex++)
            {
                Vector3 last = At(_lastPose, vertex) + shift;
                _lastPose[vertex * 3] = last.x;
                _lastPose[(vertex * 3) + 1] = last.y;
                _lastPose[(vertex * 3) + 2] = last.z;

                // The solver itself moves the pinned vertices to their bones. A carry would send them past the first of its
                // runs and back.
                _moves[vertex] = _outfit.Pinned[vertex] ? shift : shift + ((At(_pose, vertex) - last) * CarryShare);
            }

            _moveBuffer.SetData(_moves);
            Dispatch(_carryKernel, _moves.Length);
        }

        private void Solve(float seconds)
        {
            for (int run = 1; run <= RunsPerPicture; run++)
            {
                float share = (float)run / RunsPerPicture;
                for (int index = 0; index < _targets.Length; index++)
                {
                    _targets[index] = _lastPose[index] + ((_pose[index] - _lastPose[index]) * share);
                }

                _capsules.Clear();
                for (int index = 0; index < _outfit.Capsules.Length; index++)
                {
                    int from = index * 2;
                    Vector3 velocity = (_ends[from] + _ends[from + 1] - _lastEnds[from] - _lastEnds[from + 1]) / (2 * seconds);
                    _capsules.Add(new CapsuleInput(
                        Vector3.Lerp(_lastEnds[from], _ends[from], share),
                        Vector3.Lerp(_lastEnds[from + 1], _ends[from + 1], share),
                        _outfit.Capsules[index].Radius,
                        velocity));
                }

                _solver.SetPins(_targets);
                _solver.SetCapsules(_capsules);
                _solver.Step(seconds / RunsPerPicture, ClothQuality.Medium, _settings);
            }
        }

        private void DressParts()
        {
            for (int index = 0; index < _outfit.Capsules.Length; index++)
            {
                Vector3 from = _ends[index * 2];
                _capsuleData[index * 2] = new Vector4(from.x, from.y, from.z, _outfit.Capsules[index].CoveredRadius);
                _capsuleData[(index * 2) + 1] = _ends[(index * 2) + 1];
            }

            _capsuleBuffer.SetData(_capsuleData);
            _boneBuffer.SetData(_boneMatrices);
            _solver.BuildNormals();
            Dispatch(_coverArmsKernel, _outfit.Rest.Length - _outfit.SkirtVertices);
            Dispatch(_findRoomKernel, _outfit.SkirtVertices);
            Dispatch(_makeRoomKernel, _outfit.SkirtVertices);
            Dispatch(_moveSkinKernel, _outfit.Skin.Length);

            Matrix4x4 toModel = Matrix4x4.Scale(Vector3.one / MetersPerUnit)
                * Matrix4x4.TRS(ToUnity(_frame.RootPosition), ToUnity(_frame.RootRotation), Vector3.one).inverse;
            _shader.SetMatrix(ToModelId, toModel);
            _shader.SetFloat(ClothWeightId, Mathf.SmoothStep(0, 1, _share));
            foreach (Part part in _parts)
            {
                _shader.SetBuffer(_dressKernel, VerticesId, part.Vertices);
                _shader.SetBuffer(_dressKernel, OutputId, part.Output);
                _shader.SetInt(VertexCountId, part.VertexCount);
                _shader.SetInt(StrideId, part.Stride);
                _shader.SetInt(PositionOffsetId, part.PositionOffset);
                _shader.SetInt(NormalOffsetId, part.NormalOffset);
                Dispatch(_dressKernel, part.VertexCount);
            }
        }

        /// <summary>
        /// Looks for a broken cloth. The positions come from the GPU a few frames later, so the picture does not wait for
        /// them.
        /// </summary>
        private void Look()
        {
            if (_looking || --_framesUntilLook > 0)
            {
                return;
            }

            _looking = true;
            _framesUntilLook = FramesPerLook;
            for (int index = 0; index < _ends.Length; index++)
            {
                _looked[index] = ToCore(_ends[index]);
            }

            AsyncGPUReadback.Request(_solver.PositionBuffer, request =>
            {
                _looking = false;
                if (_disposed || request.hasError)
                {
                    return;
                }

                switch (_watch.Judge(request.GetData<float>().AsReadOnlySpan(), _looked, Time.realtimeSinceStartupAsDouble))
                {
                    case ClothVerdict.Untangle:
                        _untangles = true;
                        break;
                    case ClothVerdict.StartAgain:
                        Debug.LogWarning("[Airi] The cloth broke, so it starts again.");
                        StartAgain();
                        break;
                    case ClothVerdict.GiveUp:
                        Debug.LogWarning("[Airi] The cloth broke too often. The MMD physics moves the clothes again.");
                        Failed = true;
                        break;
                    default:
                        break;
                }
            });
        }

        private void Dispatch(int kernel, int count)
        {
            // An outfit can have no skirt or no sleeves, and Unity refuses a run without groups.
            if (count > 0)
            {
                _shader.Dispatch(kernel, (count + 63) / 64, 1, 1);
            }
        }

        private static Vector3 At(float[] values, int vertex)
        {
            return new Vector3(values[vertex * 3], values[(vertex * 3) + 1], values[(vertex * 3) + 2]);
        }

        private static System.Numerics.Vector3 ToCore(Vector3 value)
        {
            return new System.Numerics.Vector3(value.x, value.y, value.z);
        }

        private static System.Numerics.Quaternion ToCore(Quaternion value)
        {
            return new System.Numerics.Quaternion(value.x, value.y, value.z, value.w);
        }

        private static Vector3 ToUnity(System.Numerics.Vector3 value)
        {
            return new Vector3(value.X, value.Y, value.Z);
        }

        private static Quaternion ToUnity(System.Numerics.Quaternion value)
        {
            return new Quaternion(value.X, value.Y, value.Z, value.W);
        }

        /// <summary>Holds the stage at about 60 pictures each second, and gives the old rate back at the end.</summary>
        private sealed class Pace : IDisposable
        {
            private readonly int _vSyncCount = QualitySettings.vSyncCount;
            private readonly int _targetFrameRate = Application.targetFrameRate;

            public Pace()
            {
                // The spatial reality display runs without the sync of the monitor, so a timer holds its rate.
                if (_vSyncCount > 0)
                {
                    QualitySettings.vSyncCount = ClothPacing.RefreshesPerPicture(Screen.currentResolution.refreshRateRatio.value);
                }
                else
                {
                    Application.targetFrameRate = ClothPacing.PicturesPerSecond;
                }
            }

            public void Dispose()
            {
                QualitySettings.vSyncCount = _vSyncCount;
                Application.targetFrameRate = _targetFrameRate;
            }
        }

        /// <summary>
        /// Takes the triangles of the clothes out of the skinned mesh, and ties the hem of the jacket to the hips.
        /// <see cref="Dispose"/> puts both back.
        /// </summary>
        private sealed class CutClothes : IDisposable
        {
            private readonly Mesh _mesh;
            private readonly Dictionary<int, int[]> _triangles = new Dictionary<int, int[]>();
            private readonly BoneWeight[] _weights;

            public CutClothes(SkinnedMeshRenderer renderer, ClothOutfit outfit)
            {
                _mesh = renderer.sharedMesh;
                int first = 0;
                for (int material = 0; material < _mesh.subMeshCount; material++)
                {
                    int[] triangles = _mesh.GetTriangles(material);
                    var kept = new List<int>(triangles.Length);
                    for (int index = 0; index < triangles.Length; index += 3)
                    {
                        if (!outfit.Replaced[first + (index / 3)])
                        {
                            kept.AddRange(new[] { triangles[index], triangles[index + 1], triangles[index + 2] });
                        }
                    }

                    if (kept.Count < triangles.Length)
                    {
                        _triangles.Add(material, triangles);
                        _mesh.SetTriangles(kept, material, false);
                    }

                    first += triangles.Length / 3;
                }

                _weights = _mesh.boneWeights;
                _mesh.boneWeights = _weights.Select((weight, vertex) =>
                {
                    int OnHips(int bone) => outfit.SkirtBones[bone] && !outfit.Loose[vertex] ? outfit.HipBone : bone;
                    weight.boneIndex0 = OnHips(weight.boneIndex0);
                    weight.boneIndex1 = OnHips(weight.boneIndex1);
                    weight.boneIndex2 = OnHips(weight.boneIndex2);
                    weight.boneIndex3 = OnHips(weight.boneIndex3);
                    return weight;
                }).ToArray();
            }

            public void Dispose()
            {
                // The model can leave the stage together with its cloth.
                if (_mesh == null)
                {
                    return;
                }

                foreach (KeyValuePair<int, int[]> entry in _triangles)
                {
                    _mesh.SetTriangles(entry.Value, entry.Key, false);
                }

                _mesh.boneWeights = _weights;
            }
        }

        /// <summary>One piece of the real clothes on the stage. The dress shader writes into its mesh on the GPU.</summary>
        private sealed class Part : IDisposable
        {
            private readonly GameObject _object;
            private readonly Mesh _mesh;

            public Part(ClothPart part, SkinnedMeshRenderer model, Transform root)
            {
                VertexCount = part.Vertices.Length;
                Vertices = new GraphicsBuffer(GraphicsBuffer.Target.Structured, VertexCount, Marshal.SizeOf<ClothVertex>());
                Vertices.SetData(part.Vertices);

                Mesh source = model.sharedMesh;
                _mesh = new Mesh { name = part.Name, indexFormat = IndexFormat.UInt32 };
                _mesh.vertexBufferTarget |= GraphicsBuffer.Target.Raw;
                _mesh.SetVertices(Array.ConvertAll(part.Vertices, vertex => ToUnity(vertex.Position) / MetersPerUnit));
                _mesh.SetNormals(Array.ConvertAll(part.Vertices, vertex => ToUnity(vertex.Normal)));
                CopyTangents(part, source);
                for (int channel = 0; channel < 4; channel++)
                {
                    CopyTextureCoordinates(part, source, channel);
                }

                _mesh.SetTriangles(part.Triangles, 0, false);

                // The loader gives the model wide bounds, so that the physics cannot move a part out of them.
                _mesh.bounds = source.bounds;
                Output = _mesh.GetVertexBuffer(0);
                Stride = _mesh.GetVertexBufferStride(0);
                PositionOffset = _mesh.GetVertexAttributeOffset(VertexAttribute.Position);
                NormalOffset = _mesh.GetVertexAttributeOffset(VertexAttribute.Normal);

                _object = new GameObject($"Cloth {part.Name}", typeof(MeshFilter), typeof(MeshRenderer)) { layer = model.gameObject.layer };
                _object.transform.SetParent(root, false);
                _object.GetComponent<MeshFilter>().sharedMesh = _mesh;
                MeshRenderer renderer = _object.GetComponent<MeshRenderer>();
                renderer.sharedMaterial = model.sharedMaterials[part.Material];
                renderer.renderingLayerMask = model.renderingLayerMask;
                renderer.shadowCastingMode = model.shadowCastingMode;
                renderer.receiveShadows = model.receiveShadows;
                renderer.lightProbeUsage = model.lightProbeUsage;
                renderer.reflectionProbeUsage = model.reflectionProbeUsage;
            }

            public int VertexCount { get; }

            /// <summary>The ties of the clothes to the cloth, for the dress shader.</summary>
            public GraphicsBuffer Vertices { get; }

            /// <summary>The vertex buffer of the mesh.</summary>
            public GraphicsBuffer Output { get; }

            public int Stride { get; }

            public int PositionOffset { get; }

            public int NormalOffset { get; }

            public void Dispose()
            {
                Vertices.Dispose();
                Output.Dispose();
                Object.Destroy(_object);
                Object.Destroy(_mesh);
            }

            private void CopyTextureCoordinates(ClothPart part, Mesh source, int channel)
            {
                var values = new List<Vector4>();
                source.GetUVs(channel, values);
                if (values.Count == 0)
                {
                    return;
                }

                _mesh.SetUVs(channel, Mix(part, values));
            }

            /// <summary>The tangents keep their rest pose. The MMD materials use them only for normal maps.</summary>
            private void CopyTangents(ClothPart part, Mesh source)
            {
                Vector4[] tangents = source.tangents;
                if (tangents.Length > 0)
                {
                    _mesh.SetTangents(Mix(part, tangents));
                }
            }

            /// <summary>Gives each vertex of the part the mix of its three vertices of the model.</summary>
            private static Vector4[] Mix(ClothPart part, IReadOnlyList<Vector4> values)
            {
                var mixed = new Vector4[part.Vertices.Length];
                for (int slot = 0; slot < part.Sources.Length; slot++)
                {
                    mixed[slot / 3] += values[part.Sources[slot]] * part.SourceShares[slot];
                }

                return mixed;
            }
        }
    }
}
