using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Core;

namespace ESS.PublisherSDK.Diagnostics
{
    public sealed class PlayerSyncRequest
    {
        public string ExternalPlayerId { get; set; }
        public string DisplayName { get; set; }
        public string LoginProvider { get; set; } = "GUEST"; // GOOGLE | APPLE | FACEBOOK | PHONE | GUEST | CUSTOM
        public string CountryCode { get; set; }
        public int? Level { get; set; }
        public int? Trophies { get; set; }
        public int? Ranking { get; set; }
        public string AppVersion { get; set; }
        public string DeviceId { get; set; }
        public string IpAddress { get; set; }
    }

    public sealed class PlayerSyncResult
    {
        public bool Ok { get; set; }
        public string PlayerId { get; set; }
        public string ExternalPlayerId { get; set; }
        public string IsMutedUntil { get; set; }
        public bool IsShadowMuted { get; set; }
        public long CoinsBalance { get; set; }
        public long GemsBalance { get; set; }
        public long GoldenKeysBalance { get; set; }
        public string Error { get; set; }
    }

    public sealed class LiveTableSyncItem
    {
        public string TableKey { get; set; }
        public string ModeKey { get; set; } = "classic";
        public string Status { get; set; } = "ACTIVE"; // WAITING | ACTIVE | FINISHED | ABORTED
        public int PlayerCount { get; set; }
        public int MaxPlayers { get; set; } = 4;
        public string StartedAtIso { get; set; }
        public string EndedAtIso { get; set; }
    }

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

        public async Task<bool> SendServerPodHeartbeatAsync(
            string podKey,
            string region,
            string status,
            int activePlayers,
            int activeTables,
            string appVersion = null)
        {
            var payload = new Dictionary<string, object>
            {
                { "podKey", podKey },
                { "region", region },
                { "status", status },
                { "activePlayers", activePlayers },
                { "activeTables", activeTables },
            };
            if (!string.IsNullOrEmpty(appVersion))
            {
                payload["appVersion"] = appVersion;
            }

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/pods/heartbeat",
                MiniJson.Serialize(payload),
                BuildHeaders());
            return res.IsSuccess;
        }

        public async Task<bool> SendTelemetryAsync(
            int downloads,
            int matchesPlayed,
            int adsWatched,
            int activePlayers,
            Dictionary<string, int> socialLogins = null)
        {
            var payload = new Dictionary<string, object>
            {
                { "downloads", downloads },
                { "matchesPlayed", matchesPlayed },
                { "adsWatched", adsWatched },
                { "activePlayers", activePlayers },
            };
            if (socialLogins != null && socialLogins.Count > 0)
            {
                var converted = new Dictionary<string, object>();
                foreach (KeyValuePair<string, int> kv in socialLogins)
                {
                    converted[kv.Key] = kv.Value;
                }
                payload["socialLogins"] = converted;
            }

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/telemetry/events",
                MiniJson.Serialize(payload),
                BuildHeaders());
            return res.IsSuccess;
        }

        public async Task<BanCheckResult> CheckBanAsync(string externalPlayerId, string deviceId = null)
        {
            var payload = new Dictionary<string, object>();
            if (!string.IsNullOrEmpty(externalPlayerId))
            {
                payload["externalPlayerId"] = externalPlayerId;
            }
            if (!string.IsNullOrEmpty(deviceId))
            {
                payload["deviceId"] = deviceId;
            }

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/bans/check",
                MiniJson.Serialize(payload),
                BuildHeaders());

            var result = new BanCheckResult();
            if (!res.IsSuccess || string.IsNullOrWhiteSpace(res.Body))
            {
                return result;
            }

            if (MiniJson.Deserialize(res.Body) is Dictionary<string, object> dict)
            {
                if (dict.TryGetValue("banned", out object b) && b is bool bannedBool) result.Banned = bannedBool;
                if (dict.TryGetValue("chatMuted", out object cm) && cm is bool mutedBool) result.ChatMuted = mutedBool;
                if (dict.TryGetValue("chatShadowMuted", out object sm) && sm is bool smBool) result.ChatShadowMuted = smBool;
                if (dict.TryGetValue("bans", out object bansObj) && bansObj is List<object> list && list.Count > 0 &&
                    list[0] is Dictionary<string, object> first && first.TryGetValue("reason", out object reasonObj) && reasonObj != null)
                {
                    result.BanReason = reasonObj.ToString();
                }
            }
            return result;
        }

        public async Task<bool> ReportChatAbuseAsync(
            string reporterPlayerId,
            string reportedPlayerId,
            string reportedPlayerName,
            string tableKey,
            string messageText,
            string reportReason)
        {
            var payload = new Dictionary<string, object>
            {
                { "reporterPlayerId", reporterPlayerId },
                { "reportedPlayerId", reportedPlayerId },
                { "messageText", messageText },
                { "reportReason", reportReason },
            };
            if (!string.IsNullOrEmpty(reportedPlayerName)) payload["reportedPlayerName"] = reportedPlayerName;
            if (!string.IsNullOrEmpty(tableKey)) payload["tableKey"] = tableKey;

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/moderation/report",
                MiniJson.Serialize(payload),
                BuildHeaders());
            return res.IsSuccess;
        }

        public async Task<bool> ReportAdEventAsync(
            string placementKey,
            string adFormat,
            string eventType,
            string adUnitId = null)
        {
            RecordDiagnostic($"AdEvent[{eventType}] {adFormat} placement={placementKey} unit={adUnitId ?? "n/a"}");
            bool countsAsWatched =
                string.Equals(eventType, "IMPRESSION", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(eventType, "REWARDED_COMPLETE", StringComparison.OrdinalIgnoreCase);

            var payload = new Dictionary<string, object>
            {
                { "downloads", 0 },
                { "matchesPlayed", 0 },
                { "adsWatched", countsAsWatched ? 1 : 0 },
                { "activePlayers", 0 },
            };

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/telemetry/events",
                MiniJson.Serialize(payload),
                BuildHeaders());
            return res.IsSuccess;
        }

        public async Task<PlayerSyncResult> SyncPlayerProfileAsync(PlayerSyncRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.ExternalPlayerId))
            {
                return new PlayerSyncResult { Ok = false, Error = "ExternalPlayerId is required." };
            }

            var payload = new Dictionary<string, object>
            {
                { "externalPlayerId", request.ExternalPlayerId.Trim() },
                { "loginProvider", string.IsNullOrWhiteSpace(request.LoginProvider) ? "GUEST" : request.LoginProvider.Trim().ToUpperInvariant() },
            };
            if (!string.IsNullOrWhiteSpace(request.DisplayName)) payload["displayName"] = request.DisplayName.Trim();
            if (!string.IsNullOrWhiteSpace(request.CountryCode)) payload["countryCode"] = request.CountryCode.Trim().ToUpperInvariant();
            if (request.Level.HasValue) payload["level"] = request.Level.Value;
            if (request.Trophies.HasValue) payload["trophies"] = request.Trophies.Value;
            if (request.Ranking.HasValue) payload["ranking"] = request.Ranking.Value;
            if (!string.IsNullOrWhiteSpace(request.AppVersion)) payload["appVersion"] = request.AppVersion.Trim();
            if (!string.IsNullOrWhiteSpace(request.DeviceId)) payload["deviceId"] = request.DeviceId.Trim();
            if (!string.IsNullOrWhiteSpace(request.IpAddress)) payload["ipAddress"] = request.IpAddress.Trim();

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/players/sync",
                MiniJson.Serialize(payload),
                BuildHeaders());

            if (!res.IsSuccess || string.IsNullOrWhiteSpace(res.Body))
            {
                return new PlayerSyncResult
                {
                    Ok = false,
                    ExternalPlayerId = request.ExternalPlayerId,
                    Error = string.IsNullOrWhiteSpace(res.Error) ? $"HTTP {res.StatusCode}" : res.Error,
                };
            }

            var result = new PlayerSyncResult { Ok = true, ExternalPlayerId = request.ExternalPlayerId };
            if (MiniJson.Deserialize(res.Body) is Dictionary<string, object> dict)
            {
                if (dict.TryGetValue("ok", out object okObj) && okObj is bool okBool) result.Ok = okBool;
                if (dict.TryGetValue("playerId", out object pid) && pid != null) result.PlayerId = pid.ToString();
                if (dict.TryGetValue("externalPlayerId", out object ext) && ext != null) result.ExternalPlayerId = ext.ToString();
                if (dict.TryGetValue("isMutedUntil", out object muted) && muted != null) result.IsMutedUntil = muted.ToString();
                if (dict.TryGetValue("isShadowMuted", out object sm) && sm is bool smBool) result.IsShadowMuted = smBool;
                if (dict.TryGetValue("wallet", out object walletObj) && walletObj is Dictionary<string, object> wallet)
                {
                    result.CoinsBalance = ParseLongField(wallet, "coinsBalance");
                    result.GemsBalance = ParseLongField(wallet, "gemsBalance");
                    result.GoldenKeysBalance = ParseLongField(wallet, "goldenKeysBalance");
                }
            }
            return result;
        }

        public async Task<bool> SyncLiveTablesAsync(string podKey, IReadOnlyList<LiveTableSyncItem> tables)
        {
            if (string.IsNullOrWhiteSpace(podKey))
            {
                return false;
            }

            var tablePayloads = new List<object>();
            if (tables != null)
            {
                foreach (LiveTableSyncItem t in tables)
                {
                    if (t == null || string.IsNullOrWhiteSpace(t.TableKey)) continue;
                    var item = new Dictionary<string, object>
                    {
                        { "tableKey", t.TableKey.Trim() },
                        { "modeKey", string.IsNullOrWhiteSpace(t.ModeKey) ? "classic" : t.ModeKey.Trim() },
                        { "status", string.IsNullOrWhiteSpace(t.Status) ? "ACTIVE" : t.Status.Trim().ToUpperInvariant() },
                        { "playerCount", Math.Max(0, t.PlayerCount) },
                        { "maxPlayers", Math.Max(1, t.MaxPlayers) },
                    };
                    if (!string.IsNullOrWhiteSpace(t.StartedAtIso)) item["startedAt"] = t.StartedAtIso.Trim();
                    if (!string.IsNullOrWhiteSpace(t.EndedAtIso)) item["endedAt"] = t.EndedAtIso.Trim();
                    tablePayloads.Add(item);
                }
            }

            var payload = new Dictionary<string, object>
            {
                { "podKey", podKey.Trim() },
                { "tables", tablePayloads },
            };

            EssHttpResponse res = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/tables/sync",
                MiniJson.Serialize(payload),
                BuildHeaders());
            return res.IsSuccess;
        }

        private static long ParseLongField(Dictionary<string, object> dict, string key)
        {
            if (!dict.TryGetValue(key, out object val) || val == null) return 0;
            if (val is long l) return l;
            if (val is double d) return (long)d;
            return long.TryParse(val.ToString(), out long parsed) ? parsed : 0;
        }

        private Dictionary<string, string> BuildHeaders() => new Dictionary<string, string>
        {
            { "x-ess-sdk-key", _sdkKey },
            { "Content-Type", "application/json" }
        };
    }
}
