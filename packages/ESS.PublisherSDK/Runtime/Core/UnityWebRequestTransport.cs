#if UNITY_5_3_OR_NEWER
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using UnityEngine.Networking;

namespace ESS.PublisherSDK.Core
{
    public sealed class UnityWebRequestTransport : IEssHttpTransport
    {
        public Task<EssHttpResponse> GetAsync(string url, IDictionary<string, string> headers)
        {
            var req = UnityWebRequest.Get(url);
            return SendAsync(req, headers);
        }

        public Task<EssHttpResponse> PostJsonAsync(string url, string jsonBody, IDictionary<string, string> headers)
        {
            var req = new UnityWebRequest(url, UnityWebRequest.kHttpVerbPOST);
            byte[] bodyRaw = Encoding.UTF8.GetBytes(jsonBody ?? "{}");
            req.uploadHandler = new UploadHandlerRaw(bodyRaw);
            req.downloadHandler = new DownloadHandlerBuffer();
            return SendAsync(req, headers);
        }

        private static Task<EssHttpResponse> SendAsync(UnityWebRequest req, IDictionary<string, string> headers)
        {
            var tcs = new TaskCompletionSource<EssHttpResponse>();
            req.timeout = 10;

            if (headers != null)
            {
                foreach (KeyValuePair<string, string> kv in headers)
                {
                    req.SetRequestHeader(kv.Key, kv.Value);
                }
            }

            UnityWebRequestAsyncOperation op = req.SendWebRequest();
            op.completed += _ =>
            {
                tcs.SetResult(new EssHttpResponse
                {
                    StatusCode = (int)req.responseCode,
                    Body = req.downloadHandler?.text,
                    Error = req.error
                });
                req.Dispose();
            };

            return tcs.Task;
        }
    }
}
#endif
