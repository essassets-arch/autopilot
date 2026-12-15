#if UNITY_5_3_OR_NEWER
using ESS.PublisherSDK.Core;
using UnityEngine;

namespace ESS.PublisherSDK.Editor
{
    [CreateAssetMenu(fileName = "EssPublisherSettings", menuName = "ESS/Publisher SDK Settings")]
    public sealed class EssPublisherSdkSettingsAsset : ScriptableObject
    {
        public EssSdkOptions Options = new EssSdkOptions();
    }
}
#endif
