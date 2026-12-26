using System.Net;
using Sondergraph.Api;
using Sondergraph.Api.Community;

var hosted = args.Contains("--hosted", StringComparer.Ordinal);

// Resolve content relative to THIS assembly, not the current working directory.
//
// When the API runs as a desktop sidecar it is started by the Tauri shell, whose working
// directory is wherever the shell happens to be. ASP.NET's default content root is the CWD,
// so it would look for wwwroot next to the shell - find nothing - and serve 404 for the UI
// while reporting a perfectly healthy server.
var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args.Where(arg => arg is not ("--hosted" or Handshake.Flag)).ToArray(),
    ContentRootPath = AppContext.BaseDirectory,
});

// Bind loopback on an ephemeral port by default. The handshake design in
// docs/architecture-precedents.md §3 depends on a dynamic port, and the desktop shell
// reads it back from the addresses feature after startup.
//
// Note: ListenLocalhost(0) throws on .NET 10 - "Dynamic port binding is not supported when
// binding to localhost" - so this must be Listen(IPAddress.Loopback, 0).
var requestedPort = ApiOptions.ResolvePort(args, builder.Configuration);
HostedServer? server = null;
var site = new CommunitySite(null, null, false);
if (hosted)
{
    try
    {
        if (Environment.GetEnvironmentVariable("SONDERGRAPH_HUB_URL") is { Length: > 0 } url)
            site = Hub.Configure(builder, url);
        else if (Environment.GetEnvironmentVariable("SONDERGRAPH_COMMUNITY_CONFIG") is { } file)
            site = CommunityAuth.Configure(builder, file);
        else
            server = HostedServer.Configure(builder.Services);
    }
    catch (Exception error) when (error is InvalidOperationException or InvalidDataException or IOException
        or System.Text.Json.JsonException or CommunityError)
    {
        Console.Error.WriteLine(error.Message);
        return 1;
    }
}

builder.WebHost.ConfigureKestrel(options =>
{
    options.Listen(hosted ? IPAddress.Any : IPAddress.Loopback, requestedPort);
});

// JSON: relaxed escaping so non-ASCII names render readably rather than as \uXXXX. Contact
// names routinely contain accents and emoji, and escaped output is unreadable in a browser
// network tab, which is where this gets debugged.
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping;
    options.SerializerOptions.WriteIndented = false;
});

if (!hosted)
{
    builder.Services.AddSingleton<WorkspaceProvider>();
}

if (hosted && Environment.GetEnvironmentVariable("SONDERGRAPH_DATABASE_URL") is { Length: > 0 } databaseUrl)
{
    builder.Services.AddSingleton(_ => new WorkspaceDatabase(databaseUrl,
        Environment.GetEnvironmentVariable("SONDERGRAPH_WORKSPACE_ID") ?? ""));
}
builder.Services.AddCommunity(site);
var app = builder.Build();
try
{
    if (app.Services.GetService<WorkspaceDatabase>() is { } database)
    {
        var workspace = site.HubMode ? null : app.Services.GetRequiredService<WorkspaceProvider>().Resolve().ValueOrThrow();
        await database.InitializeAsync(workspace, site.FamilyStorage);
        if (site.HubMode)
        {
            var hub = app.Services.GetRequiredService<Hub>();
            await hub.InitializeAsync();
            hub.Route(app);
            hub.Map(app);
        }
        else if (site.Standalone) _ = CommunitySession.Read(site.FamilyStorage!, site.Config!, site.OwnerLogin!);
    }
}
catch (Exception e)
{
    // Driver exceptions may include connection information.
    Console.Error.WriteLine(e is InvalidDataException or CommunityError ? e.Message
        : "PostgreSQL initialization failed. Check credentials, TLS and storage permissions.");
    return 1;
}
if (site.Standalone) CommunityAuth.Protect(app, site);
server?.Protect(app);

// Serve the built Svelte app, so the UI and the API share an origin and no CORS
// configuration is needed at all (docs/architecture-precedents.md §3).
//
// --web-root exists for development: it points at the repository's build output directly, so
// the desktop shell does not need a copy of wwwroot next to the sidecar. That copy was a
// manual step which any rebuild silently invalidated - the window then reported "no web UI is
// built" while the build output was perfectly fine.
var webRoot = hosted ? null : ApiOptions.ResolveWebRoot(args);

if (webRoot is not null)
{
    if (!Directory.Exists(webRoot))
    {
        Console.Error.WriteLine(
            $"warning: --web-root '{webRoot}' does not exist; the UI will not be served.");
    }
    else
    {
        var fileProvider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(
            Path.GetFullPath(webRoot));

        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = fileProvider });
        app.UseStaticFiles(new StaticFileOptions { FileProvider = fileProvider });
    }
}
else
{
    app.UseDefaultFiles();
    app.UseStaticFiles();
}

if (!site.Standalone) app.MapSondergraphEndpoints(hosted);
app.MapCommunity(site);

// SPA fallback: any unmatched non-API path returns index.html so client-side routing works
// on a refresh. Deliberately after the API routes so it cannot swallow them.
app.MapFallback(async context =>
{
    if (context.Request.Path.StartsWithSegments("/api"))
    {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        await context.Response.WriteAsJsonAsync(new { error = "not found" });
        return;
    }

    if (site.Standalone && context.Request.Path.Value is not ("/community" or "/community/")
        && !(site.HubMode && context.Request.Path == "/hub" && Hub.IsPortal(context)))
    {
        context.Response.Redirect(Hub.Home(context.Request));
        return;
    }

    // Use the configured web root, not app.Environment.WebRootPath. The latter ignores
    // --web-root, so the SPA fallback served a STALE index.html from the content root while
    // the static middleware served the current one. The symptom was subtle and awful: the
    // page loaded, then 404'd on a JavaScript file the new index.html no longer referenced,
    // so the app rendered blank with no obvious cause.
    var index = Path.Combine(webRoot ?? app.Environment.WebRootPath ?? "wwwroot", "index.html");

    if (File.Exists(index))
    {
        context.Response.ContentType = "text/html";
        await context.Response.SendFileAsync(index);
        return;
    }

    // No UI built yet: say so usefully rather than returning a bare 404.
    context.Response.ContentType = "text/plain";
    await context.Response.WriteAsync(
        "sondergraph API is running, but no web UI is built.\n"
        + "Build it with: npm --prefix web run build\n"
        + $"API is at http://127.0.0.1:{context.Connection.LocalPort}/api/health\n");
});

// Report the chosen port to a launcher that spawned us (the desktop shell). Emitted only
// when --handshake is passed, so running the server by hand prints nothing extra.
if (Handshake.IsRequested(args))
{
    Handshake.Attach(app);
}

app.Run();
return 0;

/// <summary>
/// Resolves the port to bind from configuration or the environment.
/// </summary>
/// <remarks>
/// 0 means "let the kernel choose", which is the default and what the launcher expects.
/// A fixed port is only needed for manual browser access during development.
/// </remarks>
internal static class ApiOptions
{
    /// <summary>
    /// Resolves the port from <c>--port</c>, then the environment, then configuration.
    /// </summary>
    /// <remarks>
    /// A command-line flag is supported because the desktop shell passes one in development,
    /// and requiring an environment variable for that would make the shell's behaviour
    /// depend on how it was launched.
    /// </remarks>
    internal static int ResolvePort(string[] args, IConfiguration configuration)
    {
        var configured = ValueAfter(args, "--port")
            ?? Environment.GetEnvironmentVariable("SONDERGRAPH_PORT")
            ?? configuration["port"];

        return int.TryParse(configured, out var port) && port is >= 0 and <= 65535
            ? port
            : 0;
    }

    /// <summary>Resolves an explicit web root from <c>--web-root</c>, if given.</summary>
    internal static string? ResolveWebRoot(string[] args)
    {
        var configured = ValueAfter(args, "--web-root");

        return string.IsNullOrWhiteSpace(configured) ? null : configured;
    }

    /// <summary>Returns the argument following <paramref name="flag"/>, or null.</summary>
    private static string? ValueAfter(string[] args, string flag)
    {
        for (var i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], flag, StringComparison.Ordinal))
            {
                return args[i + 1];
            }
        }

        return null;
    }
}
