using System.Globalization;

namespace Sondergraph.Api.Community;

internal sealed record MilestoneLink(string Url, string? Label = null);

// A historical event belongs to two profiles, independently of their current
// relationship. Both profiles reference this one record.
internal sealed record Milestone(string FirstId, string SecondId, string Title, string? Date = null,
    string? Place = null, string? Story = null, List<MilestoneLink>? Media = null, string? Id = null)
{
    internal bool Includes(string id) => FirstId == id || SecondId == id;

    internal Milestone Clean(CommunityData data)
    {
        data.Find(FirstId);
        data.Find(SecondId);
        if (FirstId == SecondId) throw new CommunityError("Choose two different people.");
        var title = Profile.Text(Title, 100);
        if (title.Length == 0) throw new CommunityError("Enter a milestone title.");
        var date = Profile.Text(Date, 10);
        // Unknown month and day stay unknown. Validate using a complete date.
        var full = date.Length switch { 4 => date + "-01-01", 7 => date + "-01", _ => date };
        if (date.Length > 0 && !DateOnly.TryParseExact(full, "yyyy-MM-dd", CultureInfo.InvariantCulture,
            DateTimeStyles.None, out _)) throw new CommunityError("Enter a valid year, month or date.");
        var story = Story?.Trim() ?? "";
        if (story.Length > 3000 || story.Any(c => char.IsControl(c) && c is not ('\r' or '\n' or '\t')))
            throw new CommunityError("Use up to 3000 characters for the story.");
        if (Media?.Count > 6) throw new CommunityError("Add up to six links to each milestone.");
        var links = new List<MilestoneLink>();
        foreach (var link in Media ?? [])
        {
            var url = Profile.Text(link?.Url, 2048);
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")
                || uri.UserInfo.Length != 0 || uri.Host.Length == 0 || url.Contains('\\') || url.Any(char.IsWhiteSpace))
                throw new CommunityError("Enter a full HTTP or HTTPS link without sign-in details.");
            if (links.Exists(l => l.Url == url)) throw new CommunityError("This link is already included.");
            links.Add(new(url, Profile.Text(link?.Label, 80)));
        }
        return this with { Title = title, Date = date, Place = Profile.Text(Place, 160), Story = story, Media = links };
    }
}
