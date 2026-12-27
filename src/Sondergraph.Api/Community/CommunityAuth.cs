using System.Collections.Concurrent;
using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Options;
using Sondergraph.Workspaces;

namespace Sondergraph.Api.Community;

internal interface IVerification
{
    Task<string> SendAsync(string phone, CancellationToken cancellationToken);
    Task<bool> VerifyAsync(string sid, string phone, string code, CancellationToken cancellationToken);
}

internal sealed class WhatsAppVerification(string service, string account, string token) : IVerification
{
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(10),
    };

    private async Task<JsonElement> RequestAsync(string resource, Dictionary<string, string> form, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"https://verify.twilio.com/v2/Services/{Uri.EscapeDataString(service)}/{resource}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic",
            Convert.ToBase64String(Encoding.UTF8.GetBytes(account + ":" + token)));
        request.Content = new FormUrlEncodedContent(form);
        try
        {
            using var response = await Client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
                throw new CommunityError("Verification failed or expired. Request a new code.", 400);
            return await response.Content.ReadFromJsonAsync<JsonElement>(ct);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        {
            throw new CommunityError("Verification service unavailable. Try again later.", 503);
        }
    }

    public async Task<string> SendAsync(string phone, CancellationToken cancellationToken)
    {
        var response = await RequestAsync("Verifications", new() { ["To"] = phone, ["Channel"] = "whatsapp" }, cancellationToken);
        return response.GetProperty("sid").GetString()!;
    }

    public async Task<bool> VerifyAsync(string sid, string phone, string code, CancellationToken cancellationToken)
    {
        var response = await RequestAsync("VerificationCheck", new() { ["VerificationSid"] = sid, ["Code"] = code }, cancellationToken);
        return response.GetProperty("status").GetString() == "approved" && response.GetProperty("to").GetString() == phone;
    }
}

internal sealed record Challenge(string Phone, string Sid, int Revision, string? Binding, DateTimeOffset Expires)
{
    internal int Attempts;
}

internal sealed class Challenges(IVerification otp, TimeProvider clock)
{
    private readonly ConcurrentDictionary<string, Challenge> _pending = new();
    private readonly Dictionary<string, DateTimeOffset> _cooldowns = [];
    private readonly Lock _gate = new();

    internal void Throttle(string phone)
    {
        lock (_gate)
        {
            var now = clock.GetUtcNow();
            foreach (var key in _cooldowns.Where(pair => pair.Value <= now).Select(pair => pair.Key).ToList())
                _cooldowns.Remove(key);
            if (_cooldowns.ContainsKey(phone))
                throw new CommunityError("Wait one minute before trying again.", 429);
            _cooldowns[phone] = now.AddMinutes(1);
        }
    }

    internal async Task<string> StartAsync(string phone, int revision, string? binding, CancellationToken ct)
    {
        var sid = await otp.SendAsync(phone, ct);
        var id = CommunityData.NewId();
        var now = clock.GetUtcNow();
        foreach (var item in _pending.Where(p => p.Value.Expires <= now || p.Value.Phone == phone))
            _pending.TryRemove(item.Key, out _);
        _pending[id] = new(phone, sid, revision, binding, now.AddMinutes(5));
        return id;
    }

    internal async Task<Challenge> CheckAsync(string? id, string? code, string? binding, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(id) || !_pending.TryGetValue(id, out var challenge)
            || challenge.Expires <= clock.GetUtcNow() || challenge.Binding != binding
            || Interlocked.Increment(ref challenge.Attempts) > 5)
            throw new CommunityError("Request a new verification code.", 401);
        if (code is not { Length: >= 4 and <= 10 } || !code.All(char.IsAsciiDigit)
            || !await otp.VerifyAsync(challenge.Sid, challenge.Phone, code, ct)
            || !_pending.TryRemove(id, out _))
            throw new CommunityError("Invalid or expired verification code.", 401);
        return challenge;
    }
}

internal static class CommunityAuth
{
    // Applied to the entire private route group, including the upload endpoint.
    internal sealed class AdminWorkspace;
    internal const string Cookie = "family";
    private static readonly PasswordHasher<Account> Hasher = new(Options.Create(new PasswordHasherOptions { IterationCount = 220_000 }));

    internal static CommunitySite Configure(WebApplicationBuilder builder, string file)
    {
        var config = CommunityConfig.Load(file);
        if (!Uri.TryCreate(config.PublicOrigin, UriKind.Absolute, out var origin) || origin.Scheme != "https"
            || config.PublicOrigin != origin.GetLeftPart(UriPartial.Authority) || origin.UserInfo.Length > 0)
            throw new InvalidDataException("Set publicOrigin to the exact HTTPS origin without a trailing slash.");
        var root = Required("SONDERGRAPH_WORKSPACE");
        if (!Path.IsPathFullyQualified(root)) throw new InvalidDataException("Set an absolute community storage directory.");
        var workspace = Workspace.Create(root).ValueOrThrow();
        var services = builder.Services;
        var adminWorkspace = Workspace.Create(Path.Combine(workspace.Root, "admin-workspace")).ValueOrThrow();
        services.AddSingleton(new WorkspaceProvider(adminWorkspace));
        var facebookId = Environment.GetEnvironmentVariable("FACEBOOK_APP_ID");
        var owner = "phone:" + Profile.Phone(Required("SONDERGRAPH_COMMUNITY_ADMIN_PHONE"));
        // Catch invalid ancestry or a mismatched account file before accepting sign-ins.
        _ = CommunitySession.Read(workspace, config, owner);
        var site = new CommunitySite(config, owner, !string.IsNullOrWhiteSpace(facebookId), workspace);
        AddVerification(builder, site);
        return site;
    }

    internal static void AddVerification(WebApplicationBuilder builder, CommunitySite site)
    {
        builder.Services.AddSingleton<IVerification>(new WhatsAppVerification(Required("TWILIO_VERIFY_SERVICE_SID"),
            Required("TWILIO_ACCOUNT_SID"), Required("TWILIO_AUTH_TOKEN")));
        ConfigureCookies(builder.Services, site);
        // Keep OAuth callback codes and application credentials out of request logs.
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
    }

    internal static void ConfigureCookies(IServiceCollection services, CommunitySite site)
    {
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<Challenges>();
        var auth = services.AddAuthentication(Cookie).AddCookie(Cookie, o =>
        {
            o.Cookie.Name = site.HubMode ? "__Secure-sondergraph-site" : "__Host-sondergraph-family";
            o.Cookie.HttpOnly = true;
            o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
            o.Cookie.Path = site.HubMode ? null : "/";
            if (site.HubMode)
            {
                o.Events.OnSigningIn = ctx =>
                {
                    var scope = Hub.Scope(ctx.HttpContext);
                    if (scope.Length == 0) throw new InvalidOperationException("Workspace required.");
                    ctx.CookieOptions.Path = ctx.Request.PathBase.Value ?? "/";
                    ((ClaimsIdentity)ctx.Principal!.Identity!).AddClaim(new Claim("site", scope));
                    return Task.CompletedTask;
                };
                o.Events.OnValidatePrincipal = ctx =>
                {
                    if (ctx.Principal?.FindFirst("site")?.Value != Hub.Scope(ctx.HttpContext)) ctx.RejectPrincipal();
                    return Task.CompletedTask;
                };
            }
            o.Cookie.SameSite = SameSiteMode.Lax;
            o.ExpireTimeSpan = TimeSpan.FromHours(12);
            o.SlidingExpiration = false;
        });
        if (!site.Facebook) return;
        var secret = Required("FACEBOOK_APP_SECRET");
        auth.AddOAuth("Facebook", o =>
        {
            o.SignInScheme = Cookie;
            o.ClientId = Required("FACEBOOK_APP_ID");
            o.ClientSecret = secret;
            o.CallbackPath = "/signin-facebook";
            o.AuthorizationEndpoint = "https://www.facebook.com/v27.0/dialog/oauth";
            o.TokenEndpoint = "https://graph.facebook.com/v27.0/oauth/access_token";
            o.UserInformationEndpoint = "https://graph.facebook.com/v27.0/me?fields=id,name";
            o.Scope.Add("public_profile");
            o.SaveTokens = false;
            o.Events.OnCreatingTicket = async ctx =>
            {
                var proof = Convert.ToHexStringLower(HMACSHA256.HashData(
                    Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(ctx.AccessToken!)));
                using var message = new HttpRequestMessage(HttpMethod.Get, ctx.Options.UserInformationEndpoint + "&appsecret_proof=" + proof);
                message.Headers.Authorization = new("Bearer", ctx.AccessToken);
                using var response = await ctx.Backchannel.SendAsync(message, ctx.HttpContext.RequestAborted);
                response.EnsureSuccessStatusCode();
                var user = await response.Content.ReadFromJsonAsync<JsonElement>(ctx.HttpContext.RequestAborted);
                var id = user.GetProperty("id").GetString();
                if (string.IsNullOrEmpty(id)) throw new InvalidDataException("Missing Facebook identity.");
                ctx.Identity!.AddClaim(new Claim(ClaimTypes.Name, "facebook:" + id));
                ctx.Identity.AddClaim(new Claim("display", user.GetProperty("name").GetString() ?? ""));
            };
            o.Events.OnRemoteFailure = ctx =>
            {
                ctx.HandleResponse();
                ctx.Response.Redirect("/community?login=failed");
                return Task.CompletedTask;
            };
        });
    }

    internal static string Required(string key) => Environment.GetEnvironmentVariable(key) is { Length: > 0 } value
        ? value : throw new InvalidOperationException($"Set {key} to start the community server.");

    internal static void Protect(WebApplication app, CommunitySite site)
    {
        var origin = new Uri(site.Config!.PublicOrigin!);
        app.Use(async (http, next) =>
        {
            var req = http.Request;
            if ((!site.HubMode && !string.Equals(req.Host.Value, origin.Authority, StringComparison.OrdinalIgnoreCase))
                || (!HttpMethods.IsGet(req.Method) && !HttpMethods.IsHead(req.Method)
                    && !string.Equals(req.Headers.Origin, "https://" + req.Host.Value, StringComparison.OrdinalIgnoreCase)))
            {
                http.Response.StatusCode = 403;
                return;
            }
            // Caddy owns TLS and preserves Host. Build callbacks using the configured origin.
            req.Scheme = "https";
            http.Response.Headers.CacheControl = "no-store";
            http.Response.Headers.ContentSecurityPolicy = "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                + "img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
            http.Response.Headers["Referrer-Policy"] = "no-referrer";
            http.Response.Headers.XContentTypeOptions = "nosniff";
            if (req.Path == "/" || req.Path == "/index.html" || req.Path == "/community/")
            {
                http.Response.Redirect(Hub.Home(req));
                return;
            }
            await next(http);
        });
        app.UseAuthentication();
        app.Use(async (http, next) =>
        {
            // Authorize before model binding, uploads and workspace locks. Check the
            // current account revision on every request, just like community routes.
            if (http.GetEndpoint()?.Metadata.GetMetadata<AdminWorkspace>() != null)
            {
                try
                {
                    if (!http.RequestServices.GetRequiredService<CommunitySession>().IsAdmin)
                    {
                        http.Response.StatusCode = StatusCodes.Status404NotFound;
                        return;
                    }
                }
                catch (CommunityError e)
                {
                    http.Response.StatusCode = e.Status;
                    return;
                }
            }
            else if (http.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>()
                is { IsReadOnly: false } size)
            {
                size.MaxRequestBodySize = http.GetEndpoint()?.Metadata.GetMetadata<CommunityBodyLimit>()?.Bytes ?? 16384;
            }
            await next(http);
        });
        app.UseRateLimiter();
    }

    internal static void Map(RouteGroupBuilder api, CommunitySite site)
    {
        api.MapPost("/auth/start", Start).RequireRateLimiting("verification");
        api.MapPost("/auth/check", Verify).RequireRateLimiting("verification")
            .AddEndpointFilter((ctx, next) => ctx.GetArgument<CodeRequest>(0).Settings
                ? CommunitySession.LockWrites(ctx, next) : next(ctx));
        api.MapPost("/auth/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync(Cookie);
            return Results.Ok();
        });
        if (site.Facebook)
            api.MapGet("/auth/facebook", () => Results.Challenge(new AuthenticationProperties
                { RedirectUri = "/community" }, ["Facebook"])).RequireRateLimiting("verification");
    }

    private sealed record LoginRequest(string Phone, string? Password, string? Phrase, bool Settings);
    private sealed record CodeRequest(string Challenge, string Code, string? NewPassword, bool Settings);

    private static async Task<IResult> Start(LoginRequest input, CommunitySession session, Challenges challenges, CancellationToken ct)
    {
        var phone = Profile.Phone(input.Phone);
        var account = session.Data.AccountFor("phone:" + phone);
        if (input.Settings)
        {
            session.RequireFeature(session.Features.AccountSecurity);
            var member = session.Member;
            if ((account != null && member != account)
                || (member.Login.StartsWith("phone:", StringComparison.Ordinal) && member.Login != "phone:" + phone)
                || (member.LinkedPhone != null && member.LinkedPhone != phone)
                || session.Data.Queue.Exists(a => a.Login == "phone:" + phone))
                throw new CommunityError("Use your own verified phone number.");
            account = member;
        }
        else if (account == null && !session.Data.Queue.Exists(a => a.Login == "phone:" + phone))
        {
            session.ValidReferral(input.Phrase);
        }
        challenges.Throttle(phone);
        if (account?.PasswordHash is { } hash && (input.Password is not { Length: >= 1 and <= 256 }
            || Hasher.VerifyHashedPassword(account, hash, input.Password) == PasswordVerificationResult.Failed))
            throw new CommunityError("Check your phone and password.", 401);
        var challenge = await challenges.StartAsync(phone, account?.Revision ?? 0, session.Binding(input.Settings), ct);
        return Results.Ok(new { challenge });
    }

    private static async Task<IResult> Verify(CodeRequest input, CommunitySession session, Challenges challenges,
        HttpContext http, CancellationToken ct)
    {
        if (input.Settings) session.RequireFeature(session.Features.AccountSecurity);
        if (input.Settings && input.NewPassword is not { Length: >= 12 and <= 256 })
            throw new CommunityError("Use a password with 12 to 256 characters.");
        var result = await challenges.CheckAsync(input.Challenge, input.Code, session.Binding(input.Settings), ct);
        var login = "phone:" + result.Phone;
        var account = session.Data.AccountFor(login);
        var revision = result.Revision;
        if (input.Settings)
        {
            var member = session.Member;
            if ((account != null && member != account) || member.Revision != revision
                || session.Data.Queue.Exists(a => a.Login == login))
                throw new CommunityError("Your account changed. Sign in again.", 409);
            revision++;
            var updated = member with
            {
                LinkedPhone = result.Phone,
                PasswordHash = Hasher.HashPassword(member, input.NewPassword!),
                Revision = revision,
            };
            session.Data.Accounts[session.Data.Accounts.IndexOf(member)] = updated;
            session.Save();
        }
        else if ((account?.Revision ?? 0) != revision)
            throw new CommunityError("Sign in again.", 401);
        var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, login),
            new Claim("revision", revision.ToString(CultureInfo.InvariantCulture))], Cookie);
        await http.SignInAsync(Cookie, new ClaimsPrincipal(identity));
        return Results.Ok();
    }
}
