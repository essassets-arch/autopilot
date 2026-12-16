#if UNITY_EDITOR
using System;
using UnityEditor;
using UnityEngine;

namespace ESS.PublisherSDK.Editor
{
    public static class EssPublisherSetupValidator
    {
        [MenuItem("ESS/Publisher SDK/Validate Configuration")]
        public static void ValidateActiveAssets()
        {
            string[] guids = AssetDatabase.FindAssets("t:EssPublisherSdkSettingsAsset");
            if (guids.Length == 0)
            {
                Debug.LogWarning("[ESS.PublisherSDK] No EssPublisherSdkSettingsAsset found. Create via Assets -> Create -> ESS -> Publisher SDK Settings.");
                return;
            }

            foreach (string guid in guids)
            {
                string path = AssetDatabase.GUIDToAssetPath(guid);
                var asset = AssetDatabase.LoadAssetAtPath<EssPublisherSdkSettingsAsset>(path);
                if (asset == null) continue;

                try
                {
                    if (!string.IsNullOrEmpty(asset.Options.EmbeddedPublicKeyRawBase64) &&
                        asset.Options.EmbeddedPublicKeyRawBase64.Contains("PRIVATE KEY"))
                    {
                        Debug.LogError($"[ESS.PublisherSDK] SECURITY ERROR in {path}: Remove private key material; embed ONLY public verification key!");
                        continue;
                    }
                    asset.Options.Validate();
                    if (Uri.TryCreate(asset.Options.BaseApiUrl.Trim(), UriKind.Absolute, out Uri apiUri) &&
                        !apiUri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase))
                    {
                        Debug.LogError($"[ESS.PublisherSDK] SECURITY WARNING in {path}: BaseApiUrl '{asset.Options.BaseApiUrl}' is not HTTPS. Switch to https:// before building an Android/iOS store release.");
                    }
                    else
                    {
                        Debug.Log($"[ESS.PublisherSDK] Verified configuration in {path} for gameKey '{asset.Options.GameKey}'.");
                    }
                }
                catch (Exception ex)
                {
                    Debug.LogError($"[ESS.PublisherSDK] Invalid configuration in {path}: {ex.Message}");
                }
            }
        }
    }
}
#endif
