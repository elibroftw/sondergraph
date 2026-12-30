using Sondergraph.Core;

namespace Sondergraph.People;

/// <summary>
/// Edits the user-owned fields of a person: relationship tier, tags and locations.
/// </summary>
/// <remarks>
/// <para>
/// These are the fields that make the contact graph <em>yours</em> rather than a dump of what
/// the platforms had. Everything else in a person record is written by ingest; these three
/// are authored, and ingest must never overwrite them (DESIGN.md §4.2).
/// </para>
/// <para>
/// Every operation here is a read-modify-write of one file, which is why they require the
/// workspace lock. They are deliberately small and explicit rather than a generic
/// "update any field" API: a caller that can set arbitrary fields can also clobber one
/// another, and the whole point of the split is that machine-owned and human-owned fields do
/// not drift into each other.
/// </para>
/// </remarks>
public sealed class PersonEditor
{
    private readonly PersonStore _store;

    /// <summary>Creates an editor over a store.</summary>
    public PersonEditor(PersonStore store)
    {
        ArgumentNullException.ThrowIfNull(store);
        _store = store;
    }

    /// <summary>Sets how close a contact is.</summary>
    public Result SetTier(string personId, ContactTier tier) =>
        SetTiers(personId, [tier]);

    /// <summary>Replace the relationship selection in one write.</summary>
    public Result SetTiers(string personId, IReadOnlyList<ContactTier> tiers)
    {
        ArgumentNullException.ThrowIfNull(tiers);
        return Mutate(personId, person => person with { Tiers = tiers });
    }

    /// <summary>Records a cousin on the specified side of the person's family without synthesizing ancestors.</summary>
    public Result SetCousin(string personId, string cousinId, bool maternal, bool remove, MergeLog merges)
    {
        ArgumentNullException.ThrowIfNull(merges);
        var loaded = _store.ListAll(out _);
        if (!loaded.IsOk) return Result.Fail(loaded.Code, loaded.Message, loaded.Hint);
        var people = loaded.ValueOrThrow();
        var current = people.FirstOrDefault(p => p.Id == personId);
        if (personId == cousinId || current is not { IsPerson: true, NotAContact: false } ||
            !people.Any(p => p.Id == cousinId && p.IsPerson && !p.NotAContact))
            return Result.Fail(ErrorCode.Unknown, "Choose two different people in this workspace.");

        bool IsCousin(string id) => (merges.FindAbsorbing(id)?.SurvivorId ?? id) == cousinId;
        var same = maternal ? current.MaternalCousins : current.PaternalCousins;
        var opposite = maternal ? current.PaternalCousins : current.MaternalCousins;
        if (!remove && opposite.Any(IsCousin))
            return Result.Fail(ErrorCode.Unknown, "Unlink the existing cousin relationship before changing sides.");
        var linked = same.Any(IsCousin);
        if ((linked && !remove) || (!linked && remove)) return Result.Ok();
        var updated = same.Where(id => !IsCousin(id)).ToList();
        if (!remove) updated.Add(cousinId);
        return Mutate(personId, p => maternal
            ? p with { MaternalCousins = updated }
            : p with { PaternalCousins = updated });
    }

    /// <summary>Edits a parent link without creating a loop in the family tree.</summary>
    public Result SetParent(string childId, string parentId, bool remove, MergeLog merges)
    {
        ArgumentNullException.ThrowIfNull(merges);
        var all = _store.LoadAllIncludingDeleted();
        if (!all.IsOk) return Result.Fail(all.Code, all.Message, all.Hint);
        var people = all.ValueOrThrow().ToDictionary(p => p.Id, StringComparer.Ordinal);
        if (!people.TryGetValue(childId, out var child) || !people.TryGetValue(parentId, out var parent)
            || !child.IsPerson || !parent.IsPerson || child.NotAContact || parent.NotAContact)
        {
            return Result.Fail(ErrorCode.Unknown, "Choose two people in this workspace.");
        }

        string Resolve(string id) => merges.FindAbsorbing(id)?.SurvivorId ?? id;
        if (remove)
        {
            return Mutate(childId, p => p with { Parents = p.Parents.Where(id => Resolve(id) != parentId).ToList() });
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var ancestors = new Stack<string>();
        ancestors.Push(parentId);
        while (ancestors.TryPop(out var id))
        {
            if (id == childId)
            {
                return Result.Fail(ErrorCode.Unknown, "This would make someone their own ancestor.");
            }
            if (seen.Add(id) && people.TryGetValue(id, out var person))
            {
                foreach (var next in person.Parents) ancestors.Push(Resolve(next));
            }
        }

        return child.Parents.Any(id => Resolve(id) == parentId)
            ? Result.Ok()
            : Mutate(childId, p => p with { Parents = [.. p.Parents, parentId] });
    }

    /// <summary>Sets how this person prefers to be contacted, or clears it.</summary>
    /// <remarks>
    /// The channel is normalised on write, so "Signal" and "signal" cannot become two entries
    /// in the derived dropdown. An empty value clears the field rather than storing an empty
    /// string, which would otherwise count as a channel with no name.
    /// </remarks>
    public Result SetPreferredChannel(string personId, string? channel)
    {
        var normalised = PreferredChannels.Normalise(channel);

        return Mutate(personId, person => person with
        {
            PreferredChannel = normalised.Length == 0 ? null : normalised,
        });
    }

    /// <summary>Records how you know this person, or clears it.</summary>
    /// <remarks>
    /// Normalised on write so "Work" and "work" cannot become two entries in the derived
    /// suggestion list. An empty value clears the field rather than storing an empty string,
    /// which would otherwise count as a recorded connection with no content.
    /// </remarks>
    public Result SetHowWeMet(string personId, string? howWeMet)
    {
        var normalised = ConnectionKinds.Normalise(howWeMet);

        return Mutate(personId, person => person with
        {
            HowWeMet = normalised.Length == 0 ? null : normalised,
        });
    }

    /// <summary>
    /// Adds an account for a platform the export never covered.
    /// </summary>
    /// <param name="personId">Person to annotate.</param>
    /// <param name="platform">Platform key, e.g. <c>signal</c>.</param>
    /// <param name="handle">Handle, username or phone number on that platform.</param>
    /// <param name="profileUrl">Optional profile URL.</param>
    /// <remarks>
    /// <para>
    /// Ingest only knows the platforms it has exports for. Signal in particular has no
    /// contact export at all, so a Signal number or username can only ever be entered by
    /// hand. This is the general path for that: any platform, any handle.
    /// </para>
    /// <para>
    /// An existing account with the same platform and handle is replaced rather than
    /// duplicated, so correcting a typo does not leave two entries.
    /// </para>
    /// </remarks>
    /// <summary>
    /// Deletes a person, if they contain nothing a user would miss.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Exists for records that should never have been contacts at all: GitHub thread
    /// notifications synced from a mailbox become people named after a repository, holding
    /// nothing but machine-generated addresses.
    /// </para>
    /// <para>
    /// The guard is the point. Deletion is irreversible, and the records most likely to look
    /// like junk are also the ones a merge may have absorbed real data into. A person with a
    /// phone, email, tier, tag, location, note or description is refused, so this can only
    /// remove genuine shells.
    /// </para>
    /// </remarks>
    public Result DeleteIfEmpty(string personId)
    {
        var loaded = _store.Load(personId);

        if (!loaded.IsOk)
        {
            return Result.Fail(loaded.Code, loaded.Message, loaded.Hint);
        }

        var person = loaded.ValueOrThrow();

        // Machine addresses do not count as content: they are precisely what makes a record
        // junk, so counting them made the guard refuse every record it exists to remove.
        // The first version did exactly that and removed nothing.
        var hasRealEmail = person.Emails.Any(ContactEmails.IsPersonAddress);

        var hasContent =
            person.Phones.Count > 0
            || hasRealEmail
            || person.Tier != ContactTier.Unknown
            || person.DoNotContact
            || person.SignalMarked
            || person.Tags.Count > 0
            || person.Locations.Count > 0
            || person.Notes.Count > 0
            || !string.IsNullOrWhiteSpace(person.HowWeMet)
            || !string.IsNullOrWhiteSpace(person.PreferredChannel);

        if (hasContent)
        {
            return Result.Fail(
                ErrorCode.Unknown,
                $"{person.Name} still has details recorded, so it was not deleted.");
        }

        // Moved aside rather than deleted, so a mistaken purge can be undone by moving the
        // directory back. Notes and media live inside it.
        var directory = _store.DirectoryFor(personId);

        if (!Directory.Exists(directory))
        {
            return Result.Fail(ErrorCode.Unknown, "That person's directory no longer exists.");
        }

        var trash = Path.Combine(_store.PeopleDirectory, ".trash");
        Directory.CreateDirectory(trash);

        var destination = Path.Combine(
            trash,
            $"{Path.GetFileName(directory)}-{DateTime.UtcNow:yyyyMMddHHmmss}");

        Directory.Move(directory, destination);

        return Result.Ok();
    }

    /// <summary>
    /// Records that <paramref name="personId"/> lists <paramref name="friendId"/> as a mutual.
    /// </summary>
    /// <remarks>
    /// <para>
    /// One direction only, and stored on the listing record. The link is a statement about
    /// what one person says of another: "I know Ada" is yours to assert about Ada, and it is
    /// not the same claim as Ada asserting it about you. Writing both sides used to make that
    /// distinction unrepresentable, and forced a guess whenever only one side was known.
    /// </para>
    /// <para>
    /// The relationship is still read as two-way when both sides list each other - a mutual in
    /// the ordinary sense - and that is now a fact derived from the data rather than imposed
    /// on write. Existing records, which were written symmetrically, therefore keep working
    /// unchanged: they are simply reciprocal.
    /// </para>
    /// <para>
    /// Self-links are refused: a person is not their own mutual, and allowing it would put a
    /// confusing loop in the graph view.
    /// </para>
    /// </remarks>
    public Result AddFriend(string personId, string friendId)
    {
        if (string.IsNullOrWhiteSpace(personId) || string.IsNullOrWhiteSpace(friendId))
        {
            return Result.Fail(ErrorCode.Unknown, "A friendship needs two people.");
        }

        if (string.Equals(personId, friendId, StringComparison.OrdinalIgnoreCase))
        {
            return Result.Fail(ErrorCode.Unknown, "A person cannot be friends with themselves.");
        }

        var person = _store.Load(personId);

        if (!person.IsOk)
        {
            return Result.Fail(person.Code, person.Message, person.Hint);
        }

        var friend = _store.Load(friendId);

        if (!friend.IsOk)
        {
            return Result.Fail(friend.Code, friend.Message, friend.Hint);
        }

        // Round-trip through Mutate so the workspace lock and file writes stay in one path.
        // Only the listing record changes: writing the other side would assert a claim on
        // that person's behalf.
        return Mutate(personId, p => p with { FriendsWith = Merge(p.FriendsWith, friendId) });
    }

    /// <summary>
    /// Removes <paramref name="friendId"/> from <paramref name="personId"/>'s mutuals.
    /// </summary>
    /// <remarks>
    /// One direction, mirroring <see cref="AddFriend"/>: unlinking takes back your own claim,
    /// and leaves whatever the other person still says about you intact. Removing both sides
    /// would be editing someone else's record on their behalf.
    /// </remarks>
    public Result RemoveFriend(string personId, string friendId)
    {
        if (string.IsNullOrWhiteSpace(personId) || string.IsNullOrWhiteSpace(friendId))
        {
            return Result.Fail(ErrorCode.Unknown, "A friendship needs two people.");
        }

        var removed = Mutate(personId, p => p with
        {
            FriendsWith = p.FriendsWith.Where(id => !string.Equals(id, friendId, StringComparison.OrdinalIgnoreCase)).ToList(),
        });

        return removed;
    }

    /// <summary>Adds an id to a list, keeping order and refusing duplicates.</summary>
    private static IReadOnlyList<string> Merge(IReadOnlyList<string> ids, string add) =>
        ids.Contains(add, StringComparer.OrdinalIgnoreCase) ? ids : [.. ids, add];

    /// <summary>Sets what kind of entry this record is.</summary>
    /// <remarks>
    /// Changing to a non-person kind has consequences elsewhere: businesses are excluded from
    /// guest lists and the friend network. That is deliberate - the point of recording the
    /// kind is that the rest of the app stops treating a gym as a friend.
    /// </remarks>
    public Result SetKind(string personId, ContactKind kind)
    {
        return Mutate(personId, person => person with { Kind = kind });
    }

    /// <summary>
    /// Marks a person as not a contact, or restores them.
    /// </summary>
    /// <remarks>
    /// The record is kept. Suppression is a judgement about the person, not about the data:
    /// the information is accurate, the record may still be needed, and a re-import would
    /// recreate it if it were deleted.
    /// </remarks>
    public Result SetNotAContact(string personId, bool notAContact)
    {
        return Mutate(personId, person => person with { NotAContact = notAContact });
    }

    /// <summary>
    /// Marks a person as the user, or clears the marking.
    /// </summary>
    /// <remarks>
    /// <para>
    /// The graph has one centre, so a workspace has one self. Setting a second record clears
    /// the first rather than refusing the request: the user pointing at a different record
    /// means they picked the wrong one before, and making them go and unset the old one first
    /// is a puzzle rather than a safeguard.
    /// </para>
    /// <para>
    /// Other records are cleared through the same atomic write, so a crash between the two
    /// cannot leave two selves behind.
    /// </para>
    /// </remarks>
    public Result SetIsMe(string personId, bool isMe)
    {
        var target = Mutate(personId, person => person with { IsMe = isMe });

        if (!target.IsOk || !isMe)
        {
            return target;
        }

        // Clear any other record that also claimed to be self.
        var all = _store.ListAll(out _);

        if (!all.IsOk)
        {
            return Result.Fail(all.Code, all.Message, all.Hint);
        }

        foreach (var person in all.ValueOrThrow())
        {
            if (person.IsMe && !string.Equals(person.Id, personId, StringComparison.Ordinal))
            {
                var cleared = Mutate(person.Id, p => p with { IsMe = false });

                if (!cleared.IsOk)
                {
                    return cleared;
                }
            }
        }

        return target;
    }

    /// <summary>
    /// Records who introduced this person, or clears it.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Stored on the introduced person, not on the introducer. "I know Ada through Bo" is a
    /// fact about Ada's record; writing it onto Bo would mean a second person's page knew
    /// something its own record could not, and the two could disagree.
    /// </para>
    /// <para>
    /// Self-introduction is refused for the same reason a self-mutual is: it would put a loop
    /// in a diagram and mean nothing.
    /// </para>
    /// </remarks>
    public Result SetKnownThrough(string personId, string? introducerId)
    {
        var cleaned = introducerId?.Trim();

        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return Mutate(personId, person => person with { KnownThrough = null });
        }

        if (string.Equals(personId, cleaned, StringComparison.OrdinalIgnoreCase))
        {
            return Result.Fail(ErrorCode.Unknown, "A person cannot be introduced by themselves.");
        }

        var introducer = _store.Load(cleaned);

        if (!introducer.IsOk)
        {
            return Result.Fail(
                introducer.Code,
                $"No person '{cleaned}' to record as the introducer.",
                introducer.Hint);
        }

        return Mutate(personId, person => person with { KnownThrough = cleaned });
    }

    /// <summary>Records a person's gender, or clears it.</summary>
    /// <remarks>
    /// Trimmed but otherwise preserved exactly: the vocabulary belongs to the user, so "F"
    /// and "female" both stay as written. Clearing stores null rather than an empty string,
    /// because "recorded as blank" and "not recorded" should not be different states.
    /// </remarks>
    public Result SetGender(string personId, string? gender)
    {
        var value = gender?.Trim();

        return Mutate(personId, person => person with
        {
            Gender = string.IsNullOrWhiteSpace(value) ? null : value,

            // A human edit supersedes any earlier guess, so the inference marker goes with it.
            GenderSource = null,
        });
    }

    /// <summary>Records a gender inferred from the name, marking where it came from.</summary>
    /// <remarks>
    /// Separate from <see cref="SetGender"/> so the marker cannot be set by accident: a
    /// caller has to be explicit that this value is a guess.
    /// </remarks>
    public Result SetInferredGender(string personId, string gender)
    {
        return Mutate(personId, person => person with
        {
            Gender = string.IsNullOrWhiteSpace(gender) ? null : gender.Trim(),
            GenderSource = "inferred",
        });
    }

    /// <summary>Clears every gender that was inferred, leaving recorded ones alone.</summary>
    /// <returns>How many people were changed.</returns>
    public Result<int> ClearInferredGenders(IEnumerable<Person> people)
    {
        ArgumentNullException.ThrowIfNull(people);

        var cleared = 0;

        foreach (var person in people.Where(p => p.GenderWasInferred).ToList())
        {
            var result = Mutate(person.Id, p => p with { Gender = null, GenderSource = null });

            if (!result.IsOk)
            {
                return Result.Fail<int>(result.Code, result.Message, result.Hint);
            }

            cleared++;
        }

        return Result.Ok(cleared);
    }

    /// <summary>Toggle Signal availability without editing any accounts, numbers or preferences.</summary>
    public Result SetSignal(string personId, bool hasSignal) =>
        Mutate(personId, person => person with { SignalMarked = hasSignal });

    public Result AddAccount(string personId, string platform, string handle, string? profileUrl = null)
    {
        if (string.IsNullOrWhiteSpace(platform) || string.IsNullOrWhiteSpace(handle))
        {
            return Result.Fail(ErrorCode.Unknown, "An account needs a platform and a handle.");
        }

        var account = PlatformAccount.Create(platform, handle, null, profileUrl);

        return Mutate(personId, person =>
        {
            var accounts = person.Accounts
                .Where(a => !string.Equals(a.Platform, account.Platform, StringComparison.OrdinalIgnoreCase)
                    || a.HandleNormalised != account.HandleNormalised)
                .Append(account with { FirstSeen = DateOnly.FromDateTime(DateTime.UtcNow) })
                .ToList();

            // Sources drive the source filter, so a hand-added account must register its
            // platform there too. Otherwise the person is filtered out of their own source.
            var sources = person.Sources.Contains(account.Platform, StringComparer.OrdinalIgnoreCase)
                ? person.Sources
                : [.. person.Sources, account.Platform];

            return person with { Accounts = accounts, Sources = sources };
        });
    }

    /// <summary>Remove just the selected entry, retaining a refresh exclusion for this person.</summary>
    public Result RemovePhone(string personId, string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone))
            return Result.Fail(ErrorCode.Unknown, "Choose a phone number to remove.");

        return Mutate(personId, person => !person.Phones.Contains(phone, StringComparer.Ordinal)
            ? person : person with
            {
                Phones = person.Phones.Where(p => p != phone).ToList(),
                RemovedPhones = person.RemovedPhones.Append(Person.PhoneFingerprint(phone)).Distinct(StringComparer.Ordinal).ToList(),
            });
    }

    /// <summary>Removes an account by platform and handle.</summary>
    public Result RemoveAccount(string personId, string platform, string handle)
    {
        if (string.IsNullOrWhiteSpace(platform) || string.IsNullOrWhiteSpace(handle))
        {
            return Result.Fail(ErrorCode.Unknown, "An account needs a platform and a handle.");
        }

        var normalised = PlatformAccount.NormaliseHandle(handle);

        return Mutate(personId, person =>
        {
            var accounts = person.Accounts
                .Where(a => !(string.Equals(a.Platform, platform, StringComparison.OrdinalIgnoreCase)
                    && a.HandleNormalised == normalised))
                .ToList();

            // Keep the source listed while any account on that platform remains.
            var remaining = accounts.Select(a => a.Platform).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var sources = person.Sources
                .Where(s => !string.Equals(s, platform, StringComparison.OrdinalIgnoreCase)
                    || remaining.Contains(s))
                .ToList();

            return person with { Accounts = accounts, Sources = sources };
        });
    }

    /// <summary>
    /// Adds a tag, keeping the list sorted and free of duplicates.
    /// </summary>
    /// <remarks>
    /// Sorted because tags are written to YAML in list order, so an unsorted list produces a
    /// different file every time the same tags are added in a different order — a persistent
    /// spurious diff.
    /// </remarks>
    public Result AddTag(string personId, string tag, bool preserveSpelling = false)
    {
        if (string.IsNullOrWhiteSpace(tag))
        {
            return Result.Fail(ErrorCode.Unknown, "A tag cannot be empty.");
        }

        // Imported groups can contain spaces and capitals. Reuse their exact graph label.
        var normalised = preserveSpelling ? tag.Trim() : NormaliseTag(tag);

        return Mutate(personId, person =>
        {
            if (person.Tags.Contains(normalised, StringComparer.OrdinalIgnoreCase))
            {
                return person;
            }

            var tags = person.Tags
                .Append(normalised)
                .Order(StringComparer.OrdinalIgnoreCase)
                .ToList();

            return person with { Tags = tags };
        });
    }

    /// <summary>Set or clear the contact warning without hiding this record.</summary>
    public Result SetDoNotContact(string personId, bool value) =>
        Mutate(personId, person => person with { DoNotContact = value });

    /// <summary>Removes a tag. Removing one that is absent succeeds.</summary>
    public Result RemoveTag(string personId, string tag)
    {
        if (string.IsNullOrWhiteSpace(tag))
        {
            return Result.Fail(ErrorCode.Unknown, "A tag cannot be empty.");
        }

        return Mutate(personId, person =>
        {
            var exact = person.Tags.Contains(tag, StringComparer.Ordinal);
            var target = exact ? tag : NormaliseTag(tag);
            var comparison = exact ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
            return person with { Tags = person.Tags.Where(t => !string.Equals(t, target, comparison)).ToList() };
        });
    }

    /// <summary>
    /// Sets the person's tags outright.
    /// </summary>
    /// <remarks>
    /// Useful for a bulk edit from the UI, where the user has rearranged a tag list and
    /// expects exactly that list to be stored.
    /// </remarks>
    public Result SetTags(string personId, IEnumerable<string> tags)
    {
        ArgumentNullException.ThrowIfNull(tags);

        var cleaned = tags
            .Where(t => !string.IsNullOrWhiteSpace(t))
            .Select(NormaliseTag)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Order(StringComparer.OrdinalIgnoreCase)
            .ToList();

        return Mutate(personId, person => person with { Tags = cleaned });
    }

    /// <summary>Adds a location, replacing one at the same place and kind.</summary>
    /// <remarks>
    /// Replacing rather than appending means correcting "London, work" updates the note on it
    /// instead of leaving two entries that disagree.
    /// </remarks>
    public Result AddLocation(string personId, string place, LocationKind kind = LocationKind.Other, string? note = null)
    {
        if (string.IsNullOrWhiteSpace(place))
        {
            return Result.Fail(ErrorCode.Unknown, "A location needs a place.");
        }

        var location = new ContactLocation(place.Trim(), kind, string.IsNullOrWhiteSpace(note) ? null : note.Trim());

        return Mutate(personId, person =>
        {
            var existing = person.Locations
                .Where(l => l.Kind != kind
                    || !string.Equals(l.Place, location.Place, StringComparison.OrdinalIgnoreCase))
                .ToList();

            existing.Add(location);

            return person with { Locations = existing };
        });
    }

    /// <summary>Removes every location matching a place.</summary>
    public Result RemoveLocation(string personId, string place)
    {
        if (string.IsNullOrWhiteSpace(place))
        {
            return Result.Fail(ErrorCode.Unknown, "A location needs a place.");
        }

        var wanted = place.Trim();

        return Mutate(personId, person => person with
        {
            Locations = person.Locations
                .Where(l => !string.Equals(l.Place, wanted, StringComparison.OrdinalIgnoreCase))
                .ToList(),
        });
    }

    /// <summary>Renames a person, keeping their id.</summary>
    /// <remarks>
    /// The id is deliberately not derived again: it is the directory name and the key that
    /// notes, media and merge records refer to. Changing it would orphan all of them, so a
    /// rename is a display-name change only.
    /// </remarks>
    public Result Rename(string personId, string name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return Result.Fail(ErrorCode.Unknown, "A name cannot be empty.");
        }

        return Mutate(personId, person => person with { Name = name.Trim() });
    }

    /// <summary>
    /// Applies a change to a person and saves it.
    /// </summary>
    /// <remarks>
    /// A single read-modify-write, so the change is applied to what is on disk now rather than
    /// to a copy a caller has been holding — which would silently revert an edit made in
    /// between.
    /// </remarks>
    private Result Mutate(string personId, Func<Person, Person> change)
    {
        if (string.IsNullOrWhiteSpace(personId))
        {
            return Result.Fail(ErrorCode.Unknown, "A person id is required.");
        }

        var loaded = _store.Load(personId);

        if (!loaded.IsOk)
        {
            return Result.Fail(loaded.Code, loaded.Message, loaded.Hint);
        }

        var person = loaded.ValueOrThrow();
        var updated = change(person) with { UpdatedAt = DateOnly.FromDateTime(DateTime.UtcNow) };

        return _store.Save(updated);
    }

    /// <summary>
    /// Normalises a tag for storage: trimmed, lower-case, spaces as hyphens.
    /// </summary>
    /// <remarks>
    /// Tags are matched case-insensitively anyway, but storing one canonical form keeps files
    /// tidy and stops "Family", "family" and "FAMILY" appearing as three tags in an editor.
    /// Spaces become hyphens so a tag is usable as a search token.
    /// </remarks>
    internal static string NormaliseTag(string tag) =>
        tag.Trim().ToLowerInvariant().Replace(' ', '-');
}
