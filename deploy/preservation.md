# Preserve and restore Sondergraph data

For a new deployment I would keep the app volume on the AlmaLinux server, put PostgreSQL in a separate failure domain, and send versioned encrypted backups to a third location. A database and Docker volume on the same disk can be lost together. A live database copy can also propagate a mistaken deletion.

Use the [CISA 3-2-1 approach](https://www.cisa.gov/sites/default/files/publications/data_backup_options.pdf) with three copies on two kinds of storage and one offsite. Restrict access to identity data, contact details, private notes, relationship information and social exports. Give the backup writer limited permissions, protect retention from the app credentials and keep a tested recovery key separately.

## Configure PostgreSQL

The [hub](hub.md) requires PostgreSQL. For a standalone personal or family server, set the optional `SONDERGRAPH_DATABASE_URL` in its own Infisical folder and rerun the playbook. The corresponding inventory variables `sondergraph_workspace_id`, `sondergraph_family_workspace_id` and `sondergraph_hub_id` default to `personal`, `family` and `lenerva-hub`. Direct container deployments must set `SONDERGRAPH_WORKSPACE_ID` explicitly. Use 1–100 ASCII letters, digits, underscores or hyphens. Keep a unique ID per installation and preserve the ID through recovery.

```text
postgresql://sg:URL_ENCODED_PASSWORD@db.example.com:5432/sondergraph?sslmode=verify-full
```

Percent-encode the username, password and database components separately. The server accepts `postgresql` or `postgres` URIs with only the optional `sslmode` parameter. The default `verify-full` validates the server certificate and hostname. Install a private CA into the image trust store if required. `require` encrypts without the same identity validation. Reserve `disable` for isolated local testing. See [Npgsql connection settings](https://www.npgsql.org/doc/connection-string-parameters.html). Use a dedicated database role that can create the application tables. Keep PostgreSQL private.

### What gets saved

- One running server holds the PostgreSQL advisory lock for the installation ID. Workspace edits still operate on local Markdown, JSON and media. Before acknowledging a successful application write the server updates changed documents and deletions for that area in one PostgreSQL transaction. The database stores the latest version of each file. Hub ownership, domain registration and signup quotas live in PostgreSQL too.
- On first use existing local documents seed an empty database area. When the local data area is empty the server restores it from PostgreSQL. An occupied area that conflicts with a populated database stops startup. Keep both copies and compare them offline. Avoid manual file edits and parallel CLI writes while the hosted app is running.
- A crash or database outage can leave the disk ahead of PostgreSQL. A checkpoint failure returns HTTP 503. Stop writes, preserve the volume and database, and compare a separate restore before restarting. Do not retry a failed create blindly. The operation may be present on disk.
- The document copy excludes `data/raw/`, the cache, writer lock, temporary files, symlinks and files outside `data/`. Explicit file uploads are parsed without archiving the original ZIP. Preserve exports you still need, the standalone configuration, exact image tag, inventory, Caddy configuration and a recovery method for Infisical separately. Include the entire persistent workspace volume in the file backup. A hub needs both the site registry and document tables to recover.
- This implementation reads and hashes workspace files on writes. Test large networks and concurrent tenants before choosing a server size. It supports a single writer instance. Application sessions use ephemeral signing keys and users must sign in again after restart.

## Example backup policy

For a small community, start with a goal of losing at most an hour of edits and restoring within four hours. Test those targets. Use automated database base backups plus continuous offsite WAL archiving for [point-in-time recovery](https://www.postgresql.org/docs/current/continuous-archiving.html). Configure retention and alert on archive gaps. A nightly dump alone permits almost a day of missing edits. Take encrypted, versioned volume snapshots, pausing app writes for a consistent file copy. Take a separate snapshot before updates, migrations and large imports.

As an additional portable copy, use [PostgreSQL logical dumps](https://www.postgresql.org/docs/current/backup.html). On a restricted backup host configure separate PostgreSQL services named `sondergraph_backup` and `sondergraph_restore` in `.pg_service.conf`. Store passwords in a private `.pgpass` with permissions 0600. The restore service must point to an **empty isolated test database**. The following example assumes a private encrypted staging directory, an existing test database and a matching or newer PostgreSQL client.

```bash
set -eu
umask 077
backup="/secure/staging/sondergraph-$(date -u +%Y%m%dT%H%M%SZ).dump"
PGSERVICE=sondergraph_backup pg_dump --format=custom --file="$backup"
pg_restore --list "$backup" >/dev/null
sha256sum "$backup" > "$backup.sha256"
# Run the following only as a restore drill against the isolated target.
sha256sum -c "$backup.sha256"
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges \
  --dbname='service=sondergraph_restore' "$backup"
```

A custom-format dump remains sensitive and is readable without a key. Encrypt it before sending it offsite. Use immutable retention or offline storage and keep versioned file backups there too. An example retention schedule is seven daily, four weekly and six monthly copies. Adjust retention to the privacy commitments made to members. Monitor backup age, storage, errors and restore duration. Document who may restore data.

## Recovery drill

1. Keep the original server disconnected from writes. Protect a copy of its volume and database even if recovery is uncertain. Restore a matching point in time in an isolated environment. Never point a drill at the live database, production DNS or live messaging credentials.
2. Deploy the matching image, installation ID, configuration and a new, empty workspace volume writable by UID 1654. Use the restored database for that test instance. If the deployment used only files, restore the complete private volume instead. Restore any separately saved raw exports only where needed.
3. Verify the expected site count, owner associations, sample contact names, family links, private notes and file counts. Check anonymous access, member restrictions, admin access and a reversible test edit. Restart and check persistence. Record the elapsed time and newest recovered edit. The automated `node web/tests/hub.mjs` test uses synthetic records, real PostgreSQL and a simulated OTP provider to exercise empty-volume recovery.
4. Repeat the drill quarterly and after storage changes. For a real recovery switch traffic only after verification and with the old writer stopped. Recheck TLS, phone authentication, access controls and backups.

## Mobile and desktop

Back up the complete local desktop workspace while idle. On Android, **Export local copy** writes a portable mobile JSON document through the system picker. Keep an encrypted off-device copy before uninstalling or replacing a debug build. External JSON files can also be copied in Files. They are readable by the chosen storage provider. The latest previous external version in private app storage is a recovery convenience and disappears on uninstall. Desktop workspace directories and mobile JSON documents have different formats. Opening a remote site does not copy private contacts between them.
