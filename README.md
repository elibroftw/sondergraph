# sondergraph

> *everything, all at once.*

Every contact is a person with a life as vivid and complex as your own. This tool
maps them — their platforms, their circles, your history with them — into a single
graph you actually own.

## Status

Pre-alpha. The CLI, web UI and desktop app share a file-backed workspace.

- [DESIGN.md](./DESIGN.md) — architecture, stack decisions, and open questions
- [tasks/](./tasks/) — task tracking, as markdown files
- [Distribution checklist](./tasks/0007-distribution.md)

## Desktop, mobile and self-hosting

- [Multiple workspaces on one server](./deploy/hub.md) — register with a WhatsApp code,
  run personal workspaces and family communities, and connect a verified custom domain.
- [Android and iOS](./mobile/README.md) — build a local Android APK or prepare the iOS
  project on macOS. Save server addresses or use a mobile document offline.
- [PostgreSQL and recovery](./deploy/preservation.md) — configure the database URI,
  store backups outside the server and rehearse a restore.

- [Family community](./deploy/community.md) — open **Family community** from Home to
  build a separate family tree. Run the invitation-only site on its own hostname with
  WhatsApp verification, optional Facebook Login and administrator approval. Set
  `defaultPage` and `memberFeatures` in the [site config](./deploy/community.example.json).
  The administrator also has a separate private workspace on the family server.
- [Windows desktop](./desktop/README.md) — run `desktop/build-windows.ps1` with
  PowerShell 7.4+. Launch `sondergraph-desktop.exe` from the generated
  `desktop/dist/sondergraph-win-<arch>/` folder. Keep the folder together.
  The portable build includes .NET and uses the installed WebView2 runtime.
- [Self-host on AlmaLinux 10](./deploy/README.md) — build the [Docker image](./Dockerfile),
  deploy with [Ansible](./deploy/sondergraph.yml) and Infisical, then configure HTTPS
  using the [Caddyfile](./deploy/Caddyfile) or [shared-host snippet](./deploy/sondergraph.caddy).

Choose **Connect to server** and enter an HTTPS host or a complete workspace link.
The default address is `sondergraph.lenerva.com`. Use a WhatsApp code for the hub
or the server API key for a standalone personal workspace. From a local workspace,
choose **My workspaces** to save your family site and reopen it from Home.
Existing local files stay on this device and are never uploaded automatically.
For offline use, click **Choose local folder…**. Pick an existing workspace or an empty
folder to start a new one. Use the top-left arrow to return from Network, Party planner
or Family community to Home. Choose **Exit workspace** beside the workspace dropdown
at the top right of Home or press Ctrl+Shift+O to return to setup.
The desktop launcher offers **Reopen workspace** for the last folder you opened.
Local mode is unauthenticated
and binds to loopback. Never expose that listener through a reverse proxy.

## Personalizing your workspace

Click **Reachable** to see contacts with phone numbers. Click it again to turn it
off. It works with search and the other filters. **Clear** removes all filters.
The phone filter follows you into the network, tags, family tree and map views.

Open **Settings** beside Help to choose Lenerva blue, the original Sondergraph violet
or a custom accent. The logo and tab icon follow the accent. Text contrast adapts to
the system theme. Desktop and offline mobile save the choice with the workspace.
On a hosted site the browser remembers it for that site and workspace path.

In a local or administrator's private workspace open a contact and click **Add to
family**. You can also start from the family page under **Manage → From contacts**.
Review the name, optionally share a WhatsApp number and choose how they are related
before saving. The imported profile stays separate from the private contact.

Select a relative in **Family community** to highlight the path from you to them.
Use **Path only** to hide other branches. In **Network → Family tree**, mark your
contact with **This is me** first. The path there uses only the selected contacts.
Choose **Go to contact** to open the highlighted person's record.

In the family community, administrators can choose **Settings → Relationship
names → Edit** to show words such as **Moushie** beside their English meanings.
When adding a **Married to** connection, review the suggested parent links.
Children who share a parent appear as siblings automatically.
[Family words and relationships](./deploy/community.md#family-words-and-relationships)

On a family profile, use **Milestones → Add** to record a marriage, reunion or
another event with a second person. Include a date, place, story and links to
videos or photo albums. Both profiles show the same shared event.
[Milestone access and media](./deploy/community.md#shared-milestones)

For a deceased ancestor, open their card in **Family community → Encrypted notes**.
Create a key there or in **Settings → Manage notes key**. Your notes passphrase
is separate from sign-in. After setup, you can write while locked. See
[who can read, how new relatives get access and what to back up](./deploy/community.md#encrypted-ancestor-notes).

## Refreshing contacts

Replacing an export leaves the workspace unchanged until you choose **Refresh contacts**.
Select **Help** for a guide to requesting your data. Pick a `.vcf`, Google Takeout ZIP,
LinkedIn Connections.csv or a supported social ZIP and select **Apply update**. For repeat imports,
keep the export in the workspace's `data/raw/` folder and replace it there. The picker
also lists vCards and ZIPs named for Takeout or contacts in the workspace root or `data/`.
In remote mode that folder is on the server. A file chosen from your device is sent to
the selected server for processing. The app keeps no permanent copy of the upload.

The importer reads up to 10,000 accounts and 32 MiB of contact data per refresh. Uploads have a
64 MiB limit. For a large Takeout download, choose just the contacts vCard. ZIP imports
read vCards in `Takeout/Contacts/`, `Contacts/` or at the root of the archive.
The desktop and server also recognize Facebook, Instagram, LinkedIn, Discord and X
connection exports with supported layouts. Refresh imports account records. Keep the
original files for full ingestion with `sg ingest parse` and other analysis.

Refresh is additive. A matching phone number or email can bring in more contact details,
groups and localities. Existing names, notes, friendships and family links survive.
Changing every identifier can produce a second person. Review possible links after
refreshing. To remove a phone number, open a contact and use **×** beside that
number. Confirm the removal. The contact keeps its other numbers and drops out
of **Reachable** when you remove the last one. The workspace keeps a fingerprint
of removed numbers so a refresh of the same vCard can skip them. The export
and separately shared community details stay unchanged.

Contact and family views capitalize names for display, including all-uppercase
imports, while preserving mixed-case spellings and the original source files.

## Relationships and tags

On a contact, select any combination of **Relationships**, such as **Extended family**
and **Best friend**. Select one again to remove it. Removing the last one returns the
contact to **Unrated**. Each filter counts the person once. The first selection sets
the directory order, graph color and party suggestion weight. The CLI accepts the same
ordered selection with `sg tier <id> extended-family,best` or `sg tier <id> none`.

In **Add a tag**, type to find existing tags. Click a suggestion or use the arrow keys
and Enter. Press Enter without highlighting a suggestion to add your own text.

**Do not contact** displays a warning on the contact and saved guest lists and excludes
the person from new party suggestions. Select it again to clear the warning. Existing
guest lists and contact details stay intact.

Use **Has Signal** when creating or editing a contact to record Signal availability
without a phone number or username. Find these contacts with the **Signal** source
filter or `has:signal`. A saved Signal account also counts. You can still add a
username under **Social** and choose a preferred communication method separately.

## Network views

- **Friendships** uses recorded mutuals. Turn on **Include people without recorded
  friendships** to see new contacts around you. **Tags** shows groups.
- **Family tree** and **Map** use all matches from the main search and filters.
  Use **Choose contacts** for a custom selection shared between those two tabs.
  Family trees use explicit parent and child links. These are stored in the child's
  `person.md` under `parents`. Choose **Mother's side cousin** or **Father's side
  cousin** under **Link type** to record a cousin without intermediate generations.
  The side belongs to the person under **Related to**. A family tier by itself
  supplies no ancestry.
- **Map** reads locations and `data/gazetteer.json`. To place an unknown location,
  choose it, click **Place on map**, click the map or enter coordinates, then **Save pin**.
  Coordinates are shared across the workspace. The map works offline and uses
  [Natural Earth boundaries](https://www.naturalearthdata.com/about/terms-of-use/)
  bundled with [world-atlas](https://github.com/topojson/world-atlas).

## Licence

Sondergraph is free software under the **GNU Affero General Public License v3.0**
(see [LICENSE](./LICENSE)).

The AGPL is deliberate. This program holds other people's personal data — phone numbers,
addresses, where they live, who they know — and is meant to be run as a local service. The
AGPL closes the gap the GPL leaves open: anyone who runs a modified version *as a network
service* must offer its source to the people using it. For a tool built around personal data,
users should be able to check what is being done with theirs.

Copyright (C) 2026 Elijah Lopez.

## Building

```bash
dotnet build Sondergraph.slnx   # all projects
dotnet test  Sondergraph.slnx   # all tests
```

Requires the .NET 10 SDK (10.0.400 or later in the 10.0 line) and Node 24 with npm for the frontend.

## Running it

Sondergraph is a CLI plus a local web UI. Both use the same core (ADR 0001).

```bash
# 1. Create a workspace (a directory you own; keep it outside this repo)
sg init ~/sondergraph-data

# 2. Ingest exports. Zips are read directly - never extract them first.
sg ingest parse ~/exports/takeout-contacts-001.zip --workspace ~/sondergraph-data
sg ingest parse ~/exports/contacts.vcf              --workspace ~/sondergraph-data
sg ingest parse ~/exports/linkedin.zip              --workspace ~/sondergraph-data
sg ingest parse ~/exports/facebook.zip              --workspace ~/sondergraph-data
sg ingest parse ~/exports/instagram.zip             --workspace ~/sondergraph-data

# 3. Browse
sg list  --workspace ~/sondergraph-data
sg stats --workspace ~/sondergraph-data
sg show  <id> --workspace ~/sondergraph-data

# 4. Web UI — build the frontend first
cd web && npm ci && npm run build && cd ..
dotnet run --project src/Sondergraph.Api --no-launch-profile -- \
  --port 15180 --workspace ~/sondergraph-data --web-root src/Sondergraph.Api/wwwroot
```

The API serves the web UI from `src/Sondergraph.Api/wwwroot/`, which is **generated output and
not committed** (`npm run build` writes it there, making the app a single origin with no CORS).
A fresh clone therefore has no UI until the frontend is built — step 4 above does that.

For frontend work, run Vite's dev server instead, which proxies `/api` to the backend:

```bash
cd web && npm run dev     # http://localhost:5173
```

### Supported sources

| Source | Parser | Notes |
|---|---|---|
| Google Takeout contacts | `vcard` | vCard 3.0; photos are sibling `.jpg` files |
| Standalone `contacts.vcf` | `vcard` | vCard 2.1; photos are inline base64 |
| LinkedIn export | `linkedin` | CSV with a note block before the header |
| Facebook export | `facebook` | Includes `your_imported_contacts.json` (the only phone numbers) |
| Instagram export | `instagram` | Three record shapes; deleted-account tombstones skipped |

### How people are merged

Records are merged only when they share a **strong identifier** — a phone number, an email,
or a profile URL. Names are never used to merge, because two people can share one; instead
suspicious pairs are surfaced as candidates for you to confirm.

Re-running an ingest is safe: it is idempotent, so an unchanged export creates no
duplicates and no spurious diffs.
