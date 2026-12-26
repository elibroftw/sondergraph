using System.Data;
using System.Security.Cryptography;
using Npgsql;
using Sondergraph.Workspaces;

namespace Sondergraph.Api;

// The existing stores edit Markdown, JSON and photos. Keep those formats intact and
// checkpoint the changed files in one PostgreSQL transaction before acknowledging a write.
internal sealed class WorkspaceDatabase : IAsyncDisposable
{
    private readonly NpgsqlConnection _connection;
    private readonly string _id;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<string, string> _hashes = new(StringComparer.Ordinal);

    internal WorkspaceDatabase(string url, string id)
    {
        if (id.Length is < 1 or > 100 || id.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_')))
            throw new InvalidDataException("Use a stable SONDERGRAPH_WORKSPACE_ID with letters, numbers, - or _.");
        _id = id;
        _connection = new NpgsqlConnection(ConnectionString(url));
    }

    internal static string ConnectionString(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("postgres" or "postgresql")
            || uri.Segments.Length != 2 || uri.Host.Length == 0 || uri.Fragment.Length != 0)
            throw new InvalidDataException("Invalid PostgreSQL URI.");
        var login = uri.UserInfo.Split(':', 2);
        if (login.Length != 2 || login.Any(string.IsNullOrEmpty)) throw new InvalidDataException("Missing database credentials.");
        var options = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host, Port = uri.Port < 0 ? 5432 : uri.Port,
            Database = Uri.UnescapeDataString(uri.Segments[1]),
            Username = Uri.UnescapeDataString(login[0]), Password = Uri.UnescapeDataString(login[1]),
            SslMode = uri.Query.ToLowerInvariant() switch
            {
                "" or "?sslmode=verify-full" => SslMode.VerifyFull,
                "?sslmode=require" => SslMode.Require,
                "?sslmode=disable" => SslMode.Disable,
                _ => throw new InvalidDataException("Unsupported database URI option."),
            },
            Pooling = false, IncludeErrorDetail = false, KeepAlive = 30,
        };
        return options.ConnectionString;
    }

    private NpgsqlCommand Command(string sql, params object[] values)
    {
        var cmd = new NpgsqlCommand(sql, _connection);
        foreach (var value in values) cmd.Parameters.Add(new NpgsqlParameter { Value = value });
        return cmd;
    }

    internal async Task InitializeAsync(Workspace? workspace, Workspace? family)
    {
        await _connection.OpenAsync();
        await using var claim = Command("SELECT pg_try_advisory_lock(hashtextextended($1, 1))", _id);
        if (await claim.ExecuteScalarAsync() is not true)
            throw new InvalidDataException("This database workspace is already served by a different instance.");
        await using var schema = Command("""
            CREATE TABLE IF NOT EXISTS sondergraph_files (
                workspace text NOT NULL, area text NOT NULL, path text NOT NULL,
                contents bytea NOT NULL, PRIMARY KEY (workspace, area, path))
            """);
        await schema.ExecuteNonQueryAsync();
        if (workspace == null) return;
        if (family != null) await InitializeAreaAsync(family, "family");
        await InitializeAreaAsync(workspace, family == null ? "personal" : "admin");
    }

    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> _areas = new(StringComparer.Ordinal);
    internal void Register(Workspace workspace, string area) => _areas[workspace.Root] = area;
    private static string Digest(byte[] contents) => Convert.ToHexString(SHA256.HashData(contents));
    private static bool Included(string path) => !path.StartsWith("raw/", StringComparison.Ordinal)
        && !path.StartsWith(".sondergraph/cache/", StringComparison.Ordinal)
        && path != ".sondergraph/lock" && !path.EndsWith(".sgtmp", StringComparison.Ordinal);

    private static IEnumerable<string> Paths(Workspace workspace)
    {
        var options = new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = false,
            AttributesToSkip = FileAttributes.ReparsePoint };
        foreach (var path in Directory.EnumerateFiles(workspace.DataDirectory, "*", options))
        {
            var name = Path.GetRelativePath(workspace.DataDirectory, path).Replace('\\','/');
            if (Included(name)) yield return name;
        }
    }

    internal async Task InitializeAreaAsync(Workspace workspace, string area)
    {
        Register(workspace, area);
        var local = Paths(workspace).ToHashSet(StringComparer.Ordinal);
        var restore = local.Count == 0;
        var hasRemote = false;
        await using (var query = Command("SELECT path, contents FROM sondergraph_files WHERE workspace=$1 AND area=$2", _id, area))
        await using (var reader = await query.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                hasRemote = true;
                var name = reader.GetString(0);
                if (!Included(name) || name.Contains('\\') || name.Contains(':')
                    || name.Split('/').Any(p => p is "" or "." or ".."))
                    throw new InvalidDataException("Invalid database document path.");
                var bytes = reader.GetFieldValue<byte[]>(1);
                var path = Path.Combine(workspace.DataDirectory, name);
                var directory = workspace.DataDirectory;
                foreach (var part in name.Split('/'))
                {
                    directory = Path.Combine(directory, part);
                    if ((Directory.Exists(directory) || File.Exists(directory))
                        && File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint))
                        throw new InvalidDataException("A database document path contains a symbolic link.");
                }
                if (restore)
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                    if (!AtomicFile.WriteAllBytes(path, bytes).IsOk) throw new IOException("Database restore failed.");
                }
                else if (!local.Remove(name) || !bytes.AsSpan().SequenceEqual(File.ReadAllBytes(path)))
                    throw new InvalidDataException("Database and local documents differ. Preserve both and restore to a fresh volume.");
                _hashes.Add(area + "/" + name, Digest(bytes));
            }
        }
        if (hasRemote && local.Count > 0)
            throw new InvalidDataException("Unexpected local documents. Preserve both stores before restoring.");
        if (!hasRemote && !restore) await CheckpointAsync(workspace);
    }

    private async Task CheckpointAsync(Workspace workspace)
    {
        await _gate.WaitAsync();
        try
        {
            if (_connection.State != ConnectionState.Open) throw new IOException("PostgreSQL connection lost.");
            var area = _areas[workspace.Root];
            var prefix = area + "/";
            var changed = new Dictionary<string, string>(StringComparer.Ordinal);
            var missing = _hashes.Keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).ToHashSet(StringComparer.Ordinal);
            await using var transaction = await _connection.BeginTransactionAsync();
            foreach (var name in Paths(workspace))
            {
                var key = prefix + name;
                missing.Remove(key);
                var bytes = await File.ReadAllBytesAsync(Path.Combine(workspace.DataDirectory, name));
                var digest = Digest(bytes);
                if (_hashes.GetValueOrDefault(key) == digest) continue;
                await using var write = Command("""
                    INSERT INTO sondergraph_files (workspace,area,path,contents) VALUES ($1,$2,$3,$4)
                    ON CONFLICT (workspace,area,path) DO UPDATE SET contents=excluded.contents
                    """, _id, area, name, bytes);
                await write.ExecuteNonQueryAsync();
                changed.Add(key, digest);
            }
            foreach (var key in missing)
            {
                await using var remove = Command("DELETE FROM sondergraph_files WHERE workspace=$1 AND area=$2 AND path=$3",
                    _id, area, key[prefix.Length..]);
                await remove.ExecuteNonQueryAsync();
            }
            await transaction.CommitAsync();
            foreach (var key in missing) _hashes.Remove(key);
            foreach (var (key, digest) in changed) _hashes[key] = digest;
        }
        finally { _gate.Release(); }
    }

    internal static async Task<IResult?> SaveAsync(HttpContext http, Workspace workspace)
    {
        var database = http.RequestServices.GetService<WorkspaceDatabase>();
        if (database == null) return null;
        try { await database.CheckpointAsync(workspace); return null; }
        catch (Exception e) when (e is NpgsqlException or IOException or InvalidOperationException or UnauthorizedAccessException)
        {
            return Results.Json(new { error = "The local files changed but PostgreSQL could not save them. Preserve the volume and check the database before restarting." }, statusCode: 503);
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _connection.DisposeAsync();
        _gate.Dispose();
    }
}
