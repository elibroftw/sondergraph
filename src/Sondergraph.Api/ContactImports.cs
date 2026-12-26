using System.Security.Cryptography;
using System.Text;
using Sondergraph.Ingest;
using Sondergraph.People;
using Sondergraph.Workspaces;

namespace Sondergraph.Api;

public static partial class SondergraphEndpoints
{
    private const int MaxUpload = 64 * 1024 * 1024;
    private sealed record ExportFile(string Id, string Name, DateTime Modified, string Path);

    // Select by an opaque revision of a file we found. Never accept a server path.
    private static IEnumerable<ExportFile> Exports(Workspace workspace)
    {
        foreach (var root in new[] { workspace.Root, workspace.DataDirectory, workspace.RawDirectory })
        {
            if (!Directory.Exists(root) || File.GetAttributes(root).HasFlag(FileAttributes.ReparsePoint))
            {
                if (root == workspace.DataDirectory) yield break;
                continue;
            }

            var options = new EnumerationOptions
            {
                RecurseSubdirectories = root == workspace.RawDirectory,
                AttributesToSkip = FileAttributes.ReparsePoint | FileAttributes.Hidden | FileAttributes.System,
            };
            foreach (var file in new DirectoryInfo(root).EnumerateFiles("*", options))
            {
                if (!file.Extension.Equals(".vcf", StringComparison.OrdinalIgnoreCase)
                    && !file.Name.Equals("Connections.csv", StringComparison.OrdinalIgnoreCase)
                    && !(file.Extension.Equals(".zip", StringComparison.OrdinalIgnoreCase)
                         && (root == workspace.RawDirectory
                             || file.Name.Contains("takeout", StringComparison.OrdinalIgnoreCase)
                             || file.Name.Contains("contacts", StringComparison.OrdinalIgnoreCase))))
                {
                    continue;
                }

                var revision = $"{file.FullName}|{file.Length}|{file.LastWriteTimeUtc.Ticks}";
                yield return new ExportFile(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(revision))),
                    Path.GetRelativePath(workspace.Root, file.FullName).Replace('\\', '/'),
                    file.LastWriteTimeUtc, file.FullName);
            }
        }
    }

    private static IResult ListExports(WorkspaceProvider provider)
    {
        var result = provider.Resolve();
        if (!result.IsOk) return Problem(result.Code, result.Message, result.Hint);
        var files = Exports(result.ValueOrThrow()).OrderByDescending(f => f.Modified)
            .Select(f => new { f.Id, f.Name, f.Modified }).ToList();
        return Results.Ok(files);
    }

    private static async Task<IResult> RefreshContacts(WorkspaceProvider provider, HttpRequest request,
        string? source, string? format, CancellationToken cancellationToken)
    {
        if (!string.Equals(request.ContentType, "application/octet-stream", StringComparison.OrdinalIgnoreCase))
        {
            return Results.BadRequest(new { error = "Expected a contact export." });
        }
        var result = provider.Resolve();
        if (!result.IsOk) return Problem(result.Code, result.Message, result.Hint);
        var workspace = result.ValueOrThrow();
        var context = new ParseContext();
        List<ParsedRecord> records;
        try
        {
            if (source is not null)
            {
                var file = Exports(workspace).FirstOrDefault(f => f.Id == source);
                if (file is null)
                {
                    return Results.Conflict(new { error = "The export changed or moved. Reopen Refresh contacts." });
                }

                using var stream = File.OpenRead(file.Path);
                records = ContactExport.Read(stream, file.Path.EndsWith(".zip", StringComparison.OrdinalIgnoreCase), context,
                    file.Path.EndsWith(".csv", StringComparison.OrdinalIgnoreCase));
            }
            else
            {
                if (format is not ("vcf" or "zip" or "csv"))
                {
                    return Results.BadRequest(new { error = "Choose a vCard, LinkedIn CSV or export ZIP." });
                }
                if (request.ContentLength > MaxUpload)
                {
                    return Results.Json(new { error = "Upload limit is 64 MiB." }, statusCode: 413);
                }
                request.EnableBuffering();
                await request.Body.CopyToAsync(Stream.Null, cancellationToken);
                request.Body.Position = 0;
                records = ContactExport.Read(request.Body, format == "zip", context, format == "csv");
            }
        }
        catch (Exception e) when (e is InvalidDataException or EndOfStreamException or System.Text.Json.JsonException or FormatException)
        {
            return Results.BadRequest(new { error = "No readable contacts or unsupported export. Use VCF, LinkedIn Connections.csv or a social ZIP with up to 32 MiB of contact data and 10,000 accounts." });
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return Results.BadRequest(new { error = "Could not read the export. Check the file and try again." });
        }

        using var held = await WorkspaceLock.AcquireAsync(workspace, TimeSpan.FromSeconds(3),
            "contact refresh", cancellationToken: cancellationToken);
        if (!held.IsOk) return Results.Conflict(new { error = held.Message });
        if (provider.Resolve().ValueOrThrow() != workspace)
        {
            return Results.Conflict(new { error = "Workspace changed. Reopen Refresh contacts." });
        }

        var log = MergeLog.Load(workspace.Root);
        if (!log.IsOk) return Problem(log.Code, log.Message, log.Hint);
        var deletions = DeletionLog.Load(workspace.Root);
        if (!deletions.IsOk) return Problem(deletions.Code, deletions.Message, deletions.Hint);
        var importer = new Materialiser(new PersonStore(workspace), log.ValueOrThrow(), deletions.ValueOrThrow());
        var written = await importer.MaterialiseAsync(records, cancellationToken: cancellationToken);
        if (!written.IsOk) return Problem(written.Code, written.Message, written.Hint);
        var report = written.ValueOrThrow();
        if (await WorkspaceDatabase.SaveAsync(request.HttpContext, workspace) is { } failed) return failed;
        return Results.Ok(new
        {
            report.RecordsSeen, report.PeopleCreated, report.PeopleUpdated,
            skipped = report.RecordsSkipped + report.DeletedSkipped + report.ProfilelessSkipped,
            warnings = context.Problems.Count,
        });
    }
}
