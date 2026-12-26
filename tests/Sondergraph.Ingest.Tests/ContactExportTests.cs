using System.IO.Compression;
using Sondergraph.Core;

namespace Sondergraph.Ingest.Tests;

public sealed class ContactExportTests
{
    [Fact]
    public void Imports_linkedin_contacts_from_csv_and_zip_without_reading_media()
    {
        const string csv = "First Name,Last Name,URL,Email Address,Company,Position,Connected On\n"
            + "Avery,Tester,https://www.linkedin.com/in/avery-test/,a@example.org,Example,Artist,12 Jan 2024\n";
        using var input = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(csv));
        var person = Assert.IsType<ObservedAccount>(Assert.Single(ContactExport.Read(input, false, new(), true)));
        Assert.Equal("Avery Tester", person.DisplayName);
        using var zip = new MemoryStream();
        using (var archive = new ZipArchive(zip, ZipArchiveMode.Create, leaveOpen: true))
        {
            using var writer = new StreamWriter(archive.CreateEntry("connections/Connections.csv").Open());
            writer.Write(csv);
        }
        zip.Position = 0;
        Assert.Equal(person.NativeId, Assert.Single(ContactExport.Read(zip, true, new())).NativeId);
    }

    [Fact]
    public void Takeout_reads_only_vcards_from_contact_groups()
    {
        using var input = new MemoryStream();
        using (var archive = new ZipArchive(input, ZipArchiveMode.Create, leaveOpen: true))
        {
            foreach (var name in new[] { "Takeout/Contacts/My Contacts/contacts.vcf", "Takeout/Mail/card.vcf", "Takeout/Contacts/avatar.jpg" })
            {
                using var writer = new StreamWriter(archive.CreateEntry(name).Open());
                writer.Write("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alex\r\nCATEGORIES:Club,Team\r\n"
                    + "ADR;TYPE=HOME:;;Example Street;Toronto;ON;AAA;Canada\r\nEND:VCARD\r\n");
            }
        }

        input.Position = 0;
        var record = Assert.IsType<ObservedAccount>(Assert.Single(ContactExport.Read(input, true, new ParseContext())));
        Assert.Equal(["Club", "Team"], record.Groups);
        Assert.Equal(new ContactLocation("Toronto, ON, Canada", LocationKind.Home), Assert.Single(record.Locations));
    }

    [Fact]
    public void Rejects_empty_unsupported_and_oversized_exports()
    {
        using var empty = new MemoryStream();
        Assert.Throws<InvalidDataException>(() => ContactExport.Read(empty, false, new ParseContext()));
        using var archive = new MemoryStream();
        using (var zip = new ZipArchive(archive, ZipArchiveMode.Create, leaveOpen: true))
        {
            using var file = zip.CreateEntry("contacts.vcf", CompressionLevel.Fastest).Open();
            var block = new byte[1024 * 1024];
            for (var i = 0; i < 33; i++) file.Write(block);
        }
        archive.Position = 0;
        Assert.Throws<InvalidDataException>(() => ContactExport.Read(archive, true, new ParseContext()));
    }
}
