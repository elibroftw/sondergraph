using Sondergraph.Core;
using Sondergraph.People;
using Sondergraph.Workspaces;

namespace Sondergraph.Api;

public static partial class SondergraphEndpoints
{
    // All matches, even beyond the contact list's first page. Keep the projection small.
    private static IResult NetworkContacts(Workspace workspace, List<Person> people)
    {
        var places = new GazetteerStore(workspace).Load();
        if (!places.IsOk) return Problem(places.Code, places.Message, places.Hint);
        var merges = MergeLog.Load(workspace.Root);
        if (!merges.IsOk) return Problem(merges.Code, merges.Message, merges.Hint);
        var gazetteer = places.ValueOrThrow();
        var log = merges.ValueOrThrow();
        IEnumerable<string> Cousins(string personId, IReadOnlyList<string> ids) =>
            ids.Select(id => log.FindAbsorbing(id)?.SurvivorId ?? id).Where(id => id != personId).Distinct();
        return Results.Ok(people.Select(person => new
        {
            person.Id, person.Name, person.IsPerson, person.IsMe,
            tier = PersonDocument.TierToWire(person.Tier),
            tiers = person.Tiers.Select(PersonDocument.TierToWire),
            parents = person.Parents.Select(id => log.FindAbsorbing(id)?.SurvivorId ?? id).Distinct(),
            maternalCousins = Cousins(person.Id, person.MaternalCousins),
            paternalCousins = Cousins(person.Id, person.PaternalCousins),
            locations = person.Locations.Select(location => new
            {
                location.Place,
                kind = PersonDocument.LocationToWire(location.Kind),
                coordinates = gazetteer.Find(location.Place),
            }),
        }));
    }

    private sealed record ParentRequest(string ChildId, string ParentId, bool Remove);

    private sealed record CousinRequest(string PersonId, string CousinId, string Kind, bool Remove);

    private static IResult SetCousin(WorkspaceProvider provider, CousinRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.PersonId) || string.IsNullOrWhiteSpace(request.CousinId)
            || request.Kind is not ("maternal-cousin" or "paternal-cousin"))
            return Results.BadRequest(new { error = "Choose two people and a side of the family." });
        var workspace = provider.Resolve().ValueOrThrow();
        var merges = MergeLog.Load(workspace.Root);
        if (!merges.IsOk) return Problem(merges.Code, merges.Message, merges.Hint);
        var result = new PersonEditor(new PersonStore(workspace)).SetCousin(request.PersonId, request.CousinId,
            request.Kind == "maternal-cousin", request.Remove, merges.ValueOrThrow());
        return result.IsOk ? Results.Ok(new { saved = true }) : Results.BadRequest(new { error = result.Message });
    }

    private static IResult SetParent(WorkspaceProvider provider, ParentRequest request)
    {
        if (string.IsNullOrEmpty(request.ChildId) || string.IsNullOrEmpty(request.ParentId))
        {
            return Results.BadRequest(new { error = "Choose a parent and a child." });
        }
        var workspace = provider.Resolve().ValueOrThrow();
        var merges = MergeLog.Load(workspace.Root);
        if (!merges.IsOk) return Problem(merges.Code, merges.Message, merges.Hint);
        var result = new PersonEditor(new PersonStore(workspace))
            .SetParent(request.ChildId, request.ParentId, request.Remove, merges.ValueOrThrow());
        return result.IsOk ? Results.Ok(new { saved = true }) : Results.BadRequest(new { error = result.Message });
    }

    private sealed record CoordinatesRequest(string Place, double? Latitude, double? Longitude);

    private static IResult SetCoordinates(WorkspaceProvider provider, CoordinatesRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Place) || request.Latitude is not (>= -90 and <= 90)
            || request.Longitude is not (>= -180 and <= 180))
        {
            return Results.BadRequest(new { error = "Enter a place and valid latitude and longitude." });
        }
        var store = new GazetteerStore(provider.Resolve().ValueOrThrow());
        var data = store.Load();
        if (!data.IsOk) return Problem(data.Code, data.Message, data.Hint);
        var gazetteer = data.ValueOrThrow();
        var old = gazetteer.Find(request.Place);
        var point = new GeoPlace(old?.Name ?? request.Place.Trim(), request.Latitude.Value, request.Longitude.Value);
        var result = store.Save(gazetteer.Places.Where(p => p != old).Append(point));
        return result.IsOk ? Results.Ok(point) : Problem(result.Code, result.Message, result.Hint);
    }
}
