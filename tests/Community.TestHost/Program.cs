// Only used by web/tests/community.mjs. Never included in the application image.
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Authentication.OAuth;
using Sondergraph.Api.Community;
using Sondergraph.Api;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions { WebRootPath = Path.GetFullPath(args[0]) });
var site = args[1] == "--hub"
    ? Hub.Configure(builder, CommunityAuth.Required("SONDERGRAPH_HUB_URL"))
    : CommunityAuth.Configure(builder, args[1]);
if (site.HubMode) builder.Services.AddSingleton(_ => new WorkspaceDatabase(
    CommunityAuth.Required("SONDERGRAPH_DATABASE_URL"), CommunityAuth.Required("SONDERGRAPH_WORKSPACE_ID")));
var origin = new Uri(site.Config!.PublicOrigin!);
if (origin.Host != "127.0.0.1") throw new InvalidOperationException("Use a temporary loopback test site.");
using var key = RSA.Create(2048);
var request = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
var san = new SubjectAlternativeNameBuilder();
san.AddIpAddress(IPAddress.Loopback);
request.CertificateExtensions.Add(san.Build());
request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new("1.3.6.1.5.5.7.3.1") }, true));
using var ephemeral = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddHours(-1), DateTimeOffset.UtcNow.AddDays(1));
// Windows SChannel needs a key handle for the loopback server certificate.
using var certificate = X509CertificateLoader.LoadPkcs12(ephemeral.Export(X509ContentType.Pfx), null);
builder.WebHost.ConfigureKestrel(o => o.Listen(IPAddress.Loopback, origin.Port, l => l.UseHttps(certificate)));
var clock = new TestClock();
builder.Services.AddSingleton<TimeProvider>(clock);
builder.Services.AddSingleton<IVerification>(new TestVerification());
builder.Services.Configure<OAuthOptions>("Facebook", o => o.BackchannelHttpHandler = new FacebookHandler());
builder.Services.AddCommunity(site);
var app = builder.Build();
if (site.HubMode)
{
    await app.Services.GetRequiredService<WorkspaceDatabase>().InitializeAsync(null,null);
    var hub = app.Services.GetRequiredService<Hub>();
    await hub.InitializeAsync();
    hub.Route(app);
    hub.Map(app);
    app.MapGet("/hub", () => Results.File(Path.Combine(app.Environment.WebRootPath, "index.html"), "text/html"));
}
CommunityAuth.Protect(app, site);
app.UseStaticFiles();
app.MapCommunity(site);
app.MapGet("/community", () => Results.File(Path.Combine(app.Environment.WebRootPath, "index.html"), "text/html"));
app.MapPost("/advance", () => clock.Advance());
app.Run();

internal sealed class TestClock : TimeProvider
{
    private int _minutes;
    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UtcNow.AddMinutes(_minutes);
    internal void Advance() => _minutes += 6;
}

internal sealed class TestVerification : IVerification
{
    public Task<string> SendAsync(string phone, CancellationToken cancellationToken) => Task.FromResult("test:" + phone);
    public Task<bool> VerifyAsync(string sid, string phone, string code, CancellationToken cancellationToken)
        => Task.FromResult(sid == "test:" + phone && code == "123456");
}

internal sealed class FacebookHandler : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = request.Method == HttpMethod.Post
                ? JsonContent.Create(new { access_token = "test-token", token_type = "Bearer" })
                : JsonContent.Create(new { id = "42", name = "Morgan Example" }),
        };
        return Task.FromResult(response);
    }
}
