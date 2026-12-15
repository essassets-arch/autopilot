using System;
using System.IO;
using ESS.PublisherSDK.Security;

namespace ESS.PublisherSDK.Configuration
{
    public interface IConfigCacheStore
    {
        string ReadLastKnownGood();
        void WriteLastKnownGood(string rawEnvelopeJson);
        void Clear();
    }

    public sealed class FileConfigCacheStore : IConfigCacheStore
    {
        private readonly string _filePath;

        public FileConfigCacheStore(string filePath)
        {
            _filePath = filePath;
        }

        public string ReadLastKnownGood()
        {
            if (!File.Exists(_filePath)) return null;
            return File.ReadAllText(_filePath);
        }

        public void WriteLastKnownGood(string rawEnvelopeJson)
        {
            string dir = Path.GetDirectoryName(_filePath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            File.WriteAllText(_filePath, rawEnvelopeJson);
        }

        public void Clear()
        {
            if (File.Exists(_filePath))
            {
                File.Delete(_filePath);
            }
        }
    }

    public sealed class RemoteConfigManager
    {
        private readonly string _gameKey;
        private readonly string _publicKeyRawBase64;
        private readonly IConfigCacheStore _cacheStore;

        public RemoteConfigEnvelope ActiveEnvelope { get; private set; }
        public long HighestAcceptedVersion { get; private set; }

        public RemoteConfigManager(string gameKey, string publicKeyRawBase64, IConfigCacheStore cacheStore)
        {
            _gameKey = gameKey ?? throw new ArgumentNullException(nameof(gameKey));
            _publicKeyRawBase64 = publicKeyRawBase64 ?? throw new ArgumentNullException(nameof(publicKeyRawBase64));
            _cacheStore = cacheStore ?? throw new ArgumentNullException(nameof(cacheStore));
        }

        public VerificationOutcome LoadCachedLastKnownGood(DateTime utcNow)
        {
            string cachedJson = _cacheStore.ReadLastKnownGood();
            if (string.IsNullOrWhiteSpace(cachedJson))
            {
                return new VerificationOutcome { IsValid = false, FailureStatus = AckStatus.OFFLINE_CACHE, Reason = "No cached configuration present." };
            }

            VerificationOutcome check = ConfigIntegrityVerifier.VerifySignedEnvelope(
                cachedJson,
                _gameKey,
                _publicKeyRawBase64,
                0,
                utcNow);

            if (check.IsValid)
            {
                ActiveEnvelope = check.Envelope;
                HighestAcceptedVersion = Math.Max(HighestAcceptedVersion, check.Envelope.VersionNumber);
            }
            return check;
        }

        public VerificationOutcome ApplyRemoteEnvelopeJson(string rawJson, DateTime utcNow)
        {
            VerificationOutcome check = ConfigIntegrityVerifier.VerifySignedEnvelope(
                rawJson,
                _gameKey,
                _publicKeyRawBase64,
                HighestAcceptedVersion,
                utcNow);

            if (!check.IsValid)
            {
                return check;
            }

            ActiveEnvelope = check.Envelope;
            HighestAcceptedVersion = Math.Max(HighestAcceptedVersion, check.Envelope.VersionNumber);
            _cacheStore.WriteLastKnownGood(rawJson);
            return check;
        }
    }
}
