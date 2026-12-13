using System.IO;
using SRD.Utils;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Airi.Stage.SrDisplay.Editor
{
    /// <summary>
    /// Writes the project settings of the Sony plugin that the stage needs. The plugin keeps them in its own folder, so
    /// they stay out of Git with the plugin.
    ///
    /// - The display must be real, because the stage shows the owner's character on it.
    /// - Without a display, the plugin shows an error box and ends the player by default. The stage instead runs with the
    ///   plugin off, uses the window, and tells AIRI in the ready message.
    ///
    /// It runs when the Editor loads and before each build, because a batch run can quit before a delayed call.
    /// </summary>
    [InitializeOnLoad]
    internal sealed class SrDisplayProjectSettings : IPreprocessBuildWithReport
    {
        /// <summary>The path where the plugin reads its settings, from <c>SRDHelper.SRDConstants</c> of the plugin.</summary>
        private const string AssetPath = "Assets/SRDisplayUnityPlugin/Resources/SRDProjectSettings.asset";

        static SrDisplayProjectSettings()
        {
            EditorApplication.delayCall += Apply;
        }

        public int callbackOrder => -100;

        public void OnPreprocessBuild(BuildReport report)
        {
            Apply();
        }

        public static void Apply()
        {
            SRDProjectSettings settings = AssetDatabase.LoadAssetAtPath<SRDProjectSettings>(AssetPath);
            if (settings == null)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(AssetPath));
                // The same values as the default of the plugin, which keeps its own constructor internal.
                settings = ScriptableObject.CreateInstance<SRDProjectSettings>();
                settings.MultiDisplayMode = SRDProjectSettings.MultiSRDMode.SingleDisplay;
                settings.NumberOfDisplays = 2;
                settings.PositionChangeTime = 3f;
                AssetDatabase.CreateAsset(settings, AssetPath);
            }

            if (!settings.RunWithoutSpatialRealityDisplay
                && settings.BehaviorWhenNoSRDisplay == SRDProjectSettings.BehaviorOptionWhenNoSRDisplay.RunWithDisabled)
            {
                return;
            }

            settings.RunWithoutSpatialRealityDisplay = false;
            settings.BehaviorWhenNoSRDisplay = SRDProjectSettings.BehaviorOptionWhenNoSRDisplay.RunWithDisabled;
            EditorUtility.SetDirty(settings);
            AssetDatabase.SaveAssets();
            Debug.Log("[Airi] The Sony plugin now runs with the display only, and a player without the display uses the window.");
        }
    }
}
