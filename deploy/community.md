# Self-host a family community on AlmaLinux 10

**Family community** on Home opens a separate tree in your private workspace. Start with
**Manage → Add person**, select the relationship and the other person, then choose
**Add connection**. Select a card or search a name, occupation or place to center that
person. **Ancestors** follows parents and adoptive parents. Red solid lines show blood
connections. Teal dashed lines show other relationships. **Everyone** restores the
whole tree. **Fit tree** shows the overview and **Find me** returns to your card.

**Add to contacts** copies a name and optionally a shared WhatsApp number on request.
It checks for a matching name or number first. A hosted member can download a single
vCard with **Save contact**. Neither action creates ongoing synchronization.

To add someone from your own contacts, select **Manage → From contacts** or open
their private contact and choose **Add to family**. Choose their relationship and
the other person in the tree. The default shares their name and relationship.
Select a WhatsApp number only with permission. The new profile has no login until
the person claims it through the invitation and approval process.

If this server's private workspace is empty, choose a vCard file in **From contacts**
to search an address book from another device. The picker reads names and numbers
locally. Only the fields confirmed with **Add to tree** are submitted. Use **New
connection** for someone already in the tree.

## 1. Prepare the configuration

This guide uses a standalone container per family. To host multiple families in one
container with self-service signup, see [hub hosting](hub.md). For optional PostgreSQL
and tested recovery steps see [preserving your data](preservation.md).

For a standalone site use a dedicated hostname, an empty
storage directory, and one running instance. The administrator gets a new private
workspace on this server. Keep existing desktop data and personal-server volumes
separate. No existing contacts are uploaded or synchronized automatically.

- For an existing private tree, choose **Settings → Download family configuration**.
  The export contains profiles and connections, including any shared contact details.
  Store it privately. It excludes login data, pending requests and referrals.
- For a fresh tree, copy [community.example.json](community.example.json) to
  `deploy/community.local.json`. Keep this file out of version control. Production
  reads the mounted config file named by `SONDERGRAPH_COMMUNITY_CONFIG`. The Docker
  image contains no family configuration.
- Set `name` for the title, `author` for the public footer and `publicOrigin` to the
  exact HTTPS origin, for example `https://family.example.com`, with no trailing slash.
  Use the same hostname in DNS and Caddy. Both the title and the author are public.
- Give each person a unique stable `id`. Set `founderId` to the administrator's id.
  Profiles require `name` and may include `occupation`, `place`, `about`, `whatsApp`
  and `messenger`. Share contact details only with permission. Login numbers are
  private unless the member also enters them in the shared profile.
- Each link has `from`, `to` and `kind`. For `parent` and `adoptive` the parent is
  `from` and child is `to`. Other choices are `sibling`, `blood`, `partner`,
  `marriage` and `community`. The server rejects cycles in parent relationships.

The first write creates `data/community.json`. Later changes to the config title,
author and origin take effect on restart. Edit people and connections in the app
after the initial import. Keep `founderId` and the administrator login number stable.
Changing either will cause a mismatch with the saved accounts.

For a local workspace place your config in `data/community.config.json` before
creating a tree. Debug builds also look for `deploy/community.local.json` at build
time as a fallback. A private workspace and a hosted family site are independent
copies. **Never copy private workspace data or the live account file into the seed file.**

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
to `true` for compatibility with existing sites. Use JSON booleans. The administrator
always retains every feature. Re-run the playbook after changing the configuration.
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

### Administrator workspace

Sign in as the founder and choose **Private workspace** for contacts, notes, imports,
link review, Network, maps and Party planner. The arrow returns to the community.
**Manage** and **Review** are also restricted to the administrator. The server checks
the active admin session for every private API request, including uploads. Anonymous,
pending and ordinary member requests to those routes receive HTTP 404.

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
