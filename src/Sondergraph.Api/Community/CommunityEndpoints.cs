using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.RateLimiting;

namespace Sondergraph.Api.Community;

internal static class CommunityEndpoints
{
    internal static void AddCommunity(this IServiceCollection services, CommunitySite site)
    {
        services.AddHttpContextAccessor();
        if (site.HubMode) Hub.AddRequestSite(services);
        else services.AddSingleton(site);
        services.AddScoped<CommunitySession>();
        if (site.Standalone)
            services.AddRateLimiter(o =>
            {
                o.RejectionStatusCode = 429;
                o.AddFixedWindowLimiter("verification", options =>
                {
                    options.Window = TimeSpan.FromMinutes(1);
                    options.PermitLimit = 60;
                    options.QueueLimit = 0;
                });
            });
    }

    internal static void MapCommunity(this WebApplication app, CommunitySite site)
    {
        var api = app.MapGroup("/api/community");
        api.AddEndpointFilter(async (ctx, next) =>
        {
            try
            {
                var request = ctx.HttpContext.Request;
                if (HttpMethods.IsPost(request.Method) && request.Headers["X-Sondergraph"] != "community")
                    return Results.BadRequest(new { error = "Use the community page." });
                return await next(ctx);
            }
            catch (CommunityError e) { return Results.Json(new { error = e.Message }, statusCode: e.Status); }
            catch (Exception e) when (e is IOException or JsonException or InvalidDataException or UnauthorizedAccessException)
            {
                return Results.Json(new { error = "Check the community configuration and storage." }, statusCode: 500);
            }
        });
        api.MapGet("/session", Session);
        // Keep read-only lookups and the WhatsApp round trip outside the writer lock.
        var writes = api.MapGroup("").AddEndpointFilter(CommunitySession.LockWrites);
        if (site.Standalone)
        {
            app.MapGroup("").WithMetadata(new CommunityAuth.AdminWorkspace()).MapSondergraphEndpoints(hosted: true);
            CommunityAuth.Map(api, site);
            if (site.HubMode) app.Services.GetRequiredService<Hub>().MapDomain(api);
            api.MapPost("/choices", Choices).RequireRateLimiting("verification");
            writes.MapPost("/join", Join);
            writes.MapPost("/review", Review);
            writes.MapPost("/referrals", Issue);
            writes.MapPost("/revoke", Revoke);
        }
        // This is the only community action that writes to the private workspace.
        api.MapPost("/add-contact", AddContact).WithMetadata(new CommunityAuth.AdminWorkspace())
            .AddEndpointFilter(HostedServer.LockWrites);
        writes.MapPost("/profile", SaveProfile);
        writes.MapPost("/from-contact", FromContact);
        writes.MapPost("/connection", Link);
    }

    private static IResult Session(CommunitySession s, HttpContext http)
    {
        var me = s.Current;
        var login = s.Login;
        var approved = me != null;
        var admin = s.IsAdmin;
        var features = approved ? s.Features : null;
        var waiting = login != null && s.Data.Queue.Exists(a => a.Login == login);
        var people = !approved ? [] : s.Data.People
            .Where(p => features!.Tree || p.Id == me!.PersonId)
            .Select(p => features!.ContactDetails || p.Id == me!.PersonId
                ? p : p with { Profile = p.Profile with { WhatsApp = null, Messenger = null } })
            .ToArray();
        return Results.Ok(new
        {
            s.Config.Name, s.Config.Author, s.Preview, s.Facebook, admin,
            hub = s.HubMode, personal = Hub.IsPersonal(http),
            s.Config.DefaultPage, features, memberFeatures = admin ? s.Config.MemberFeatures : null,
            publicOrigin = s.Preview ? s.Config.PublicOrigin : null,
            status = approved ? "approved" : login == null ? "anonymous" : waiting ? "pending" : "applicant",
            display = http.User.FindFirst("display")?.Value,
            phone = login?.StartsWith("phone:", StringComparison.Ordinal) == true ? login[6..] : me?.LinkedPhone,
            password = me?.PasswordHash != null,
            myId = me?.PersonId,
            people,
            links = features?.Tree != true ? [] : s.Data.Links.Select(l => new { l.From, l.To, l.Kind, l.Parent, l.Blood }).ToArray(),
            queue = !admin ? [] : s.Data.Queue.Select(a => new
            {
                a.Id, a.Profile, a.ClaimId, a.RelativeId, a.NewRelative, a.Relation, a.Referrer, a.Submitted,
                verification = a.Login.StartsWith("phone:", StringComparison.Ordinal) ? "WhatsApp" : "Facebook",
            }).ToArray(),
            referrals = features?.Referrals != true ? [] : s.Data.Referrals
                .Where(r => r.Expires > DateTimeOffset.UtcNow && (admin || r.Issuer == me!.PersonId))
                .Select(r => new { r.Id, r.Issuer, r.Expires }).ToArray(),
        });
    }

    private sealed record PhraseRequest(string Phrase);
    private sealed record JoinRequest(string Phrase, Profile Profile, string? ClaimId, string? RelativeId,
        string? NewRelative, string Relation);
    private sealed record Decision(string Id, bool Approve);
    private sealed record ProfileRequest(string? Id, Profile Profile, bool Create);
    // Accept only the fields the admin reviewed. A private person ID, notes, tags,
    // email and authentication details never become part of the family record.
    private sealed record ContactRequest(string Name, string? WhatsApp, string RelativeId, string Relation);
    private sealed record ConnectionRequest(Connection Link, bool Remove);
    private sealed record IdRequest(string Id);

    private static Referral Applicant(CommunitySession session, string phrase)
    {
        if (session.Login == null || session.Current != null || session.Data.Queue.Exists(a => a.Login == session.Login))
            throw new CommunityError("Verify your identity before joining.", 403);
        return session.ValidReferral(phrase);
    }

    private static IResult Choices(CommunitySession session, PhraseRequest request)
    {
        var issuer = Applicant(session, request.Phrase).Issuer;
        return Results.Ok(session.Data.People.Where(p => session.Config.MemberFeatures.Tree || p.Id == issuer).Select(p => new
        {
            p.Id, p.Profile.Name, claimable = !session.Data.Accounts.Exists(a => a.PersonId == p.Id),
        }));
    }

    private static IResult Join(CommunitySession session, JoinRequest request)
    {
        // Validate under the workspace writer lock. The queue entry and redemption
        // are committed by the same atomic file replacement.
        var referral = Applicant(session, request.Phrase);
        var issuer = referral.Issuer;
        if (!session.Config.MemberFeatures.Tree && (!string.IsNullOrWhiteSpace(request.ClaimId)
            || (!string.IsNullOrWhiteSpace(request.RelativeId) && request.RelativeId != issuer)))
            throw new CommunityError("Choose the inviter or add a new name.", 403);
        var data = session.Data;
        if (request.Profile == null) throw new CommunityError("Enter a name.");
        var profile = request.Profile.Clean();
        string? relative = null;
        string? added = null;
        if (!string.IsNullOrWhiteSpace(request.RelativeId)) relative = data.Find(request.RelativeId).Id;
        else
        {
            added = Profile.Text(request.NewRelative, 100);
            if (added.Length == 0) throw new CommunityError("Select a relative or enter their name.");
        }
        var claim = string.IsNullOrWhiteSpace(request.ClaimId) ? null : data.Find(request.ClaimId).Id;
        if (claim != null && (claim == relative || data.Accounts.Exists(a => a.PersonId == claim)))
            throw new CommunityError("Choose a different, unclaimed profile.");
        _ = CommunityData.Relationship(claim ?? "new", relative ?? "relative", request.Relation);
        data.Queue.Add(new(CommunityData.NewId(), session.Login!, profile, claim, relative, added,
            request.Relation, issuer, DateTimeOffset.UtcNow));
        data.Referrals.Remove(referral);
        session.Save();
        return Results.Ok();
    }

    private static IResult Review(CommunitySession session, Decision request)
    {
        session.RequireAdmin();
        var data = session.Data;
        var entry = data.Queue.Find(a => a.Id == request.Id) ?? throw new CommunityError("Request already handled.", 409);
        if (request.Approve) data.Approve(entry);
        data.Queue.Remove(entry);
        session.Save();
        return Results.Ok();
    }

    private static IResult Issue(CommunitySession session)
    {
        session.RequireFeature(session.Features.Referrals);
        var issuer = session.Member.PersonId;
        var referrals = session.Data.Referrals;
        referrals.RemoveAll(r => r.Expires <= DateTimeOffset.UtcNow);
        if (referrals.Count(r => r.Issuer == issuer) >= (session.IsAdmin ? 200 : 10))
            throw new CommunityError("Revoke an unused referral first.", 429);
        var phrase = ReferralCode(session.Data.Find(issuer).Profile.Name);
        var item = new Referral(CommunityData.NewId(), CommunityData.Digest(phrase), issuer, DateTimeOffset.UtcNow.AddDays(7));
        referrals.Add(item);
        session.Save();
        return Results.Ok(new { phrase, item.Id, item.Expires });
    }

    private static string ReferralCode(string name)
    {
        // Preserve letters and vowel marks in international names. The name is
        // public to the recipient and contributes no randomness to the code.
        var first = new StringBuilder();
        foreach (var rune in name.Trim().Normalize().EnumerateRunes())
        {
            if (Rune.IsWhiteSpace(rune)) break;
            if (Rune.IsLetter(rune) || (first.Length > 0 && Rune.GetUnicodeCategory(rune) is
                System.Globalization.UnicodeCategory.NonSpacingMark or System.Globalization.UnicodeCategory.SpacingCombiningMark))
                first.Append(Rune.ToLowerInvariant(rune));
        }
        var prefix = first.Length is > 0 and <= 100 ? first.ToString() : "member";
        static string Letters() => RandomNumberGenerator.GetString("abcdefghjkmnpqrstuvwxyz", 8);
        return $"{prefix}-{Letters()}-{Letters()}";
    }

    private static IResult Revoke(CommunitySession session, IdRequest request)
    {
        session.RequireFeature(session.Features.Referrals);
        var member = session.Member;
        var removed = session.Data.Referrals.RemoveAll(r => r.Id == request.Id &&
            (r.Issuer == member.PersonId || session.IsAdmin));
        if (removed == 0) throw new CommunityError("Referral unavailable.", 404);
        session.Save();
        return Results.Ok();
    }

    private static IResult SaveProfile(CommunitySession session, ProfileRequest request)
    {
        session.RequireFeature(session.Features.Profile);
        var member = session.Member;
        if (request.Profile == null) throw new CommunityError("Enter a name.");
        var clean = request.Profile.Clean();
        var people = session.Data.People;
        var id = request.Id ?? member.PersonId;
        if (request.Create)
        {
            session.RequireAdmin();
            id = CommunityData.NewId();
            people.Add(new(id, clean));
        }
        else
        {
            if (id != member.PersonId) session.RequireAdmin();
            people[people.IndexOf(session.Data.Find(id))] = new(id, clean);
        }
        session.Save();
        return Results.Ok(new { id });
    }

    private static IResult FromContact(CommunitySession session, ContactRequest request)
    {
        session.RequireAdmin();
        var data = session.Data;
        var profile = new Profile(request.Name, WhatsApp: request.WhatsApp).Clean();
        var relative = data.Find(request.RelativeId);
        if (data.People.Any(p => string.Equals(p.Profile.Name, profile.Name, StringComparison.OrdinalIgnoreCase)
            || (!string.IsNullOrEmpty(profile.WhatsApp) && p.Profile.WhatsApp == profile.WhatsApp)))
            throw new CommunityError("This name or WhatsApp number is already in the tree. Use New connection for an existing person.", 409);
        var id = CommunityData.NewId();
        var edge = CommunityData.Relationship(id, relative.Id, request.Relation);
        data.People.Add(new(id, profile));
        data.AddLink(edge);
        session.Save();
        return Results.Ok(new { id });
    }

    private static IResult Link(CommunitySession session, ConnectionRequest request)
    {
        session.RequireAdmin();
        if (request.Link == null) throw new CommunityError("Choose a connection.");
        if (request.Remove) session.Data.Links.Remove(request.Link);
        else session.Data.AddLink(request.Link);
        session.Save();
        return Results.Ok();
    }

    private static IResult AddContact(CommunitySession session, WorkspaceProvider provider, IdRequest request)
    {
        session.RequireAdmin();
        var profile = session.Data.Find(request.Id).Profile;
        var store = provider.Store().ValueOrThrow();
        var existing = store.ListAll(out _).ValueOrThrow();
        if (existing.Any(p => string.Equals(p.Name, profile.Name, StringComparison.OrdinalIgnoreCase)
            || (profile.WhatsApp is { Length: > 0 } phone && p.Phones.Any(n => Core.Person.DigitsOnly(n) == Core.Person.DigitsOnly(phone)))))
            throw new CommunityError("A matching name or number is already in your personal contacts.", 409);
        var result = new People.PersonCreator(store).Create(profile.Name,
            string.IsNullOrEmpty(profile.WhatsApp) ? [] : [profile.WhatsApp], [], []);
        return result.IsOk ? Results.Ok(new { result.ValueOrThrow().Id }) : Results.BadRequest(new { error = result.Message });
    }
}
