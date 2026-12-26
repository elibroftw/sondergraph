using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Npgsql;
using Sondergraph.Workspaces;

namespace Sondergraph.Api.Community;

// One trusted application serves all routes on the shared host. User-supplied HTML,
// scripts and themes are never served from this origin.
internal sealed class Hub(string origin, string root, string installation, NpgsqlDataSource sql, WorkspaceDatabase documents)
{
    private sealed record Tenant(string Key, string Path, CommunitySite Site, WorkspaceProvider Provider, string Token);
    private readonly ConcurrentDictionary<string, Tenant> _sites = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Tenant> _aliases = new(StringComparer.OrdinalIgnoreCase);
    private static readonly HttpClient Dns = new() { Timeout = TimeSpan.FromSeconds(8) };
    private static readonly object CurrentSite = new();
    private static Tenant Current(HttpContext http) => (Tenant)http.Items[CurrentSite]!;
    internal static string Scope(HttpContext http) => (http.Items[CurrentSite] as Tenant)?.Key ?? "";
    internal static string Home(HttpRequest req) => req.PathBase.HasValue ? req.PathBase + "/" : "/community";
    internal static bool IsPortal(HttpContext http) => !http.Items.ContainsKey(CurrentSite);
    internal static bool IsPersonal(HttpContext http) => Scope(http).StartsWith("workspace/", StringComparison.Ordinal);

    internal static CommunitySite Configure(WebApplicationBuilder builder, string address)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var url) || url.Scheme != "https"
            || url.GetLeftPart(UriPartial.Authority) != address || url.UserInfo.Length != 0)
            throw new InvalidDataException("SONDERGRAPH_HUB_URL must be an HTTPS origin without a trailing slash.");
        var folder = CommunityAuth.Required("SONDERGRAPH_WORKSPACE");
        if (!Path.IsPathFullyQualified(folder)) throw new InvalidDataException("Set an absolute storage directory.");
        var id = CommunityAuth.Required("SONDERGRAPH_WORKSPACE_ID");
        var db = CommunityAuth.Required("SONDERGRAPH_DATABASE_URL");
        builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(WorkspaceDatabase.ConnectionString(db)));
        builder.Services.AddSingleton(sp => new Hub(address, folder, id, sp.GetRequiredService<NpgsqlDataSource>(),
            sp.GetRequiredService<WorkspaceDatabase>()));
        builder.Services.AddScoped(sp => Current(sp.GetRequiredService<IHttpContextAccessor>().HttpContext!).Provider);
        var site = new CommunitySite(CommunityConfig.Default with { PublicOrigin = address }, null, false, HubMode: true);
        CommunityAuth.AddVerification(builder, site);
        return site;
    }

    internal static void AddRequestSite(IServiceCollection services) =>
        services.AddScoped(sp => Current(sp.GetRequiredService<IHttpContextAccessor>().HttpContext!).Site);

    private NpgsqlCommand Query(string text, params object[] values)
    {
        var command = sql.CreateCommand(text);
        foreach (var value in values) command.Parameters.Add(new NpgsqlParameter { Value = value });
        return command;
    }

    private static bool IsSlug(string value) => value.Length is >= 3 and <= 48
        && value[0] != '-' && value[^1] != '-' && value.All(c => c is >= 'a' and <= 'z' or >= '0' and <= '9' or '-');

    private async Task<Tenant> Attach(string kind, string slug, string name, string author, string phone, string token, bool restore)
    {
        if (kind is not ("community" or "workspace") || !IsSlug(slug)) throw new InvalidDataException("Invalid site key.");
        var key = kind + "/" + slug;
        var directory = Path.Combine(root, "sites", kind, slug);
        var family = Workspace.Create(directory).ValueOrThrow();
        var personal = Workspace.Create(Path.Combine(directory, "admin-workspace")).ValueOrThrow();
        if (restore)
        {
            await documents.InitializeAreaAsync(family, key + "/family");
            await documents.InitializeAreaAsync(personal, key + "/admin");
        }
        else
        {
            documents.Register(family, key + "/family");
            documents.Register(personal, key + "/admin");
        }
        var config = new CommunityConfig(name, author, "founder", [new("founder", new(author))], [], origin + "/" + key + "/");
        var site = new CommunitySite(config, "phone:" + phone, false, family, true);
        _ = CommunitySession.Read(family, config, site.OwnerLogin!);
        var tenant = new Tenant(key, "/" + key, site, new WorkspaceProvider(personal), token);
        _sites[tenant.Path] = tenant;
        return tenant;
    }

    internal async Task InitializeAsync()
    {
        await using var create = Query("""
            CREATE TABLE IF NOT EXISTS sondergraph_sites (
                installation text NOT NULL, kind text NOT NULL, slug text NOT NULL,
                name text NOT NULL, author text NOT NULL, phone text NOT NULL, token text NOT NULL, domain text,
                PRIMARY KEY(installation,kind,slug), UNIQUE(installation,phone,kind), UNIQUE(installation,domain))
            """);
        await create.ExecuteNonQueryAsync();
        await using var limits = Query("""
            CREATE TABLE IF NOT EXISTS sondergraph_otp_limits (
              installation text NOT NULL, subject text NOT NULL, requests integer NOT NULL,
              expires timestamptz NOT NULL, PRIMARY KEY (installation,subject))
            """);
        await limits.ExecuteNonQueryAsync();
        await using var list = Query("SELECT kind,slug,name,author,phone,token,domain FROM sondergraph_sites WHERE installation=$1", installation);
        await using var reader = await list.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            var tenant = await Attach(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                reader.GetString(4), reader.GetString(5), true);
            if (!reader.IsDBNull(6)) _aliases[reader.GetString(6)] = tenant;
        }
    }

    internal void Route(WebApplication app)
    {
        var main = new Uri(origin);
        app.Use(async (http, next) =>
        {
            var req = http.Request;
            var path = req.Path.Value ?? "/";
            if (path == "/_domains/allow")
            {
                http.Response.StatusCode = _aliases.ContainsKey(req.Query["domain"].ToString()) ? 200 : 404;
                return;
            }
            var primary = string.Equals(req.Host.Value, main.Authority, StringComparison.OrdinalIgnoreCase);
            Tenant? tenant = null;
            if (!primary && !_aliases.TryGetValue(req.Host.Value ?? "", out tenant))
            {
                http.Response.StatusCode = 403;
                return;
            }
            if (primary)
            {
                var parts = path.Split('/', 4);
                if (parts.Length >= 3 && parts[1] is "community" or "workspace")
                {
                    if (!_sites.TryGetValue("/" + parts[1] + "/" + parts[2], out tenant))
                    {
                        http.Response.StatusCode = 404;
                        return;
                    }
                    if (parts.Length == 3) { http.Response.Redirect(tenant.Path + "/"); return; }
                    req.PathBase = tenant.Path;
                    req.Path = parts[3].Length == 0 ? "/community" : "/" + parts[3];
                }
                else if (path == "/") { http.Response.Redirect("/hub"); return; }
                else if (path is not ("/hub" or "/favicon.svg") && !req.Path.StartsWithSegments("/assets")
                    && !req.Path.StartsWithSegments("/api/hub"))
                {
                    http.Response.StatusCode = 404;
                    return;
                }
            }
            if (tenant != null)
            {
                if (req.Path.StartsWithSegments("/api/hub")) { http.Response.StatusCode = 404; return; }
                http.Items[CurrentSite] = tenant;
            }
            await next(http);
        });
        // Routing and authentication must see the path after the workspace prefix.
        app.UseRouting();
    }

    private sealed record StartRequest(string Phone);
    private sealed record Registration(string Challenge, string Code, string Kind, string? Slug, string? Name, string? Author);
    private sealed record DomainRequest(string Domain);

    internal void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/hub").RequireRateLimiting("verification");
        api.AddEndpointFilter(async (ctx, next) =>
        {
            if (!IsPortal(ctx.HttpContext) || ctx.HttpContext.Request.Headers["X-Sondergraph"] != "community")
                return Results.NotFound();
            try { return await next(ctx); }
            catch (CommunityError e) { return Results.Json(new { error = e.Message }, statusCode: e.Status); }
        });
        api.MapPost("/start", Start);
        api.MapPost("/create", Create);
    }

    private async Task Limit(string subject, int maximum, CancellationToken ct)
    {
        await using var quota = Query("""
            INSERT INTO sondergraph_otp_limits AS limits VALUES ($1,$2,1,now()+interval '1 hour')
            ON CONFLICT (installation,subject) DO UPDATE SET
              requests=CASE WHEN limits.expires<=now() THEN 1 ELSE limits.requests+1 END,
              expires=CASE WHEN limits.expires<=now() THEN now()+interval '1 hour' ELSE limits.expires END
            WHERE limits.expires<=now() OR limits.requests<$3
            """, installation, CommunityData.Digest(subject), maximum);
        if (await quota.ExecuteNonQueryAsync(ct) == 0) throw new CommunityError("Too many sign-up requests. Try again later.",429);
    }

    private async Task<IResult> Start(StartRequest input, HttpContext http, Challenges challenges, CancellationToken ct)
    {
        var phone = Profile.Phone(input.Phone);
        challenges.Throttle(phone);
        // Only Caddy has access to this upstream. It overwrites the client header.
        var address = System.Net.IPAddress.TryParse(http.Request.Headers["X-Sondergraph-Client"], out var ip)
            ? ip : http.Connection.RemoteIpAddress;
        await using var expire = Query("DELETE FROM sondergraph_otp_limits WHERE installation=$1 AND expires<=now()", installation);
        await expire.ExecuteNonQueryAsync(ct);
        await Limit("address:" + address, 20, ct);
        await Limit("phone:" + phone, 5, ct);
        return Results.Ok(new { challenge = await challenges.StartAsync(phone, 0, "hub-register", ct) });
    }

    private async Task<IResult> Create(Registration request, HttpContext http, Challenges challenges, CancellationToken ct)
    {
        var kind = request.Kind;
        var slug = Profile.Text(request.Slug, 48);
        var name = Profile.Text(request.Name, 90);
        var author = Profile.Text(request.Author, 100);
        if (kind != "find" && (kind is not ("workspace" or "community") || !IsSlug(slug) || name.Length == 0 || author.Length == 0))
            throw new CommunityError("Enter both names and a 3–48 character address using lowercase letters, numbers and hyphens.");
        var proof = await challenges.CheckAsync(request.Challenge, request.Code, "hub-register", ct);
        if (kind == "find")
        {
            var sites = _sites.Values.Where(t => t.Site.OwnerLogin == "phone:" + proof.Phone)
                .Select(t => new { t.Site.Config!.Name, url = t.Path + "/" }).ToArray();
            return Results.Ok(new { sites });
        }
        var token = CommunityData.NewId();
        if (Directory.Exists(Path.Combine(root, "sites", kind, slug)))
            throw new CommunityError("That address is unavailable. Find an existing workspace or choose another address.", 409);
        await using var insert = Query("""
            INSERT INTO sondergraph_sites(installation,kind,slug,name,author,phone,token)
            VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING
            """, installation, kind, slug, name, author, proof.Phone, token);
        if (await insert.ExecuteNonQueryAsync(CancellationToken.None) == 0)
            throw new CommunityError("Address unavailable or workspace limit reached. Each number may own one personal workspace and one community.", 409);
        var tenant = await Attach(kind, slug, name, author, proof.Phone, token, false);
        http.Items[CurrentSite] = tenant;
        http.Request.PathBase = tenant.Path;
        var identity = new ClaimsIdentity([new Claim(ClaimTypes.Name, tenant.Site.OwnerLogin!), new Claim("revision", "0")], CommunityAuth.Cookie);
        await http.SignInAsync(CommunityAuth.Cookie, new ClaimsPrincipal(identity));
        return Results.Ok(new { url = tenant.Path + "/" });
    }

    internal void MapDomain(RouteGroupBuilder api)
    {
        api.MapGet("/domain", (CommunitySession session, HttpContext http) =>
        {
            session.RequireAdmin();
            var site = Current(http);
            return Results.Ok(new { host = new Uri(origin).Host, token = "sondergraph=" + site.Token,
                domain = _aliases.FirstOrDefault(pair => pair.Value == site).Key, url = origin + site.Path + "/" });
        });
        api.MapPost("/domain", SetDomain).RequireRateLimiting("verification");
    }

    private async Task<IResult> SetDomain(CommunitySession session, HttpContext http, DomainRequest request, CancellationToken ct)
    {
        session.RequireAdmin();
        var domain = Profile.Text(request.Domain, 253).ToLowerInvariant();
        var tenant = Current(http);
        if (domain.Length > 0)
        {
            if (domain == new Uri(origin).Host || !domain.Contains('.') || Uri.CheckHostName(domain) != UriHostNameType.Dns
                || !domain.All(c => char.IsAsciiLetterOrDigit(c) || c == '.' || c == '-'))
                throw new CommunityError("Use a fully qualified DNS hostname without a path.");
            try
            {
                using var message = new HttpRequestMessage(HttpMethod.Get,
                    "https://cloudflare-dns.com/dns-query?type=TXT&name=_sondergraph." + domain);
                message.Headers.Accept.ParseAdd("application/dns-json");
                using var response = await Dns.SendAsync(message, ct);
                var result = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
                if (!result.TryGetProperty("Answer", out var answers) || !answers.EnumerateArray().Any(a =>
                    a.GetProperty("type").GetInt32() == 16 && a.GetProperty("data").GetString()?.Trim('"') == "sondergraph=" + tenant.Token))
                    throw new CommunityError("The TXT record is not visible yet. Check its value and retry after DNS propagation.");
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
            {
                throw new CommunityError("DNS verification is temporarily unavailable.", 503);
            }
        }
        var parts = tenant.Key.Split('/');
        await using var command = Query("""
            UPDATE sondergraph_sites SET domain=NULLIF($1,'') WHERE installation=$2 AND kind=$3 AND slug=$4
            """, domain, installation, parts[0], parts[1]);
        try { await command.ExecuteNonQueryAsync(CancellationToken.None); }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation)
        { throw new CommunityError("This domain is already registered.", 409); }
        foreach (var item in _aliases.Where(p => p.Value == tenant)) _aliases.TryRemove(item.Key, out _);
        if (domain.Length > 0) _aliases[domain] = tenant;
        return Results.Ok();
    }
}
