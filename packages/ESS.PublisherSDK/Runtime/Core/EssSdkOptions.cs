using System;

namespace ESS.PublisherSDK.Core
{
    [Serializable]
    public sealed class EssSdkOptions
    {
        public string BaseApiUrl = "http://127.0.0.1:4100";
        public string GameKey = string.Empty;
        public string SdkClientKey = string.Empty;

        /// <summary>
        /// Raw 32-byte Ed25519 verification public key encoded in Base64.
        /// NEVER embed a private signing key in client builds.
        /// </summary>
        public string EmbeddedPublicKeyRawBase64 = string.Empty;

        public string AppVersion = "1.0.0";
        public string Platform = "ANDROID";
        public string UnityVersion = "6000.3.29f1";
        public string DeviceIdHash = string.Empty;
        public string CacheFilePath = string.Empty;
        public bool UseTestAdsOnly = false;
        public string UnityGameId = string.Empty;
        public bool UseUnityAdsTestMode = false;

        public void Validate()
        {
            if (string.IsNullOrWhiteSpace(BaseApiUrl))
                throw new ArgumentException("BaseApiUrl is required.");
            if (string.IsNullOrWhiteSpace(GameKey))
                throw new ArgumentException("GameKey is required.");
            if (string.IsNullOrWhiteSpace(SdkClientKey))
                throw new ArgumentException("SdkClientKey is required.");
            if (string.IsNullOrWhiteSpace(EmbeddedPublicKeyRawBase64))
                throw new ArgumentException("EmbeddedPublicKeyRawBase64 is required.");

            byte[] keyBytes = Convert.FromBase64String(EmbeddedPublicKeyRawBase64.Trim());
            if (keyBytes.Length != 32)
            {
                throw new ArgumentException("EmbeddedPublicKeyRawBase64 must decode to an exact 32-byte Ed25519 public key.");
            }
        }
    }
}
