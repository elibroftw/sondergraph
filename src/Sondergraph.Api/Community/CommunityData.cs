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
    string? WhatsApp = null, string? Messenger = null)
{
    internal Profile Clean()
    {
        var name = Text(Name, 100);
        if (name.Length == 0) throw new CommunityError("Enter a name.");
        var handle = Text(Messenger, 80);
        if (handle.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('.' or '_')))
            throw new CommunityError("Enter a Messenger username without the URL.");
        return new Profile(name, Text(Occupation, 120), Text(Place, 100), Text(About, 600),
            string.IsNullOrWhiteSpace(WhatsApp) ? "" : Phone(WhatsApp), handle);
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
    internal bool Blood => Kind is "parent" or "sibling" or "blood";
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
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    internal static CommunityConfig Load(string path)
    {
        var config = JsonSerializer.Deserialize<CommunityConfig>(File.ReadAllText(path), Json);
        if (config is null || string.IsNullOrWhiteSpace(config.Name) || string.IsNullOrWhiteSpace(config.Author)
            || config.People is not { Count: > 0 } || config.Links is null
            || config.People.Exists(p => p is null || string.IsNullOrWhiteSpace(p.Id) || p.Profile is null)
            || config.Links.Exists(l => l is null)
            || !config.People.Exists(p => p.Id == config.FounderId)
            || config.People.DistinctBy(p => p.Id).Count() != config.People.Count)
            throw new InvalidDataException("Invalid community metadata, founder or seed people.");
        if (config.MemberFeatures is null || config.DefaultPage is not ("tree" or "referrals" or "settings"))
            throw new InvalidDataException("Provide memberFeatures and set defaultPage to tree, referrals or settings.");
        return config;
    }

    internal static CommunityConfig Default { get; } = new("Family community", "Community admin", "founder",
        [new("founder", new("Community admin"))], []);
}

internal sealed record Account(string PersonId, string Login, string? LinkedPhone = null,
    string? PasswordHash = null, int Revision = 0);
internal sealed record Referral(string Id, string Digest, string Issuer, DateTimeOffset Expires);
internal sealed record Application(string Id, string Login, Profile Profile, string? ClaimId, string? RelativeId,
    string? NewRelative, string Relation, string Referrer, DateTimeOffset Submitted);

internal sealed class CommunityData
{
    public List<Relative> People { get; set; } = [];
    public List<Connection> Links { get; set; } = [];
    public List<Account> Accounts { get; set; } = [];
    public List<Referral> Referrals { get; set; } = [];
    public List<Application> Queue { get; set; } = [];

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

    internal void AddLink(Connection edge)
    {
        Find(edge.From);
        Find(edge.To);
        if (edge.From == edge.To || edge.Kind is not ("parent" or "adoptive" or "partner" or "sibling" or "blood" or "marriage" or "community"))
            throw new CommunityError("Choose two different people and a relationship.");
        if (Links.Any(e => (e.Kind == edge.Kind || (e.Parent && edge.Parent)) &&
            ((edge.From == e.From && edge.To == e.To) || (!edge.Parent && edge.From == e.To && edge.To == e.From))))
            throw new CommunityError("This relationship is already recorded.");
        if (edge.Parent)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            var pending = new Stack<string>();
            pending.Push(edge.From);
            while (pending.TryPop(out var id))
            {
                if (id == edge.To) throw new CommunityError("This would make a person their own ancestor.");
                if (seen.Add(id))
                    foreach (var parent in Links.Where(e => e.Parent && e.To == id)) pending.Push(parent.From);
            }
        }
        Links.Add(edge);
    }

    internal void Approve(Application entry)
    {
        if (AccountFor(entry.Login) != null) throw new CommunityError("This account already has a profile.");
        var id = entry.ClaimId ?? NewId();
        if (entry.ClaimId != null)
        {
            if (Accounts.Exists(a => a.PersonId == id)) throw new CommunityError("This profile is already claimed.");
            People.Remove(Find(id));
        }
        People.Add(new(id, entry.Profile));
        var other = entry.RelativeId ?? NewId();
        if (entry.RelativeId == null) People.Add(new(other, new Profile(entry.NewRelative!)));
        var edge = Relationship(id, other, entry.Relation);
        if (!Links.Contains(edge) && (edge.Parent || !Links.Contains(new(edge.To, edge.From, edge.Kind))))
            AddLink(edge);
        Accounts.Add(new(id, entry.Login));
    }

    internal static Connection Relationship(string self, string relative, string relation) => relation switch
    {
        "child" => new(relative, self, "parent"),
        "adopted-child" => new(relative, self, "adoptive"),
        "parent" or "adoptive" or "sibling" or "partner" or "blood" or "marriage" or "community" =>
            new(self, relative, relation),
        _ => throw new CommunityError("Choose a relationship."),
    };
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
    internal MemberFeatures Features => IsAdmin ? MemberFeatures.All : Config.MemberFeatures;

    internal static ValueTask<object?> LockWrites(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var session = context.HttpContext.RequestServices.GetRequiredService<CommunitySession>();
        return HostedServer.LockWorkspace(context, next, session._workspace);
    }

    internal Referral ValidReferral(string? phrase)
    {
        var referral = Data.ValidReferral(phrase);
        if (!Config.MemberFeatures.Referrals && referral.Issuer != Config.FounderId)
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
            Accounts = [new(config.FounderId, owner)],
        };
        foreach (var edge in config.Links) initial.AddLink(edge);
        return initial;
    }

    internal void Save()
    {
        var write = AtomicFile.WriteAllText(FilePath, JsonSerializer.Serialize(Data, CommunityConfig.Json) + "\n");
        if (!write.IsOk) throw new CommunityError("The community data could not be saved.", 500);
    }
}
