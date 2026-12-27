using System;

namespace Airi.Stage.Core
{
    /// <summary>
    /// Rolls a chair along one line, from its place at the desk to a point behind it. A desk covers the front of a chair
    /// that stands close to it. So the chair rolls back before the character sits down or gets up, or her body goes
    /// through the desk.
    ///
    /// State: the distance from the place at the desk, and the roll that goes on. It has no Unity reference, so
    /// <c>dotnet</c> tests it.
    /// </summary>
    public sealed class StageChairRoll
    {
        /// <summary>The mean speed of a roll, in meters each second. A person pushes a chair with the feet about this fast.</summary>
        public const double Speed = 0.5;

        /// <summary>A short roll also takes this time, so the chair does not jump.</summary>
        public const double ShortestSeconds = 0.4;

        /// <summary>
        /// The chair rolls this much farther back while she gets up and walks in front of it, in meters. She puts one foot
        /// back as she gets up. Without this room, her legs go through the front of the seat.
        /// </summary>
        public const double WalkRoom = 0.3;

        private double _from;
        private double _target;
        private double _elapsed;
        private double _seconds;

        /// <summary>The distance from the place at the desk, in meters.</summary>
        public double Offset { get; private set; }

        /// <summary>Whether the chair stands at the end of the last roll.</summary>
        public bool Arrived => _elapsed >= _seconds;

        /// <summary>Starts a roll to a distance from the place at the desk. The same distance again changes nothing.</summary>
        public void RollTo(double target)
        {
            if (target == _target)
            {
                return;
            }

            _from = Offset;
            _target = target;
            _elapsed = 0;
            _seconds = Math.Max(ShortestSeconds, Math.Abs(target - _from) / Speed);
        }

        /// <summary>Advances the roll. It starts and ends softly.</summary>
        public void Update(double deltaSeconds)
        {
            if (Arrived)
            {
                return;
            }

            _elapsed += deltaSeconds;
            double share = Math.Min(1.0, _elapsed / _seconds);
            Offset = Arrived ? _target : _from + ((_target - _from) * share * share * (3.0 - (2.0 * share)));
        }
    }
}
