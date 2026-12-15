using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Core;

namespace ESS.PublisherSDK.Diagnostics
{
    public sealed class DiagnosticsClient
    {
        private readonly string _baseUrl;
        private readonly string _gameKey;
        private readonly string _sdkKey;
        private readonly IEssHttpTransport _transport;
        private readonly Queue<string> _recentEvents = new Queue<string>();

        public DiagnosticsClient(string baseUrl, string gameKey, string sdkKey, IEssHttpTransport transport)
        {
            _baseUrl = baseUrl.TrimEnd('/');
            _gameKey = gameKey;
            _sdkKey = sdkKey;
            _transport = transport;
        }

        public void RecordDiagnostic(string message)
        {
            if (_recentEvents.Count >= 100)
            {
                _recentEvents.Dequeue();
            }
            _recentEvents.Enqueue($"[{DateTime.UtcNow:O}] {message}");
        }

        public IReadOnlyCollection<string> GetRecentLogs() => _recentEvents.ToArray();

        public async Task<bool> SendConfigAckAsync(
            string deviceIdHash,
            string appVersion,
            string platform,
            long configVersion,
            AckStatus status,
            string playerId = null)
        {
            var payload = new Dictionary<string, object>
            {
                { "deviceIdHash", deviceIdHash },
                { "appVersion", appVersion },
                { "platform", platform },
                { "configVersion", configVersion },
                { "status", status.ToString() }
            };
            if (!string.IsNullOrEmpty(playerId))
            {
                payload["playerId"] = playerId;
            }

            var headers = new Dictionary<string, string>
            {
                { "x-ess-sdk-key", _sdkKey },
                { "Content-Type", "application/json" }
            };

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/config/ack",
                MiniJson.Serialize(payload),
                headers);

            return res.IsSuccess;
        }

        public async Task<bool> SendHeartbeatAsync(string appVersion, string platform, string unityVersion, long? configVersion = null)
        {
            var payload = new Dictionary<string, object>
            {
                { "appVersion", appVersion },
                { "platform", platform }
            };
            if (!string.IsNullOrEmpty(unityVersion))
            {
                payload["unityVersion"] = unityVersion;
            }
            if (configVersion.HasValue)
            {
                payload["configVersion"] = configVersion.Value;
            }

            var headers = new Dictionary<string, string>
            {
                { "x-ess-sdk-key", _sdkKey },
                { "Content-Type", "application/json" }
            };

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/heartbeat",
                MiniJson.Serialize(payload),
                headers);

            return res.IsSuccess;
        }
    }
}
