using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using ESS.PublisherSDK.Configuration;
using ESS.PublisherSDK.Core;

namespace ESS.PublisherSDK.Advertising
{
    public sealed class ServerRewardVerificationResult
    {
        public bool Verified { get; set; }
        public string Status { get; set; }
        public string CurrencyType { get; set; }
        public long AmountUnits { get; set; }
        public bool DuplicateBlocked { get; set; }
    }

    public sealed class RewardVerifierClient
    {
        private readonly string _baseUrl;
        private readonly string _gameKey;
        private readonly string _sdkKey;
        private readonly IEssHttpTransport _transport;
        private readonly HashSet<string> _grantedTransactionIds = new HashSet<string>();

        public RewardVerifierClient(string baseUrl, string gameKey, string sdkKey, IEssHttpTransport transport)
        {
            _baseUrl = baseUrl.TrimEnd('/');
            _gameKey = gameKey;
            _sdkKey = sdkKey;
            _transport = transport;
        }

        public async Task<ServerRewardVerificationResult> VerifyRewardAsync(string transactionId, string playerId = null)
        {
            if (string.IsNullOrWhiteSpace(transactionId))
            {
                return new ServerRewardVerificationResult { Verified = false, Status = "INVALID_TX_ID" };
            }

            if (_grantedTransactionIds.Contains(transactionId))
            {
                return new ServerRewardVerificationResult
                {
                    Verified = false,
                    Status = "ALREADY_GRANTED",
                    DuplicateBlocked = true
                };
            }

            var bodyObj = new Dictionary<string, object> { { "transactionId", transactionId } };
            if (!string.IsNullOrEmpty(playerId))
            {
                bodyObj["playerId"] = playerId;
            }

            var headers = new Dictionary<string, string>
            {
                { "x-ess-sdk-key", _sdkKey },
                { "Content-Type", "application/json" }
            };

            EssHttpResponse resp = await _transport.PostJsonAsync(
                $"{_baseUrl}/api/v1/sdk/games/{_gameKey}/rewards/verify",
                MiniJson.Serialize(bodyObj),
                headers);

            if (!resp.IsSuccess)
            {
                return new ServerRewardVerificationResult { Verified = false, Status = $"HTTP_{resp.StatusCode}" };
            }

            var parsed = MiniJson.Deserialize(resp.Body) as Dictionary<string, object>;
            if (parsed == null)
            {
                return new ServerRewardVerificationResult { Verified = false, Status = "PARSE_ERROR" };
            }

            bool verified = parsed.TryGetValue("verified", out object vObj) && vObj is bool vb && vb;
            string status = parsed.TryGetValue("status", out object sObj) ? sObj?.ToString() : "UNKNOWN";
            string currency = parsed.TryGetValue("currencyType", out object cObj) ? cObj?.ToString() : null;
            long amount = 0;
            if (parsed.TryGetValue("amountUnits", out object aObj) && aObj != null)
            {
                long.TryParse(aObj.ToString(), out amount);
            }

            if (verified)
            {
                _grantedTransactionIds.Add(transactionId);
            }

            return new ServerRewardVerificationResult
            {
                Verified = verified,
                Status = status,
                CurrencyType = currency,
                AmountUnits = amount
            };
        }
    }
}
