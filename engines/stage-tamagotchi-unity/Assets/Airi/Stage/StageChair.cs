using System;
using System.Collections.Generic;
using System.Linq;
using Airi.Stage.Core;
using UnityEngine;

namespace Airi.Stage
{
    /// <summary>
    /// A chair of the room that rolls, for example the chair at the desk of the commentary. The room import takes it out
    /// of the static batch, because a part of a static batch cannot move.
    ///
    /// Use it through <see cref="StageRoom.ChairOf"/>. The room moves each chair once each frame.
    /// </summary>
    public sealed class StageChair
    {
        private readonly StageRoomChair _chair;
        private readonly Transform _part;
        private readonly Vector3 _home;
        private readonly Vector3 _back;

        /// <summary>The box that hides her from the camera, or null. It rolls with the chair.</summary>
        private readonly Transform _box;

        private readonly Vector3 _boxHome;
        private readonly StageChairRoll _roll = new StageChairRoll();

        private StageChair(StageRoomPlace place, Transform part, Transform box)
        {
            _chair = place.Chair;
            _part = part;
            _home = part.position;
            _back = Quaternion.Euler(0f, (float)place.FacingDegrees, 0f) * Vector3.back;
            _box = box;
            _boxHome = box != null ? box.position : Vector3.zero;
        }

        /// <summary>
        /// Finds the chair of a place in the room.
        ///
        /// Returns:
        /// - The chair, or null when the place has none, or when it cannot move. The log has the cause.
        /// </summary>
        public static StageChair Find(StageRoomPlace place, IEnumerable<MeshRenderer> parts, IEnumerable<BoxCollider> boxes)
        {
            if (place.Chair == null || place.Seat == null)
            {
                return null;
            }

            MeshRenderer part = PartOf(place, parts);
            if (part == null)
            {
                Debug.LogWarning($"[Airi] The room has no chair {place.Chair.ObjectName}, so she sits down at {place.Name} through the desk.");
                return null;
            }

            if (part.isPartOfStaticBatch)
            {
                Debug.LogWarning($"[Airi] The chair {part.name} is a fixed part of the room, so it cannot roll. Import the room again.");
                return null;
            }

            BoxCollider box = boxes.FirstOrDefault(candidate => candidate.name == part.name && part.bounds.Contains(candidate.transform.position));
            Debug.Log($"[Airi] The chair {part.name} rolls {place.Chair.PullBack:F2} m back before she sits down at {place.Name}.");
            return new StageChair(place, part.transform, box != null ? box.transform : null);
        }

        /// <summary>
        /// Gives the object of the chair of a place, or null. Chairs at one table can share a name, so the one at the seat
        /// counts.
        /// </summary>
        public static MeshRenderer PartOf(StageRoomPlace place, IEnumerable<MeshRenderer> parts)
        {
            StagePoint seat = place.Seat.Value;
            var point = new Vector3((float)seat.X, (float)seat.Y, (float)seat.Z);
            return parts
                .Where(part => part.name == place.Chair.ObjectName)
                .OrderBy(part => (part.bounds.center - point).sqrMagnitude)
                .FirstOrDefault();
        }

        /// <summary>Where the chair stands now, from its place at the desk.</summary>
        public Vector3 Shift => _back * (float)_roll.Offset;

        /// <summary>Where the chair stands when she sits down or gets up, from its place at the desk.</summary>
        public Vector3 SitShift => _back * (float)_chair.PullBack;

        /// <summary>Whether the chair stands at the end of its last roll.</summary>
        public bool Arrived => _roll.Arrived;

        /// <summary>Whether the chair stands at its place at the desk.</summary>
        public bool AtDesk => _roll.Arrived && _roll.Offset == 0;

        /// <summary>Rolls the chair back to its place at the desk.</summary>
        public void RollToDesk() => _roll.RollTo(0);

        /// <summary>Rolls the chair to the point where she sits down and gets up.</summary>
        public void RollToSit() => _roll.RollTo(_chair.PullBack);

        /// <summary>Rolls the chair out of her way, so she can walk between the chair and the desk.</summary>
        public void RollAway() => _roll.RollTo(_chair.PullBack + StageChairRoll.WalkRoom);

        /// <summary>Moves the chair. It runs once each frame.</summary>
        public void Tick(float deltaSeconds)
        {
            _roll.Update(deltaSeconds);
            _part.position = _home + Shift;
            if (_box != null)
            {
                _box.position = _boxHome + Shift;
            }
        }
    }
}
