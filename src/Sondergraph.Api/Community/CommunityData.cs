using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Sondergraph.Workspaces;

namespace Sondergraph.Api.Community;

internal sealed class CommunityError(string message, int status = 400) : Exception(message)
{
    internal int Status { get; } = status;
}

internal sealed record Profile(
    string Name, string? Occupation = null, string? Place = null, string? About = null,
    string? WhatsApp = null, string? Messenger = null, string? Gender = null, string? Subregion = null,
    bool Deceased = false)
{
    internal Profile Clean()
    {
        var name = Text(Name, 100);
        if (name.Length == 0) throw new CommunityError("Enter a name.");
        var handle = Text(Messenger, 80);
        if (handle.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('.' or '_')))
            throw new CommunityError("Enter a Messenger username without the URL.");
        return new Profile(name, Text(Occupation, 120), Text(Place, 100), Text(About, 600),
            string.IsNullOrWhiteSpace(WhatsApp) ? "" : Phone(WhatsApp), handle,
            Gender is "F" or "M" ? Gender : null, Text(Subregion, 100), Deceased);
    }

    internal static string Text(string? value, int limit)
    {
        var text = value?.Trim() ?? "";
        if (text.Length > limit || text.Any(char.IsControl))
            throw new CommunityError($"Use up to {limit} characters on one line.");
        return text;
    }

    internal static string Phone(string? value)
    {
        var digits = string.Concat(Text(value, 40).Where(c => c is not (' ' or '-' or '(' or ')')));
        if (digits.Length is < 8 or > 16 || digits[0] != '+' || digits[1] == '0' || !digits.Skip(1).All(char.IsAsciiDigit))
            throw new CommunityError("Use an international number with + and the country code.");
        return digits;
    }
}

internal sealed record Relative(string Id, Profile Profile);
internal sealed record Connection(string From, string To, string Kind)
{
    internal bool Parent => Kind is "parent" or "adoptive";
    // From is a cousin on To's side of the family. The reverse side is independent.
    internal bool Cousin => Kind is "maternal-cousin" or "paternal-cousin";
    internal bool Blood => Cousin || Kind is "parent" or "sibling" or "blood";
    internal bool Directional => Parent || Cousin;
    internal bool Valid => Parent || Blood || Kind is "spouse" or "marriage" or "community";

    internal bool Matches(Connection other) => Kind == other.Kind &&
        ((From == other.From && To == other.To) || (!Directional && From == other.To && To == other.From));
}

// Missing settings preserve existing installations. Reject spelling mistakes in the
// feature block so an intended restriction cannot silently leave a feature on.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record MemberFeatures(bool Tree = true, bool ContactDetails = true, bool Profile = true,
    bool Referrals = true, bool AccountSecurity = true)
{
    internal static MemberFeatures All { get; } = new();
}

internal sealed record CommunityConfig(string Name, string Author, string FounderId, List<Relative> People,
    List<Connection> Links, string? PublicOrigin = null, string DefaultPage = "tree")
{
    public MemberFeatures MemberFeatures { get; init; } = MemberFeatures.All;
    public Dictionary<string, string[]> Subregions { get; init; } = [];
    public Dictionary<string, string> History { get; init; } = [];
    public Dictionary<string, string> RelationshipNames { get; init; } = [];
    public List<Milestone> Milestones { get; init; } = [];
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    internal static CommunityConfig Load(string path)
    {
        var config = JsonSerializer.Deserialize<CommunityConfig>(File.ReadAllText(path), Json);
        if (config is null || string.IsNullOrWhiteSpace(config.Name) || string.IsNullOrWhiteSpace(config.Author)
            || config.People is not { Count: > 0 } || config.Links is null
            || config.People.Exists(p => p is null || string.IsNullOrWhiteSpace(p.Id) || p.Profile is null)
            || config.Links.Exists(l => l is null)
            || config.Milestones is null || config.Milestones.Exists(m => m is null)
            || !config.People.Exists(p => p.Id == config.FounderId && !p.Profile.Deceased)
            || config.People.DistinctBy(p => p.Id).Count() != config.People.Count)
            throw new InvalidDataException("Invalid community metadata, founder or seed people.");
        if (config.MemberFeatures is null || config.DefaultPage is not ("tree" or "referrals" or "settings"))
            throw new InvalidDataException("Provide memberFeatures and set defaultPage to tree, referrals or settings.");
        if (config.Subregions is null || config.Subregions.Any(entry => string.IsNullOrWhiteSpace(entry.Key)
            || entry.Key.Length > 100 || entry.Value is null || entry.Value.Any(v => string.IsNullOrWhiteSpace(v) || v.Length > 100))
            || config.History is null || config.History.Any(entry => string.IsNullOrWhiteSpace(entry.Key)
                || entry.Key.Length > 100 || string.IsNullOrWhiteSpace(entry.Value) || entry.Value.Length > 6000))
            throw new InvalidDataException("Use city names with subregion lists and wiki content up to 6000 characters.");
        if (!ValidRelationshipNames(config.RelationshipNames))
            throw new InvalidDataException("Check the relationship paths and names in relationshipNames.");
        return config;
    }

    internal static bool ValidRelationshipNames(Dictionary<string, string>? names) =>
        names is { Count: <= 100 } && names.All(entry =>
            entry.Key.Length <= 120 && entry.Key.Split('.').All(part => part is
                "parent" or "mother" or "father" or "child" or "daughter" or "son" or
                "sibling" or "sister" or "brother" or "spouse" or "wife" or "husband" or
                "adoptive" or "adoptive-mother" or "adoptive-father" or
                "adopted-child" or "adopted-daughter" or "adopted-son" or
                "cousin" or "maternal-cousin" or "paternal-cousin" or "marriage" or "community" or "blood")
            && !string.IsNullOrWhiteSpace(entry.Value) && entry.Value.Length <= 48 && !entry.Value.Any(char.IsControl));

    internal static CommunityConfig Default { get; } = new("Family community", "Community admin", "founder",
        [new("founder", new("Community admin"))], []);
}

internal sealed record Account(string PersonId, string Login, string? LinkedPhone = null,
    string? PasswordHash = null, int Revision = 0, bool Advisor = false);
internal sealed record Creation(string By, DateTimeOffset At);
internal sealed record Referral(string Id, string Digest, string Issuer, DateTimeOffset Expires);
internal sealed record Application(string Id, string Login, Profile Profile, string? ClaimId, string? RelativeId,
    string? NewRelative, string Relation, string Referrer, DateTimeOffset Submitted);

internal sealed class CommunityData
{
    public List<Relative> People { get; set; } = [];
    public Dictionary<string, string> PrivateContacts { get; set; } = [];
    public Dictionary<string, string> History { get; set; } = [];
    // Unedited trees inherit the site configuration. An empty override restores English.
    public Dictionary<string, string>? RelationshipNames { get; set; }
    public List<Milestone> Milestones { get; set; } = [];
    public List<Connection> Links { get; set; } = [];
    public List<Account> Accounts { get; set; } = [];
    public Dictionary<string, Creation> Creations { get; set; } = [];
    public List<Referral> Referrals { get; set; } = [];
    public List<Application> Queue { get; set; } = [];
    public Dictionary<string, NoteKey> NoteKeys { get; set; } = [];
    public List<AncestorNote> AncestorNotes { get; set; } = [];

    internal static string NewId() => Guid.NewGuid().ToString("N");
    internal static string Digest(string? phrase) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Profile.Text(phrase, 128).ToUpperInvariant())));

    internal Referral ValidReferral(string? phrase)
    {
        var hash = Digest(phrase);
        return Referrals.Find(r => r.Digest == hash && r.Expires > DateTimeOffset.UtcNow)
            ?? throw new CommunityError("This referral is missing, expired or already used.", 403);
    }

    internal Account? AccountFor(string login) => Accounts.Find(a =>
        a.Login == login || (a.LinkedPhone != null && "phone:" + a.LinkedPhone == login));

    internal Relative Find(string id) => People.Find(p => p.Id == id)
        ?? throw new CommunityError("Choose a person in this community.");

    // Recompute eligibility under the write lock. The client can opt out of
    // suggestions, but cannot nominate unrelated children.
    internal void Connect(Connection edge, string[]? sharedChildren)
    {
        AddLink(edge);
        if (edge.Kind is not ("spouse" or "parent")) return;
        var other = OnlySpouse(edge.From);
        if (other == null || OnlySpouse(other) != edge.From) return;
        var children = Links.Where(l => l.Kind == "parent" && (edge.Kind == "parent"
            ? l == edge : l.From == edge.From || l.From == other)).ToArray();
        foreach (var child in children)
        {
            // An empty ID represents the new child on an import or approval form.
            if (sharedChildren != null && !sharedChildren.Contains(child.To)
                && !(edge.Kind == "parent" && sharedChildren.Contains(""))) continue;
            if (Links.Any(l => l.Parent && l.To == child.To && l != child)) continue;
            var parent = child.From == edge.From ? other : edge.From;
            if (IsAncestor(child.To, parent) || AreSiblings(parent, child.To)) continue;
            AddLink(new(parent, child.To, "parent"));
        }
    }

    private string? OnlySpouse(string id)
    {
        var spouses = Links.Where(l => l.Kind == "spouse" && (l.From == id || l.To == id))
            .Select(l => l.From == id ? l.To : l.From).ToArray();
        return spouses.Length == 1 ? spouses[0] : null;
    }

    private bool IsAncestor(string ancestor, string person)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Stack<string>();
        pending.Push(person);
        while (pending.TryPop(out var id))
        {
            if (id == ancestor) return true;
            if (seen.Add(id))
                foreach (var parent in Links.Where(e => e.Parent && e.To == id)) pending.Push(parent.From);
        }
        return false;
    }

    private bool AreSiblings(string a, string b)
    {
        var parents = Links.Where(l => l.Kind == "parent" && l.To == a).Select(l => l.From).ToHashSet();
        var sibling = new Connection(a, b, "sibling");
        return Links.Any(l => sibling.Matches(l) || (l.Kind == "parent" && l.To == b && parents.Contains(l.From)));
    }

    internal void AddLink(Connection edge, bool seed = false)
    {
        Find(edge.From);
        Find(edge.To);
        if (edge.From == edge.To || (!edge.Valid && !(seed && edge.Kind == "partner")))
            throw new CommunityError("Choose two different people and a relationship.");
        if (Links.Any(e => edge.Matches(e) || (e.From == edge.From && e.To == edge.To &&
            ((edge.Parent && e.Parent) || (edge.Cousin && e.Cousin)))))
            throw new CommunityError("This relationship is already recorded.");
        if (edge.Parent && IsAncestor(edge.To, edge.From))
            throw new CommunityError("This would make a person their own ancestor.");
        if (edge.Kind == "spouse")
        {
            if (IsAncestor(edge.To, edge.From) || IsAncestor(edge.From, edge.To) || AreSiblings(edge.From, edge.To))
                throw new CommunityError("Check the family links. Spouses cannot be siblings or direct ancestors.");
            // Replace an ambiguous legacy connection only after an explicit marriage.
            Links.RemoveAll((edge with { Kind = "partner" }).Matches);
        }
        Links.Add(edge);
    }

    internal void AddPerson(Relative person, string creator)
    {
        People.Add(person);
        Creations[person.Id] = new(creator, DateTimeOffset.UtcNow);
    }

    internal void Approve(Application entry, string reviewer, string[]? sharedChildren)
    {
        if (AccountFor(entry.Login) != null) throw new CommunityError("This account already has a profile.");
        if (entry.Profile.Deceased || (entry.ClaimId != null && Find(entry.ClaimId).Profile.Deceased))
            throw new CommunityError("A deceased profile cannot be claimed.");
        var id = entry.ClaimId ?? NewId();
        if (entry.ClaimId != null)
        {
            if (Accounts.Exists(a => a.PersonId == id)) throw new CommunityError("This profile is already claimed.");
            // Claiming a pre-existing profile must not reset its removal window.
            People[People.IndexOf(Find(id))] = new(id, entry.Profile);
        }
        else AddPerson(new(id, entry.Profile), reviewer);
        var other = entry.RelativeId ?? NewId();
        if (entry.RelativeId == null) AddPerson(new(other, new Profile(entry.NewRelative!)), reviewer);
        var edge = Relationship(id, other, entry.Relation == "partner" ? "spouse" : entry.Relation);
        if (!Links.Any(edge.Matches)) Connect(edge, sharedChildren);
        Accounts.Add(new(id, entry.Login));
    }

    internal static Connection Relationship(string self, string relative, string relation)
    {
        Connection edge = relation switch
        {
            "child" => new(relative, self, "parent"),
            "adopted-child" => new(relative, self, "adoptive"),
            _ => new(self, relative, relation),
        };
        return edge.Valid ? edge : throw new CommunityError("Choose a relationship.");
    }
}

internal sealed record CommunitySite(CommunityConfig? Config, string? OwnerLogin, bool Facebook, Workspace? FamilyStorage = null, bool HubMode = false)
{
    internal bool Standalone => Config != null;
}

// One request gets one snapshot. The workspace write lock covers the entire read/modify/save.
internal sealed class CommunitySession(WorkspaceProvider provider, CommunitySite site, IHttpContextAccessor accessor)
{
    private readonly Workspace _workspace = site.FamilyStorage ?? provider.Resolve().ValueOrThrow();
    private CommunityData? _data;
    private CommunityConfig? _config;
    private string FilePath => Path.Combine(_workspace.DataDirectory, "community.json");
    internal CommunityConfig Config => _config ??= site.Config ?? LocalConfig();
    internal CommunityData Data => _data ??= Read(_workspace, Config, site.OwnerLogin ?? "local");
    internal bool Preview => !site.Standalone;
    internal bool Facebook => site.Facebook;
    internal bool HubMode => site.HubMode;
    internal string Binding(bool settings) =>
        "family:" + Hub.Scope(accessor.HttpContext!) + (settings ? ":settings:" + Member.PersonId : ":login");
    internal string? Login => Preview ? "local" : accessor.HttpContext!.User.Identity?.Name;
    internal Account? Current
    {
        get
        {
            if (Login is not { } login) return null;
            var account = Data.AccountFor(login);
            var version = accessor.HttpContext!.User.FindFirst("revision")?.Value ?? "0";
            if (account != null && account.Revision.ToString(System.Globalization.CultureInfo.InvariantCulture) != version)
                throw new CommunityError("Sign in again with your phone and password.", 401);
            return account;
        }
    }
    internal Account Member => Current ?? throw new CommunityError("Membership approval is required.", 403);
    internal bool IsAdmin => Current?.PersonId == Config.FounderId;
    internal bool CanManage => IsAdmin || Current?.Advisor == true;
    internal MemberFeatures Features => CanManage ? MemberFeatures.All : Config.MemberFeatures;

    internal void RequireManager()
    {
        if (!CanManage) throw new CommunityError("Only the administrator or a trusted advisor can do that.", 403);
    }

    internal bool CanRemove(string id, DateTimeOffset now)
    {
        if (!CanManage || id == Config.FounderId || id == Member.PersonId) return false;
        if (IsAdmin) return true;
        return !Data.Accounts.Exists(a => a.PersonId == id && a.Advisor)
            && Data.Creations.TryGetValue(id, out var created) && created.By == Member.PersonId
            && created.At <= now && now - created.At < TimeSpan.FromHours(24);
    }

    internal static ValueTask<object?> LockWrites(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var session = context.HttpContext.RequestServices.GetRequiredService<CommunitySession>();
        return HostedServer.LockWorkspace(context, next, session._workspace);
    }

    internal Referral ValidReferral(string? phrase)
    {
        var referral = Data.ValidReferral(phrase);
        if (!Config.MemberFeatures.Referrals && referral.Issuer != Config.FounderId
            && !Data.Accounts.Exists(a => a.PersonId == referral.Issuer && a.Advisor))
            throw new CommunityError("Member invitations are disabled. Request an administrator invitation.", 403);
        return referral;
    }

    internal void RequireFeature(bool enabled)
    {
        _ = Member;
        if (!enabled) throw new CommunityError("This feature is disabled for members.", 403);
    }

    internal void RequireAdmin()
    {
        if (!IsAdmin) throw new CommunityError("Only the community administrator can do that.", 403);
    }

    private CommunityConfig LocalConfig()
    {
        var path = Path.Combine(_workspace.DataDirectory, "community.config.json");
        if (File.Exists(path)) return CommunityConfig.Load(path);
        var dev = Path.Combine(AppContext.BaseDirectory, "community.local.json");
        return File.Exists(dev) ? CommunityConfig.Load(dev) : CommunityConfig.Default;
    }

    internal static CommunityData Read(Workspace workspace, CommunityConfig config, string owner)
    {
        var path = Path.Combine(workspace.DataDirectory, "community.json");
        var contents = AtomicFile.ReadAllTextOrNull(path);
        if (!contents.IsOk) throw new IOException(contents.Message);
        if (contents.ValueOrThrow() is { } json)
        {
            var saved = JsonSerializer.Deserialize<CommunityData>(json, CommunityConfig.Json)
                ?? throw new InvalidDataException("Community file is empty.");
            if (!saved.Accounts.Exists(a => a.PersonId == config.FounderId && a.Login == owner))
                throw new CommunityError("The configured founder does not match the community data.", 409);
            return saved;
        }
        var initial = new CommunityData
        {
            People = config.People.Select(p => new Relative(p.Id, p.Profile.Clean())).ToList(),
            History = new(config.History),
            Accounts = [new(config.FounderId, owner)],
        };
        foreach (var edge in config.Links) initial.AddLink(edge, seed: true);
        foreach (var item in config.Milestones)
            initial.Milestones.Add(item.Clean(initial) with { Id = $"seed-{initial.Milestones.Count}" });
        return initial;
    }

    internal void Save()
    {
        var write = AtomicFile.WriteAllText(FilePath, JsonSerializer.Serialize(Data, CommunityConfig.Json) + "\n");
        if (!write.IsOk) throw new CommunityError("The community data could not be saved.", 500);
    }
}
