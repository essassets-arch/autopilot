using System.Collections.Generic;
using System.Threading.Tasks;

namespace ESS.PublisherSDK.Core
{
    public sealed class EssHttpResponse
    {
        public int StatusCode { get; set; }
        public string Body { get; set; }
        public string Error { get; set; }
        public bool IsSuccess => StatusCode >= 200 && StatusCode < 300;
    }

    public interface IEssHttpTransport
    {
        Task<EssHttpResponse> GetAsync(string url, IDictionary<string, string> headers);
        Task<EssHttpResponse> PostJsonAsync(string url, string jsonBody, IDictionary<string, string> headers);
    }
}
