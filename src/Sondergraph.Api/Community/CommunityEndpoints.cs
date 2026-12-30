using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.RateLimiting;

namespace Sondergraph.Api.Community;

internal sealed record CommunityBodyLimit(int Bytes);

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
        AncestorNotes.Map(api, writes);
        writes.MapPost("/profile", SaveProfile);
        writes.MapPost("/history", SaveHistory);
        writes.MapPost("/relationship-names", SaveRelationshipNames).WithMetadata(new CommunityBodyLimit(64 * 1024));
        writes.MapPost("/milestone", SaveMilestone).WithMetadata(new CommunityBodyLimit(64 * 1024));
        writes.MapPost("/role", SetRole);
        writes.MapPost("/remove-member", RemoveMember);
        writes.MapPost("/from-contact", FromContact);
        writes.MapPost("/connection", Link);
    }

    private sealed record RoleRequest(string Id, string Role);

    private static IResult SetRole(CommunitySession session, RoleRequest request)
    {
        session.RequireAdmin();
        if (request.Id == session.Config.FounderId || request.Role is not ("advisor" or "member"))
            throw new CommunityError("Choose a member or trusted advisor role.");
        var accounts = session.Data.Accounts;
        var index = accounts.FindIndex(a => a.PersonId == request.Id);
        if (index < 0) throw new CommunityError("Choose an approved member.");
        accounts[index] = accounts[index] with { Advisor = request.Role == "advisor" };
        session.Save();
        return Results.Ok();
    }

    private static IResult RemoveMember(CommunitySession session, IdRequest request)
    {
        var data = session.Data;
        if (!session.CanRemove(request.Id, DateTimeOffset.UtcNow))
            throw new CommunityError("You cannot remove this member.", 403);
        var person = data.Find(request.Id);
        if (data.Queue.Exists(a => a.ClaimId == request.Id || a.RelativeId == request.Id || a.Referrer == request.Id))
            throw new CommunityError("Review pending applications involving this person first.", 409);
        if (data.AncestorNotes.Exists(n => n.AncestorId == request.Id))
            throw new CommunityError("This profile has encrypted notes. Their authors must remove them first.", 409);
        if (data.AncestorNotes.Exists(n => n.Shares.Count == 1 && n.Shares.ContainsKey(request.Id)))
            throw new CommunityError("This person holds the last copy of a notes key. Share the notes with another descendant first.", 409);
        data.NoteKeys.Remove(request.Id);
        foreach (var note in data.AncestorNotes) note.Shares.Remove(request.Id);
        data.Milestones.RemoveAll(m => m.Includes(request.Id));
        data.People.Remove(person);
        data.Links.RemoveAll(l => l.From == request.Id || l.To == request.Id);
        data.Accounts.RemoveAll(a => a.PersonId == request.Id);
        data.Referrals.RemoveAll(r => r.Issuer == request.Id);
        data.PrivateContacts.Remove(request.Id);
        data.Creations.Remove(request.Id);
        session.Save();
        return Results.Ok();
    }

    private sealed record MilestoneRequest(Milestone Item, bool Remove = false, bool ConnectMarriage = false,
        string[]? SharedChildren = null);

    private static IResult SaveMilestone(CommunitySession session, MilestoneRequest request)
    {
        session.RequireManager();
        var data = session.Data;
        var item = request.Item ?? throw new CommunityError("Choose a milestone.");
        if (string.IsNullOrEmpty(item.Id) && !request.Remove)
        {
            item = item.Clean(data) with { Id = CommunityData.NewId() };
            if (request.ConnectMarriage && item.Title == "Marriage")
                data.Connect(new(item.FirstId, item.SecondId, "spouse"), request.SharedChildren);
            data.Milestones.Add(item);
        }
        else
        {
            var index = data.Milestones.FindIndex(m => m.Id == item.Id);
            if (index < 0) throw new CommunityError("This milestone no longer exists.", 404);
            if (request.Remove) data.Milestones.RemoveAt(index);
            else data.Milestones[index] = item.Clean(data);
        }
        session.Save();
        return Results.Ok(new { item.Id });
    }

    private static IResult SaveRelationshipNames(CommunitySession session, Dictionary<string, string> names)
    {
        session.RequireAdmin();
        if (!CommunityConfig.ValidRelationshipNames(names))
            throw new CommunityError("Choose up to 100 relationships and use 1–48 characters per name.");
        session.Data.RelationshipNames = names.ToDictionary(entry => entry.Key, entry => entry.Value.Trim());
        session.Save();
        return Results.Ok();
    }

    private sealed record HistoryRequest(string City, string? Text);

    private static IResult SaveHistory(CommunitySession session, HistoryRequest request)
    {
        session.RequireManager();
        var city = Profile.Text(request.City, 100);
        var text = request.Text?.Trim() ?? "";
        if (city.Length == 0 || text.Length > 6000)
            throw new CommunityError("Enter a city and up to 6000 characters of wiki content.");
        var pages = session.Data.History;
        var key = pages.Keys.FirstOrDefault(k => string.Equals(k, city, StringComparison.OrdinalIgnoreCase)) ?? city;
        if (text.Length == 0) pages.Remove(key);
        else pages[key] = text;
        session.Save();
        return Results.Ok();
    }

    // Keep the private workspace out of public profiles, member sessions and seed exports.
    private sealed record ContactMatch(string Id, string? Gender);
    private static Dictionary<string, ContactMatch>? Matches(CommunitySession session, WorkspaceProvider provider,
        out string? localOwner)
    {
        localOwner = null;
        var store = provider.Store();
        if (!store.IsOk) return null;
        var all = store.ValueOrThrow().ListAll(out _);
        if (!all.IsOk) return null;
        var ids = new Dictionary<string, Core.Person>();
        var profiles = new Dictionary<string, Core.Person>();
        var names = new Dictionary<string, Core.Person>(StringComparer.OrdinalIgnoreCase);
        var numbers = new Dictionary<string, Core.Person>();
        foreach (var person in all.ValueOrThrow())
        {
            if (session.Preview && person.IsMe) localOwner = person.Name;
            ids[person.Id] = person;
            foreach (var familyId in person.FamilyProfiles) profiles.TryAdd(familyId, person);
            names.TryAdd(person.Name.Trim(), person);
            foreach (var number in person.Phones) numbers.TryAdd(Core.Person.DigitsOnly(number), person);
        }
        var self = session.Member.PersonId;
        var matches = new Dictionary<string, ContactMatch>();
        foreach (var relative in session.Data.People)
        {
            if (relative.Id == self) continue;
            var profile = relative.Profile;
            var linked = session.Data.PrivateContacts.GetValueOrDefault(relative.Id);
            var match = profiles.GetValueOrDefault(relative.Id)
                ?? (linked == null ? null : ids.GetValueOrDefault(linked))
                ?? (profile.WhatsApp is { Length: > 0 } phone ? numbers.GetValueOrDefault(Core.Person.DigitsOnly(phone)) : null)
                ?? names.GetValueOrDefault(profile.Name.Trim());
            if (match != null) matches[relative.Id] = new(match.Id, match.GenderWasInferred ? null : match.Gender);
        }
        return matches;
    }

    private static IResult Session(CommunitySession s, HttpContext http, WorkspaceProvider provider)
    {
        var me = s.Current;
        var login = s.Login;
        var approved = me != null;
        var admin = s.IsAdmin;
        var manager = s.CanManage;
        var now = DateTimeOffset.UtcNow;
        var features = approved ? s.Features : null;
        var waiting = login != null && s.Data.Queue.Exists(a => a.Login == login);
        var people = !approved ? [] : s.Data.People
            .Where(p => features!.Tree || p.Id == me!.PersonId)
            .Select(p => features!.ContactDetails || p.Id == me!.PersonId
                ? p : p with { Profile = p.Profile with { WhatsApp = null, Messenger = null } })
            .ToArray();
        string? localOwner = null;
        var contacts = admin ? Matches(s, provider, out localOwner) : null;
        var author = s.Config.Author;
        if (author.Equals("Community admin", StringComparison.OrdinalIgnoreCase) && features?.Tree == true)
            author = s.Data.Find(s.Config.FounderId).Profile.Name;
        return Results.Ok(new
        {
            s.Config.Name, author, s.Preview, s.Facebook, admin,
            hub = s.HubMode, personal = Hub.IsPersonal(http),
            s.Config.DefaultPage, features, memberFeatures = admin ? s.Config.MemberFeatures : null,
            publicOrigin = s.Preview ? s.Config.PublicOrigin : null,
            status = approved ? "approved" : login == null ? "anonymous" : waiting ? "pending" : "applicant",
            display = http.User.FindFirst("display")?.Value,
            phone = login?.StartsWith("phone:", StringComparison.Ordinal) == true ? login[6..] : me?.LinkedPhone,
            password = me?.PasswordHash != null,
            myId = me?.PersonId,
            people,
            s.Config.Subregions,
            history = features?.Tree == true ? s.Data.History : null,
            relationshipNames = features?.Tree == true ? s.Data.RelationshipNames ?? s.Config.RelationshipNames : null,
            milestones = features?.Tree == true ? s.Data.Milestones : null,
            contacts, localOwner,
            manager,
            roles = manager ? s.Data.Accounts.ToDictionary(a => a.PersonId,
                a => a.PersonId == s.Config.FounderId ? "admin" : a.Advisor ? "advisor" : "member") : null,
            removable = manager ? people.Where(p => s.CanRemove(p.Id, now)).Select(p => p.Id).ToArray() : [],
            links = features?.Tree != true ? [] : s.Data.Links.Select(l => new { l.From, l.To, l.Kind, l.Parent, l.Blood }).ToArray(),
            queue = !manager ? [] : s.Data.Queue.Select(a => new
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
    private sealed record Decision(string Id, bool Approve, string[]? SharedChildren = null);
    private sealed record ProfileRequest(string? Id, Profile Profile, bool Create);
    // Keep private IDs separate from shared profiles. No notes, tags, emails or account data.
    private sealed record ContactRequest(string Name, string? WhatsApp, string RelativeId, string Relation,
        string? ContactId = null, string? Gender = null, string[]? SharedChildren = null);
    private sealed record ConnectionRequest(Connection Link, bool Remove, string[]? SharedChildren = null);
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
            p.Id, p.Profile.Name, claimable = !p.Profile.Deceased && !session.Data.Accounts.Exists(a => a.PersonId == p.Id),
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
        if (profile.Deceased) throw new CommunityError("You cannot sign up as a deceased person.");
        string? relative = null;
        string? added = null;
        if (!string.IsNullOrWhiteSpace(request.RelativeId)) relative = data.Find(request.RelativeId).Id;
        else
        {
            added = Profile.Text(request.NewRelative, 100);
            if (added.Length == 0) throw new CommunityError("Select a relative or enter their name.");
        }
        var claim = string.IsNullOrWhiteSpace(request.ClaimId) ? null : data.Find(request.ClaimId).Id;
        if (claim != null && (claim == relative || data.Find(claim).Profile.Deceased || data.Accounts.Exists(a => a.PersonId == claim)))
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
        session.RequireManager();
        var data = session.Data;
        var entry = data.Queue.Find(a => a.Id == request.Id) ?? throw new CommunityError("Request already handled.", 409);
        if (request.Approve) data.Approve(entry, session.Member.PersonId, request.SharedChildren);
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
            session.RequireManager();
            id = CommunityData.NewId();
            session.Data.AddPerson(new(id, clean), member.PersonId);
        }
        else
        {
            if (id != member.PersonId) session.RequireManager();
            if (id == session.Config.FounderId) session.RequireAdmin();
            if (clean.Deceased && session.Data.Accounts.Exists(a => a.PersonId == id))
                throw new CommunityError("A profile with an active account cannot be marked deceased.");
            people[people.IndexOf(session.Data.Find(id))] = new(id, clean);
        }
        session.Save();
        return Results.Ok(new { id });
    }

    private static IResult FromContact(CommunitySession session, ContactRequest request, WorkspaceProvider provider)
    {
        session.RequireManager();
        if (request.ContactId != null) session.RequireAdmin();
        var data = session.Data;
        var profile = new Profile(request.Name, WhatsApp: request.WhatsApp, Gender: request.Gender).Clean();
        var relative = data.Find(request.RelativeId);
        if (data.People.Any(p => string.Equals(p.Profile.Name, profile.Name, StringComparison.OrdinalIgnoreCase)
            || (!string.IsNullOrEmpty(profile.WhatsApp) && p.Profile.WhatsApp == profile.WhatsApp)))
            throw new CommunityError("This name or WhatsApp number is already in the tree. Use New connection for an existing person.", 409);
        var id = CommunityData.NewId();
        var edge = CommunityData.Relationship(id, relative.Id, request.Relation);
        if (request.ContactId is { Length: > 0 } contactId)
        {
            var store = provider.Store().ValueOrThrow();
            if (!store.ListAll(out _).ValueOrThrow().Any(person => person.Id == contactId && person.IsPerson))
                throw new CommunityError("Choose a contact in this workspace.");
            if (data.PrivateContacts.ContainsValue(contactId))
                throw new CommunityError("This contact is already in the tree.", 409);
            data.PrivateContacts[id] = contactId;
        }
        data.AddPerson(new(id, profile), session.Member.PersonId);
        data.Connect(edge, request.SharedChildren);
        session.Save();
        return Results.Ok(new { id });
    }

    private static IResult Link(CommunitySession session, ConnectionRequest request)
    {
        session.RequireManager();
        if (request.Link == null) throw new CommunityError("Choose a connection.");
        if (request.Remove) session.Data.Links.Remove(request.Link);
        else session.Data.Connect(request.Link, request.SharedChildren);
        session.Save();
        return Results.Ok();
    }

    private static IResult AddContact(CommunitySession session, WorkspaceProvider provider, IdRequest request)
    {
        session.RequireAdmin();
        if (request.Id == session.Member.PersonId)
            throw new CommunityError("You cannot add your own profile to contacts.");
        var profile = session.Data.Find(request.Id).Profile;
        var store = provider.Store().ValueOrThrow();
        var matches = Matches(session, provider, out _) ?? throw new CommunityError("Cannot check your contacts.", 503);
        if (matches.ContainsKey(request.Id))
            throw new CommunityError("A matching name or number is already in your personal contacts.", 409);
        var result = new People.PersonCreator(store).Create(profile.Name,
            string.IsNullOrEmpty(profile.WhatsApp) ? [] : [profile.WhatsApp], familyProfile: request.Id);
        return result.IsOk ? Results.Ok(new { result.ValueOrThrow().Id }) : Results.BadRequest(new { error = result.Message });
    }
}
