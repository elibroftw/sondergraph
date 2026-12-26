using System.IO.Compression;
using Sondergraph.Ingest.Parsers;

namespace Sondergraph.Ingest;

/// <summary>Reads recognized connection files without extracting uploads.</summary>
public static class ContactExport
{
    /// <summary>Imports a vCard, LinkedIn CSV, Takeout or social archive.</summary>
    public static List<ParsedRecord> Read(Stream input, bool zip, ParseContext context, bool linkedInCsv = false)
    {
        ArgumentNullException.ThrowIfNull(input);
        ArgumentNullException.ThrowIfNull(context);
        using var archive = zip ? new ZipArchive(input, ZipArchiveMode.Read, leaveOpen: true) : null;
        var source = new UploadSource();
        if (archive != null)
        {
            if (archive.Entries.Count > 50000) throw new InvalidDataException("Too many ZIP entries.");
            foreach (var entry in archive.Entries.OrderBy(e => e.FullName, StringComparer.Ordinal))
            {
                var path = entry.FullName.Replace('\\', '/');
                if (path.StartsWith('/') || path.Split('/').Any(part => part is "." or "..")) continue;
                if (Path.GetExtension(path).ToLowerInvariant() is ".json" or ".js" or ".csv" or ".vcf")
                    source.Files.TryAdd(path, () =>
                    {
                        using var file = entry.Open();
                        return source.Load(file, entry.Length);
                    });
            }
        }
        else
        {
            source.Files.Add(linkedInCsv ? "Connections.csv" : "contacts.vcf", () => source.Load(input, input.Length));
        }

        var records = new List<ParsedRecord>();
        void Collect(IEnumerable<ParsedRecord> parsed)
        {
            foreach (var record in parsed.OfType<ObservedAccount>())
            {
                if (records.Count >= 10000) throw new InvalidDataException("Too many accounts.");
                records.Add(record);
            }
        }

        foreach (var path in source.EnumerateFiles())
        {
            if (path.EndsWith(".vcf", StringComparison.OrdinalIgnoreCase)
                && (path.StartsWith("Takeout/Contacts/", StringComparison.OrdinalIgnoreCase)
                    || path.StartsWith("Contacts/", StringComparison.OrdinalIgnoreCase) || !path.Contains('/')))
                Collect(VCardParser.ParseFile(source.ReadAllText(path)!, path, null, context));
        }
        IPlatformParser[] parsers = [new FacebookParser(), new InstagramParser(), new LinkedinParser(),
            new DiscordParser(), new TwitterParser()];
        foreach (var parser in parsers.Where(p => p.CanParse(source))) Collect(parser.Parse(source, context));
        if (records.Count == 0) throw new InvalidDataException("No readable contacts.");
        return records;
    }

    // Only decompress files requested by the parsers. Count bytes across all providers.
    private sealed class UploadSource : IRawSource
    {
        private int _remaining = 32 * 1024 * 1024;
        private readonly Dictionary<string, byte[]> _cache = new(StringComparer.OrdinalIgnoreCase);
        internal Dictionary<string, Func<byte[]>> Files { get; } = new(StringComparer.OrdinalIgnoreCase);
        public string Description => "Uploaded contacts";
        public IEnumerable<string> EnumerateFiles() => Files.Keys;
        public bool Exists(string relativePath) => Files.ContainsKey(relativePath);

        internal byte[] Load(Stream file, long length)
        {
            if (length < 0 || length > _remaining) throw new InvalidDataException("Contact data exceeds 32 MiB.");
            _remaining -= (int)length;
            var bytes = new byte[(int)length];
            file.ReadExactly(bytes);
            if (file.ReadByte() != -1) throw new InvalidDataException("Unexpected file size.");
            return bytes;
        }

        public Stream? OpenRead(string relativePath)
        {
            if (!Files.TryGetValue(relativePath, out var open)) return null;
            if (!_cache.TryGetValue(relativePath, out var bytes)) _cache[relativePath] = bytes = open();
            return new MemoryStream(bytes, writable: false);
        }

        public string? ReadAllText(string relativePath)
        {
            using var stream = OpenRead(relativePath);
            if (stream is null) return null;
            using var reader = new StreamReader(stream);
            return reader.ReadToEnd();
        }
    }
}
