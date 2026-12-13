using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace Airi.Stage.Editor
{
    /// <summary>
    /// Turns the output for the Sony spatial reality display on when the Sony plugin is in the project, and off when it
    /// is not.
    ///
    /// The plugin is not in Git, so <c>Airi.Stage.SrDisplay</c> has the define constraint AIRI_SRDISPLAY. Unity reads
    /// this define from <c>Assets/csc.rsp</c>, a file that Git ignores. So each developer gets the output that fits the
    /// plugin on the PC, and the settings of the project in Git do not change.
    /// </summary>
    [InitializeOnLoad]
    public static class StageSrDisplaySwitch
    {
        private const string PluginFolder = "Assets/SRDisplayUnityPlugin";
        private const string ResponseFile = "Assets/csc.rsp";
        private const string DefineLine = "-define:AIRI_SRDISPLAY";

        static StageSrDisplaySwitch()
        {
            Sync();
        }

        /// <summary>Whether the plugin is in the project.</summary>
        public static bool PluginPresent => Directory.Exists(PluginFolder);

        /// <summary>Whether the assemblies of this Editor session have the output for the display.</summary>
        public static bool CompiledWithPlugin
        {
            get
            {
#if AIRI_SRDISPLAY
                return true;
#else
                return false;
#endif
            }
        }

        /// <summary>
        /// Writes the define when the plugin is present, and removes it when it is not. Other lines of the file stay.
        ///
        /// Returns:
        /// - True when the file changed. Unity then compiles the scripts again.
        /// </summary>
        public static bool Sync()
        {
            string[] lines = File.Exists(ResponseFile) ? File.ReadAllLines(ResponseFile) : new string[0];
            bool defined = lines.Any(line => line.Trim() == DefineLine);
            if (defined == PluginPresent)
            {
                return false;
            }

            string[] others = lines.Where(line => line.Trim() != DefineLine && line.Trim().Length > 0).ToArray();
            string[] next = PluginPresent ? others.Append(DefineLine).ToArray() : others;
            if (next.Length == 0)
            {
                File.Delete(ResponseFile);
                File.Delete(ResponseFile + ".meta");
            }
            else
            {
                File.WriteAllLines(ResponseFile, next);
            }

            Debug.Log(PluginPresent
                ? "[Airi] The Sony plugin is in the project, so the output for the spatial reality display compiles."
                : "[Airi] The Sony plugin is not in the project, so the output for the spatial reality display does not compile.");
            AssetDatabase.Refresh();
            return true;
        }
    }
}
