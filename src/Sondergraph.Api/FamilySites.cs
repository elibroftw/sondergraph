using System.Text.Json;
using Sondergraph.Workspaces;

namespace Sondergraph.Api;

public static partial class SondergraphEndpoints
{
    private sealed record SiteLink(string Address, bool Remove);
    private sealed record AccentSetting(string Accent);

    // The desktop server gets a new port on every launch. Browser storage alone
    // would forget a local user's colour each time the launcher starts.
    private static IResult Appearance(WorkspaceProvider provider, AccentSetting? preference)
    {
        var path = Path.Combine(provider.Resolve().ValueOrThrow().StateDirectory, "accent.txt");
        if (preference != null)
        {
            var value = preference.Accent;
            if (value is not ("lenerva" or "classic") &&
                (value is not { Length: 7 } || value[0] != '#' || !value.Skip(1).All(char.IsAsciiHexDigit)))
                return Results.BadRequest();
            if (!AtomicFile.WriteAllText(path, value).IsOk) return Results.Problem("Could not save accent.");
            return Results.Ok();
        }
        var saved = AtomicFile.ReadAllTextOrNull(path);
        return Results.Ok(new { accent = saved.IsOk ? saved.ValueOrThrow() : null });
    }

    private static IResult SavedSites(WorkspaceProvider provider) => UpdateSites(provider, null);

    private static IResult UpdateSites(WorkspaceProvider provider, SiteLink? link)
    {
        var path = Path.Combine(provider.Resolve().ValueOrThrow().StateDirectory, "sites.json");
        var result = AtomicFile.ReadAllTextOrNull(path);
        if (!result.IsOk) return Results.Problem("Could not read saved sites.");
        var sites = JsonSerializer.Deserialize<List<string>>(result.ValueOrThrow() ?? "[]") ?? [];
        if (link != null)
        {
            if (!Uri.TryCreate(link.Address, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
                uri.UserInfo.Length != 0 || uri.Fragment.Length != 0 || uri.Query.Length != 0 || link.Address.Length > 512 ||
                !System.Text.RegularExpressions.Regex.IsMatch(uri.AbsolutePath, "^/(?:hub|community/?|(?:workspace|community)/[a-z0-9-]{3,48}/?)?$"))
                return Results.BadRequest(new { error = "Use an HTTPS site or workspace address." });
            sites.Remove(uri.AbsoluteUri);
            if (!link.Remove) sites.Insert(0,uri.AbsoluteUri);
            if (sites.Count > 50) return Results.BadRequest(new { error = "Remove an unused workspace first." });
            if (!AtomicFile.WriteAllText(path, JsonSerializer.Serialize(sites)).IsOk)
                return Results.Problem("Could not save workspace link.");
        }
        return Results.Ok(sites);
    }
}
