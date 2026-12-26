# Run a multi-workspace hub on AlmaLinux 10

One instance can host personal workspaces and independently managed family communities. The proposed default address is [sondergraph.lenerva.com](https://sondergraph.lenerva.com/). You control the DNS, app, database, secrets, backups and messaging costs. The default address in the clients is a suggestion. It does not provision a server.

## Choose how to host Vasaikers

- For an existing family configuration with seeded relatives, selectable features and optional Facebook Login, use the [standalone family playbook](community.md) at `vasaikers.com`. Set `defaultPage` to `tree`. Members can see the tree, shared details, their own profile, referrals and security. Only the administrator can open the separate, initially empty **Private workspace**. This is the simplest way to use the existing private seed.
- To run the family on the shared hub, create a **family community** with the address `vasaikers`. Enter the community title and founder's name. It starts with the founder, the tree and all five member features. Add relatives and their relationships under **Manage**, then connect `vasaikers.com` as described below. Hub sign-in uses WhatsApp. Standalone seeds, feature overrides, Facebook credentials and existing memberships are not imported by the hub.
- Use one of these configurations for the domain. Give the hub, a standalone family and any [API-key server](README.md) different storage directories and installation IDs. Keep the private desktop data separate. Never mount an existing personal volume as the hub root.

## Prepare a host

1. Follow [host preparation, image transfer and Ansible setup](README.md) using the existing `personal-self-hosted` inventory. Load `sondergraph:local` or supply your own image. Docker publishes only `127.0.0.1:15182`. Keep only Caddy's HTTPS and HTTP listeners public. Set DNS for the hub hostname to the Caddy host.
2. Allocate a dedicated PostgreSQL database and login with permission to create and update tables in that database. Use restricted network access. Test the connection and restore process before opening registration. See [preservation and recovery](preservation.md).
3. Enable a WhatsApp channel on a Twilio Verify service. In Infisical grant a machine identity read access to the production folder `/sondergraph-hub`. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` and `SONDERGRAPH_DATABASE_URL`. An example URI is `postgresql://sg:URL_ENCODED_PASSWORD@db.example.com:5432/sondergraph?sslmode=verify-full`. Keep credentials out of git and shell history.
4. The inventory defaults are `sondergraph_hub_host: sondergraph.lenerva.com`, `sondergraph_hub_id: lenerva-hub` and `sondergraph_hub_secret_path: /sondergraph-hub`. The playbook sets `SONDERGRAPH_HUB_URL` to the HTTPS origin without a trailing slash and `SONDERGRAPH_WORKSPACE_ID` to the installation ID. Keep that ID stable. Do not set the API key or standalone community configuration on this container.

Run [hub.yml](hub.yml) from the controller. It reads secrets on the controller, creates a UID 1654 workspace with SELinux private labeling, starts one application container, checks the registration page and copies the proxy snippet. It leaves the top-level Caddyfile under your control.

```bash
ansible-playbook -i ~/inventory.yml deploy/hub.yml --ask-vault-pass --syntax-check
ansible-playbook -i ~/inventory.yml deploy/hub.yml --ask-vault-pass
```

For a manual deployment instead, inject the four secrets through the environment or a mode 0600 env file outside the repository. Use [hub.compose.yml](hub.compose.yml) and supply the same PostgreSQL service. Docker administrators can inspect container environment variables.

```bash
sudo install -d -m 0700 -o 1654 -g 1654 /opt/sondergraph-hub/workspace
sudo docker compose --env-file /etc/sondergraph/hub.env -f deploy/hub.compose.yml up -d
```

## Route the hub and custom domains

[hub.Caddyfile](hub.Caddyfile) and [hub.caddy](hub.caddy) work together in the same directory for the default hostname. For an existing shared Caddy instance merge the following global option into its **one** global block, then import the file installed by Ansible at top level. Keep your existing site blocks. Use only one catch-all listener. If you do not accept customer domains, omit the catch-all and the global option.

```caddyfile
{
    on_demand_tls {
        ask http://127.0.0.1:15182/_domains/allow
    }
}
import /etc/caddy/sondergraph-hub.caddy
```

Validate and reload Caddy. Preserve the original Host and full path. The proxy replaces `X-Sondergraph-Client` with the direct peer IP. If another proxy or CDN precedes Caddy, configure trusted proxies and verified client IPs before applying IP quotas. Block direct upstream access. The internal certificate permission endpoint returns success only for a registered alias. The snippet blocks public requests to it. See [Caddy on-demand TLS](https://caddyserver.com/docs/caddyfile/options#on-demand-tls).

1. Open the hub. Choose a personal workspace or community, enter a full name, title, address and international phone number, and verify the WhatsApp code. The title and founder are public. Choose **Find my existing workspaces** to recover the links for that owner number.
2. Personal addresses use `/workspace/<slug>/`. Family addresses use `/community/<slug>/`. Keep the trailing slash. Each family has its own membership, referrals, admin and isolated private workspace. Only trusted application code can run on this shared origin. Do not serve user HTML or scripts on it.
3. A community owner can open **Manage → Custom domain**. Choose a hostname and point it to `sondergraph.lenerva.com` with a CNAME. At an apex, use a DNS provider with CNAME flattening, ALIAS or the appropriate A/AAAA records. [DNS records](https://developers.cloudflare.com/dns/manage-dns-records/reference/dns-record-types/) identify hosts. The server maps the verified hostname to the community path.
4. Publish the supplied TXT value under `_sondergraph.<hostname>`. Click **Verify domain** to check public DNS through Cloudflare. Check the new hostname over HTTPS from another device. Log in separately on the alias. Disconnect the domain in Manage before relinquishing it. Verify ownership again when changing DNS providers. The application checks the TXT record at registration only.
5. A relative opens **My workspaces → Add Vasaikers family** or saves the hub path in their own Sondergraph. Follow the invitation and verification steps. After approval they edit their own profile in Settings. Only the link is saved in the personal workspace. For other families, enter their own HTTPS link.

## Operating limits

One verified number can own one personal workspace and one family community per installation. This initial quota is enforced in PostgreSQL. The registration and owner lookup flow allows five code requests per number and twenty per source IP per hour, with a one-minute cooldown per phone. A challenge expires in five minutes and permits five attempts. A shared sixty-per-minute limit also applies across verification routes. Sign-in cookies expire after twelve hours or a server restart.

Set provider-side geographic restrictions, usage alarms and [Twilio service rate limits](https://www.twilio.com/docs/verify/api/programmable-rate-limits) before public registration. Test legitimate users behind shared networks. Add upstream traffic controls, capacity monitoring and a support procedure for lost or reassigned numbers. OTP proves possession at that moment. It cannot prevent a distributed denial-of-service attack. Wise's [OAuth integration](https://docs.wise.com/guides/developer/auth-and-security/oauth-2-setup) covers access to Wise APIs. This deployment has no Wise login or financial data access.

This release uses one application process and local workspace files. All tenants load at startup. Checkpoints scan the changed workspace and serialize database writes. Benchmark startup, imports, concurrent users and recovery with representative data before extending registration beyond a pilot. See [distribution work](../tasks/0007-distribution.md).
