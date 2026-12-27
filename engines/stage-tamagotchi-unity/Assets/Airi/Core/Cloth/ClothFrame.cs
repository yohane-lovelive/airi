using System;
using System.Numerics;

namespace Airi.Stage.Core
{
    /// <summary>
    /// The moving frame of the cloth solver. It follows most of the motion of the model root, so the solver sees only the
    /// rest. A walk of 1 m each second is then a slow pull for the cloth, and few solver steps are enough. With the whole
    /// motion, the cloth broke at the start of a walk.
    ///
    /// All lengths are in meters of a person of about 1.6 m, as in <see cref="ClothSource"/>.
    /// </summary>
    public sealed class ClothFrame
    {
        /// <summary>The share of the root motion that the frame takes.</summary>
        public const float FollowShare = 0.8f;

        /// <summary>A longer step in one frame is a jump to a new place, and not a walk.</summary>
        public const float JumpDistance = 0.5f;

        /// <summary>A larger turn in one frame is a jump too.</summary>
        public const float JumpDegrees = 60f;

        /// <summary>The root can drift from the origin of the frame up to this distance. Then the frame moves to the root.</summary>
        public const float LargestDrift = 4f;

        private Vector3 _position;
        private Quaternion _rotation = Quaternion.Identity;
        private Vector3 _lastRoot;
        private Quaternion _lastRotation = Quaternion.Identity;

        /// <summary>The root of the model in this frame.</summary>
        public Vector3 RootPosition { get; private set; }

        public Quaternion RootRotation { get; private set; } = Quaternion.Identity;

        /// <summary>The move of all cloth in this step, because the frame moved to the root. It is zero in nearly each step.</summary>
        public Vector3 Shift { get; private set; }

        /// <summary>Puts the frame on the root.</summary>
        public void Reset(Vector3 root, Quaternion rotation)
        {
            _position = _lastRoot = root;
            _rotation = _lastRotation = rotation;
            RootPosition = Vector3.Zero;
            RootRotation = Quaternion.Identity;
            Shift = Vector3.Zero;
        }

        /// <summary>
        /// Follows the root to its place of this frame.
        ///
        /// Returns:
        /// - False for a jump. The frame is then on the root, and the cloth needs a new start.
        /// </summary>
        public bool Follow(Vector3 root, Quaternion rotation)
        {
            Vector3 step = root - _lastRoot;
            Quaternion turn = Quaternion.Normalize(rotation * Quaternion.Inverse(_lastRotation));
            double degrees = 2 * Math.Acos(Math.Min(1, Math.Abs(turn.W))) * 180 / Math.PI;
            if (step.Length() > JumpDistance || degrees > JumpDegrees)
            {
                Reset(root, rotation);
                return false;
            }

            // The turn has the root as its center, so a turn on the spot does not throw the frame to the side.
            Quaternion share = Quaternion.Slerp(Quaternion.Identity, turn, FollowShare);
            _position = _lastRoot + (step * FollowShare) + Vector3.Transform(_position - _lastRoot, share);
            _rotation = Quaternion.Normalize(share * _rotation);
            _lastRoot = root;
            _lastRotation = rotation;

            Quaternion back = Quaternion.Inverse(_rotation);
            RootPosition = Vector3.Transform(root - _position, back);
            RootRotation = Quaternion.Normalize(back * rotation);
            Shift = Vector3.Zero;
            if (RootPosition.Length() > LargestDrift)
            {
                Shift = -RootPosition;
                RootPosition = Vector3.Zero;
                _position = root;
            }

            return true;
        }
    }
}
