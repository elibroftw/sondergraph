# Self-host a family community on AlmaLinux 10

**Family community** on Home opens a separate tree in your private workspace. Start with
**Manage → Add person**, select the relationship and the other person, then choose
**Add connection**. Select a card or search a name, occupation or place to center that
person. **Ancestors** follows parents and adoptive parents. Red solid lines show blood
connections. Teal dashed lines show other relationships. **Everyone** restores the
whole tree. **Fit tree** shows the overview and **Find me** returns to your card.

Select a person to highlight the connections from you to them. The names below
the tree trace the route in order. Select **Path only** to fit the route on screen,
including relatives outside the current ancestor view. **Find me** clears the
highlight. If no connection is recorded, the profile shows **Relationship unknown**.

Card subtitles describe each person relative to the signed-in member. Selecting
your mother's sister shows **Mother's Sister**. Her children appear as **Daughter**,
**Son** or **Child** in her connections. Select a child to see **Cousin (Mother's
side)** on their profile. The tree can follow a sibling link or a shared parent.
Record gender in each profile to show these labels to members. An administrator's
matching private contact can supply a missing gender for that administrator's view.
Unknown genders use neutral terms, and a cousin link specifies the side for only
one end of the relationship.

**Add to contacts** copies a name and optionally a shared WhatsApp number on request.
An existing private contact gets **Go to contact**. Matching uses the linked contact,
shared number or a case-insensitive name. A hosted member can download another
person’s vCard with **Save contact**. Your own profile has no copy action.

To add someone from your own contacts, select **Manage → From contacts** or open
their private contact and choose **Add to family**. Choose their relationship and
the other person in the tree. Review the optional gender imported from the contact
or its vCard. The sibling option reads **Sister** or **Brother** when recorded,
and **Sibling** when unspecified. Select a WhatsApp number only with permission.
The new profile has no login until
the person claims it through the invitation and approval process.

If this server's private workspace is empty, choose a vCard file in **From contacts**
to search an address book from another device. The picker reads names and numbers
locally. Only the fields confirmed with **Add to tree** are submitted. Use **New
connection** for someone already in the tree.

## Family words and relationships

In the family community, open your account menu and select **Settings → Relationship
names → Edit**. The administrator can choose the Marathi or Portuguese suggestions,
edit individual words in any script, or add another relationship. **Save names**
applies the list to everyone in this tree. A card might read **Moushie · Mother's
Sister** for you and **Mother** for her daughter. Clear an entry to use English.

To configure the initial terms, add a top-level `relationshipNames` object.
Keys follow the relationship from each viewer. For example, `mother.sister.husband`
requires a mother, her sister and a marriage to a man. Unknown genders stay neutral.
The Marathi suggestions use one family's spellings. Regional terms vary.

```json
{
  "relationshipNames": {
    "mother.sister": "Moushie",
    "mother.sister.husband": "Mousha",
    "mother.brother": "Mama",
    "father.sister": "Athu",
    "father.brother": "Kaka"
  }
}
```

The tree inherits the configured words until an administrator saves a list in
Settings. An empty saved list restores English. Downloads include the effective
list. Each community can store up to 100 names of up to 48 characters each.

Choose **Married to** for spouses and **Relative by marriage** for a less specific
in-law connection. Older `partner` links appear as unconfirmed. Under **Manage**,
select one person, choose **Review marriage**, check the proposed links and choose
**Add connection** to confirm. Use **Unlink** to remove an incorrect connection.

When each spouse has just one recorded marriage, the form preselects children of
either spouse who have exactly one recorded biological parent and no adoptive
parent. The same rule applies when adding a child later. Clear any suggestions
that do not apply before saving. **These parent links affect ancestry and access
to encrypted family notes.** Review them in **Manage**. Removing a marriage
leaves recorded parent links in place. Correct parent links individually.

Children who share a biological parent appear in one another’s **Connections**
as brother, sister or sibling. The path goes through their parent. These inferred
relationships update automatically when you change the parent links.

## 1. Prepare the configuration

This guide uses a standalone container per family. To host multiple families in one
container with self-service signup, see [hub hosting](hub.md). For optional PostgreSQL
and tested recovery steps see [preserving your data](preservation.md).

For a standalone site use a dedicated hostname, an empty
storage directory, and one running instance. The administrator gets a new private
workspace on this server. Keep existing desktop data and personal-server volumes
separate. No existing contacts are uploaded or synchronized automatically.

- For an existing private tree, open your name in the top bar and choose
  **Settings → Download family configuration**.
  The export contains profiles and connections, including any shared contact details.
  Store it privately. It excludes login data, pending requests and referrals.
- For a fresh tree, copy [community.example.json](community.example.json) to
  `deploy/community.local.json`. Keep this file out of version control. Production
  reads the mounted config file named by `SONDERGRAPH_COMMUNITY_CONFIG`. The Docker
  image contains no family configuration.
- Set `name` for the title, `author` for the public footer and `publicOrigin` to the
  exact HTTPS origin, for example `https://family.example.com`, with no trailing slash.
  Use the same hostname in DNS and Caddy. Both the title and the author are public.
  If the author is the default `Community admin`, the footer uses the founder’s
  name for signed-in viewers with tree access. In a private workspace it can also
  use the contact marked **This is me**. That fallback stays out of the export.
- Give each person a unique stable `id`. Set `founderId` to the administrator's id.
  Profiles require `name` and may include `occupation`, `place`, `about`, `whatsApp`
  and `messenger`. Share contact details only with permission. Login numbers are
  private unless the member also enters them in the shared profile.
- Each link has `from`, `to` and `kind`. For `parent` and `adoptive` the parent is
  `from` and child is `to`. Other choices are `sibling`, `blood`, `spouse` (married),
  `marriage`, `community`, `maternal-cousin` and `paternal-cousin`. For a cousin,
  `from` is the cousin on the mother's or father's side of `to`. The reverse side
  can be recorded independently. Neither creates an ancestor. The server rejects
  cycles in parent relationships.

The first write creates `data/community.json`. Later changes to the config title,
author and origin take effect on restart. Edit people and connections in the app
after the initial import. Keep `founderId` and the administrator login number stable.
Changing either will cause a mismatch with the saved accounts.

For a local workspace place your config in `data/community.config.json` before
creating a tree. Debug builds also look for `deploy/community.local.json` at build
time as a fallback. A private workspace and a hosted family site are independent
copies. **Never copy private workspace data or the live account file into the seed file.**

### Configure villages and neighbourhoods

Add a top-level `subregions` object to the community configuration. Each city maps
to a list of suggested names. The city and village fields also accept free text.
Names are suggestions, so updating the lists leaves existing profiles alone.

```json
{
  "subregions": {
    "Vasai": ["Chulne", "Manickpur", "Guru Nanak Nagar"]
  }
}
```

Copy the relevant city entries from [Vasai](regions/vasai.json) or
[Burlington, Ontario](regions/burlington.json) into the same object. These
presets use local names and spellings drawn from the
[Vasai West directory](https://vasai.com/faq/vasai-west-pin-code),
[Guru Nanak Nagar locality listing](https://housing.com/guru-nanak-nagar-navghar-manikpur-vasai-mumbai-overview-P5x9xed9o3p2jenah),
[Burlington's Integrated Mobility Plan](https://www.burlington.ca/media/cven3wl2/burlington-integrated-mobility-plan.pdf#page=80)
and [Burlington Hydro service map](https://www.rds.oeb.ca/CMWebDrawer/Record/895497/File/document#page=72).
A profile stores the city in `place` and its village or neighbourhood in `subregion`.

Under **Wiki**, choose **Add wiki page**, enter the city and page content,
then **Publish page**. A page for Vasai is titled **Vasai Wiki**. Each page
supports 6,000 characters of plain text with paragraph breaks. Approved members
with tree access can read published pages. **Edit page** lets you update a
page or remove it after confirmation. The existing `history` field in the
initial seed maps city names to wiki content. Once the tree exists, saved pages
take precedence. Downloading a seed includes the pages and the subregion list.

### Choose the landing page and member access

Put these top-level fields alongside `name` and `publicOrigin` in the
[configuration file](community.example.json). They apply after sign-in and approval.
The site root opens the family tree with the following configuration.

```json
{
  "defaultPage": "tree",
  "memberFeatures": {
    "tree": true,
    "contactDetails": true,
    "profile": true,
    "referrals": true,
    "accountSecurity": true
  }
}
```

Set individual flags to `false` to restrict approved members. Omitted flags default
to `true` for compatibility with existing sites. Use JSON booleans. Trusted advisors
have all member features. The administrator retains all features, including private
workspace access. Re-run the playbook after changing the configuration.
It restarts the server, which signs everyone out and keeps saved profiles and contacts.

| Field | What members can do when enabled |
| --- | --- |
| `tree` | Explore the family, search profiles and trace ancestry. When disabled, members receive only their own profile and no links. Applicants can select their inviter or enter a new name. |
| `contactDetails` | See shared WhatsApp and Messenger details and save a vCard from the tree. When disabled, the API removes those fields from other people's profiles. |
| `profile` | Edit their own shared profile. Initial signup still collects a profile for review. |
| `referrals` | Create and revoke their own invitations. Disabling this also suspends unexpired member invitations. The administrator can still invite and revoke. |
| `accountSecurity` | Set or change a password in Settings. Existing password and OTP requirements continue to apply to sign-in regardless of this setting. |

`defaultPage` accepts `tree`, `referrals` or `settings`. If the requested page is
unavailable to a member, the first available page in that order opens. Settings
appears when profile editing or account security is enabled. If no page is enabled,
members see an access notice and can sign out. For a read-only tree, leave `tree`
enabled and turn off the other four flags.

### Delegate community management

Open your name in the top navigation for **Settings**, profile editing or sign-out
when available. Administrators and trusted advisors
also see their role. In **Manage → Membership**, select an approved member and
choose **Make trusted advisor**. Use **Return to member** to revoke access.
The server checks the current role on every request.

- **Members** receive the configured features and can edit only their own profile.
- **Trusted advisors** can approve and decline applications, add or edit relatives,
  connect people, import a vCard from their own device and publish wiki pages.
  They can remove a member or unclaimed profile they created less than 24 hours
  ago. Approval counts as creation for new profiles. Claiming or editing an
  existing profile preserves its creator and original timestamp. Advisors cannot
  remove the founder, themselves, other advisors or profiles without a creator.
- **Administrators** alone can change roles, edit the founder profile, configure
  domains, open the separate private workspace or remove older profiles. The
  founder cannot be removed. Review any pending requests referencing a person
  before removing them. Removal deletes their access, family profile, connections
  and unused invitations. Separately saved contacts remain intact.

### Administrator workspace

Sign in as the founder and choose **Private workspace** for contacts, notes, imports,
link review, Network, maps and Party planner. The arrow returns to the community.
The server checks the active administrator session for every private API request,
including uploads. Other roles and visitors receive HTTP 404 on these routes.

The mounted volume keeps family accounts and relationships in
`/workspace/data/community.json` and independent private records under
`/workspace/admin-workspace/data/`. **Add to contacts** explicitly copies one family
profile's name and shared phone into that private workspace. Back up the entire
volume, including both directories. The hosted UI cannot browse other server folders.

## 2. Configure verification and secrets

Follow the [host preparation, image build and controller setup](README.md) steps.
Use the same Docker image as the personal server. For the family site, give the
Infisical machine identity read access to a separate folder named
`/sondergraph-family` in the deployment environment. Store these values in that folder.

| Key | Value |
| --- | --- |
| `SONDERGRAPH_COMMUNITY_ADMIN_PHONE` | Founder's WhatsApp number in E.164 form, including + and the country code |
| `TWILIO_ACCOUNT_SID` | Twilio account SID |
| `TWILIO_AUTH_TOKEN` | Twilio account token |
| `TWILIO_VERIFY_SERVICE_SID` | Verify service configured for your WhatsApp sender |
| `FACEBOOK_APP_ID` | Optional Facebook app ID |
| `FACEBOOK_APP_SECRET` | Required with the Facebook app ID |

Set up a [WhatsApp sender for Twilio Verify](https://www.twilio.com/docs/verify/whatsapp)
and check delivery and spending limits for the countries your family uses. Test a
real number before sharing the site. OTP delivery may incur charges. The deployment
does not need the personal `SONDERGRAPH_API_KEY`.

For [Facebook Login](https://developers.facebook.com/docs/facebook-login/) configure
the web app domain and add the exact valid OAuth redirect URI
`https://family.example.com/signin-facebook`, substituting your own hostname.
Complete Meta's required app settings and make the app available to your intended
members. The app asks for the public profile and reads the app-scoped ID and name.
Members can enter a Messenger username and a shared WhatsApp number themselves.
Use a normal browser for Facebook Login. Desktop windows restrict off-site navigation.

## 3. Deploy with Ansible and Caddy

Use the [existing inventory and controller credentials](README.md#4-use-ansible).
Target the `sondergraph_hosts` group and limit the play to the intended server if
your inventory includes multiple hosts. Use `sondergraph_family_config` for a different
absolute config path on the controller, or `sondergraph_family_secret_path` for a
different Infisical folder. The play assumes Docker, Caddy and Python requests are
installed and the chosen image is already available on the host.

```bash
SG=/mnt/d/repos/sondergraph
ansible-playbook --ask-vault-pass -i inventory.yml "$SG/deploy/community.yml" --syntax-check
ansible-playbook --ask-vault-pass -i inventory.yml "$SG/deploy/community.yml" --tags validate --check
ansible-playbook --ask-vault-pass -i inventory.yml "$SG/deploy/community.yml" --limit my_existing_host
```

The [playbook](community.yml) creates `/opt/sondergraph-family/{config,workspace}`,
mounts the config read-only and publishes the API on loopback port 15181. It checks
the anonymous session, then installs [community.caddy](community.caddy). Add this
block to your shared source Caddyfile and sync it using your existing Caddy playbook.

```caddyfile
family.example.com {
    import /etc/caddy/sondergraph-family.caddy
}
```

For a dedicated Caddyfile, use the following instead.

```caddyfile
family.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:15181
}
```

Keep the original Host header. Use only HTTPS externally. Leave 15181 closed to the
Internet. Avoid logging OAuth query strings, cookies or request bodies. Validate the
configuration on the host before reloading Caddy.

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -fsS https://family.example.com/api/community/session
```

Expect `status` to be `anonymous`, `preview` to be false and the people, links,
referrals and queue arrays to be empty. The private `/api/people` route should return 404
until the founder signs in.

## 4. Invite relatives

1. Open the HTTPS site and sign in with the configured administrator phone and
   WhatsApp code. The founder is the only pre-approved account.
2. In **Referrals**, create a one-time code such as `elijah-nxkvjmwa-bfczqsut`.
   The first part comes from the inviter's current first name, followed by two groups
   of eight random letters. Names without letters use `member`. Copy the code when
   it appears and send it privately to one person. The server stores a digest.
   The first valid application consumes the code even if the administrator declines it.
   Checking the phone or correcting an invalid form does not consume the code. Unused
   codes expire after seven days or can be revoked from the same page.
3. A relative chooses **Have a referral? Join the family**. They verify their number
   or choose Facebook, then confirm the secret phrase. Only a verified applicant with
   a valid phrase can see a limited name list. They can claim an unowned profile,
   choose an existing relative or add a name, and enter the relationship.
4. In **Review**, verify the requested relationship and any profile claim before
   approving. Approval of a claim replaces that profile's shared details and keeps
   existing links. Declined requests need a new invitation. Pending members can
   select **Check status** after review. Approved members can issue referrals.
5. In **Settings**, a member may set a password with a fresh WhatsApp verification.
   Subsequent logins require the password and WhatsApp code together. Facebook alone
   will no longer open that account. There is no password-only fallback or automated
   account recovery. Confirm members can retain access to their numbers first.

## Shared milestones

Select either person in the tree and choose **Milestones → Add**. In **Manage**,
the calendar button next to a connection fills in both people. Administrators
and trusted advisors can add, change or delete events. All approved members with
tree access can read the timeline. Milestones are shared family information.
Use encrypted ancestor notes for private stories intended only for descendants.

Choose **Marriage**, **Engagement**, **Anniversary**, **First meeting**, **Reunion**,
**Adoption** or **Other** for a custom title. Enter as much of the date as you know.
Include a venue or town, up to 3000 characters of story, and up to six labeled
HTTP or HTTPS links to recordings, albums or documents. Files stay on the linked
site. Give your family access there and avoid links containing private access
tokens. Opening a link sends the visitor to the external site.

The event appears on both profiles in chronological order. Select the other
person’s name to move to their profile. Editing or deleting from either side
updates both. When adding a **Marriage** milestone, review the preselected
**Married to** connection and shared children. Uncheck the connection to record
only the event. Editing or deleting a milestone leaves family connections in
place. Removing a connection keeps the history. Removing a person also removes
their shared milestones.

A downloaded family configuration includes shared milestones. A new site can
also seed a `milestones` array using the IDs in `people`. Dates accept
`YYYY`, `YYYY-MM` or `YYYY-MM-DD` and can be omitted.

```json
{
  "milestones": [
    {
      "firstId": "alex",
      "secondId": "sam",
      "title": "Marriage",
      "date": "1987-05",
      "place": "Vasai",
      "story": "The reception was held in the village hall.",
      "media": [{ "label": "Wedding video", "url": "https://video.example.org/family/wedding" }]
    }
  ]
}
```

## Encrypted ancestor notes

1. An administrator or trusted advisor can select **Deceased** when adding or
   editing an unclaimed family profile. Seed profiles also accept `"deceased": true`
   inside `profile`. A deceased profile cannot be claimed. An account holder
   cannot be marked deceased while their login is active.
2. Record the parent or adoptive parent links. The server follows these links
   across generations for approved members with tree access. Marriage, sibling,
   cousin and generic blood links alone do not grant access. Administrators and
   advisors must qualify as descendants too.
3. Select the ancestor and choose **Encrypted notes**. Create a dedicated key
   with a strong, unique passphrase of at least 12 characters. You can also
   import a dedicated, passphrase-protected OpenPGP v4 private key in ASCII armor
   at first setup. Other readers can see its public identity. Use a key with
   a working encryption subkey and no planned expiration.
4. **Encrypt and save** uses enrolled descendants’ public keys. You can write
   while locked. Enter the notes passphrase on the first read. Subsequent reads
   unlock automatically in the same open community. Use **Lock notes** before
   lending someone your device. Leaving the community, reloading, signing out
   or 15 minutes without interaction with the notes dialog clears the unlocked
   key. Account passwords, WhatsApp codes and notes passphrases are independent.
5. Authors can delete their own notes. On a personal desktop or offline mobile
   document the local owner is the only enrolled reader. Use the hosted family
   site to share notes across accounts.

### New descendants and changes to the tree

Newly enrolled descendants can read new notes immediately. To make older notes
available, an existing reader opens and unlocks that ancestor’s notes after
the new person sets up a key. Their device wraps each existing note’s session
key for the new reader automatically. The new reader can then reopen the notes.
If no existing reader can unlock a note, the server cannot grant access to it.

Removing the parent link blocks further requests when no other qualifying path
remains. It cannot erase previously read or copied material. Correct mistaken
links before entering sensitive information. Trust the people who can edit the
tree and approve claims, since they can change who qualifies for future sharing.
Check the list of enrolled readers in the notes dialog.

### Key handling and backups

The client uses [OpenPGP.js](https://github.com/openpgpjs/openpgpjs) to generate
and protect keys locally, encrypt each note once and [encrypt its session key
separately for each reader](https://docs.openpgpjs.org/global.html#encryptSessionKey).
The hosted server stores the encrypted body, recipient envelopes, public keys,
passphrase-protected private keys and metadata such as author, ancestor and time.
An authorized account can retrieve only its own protected private key. The
server supplies the web app, account identities and public keys. Use a trusted
deployment with HTTPS. The notes do not provide independently verified authorship
or protection against a malicious server serving modified JavaScript.

Back up the full community storage, including `data/community.json`, or the
offline mobile document. The downloadable seed configuration excludes keys
and notes. Under **Settings → Manage notes key**, download the encrypted key
and keep the passphrase separately. A key file alone does not include the notes.
Registration is single-use per account. There is no key replacement or forgotten
passphrase reset. Protect and test your backups before moving or deleting accounts.

## Operations and testing

Back up the private config and workspace together with restricted access and encrypted
storage. The workspace contains login identifiers, password hashes, shared contact
details and applications. Protect Docker administrator access as well. A restart
invalidates sessions and pending OTP challenges. Sessions expire after 12 hours.
For updates, load the new image, rerun the play and check the anonymous endpoint
again. Test your restore procedure on an isolated installation.

From the repository root, run the following to test without provider credentials.
The browser checks use a disposable HTTPS test host with simulated OTP and OAuth.
The Docker test uses an anonymous volume and the public example config.

```bash
npm --prefix web run build
dotnet build tests/Community.TestHost -c Release
node web/tests/community.mjs
docker build -t sondergraph:local .
node tests/community-hosted.mjs
```
