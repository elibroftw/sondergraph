using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Sondergraph.Workspaces;

namespace Sondergraph.Api;

/// <summary>Single-owner mode. Caddy terminates HTTPS and preserves the original Host.</summary>
internal sealed class HostedServer
{
    private readonly byte[] _keyHash;

    private HostedServer(string key)
    {
        _keyHash = SHA256.HashData(Encoding.UTF8.GetBytes(key));
    }

    internal static HostedServer Configure(IServiceCollection services)
    {
        var key = Environment.GetEnvironmentVariable("SONDERGRAPH_API_KEY");
        if (key is not { Length: >= 32 and <= 256 } || key.Any(c => c is < '!' or > '~'))
        {
            throw new InvalidOperationException(
                "Hosted mode requires SONDERGRAPH_API_KEY (32–256 printable ASCII characters without spaces).");
        }

        var root = Environment.GetEnvironmentVariable(Workspace.EnvironmentVariable);
        if (string.IsNullOrWhiteSpace(root) || !Path.IsPathFullyQualified(root))
        {
            throw new InvalidOperationException("Hosted mode requires an absolute SONDERGRAPH_WORKSPACE.");
        }

        var workspace = Workspace.Create(root).ValueOrThrow();
        services.AddSingleton(new WorkspaceProvider(workspace));

        // A restart (including key rotation) must invalidate every existing session.
        services.AddDataProtection().UseEphemeralDataProtectionProvider();
        services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(options =>
            {
                options.Cookie.Name = "__Host-sondergraph";
                options.Cookie.Path = "/";
                options.Cookie.HttpOnly = true;
                options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
                options.Cookie.SameSite = SameSiteMode.Strict;
                options.ExpireTimeSpan = TimeSpan.FromHours(12);
                options.SlidingExpiration = false;
            });

        return new HostedServer(key);
    }

    internal void Protect(WebApplication app)
    {
        app.UseAuthentication();
        // Protect the static files and SPA fallback as well as the endpoint group.
        app.Use(async (context, next) =>
        {
            var request = context.Request;
            var response = context.Response;
            response.Headers.CacheControl = "no-store";
            response.Headers["Referrer-Policy"] = "same-origin";
            response.Headers.XContentTypeOptions = "nosniff";
            response.Headers.ContentSecurityPolicy = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                + "font-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

            var authorization = request.Headers.Authorization.ToString();
            if (authorization.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                && Matches(authorization[7..]))
            {
                await next(context);
                return;
            }

            // Require a same-origin HTTPS form/fetch for all browser writes, including login.
            if (!HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method)
                && !string.Equals(request.Headers.Origin, $"https://{request.Host}", StringComparison.OrdinalIgnoreCase))
            {
                response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }

            if (HttpMethods.IsPost(request.Method) && request.Path == "/session")
            {
                await SignIn(context);
                return;
            }

            if (HttpMethods.IsPost(request.Method) && request.Path == "/logout")
            {
                await context.SignOutAsync();
                response.Redirect("/");
                return;
            }

            if (context.User.Identity?.IsAuthenticated == true && authorization.Length == 0)
            {
                await next(context);
                return;
            }

            if (HttpMethods.IsGet(request.Method) && request.Path == "/" && authorization.Length == 0)
            {
                await LoginPage(context, false);
                return;
            }

            response.StatusCode = StatusCodes.Status401Unauthorized;
            response.Headers.WWWAuthenticate = "Bearer";
            await response.WriteAsJsonAsync(new { error = "Sign in again at the server home page." });
        });
    }

    private bool Matches(string value) =>
        CryptographicOperations.FixedTimeEquals(_keyHash, SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    private async Task SignIn(HttpContext context)
    {
        var request = context.Request;
        if (request.ContentLength is not (> 0 and <= 1024)
            || request.ContentType != "application/x-www-form-urlencoded")
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        var form = await request.ReadFormAsync();
        if (!Matches(form["key"].ToString()))
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            await LoginPage(context, true);
            return;
        }

        var owner = new ClaimsIdentity(CookieAuthenticationDefaults.AuthenticationScheme);
        await context.SignInAsync(new ClaimsPrincipal(owner));
        context.Response.Redirect("/");
    }

    private static Task LoginPage(HttpContext context, bool failed)
    {
        context.Response.ContentType = "text/html; charset=utf-8";
        return context.Response.WriteAsync($$"""
            <!doctype html>
            <html lang="en">
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <title>Sign in · sondergraph</title>
            <style>
              * { box-sizing: border-box }
              body { margin: 0; background: #05070d; color: #e4ecff; font: 16px/1.6 system-ui;
                     display: grid; place-items: center; min-height: 100svh; color-scheme: dark }
              main { width: min(24rem, 90vw) }
              h1 { letter-spacing: -.04em; margin: 0 }
              p { color: #a6b5cd; margin: 0 0 2rem }
              input, button { font: inherit; padding: .7rem 1rem; border-radius: .55rem; width: 100% }
              input { margin: .4rem 0 1rem; background: #101827; border: 1px solid #42516a }
              button { background: #67e8f9; color: #04121a; font-weight: bold; border: 0; cursor: pointer }
              [role=alert] { color: #fb7185 }
            </style>
            <main>
              <h1>sondergraph</h1>
              <p>Sign in to your server workspace.</p>
              {{(failed ? "<p role=alert>Incorrect API key. Try again.</p>" : "")}}
              <form method="post" action="/session">
                <label>API key<input name="key" type="password" autocomplete="off" maxlength="256" required></label>
                <button>Sign in</button>
              </form>
            </main>
            </html>
            """);
    }

    internal static async ValueTask<object?> LockWrites(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method))
        {
            return await next(context);
        }

        var resolved = http.RequestServices.GetRequiredService<WorkspaceProvider>().Resolve();
        if (!resolved.IsOk)
        {
            return Results.NotFound(new { error = resolved.Message, hint = resolved.Hint });
        }
        return await LockWorkspace(context, next, resolved.ValueOrThrow());
    }

    internal static async ValueTask<object?> LockWorkspace(EndpointFilterInvocationContext context,
        EndpointFilterDelegate next, Workspace workspace)
    {
        using var held = await WorkspaceLock.AcquireAsync(workspace, TimeSpan.FromSeconds(3),
            "API", cancellationToken: context.HttpContext.RequestAborted);
        if (!held.IsOk) return Results.Conflict(new { error = held.Message, code = held.Code.ToString() });
        var result = await next(context);
        if (result is IStatusCodeHttpResult { StatusCode: >= 400 }) return result;
        return await WorkspaceDatabase.SaveAsync(context.HttpContext, workspace) ?? result;
    }
}
