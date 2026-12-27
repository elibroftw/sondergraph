using System.Text.Json.Serialization;

namespace Sondergraph.Api.Community;

// The server holds OpenPGP ciphertext and one encrypted session key per reader.
// No key or note is part of the normal session, contact or seed projections.
internal sealed record NoteKey(string PublicKey, string ProtectedKey);
internal sealed record AncestorNote(string Id, string AncestorId, string AuthorId, DateTimeOffset Created,
    string Ciphertext, Dictionary<string, string> Shares);

internal static class AncestorNotes
{
    private static readonly CommunityBodyLimit EnvelopeLimit = new(512 * 1024);

    internal static void Map(RouteGroupBuilder api, RouteGroupBuilder writes)
    {
        api.MapGet("/notes/key", GetKey);
        api.MapPost("/notes/list", ListNotes);
        writes.MapPost("/notes/key", RegisterKey).WithMetadata(EnvelopeLimit);
        writes.MapPost("/notes/add", Add).WithMetadata(EnvelopeLimit);
        writes.MapPost("/notes/share", Share).WithMetadata(EnvelopeLimit);
        writes.MapPost("/notes/delete", Delete);
    }

    // Check the active login on each operation, including after another tab
    // changes accounts. A management role does not confer read access.
    private static string Viewer(CommunitySession s, string? expected)
    {
        s.RequireFeature(s.Features.Tree);
        var id = s.Member.PersonId;
        if (expected != id) throw new CommunityError("Your account changed. Reopen the community.", 403);
        return id;
    }

    private static IResult GetKey(CommunitySession s, HttpContext http)
    {
        http.Response.Headers.CacheControl = "no-store";
        s.RequireFeature(s.Features.Tree);
        var owner = s.Member.PersonId;
        return Results.Ok(new { owner, key = s.Data.NoteKeys.GetValueOrDefault(owner) });
    }

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    private sealed record Registration(string Owner, string PublicKey, string ProtectedKey);

    // Framing and resource limits only. Key parsing and protection checks are
    // client-side. The server never needs a notes passphrase.
    private static bool Armored(string? value, string type, int limit) =>
        value is { Length: > 64 } && value.Length <= limit
        && value.StartsWith($"-----BEGIN PGP {type}-----\n", StringComparison.Ordinal)
        && value.TrimEnd().EndsWith($"-----END PGP {type}-----", StringComparison.Ordinal)
        && !value.Contains("\n-----BEGIN ", StringComparison.Ordinal);

    private static IResult RegisterKey(CommunitySession s, Registration request)
    {
        var owner = Viewer(s, request.Owner);
        if (!Armored(request.PublicKey, "PUBLIC KEY BLOCK", 32000)
            || !Armored(request.ProtectedKey, "PRIVATE KEY BLOCK", 64000))
            throw new CommunityError("Choose a supported OpenPGP key.");
        // A replacement could permanently orphan every existing note.
        if (!s.Data.NoteKeys.TryAdd(owner, new(request.PublicKey, request.ProtectedKey)))
            throw new CommunityError("This account already has a notes key. Reopen notes.", 409);
        s.Save();
        return Results.Ok();
    }

    private static HashSet<string> Readers(CommunitySession s, string owner, string ancestor)
    {
        Viewer(s, owner);
        var children = s.Data.Links.Where(l => l.Parent).ToLookup(l => l.From, l => l.To);
        var descendants = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Queue<string>();
        pending.Enqueue(ancestor);
        while (pending.TryDequeue(out var id))
            foreach (var child in children[id])
                if (child != ancestor && descendants.Add(child)) pending.Enqueue(child);

        if (!descendants.Contains(owner) || !s.Data.Find(ancestor).Profile.Deceased)
            throw new CommunityError("Only descendants of a deceased person can open these notes.", 403);
        descendants.IntersectWith(s.Data.Accounts.Select(a => a.PersonId));
        descendants.IntersectWith(s.Data.NoteKeys.Keys);
        return descendants;
    }

    private sealed record Lookup(string Owner, string AncestorId);
    private static IResult ListNotes(CommunitySession s, Lookup request, HttpContext http)
    {
        http.Response.Headers.CacheControl = "no-store";
        var readers = Readers(s, request.Owner, request.AncestorId);
        return Results.Ok(new
        {
            readers = readers.Select(id => new { id, s.Data.NoteKeys[id].PublicKey }),
            notes = s.Data.AncestorNotes.Where(n => n.AncestorId == request.AncestorId).Select(n =>
            {
                var share = n.Shares.GetValueOrDefault(request.Owner);
                return new
                {
                    n.Id, n.AuthorId, n.Created, share,
                    ciphertext = share == null ? null : n.Ciphertext,
                    missing = share == null ? [] : readers.Except(n.Shares.Keys).ToArray(),
                };
            }),
        });
    }

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    private sealed record Submission(string Owner, string AncestorId, string Id, string? Ciphertext = null,
        Dictionary<string, string>? Shares = null);

    private static void ValidateShares(Submission request, HashSet<string> readers)
    {
        if (request.Shares is not { Count: > 0 }
            || request.Shares.Any(pair => !readers.Contains(pair.Key) || !Armored(pair.Value, "MESSAGE", 4096)))
            throw new CommunityError("Check the recipient list and encrypted keys.", 400);
    }

    private static IResult Add(CommunitySession s, Submission request)
    {
        var readers = Readers(s, request.Owner, request.AncestorId);
        ValidateShares(request, readers);
        if (!readers.Contains(request.Owner) || !readers.SetEquals(request.Shares!.Keys))
            throw new CommunityError("The reader list changed. Reopen notes and try again.", 409);
        if (!Guid.TryParseExact(request.Id, "D", out _) || !Armored(request.Ciphertext, "MESSAGE", 40000))
            throw new CommunityError("Provide an encrypted note.");
        if (s.Data.AncestorNotes.Exists(n => n.Id == request.Id))
            throw new CommunityError("This note is already saved.", 409);
        s.Data.AncestorNotes.Add(new(request.Id, request.AncestorId, request.Owner, DateTimeOffset.UtcNow,
            request.Ciphertext!, request.Shares));
        s.Save();
        return Results.Ok();
    }

    private static AncestorNote Find(CommunitySession s, Submission request) =>
        s.Data.AncestorNotes.Find(n => n.Id == request.Id && n.AncestorId == request.AncestorId)
            ?? throw new CommunityError("Note no longer available.", 404);

    private static IResult Share(CommunitySession s, Submission request)
    {
        var readers = Readers(s, request.Owner, request.AncestorId);
        var note = Find(s, request);
        if (!note.Shares.ContainsKey(request.Owner)) throw new CommunityError("Unlock an existing copy first.", 403);
        ValidateShares(request, readers);
        // Append only. A late reader gets a wrapped key, never a replacement body.
        foreach (var (id, value) in request.Shares!) note.Shares.TryAdd(id, value);
        s.Save();
        return Results.Ok();
    }

    private static IResult Delete(CommunitySession s, Submission request)
    {
        Readers(s, request.Owner, request.AncestorId);
        var note = Find(s, request);
        if (note.AuthorId != request.Owner) throw new CommunityError("Only the author can delete a note.", 403);
        s.Data.AncestorNotes.Remove(note);
        s.Save();
        return Results.Ok();
    }
}
