# Self-host Sondergraph on AlmaLinux 10

This guide covers a single API-key workspace. For an invitation-only family site,
follow [Family community hosting](community.md). To let users create personal and
family workspaces on one server, follow [Multi-workspace hosting](hub.md).
See [PostgreSQL configuration and recovery](preservation.md) for all three modes.

One owner, one workspace, one running application container. Everyone with the key has full
read/write access, including deletion. Use a dedicated HTTPS hostname. The web app and
desktop client both use the same origin. The only public page is the sign-in form at
`/`. The app protects assets, API routes and health information. Hosted mode disables
server filesystem browsing and workspace switching.

## 1. Prepare the host

Use your existing `personal-self-hosted` base host if Docker CE and Caddy are already
running. On a new host, install current Docker Engine (28 or later), Caddy, and Python 3.
Keep SELinux enforcing. The following mirrors the base playbook on a fresh AlmaLinux 10 VM.
Review conflicts with existing Podman workloads before installing Docker CE.

```bash
sudo dnf install -y dnf-plugins-core 'dnf-command(copr)' python3 python3-requests
sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
sudo dnf copr enable -y @caddy/caddy
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin caddy
sudo systemctl enable --now docker caddy
# For an active firewalld instance
sudo firewall-cmd --permanent --add-service=http --add-service=https
sudo firewall-cmd --reload
```

Point the hostname's A/AAAA records at the host. Allow inbound TCP 80 and 443 through
the provider firewall. Restrict SSH to your administration network. Leave ports 8080 and
15180 closed. Publish only to [Docker loopback](https://docs.docker.com/engine/network/port-publishing/).
The upstream is plain HTTP, so keep the Docker host and its networks trusted.

## 2. Build and deliver the image

From the Sondergraph checkout on a machine with Docker, build for the **server** CPU.
For an x86-64 server from an ARM64 laptop use the following from Bash or WSL with Docker
integration. Substitute `linux/arm64` for an ARM server. Replace the SSH target and use
a user with permission to load images.

```bash
docker buildx build --platform linux/amd64 --load -t sondergraph:local .
docker save sondergraph:local | ssh almalinux@contacts.example.com 'sudo docker load'
```

Alternatively, run `sudo docker build -t sondergraph:local .` on the host from a source
checkout. Only the build stages need Node and the .NET SDK. The final image runs the
ASP.NET runtime as UID 1654. The playbook defaults to a preloaded image and `pull: never`.
For a registry, push your own image, set `sondergraph_image` to its fully qualified tag
or digest, and set `sondergraph_pull: always`. Your base host already logs Docker into
GHCR as root. Verify the token can read the package. Record a known-good tag for rollback.

## 3. Configure Infisical

1. Create a project or dedicated folder such as `/sondergraph` in the `prod` environment.
   Set **SONDERGRAPH_API_KEY** to a fresh random value generated with `openssl rand -hex 32`
   or a password manager. Use 32–256 printable ASCII characters without spaces. Keep a
   secure copy for sign-in. The service refuses to start with a missing or malformed key.
2. Create a machine identity, grant secret read access only to this folder and environment,
   and enable Universal Auth. Record the project ID, environment slug, client ID and client
   secret. The machine credentials are for Ansible alone. See the
   [Infisical Ansible integration](https://infisical.com/docs/integrations/platforms/ansible).
3. Use the Linux controller with your existing uv-managed Ansible installation. This play
   delegates the secret lookup to the **controller**, so install the SDK into Ansible's
   Python environment there. For a new controller with uv, run the following.

```bash
uv tool install --python 3.14 --with-executables-from ansible-core --with infisicalsdk ansible
ansible-galaxy collection install -r deploy/requirements.yml
```

For an existing uv tool use `uv tool install --force --python 3.14 --with-executables-from ansible-core --with infisicalsdk ansible`
if the SDK is missing, retaining any other dependencies you installed with `--with`.
For a regular virtual environment, install `infisicalsdk` in that environment instead.

## 4. Use Ansible

### With personal-self-hosted

Run the following in your deployment repository under WSL. The play targets only the
`sondergraph_hosts` group. Add that group to your inventory with the **existing host
alias** as a member and keep it in `personal_hosts` too. Reuse the same SSH and become
settings. Put the non-secret variables from [inventory.example.yml](inventory.example.yml)
in `group_vars/sondergraph_hosts/vars.yml`. Set the real project ID and image. For example,
merge this group into the inventory and replace `my_existing_host` with its existing alias.

```yaml
sondergraph_hosts:
  hosts:
    my_existing_host:
```

```bash
export ANSIBLE_CONFIG="$PWD/ansible.cfg"
SG=/mnt/d/repos/sondergraph
ansible-galaxy collection install -r "$SG/deploy/requirements.yml"
mkdir -p group_vars/sondergraph_hosts
ansible-vault create group_vars/sondergraph_hosts/vault.yml
```

Enter these two variables inside the encrypted editor.

```yaml
vault_sondergraph_infisical_client_id: "machine-client-id"
vault_sondergraph_infisical_client_secret: "machine-client-secret"
```

Alternatively supply `INFISICAL_UNIVERSAL_AUTH_CLIENT_ID` and
`INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET` in the controller environment. Keep
`--ask-vault-pass` when other inventory files are encrypted.

```bash
ansible-playbook --ask-vault-pass -i inventory.yml "$SG/deploy/sondergraph.yml" --syntax-check
ansible-playbook --ask-vault-pass -i inventory.yml "$SG/deploy/sondergraph.yml"
```

### With a standalone inventory

Copy [inventory.example.yml](inventory.example.yml) outside the checkout, adjust the
host, SSH user and variables, and supply the credentials from the environment or a
Vault file next to that inventory under `group_vars/sondergraph_hosts/`.

```bash
ansible-playbook -i ~/inventory.yml deploy/sondergraph.yml --ask-vault-pass
```

The play creates `/opt/sondergraph/workspace`, installs the proxy snippet, reads
Infisical, starts the container, and checks both authenticated readiness and anonymous
denial. Add `--ask-become-pass` for interactive sudo. The `setup` and `deploy` tags
allow separate host preparation and routine deployments.

### Docker only

Skip Ansible if you prefer to supply the key yourself. Read the value from Infisical into
the current shell without putting it on a command line or in an image layer.

```bash
sudo install -d -m 0700 -o 1654 -g 1654 /opt/sondergraph/workspace
read -rsp 'Sondergraph API key ' SONDERGRAPH_API_KEY
export SONDERGRAPH_API_KEY
sudo --preserve-env=SONDERGRAPH_API_KEY docker run -d --name sondergraph \
  --restart unless-stopped --cap-drop ALL --security-opt no-new-privileges:true \
  -e SONDERGRAPH_API_KEY -p 127.0.0.1:15180:8080 \
  -v /opt/sondergraph/workspace:/workspace:Z sondergraph:local
unset SONDERGRAPH_API_KEY
```

Both deployment paths pass the key as a container environment variable. Root and Docker
administrators can inspect it. Ansible suppresses secret-bearing output with `no_log`.
Do not put credentials in Caddy, a URL, build arguments or the frontend.

## 5. Enable HTTPS

For a dedicated host, adapt [Caddyfile](Caddyfile) as `/etc/caddy/Caddyfile`.
For a shared host the playbook installs [sondergraph.caddy](sondergraph.caddy) separately.
Add this site block to the **source** `config/Caddyfile` in personal-self-hosted after
the first setup, then sync it through your usual Caddy deployment. This preserves the
site when your other playbooks copy the shared file. For manual installs copy the snippet
to the indicated path first.

```caddyfile
contacts.example.com {
    import /etc/caddy/sondergraph.caddy
}
```

The playbook never replaces your main Caddyfile. Keep the original Host header and use
the root of the domain. Caddy obtains and renews TLS certificates. See
[Caddy imports](https://caddyserver.com/docs/caddyfile/directives/import).

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -i https://contacts.example.com/api/health  # expect 401
```

Visit `https://contacts.example.com` or choose **Connect to server** in the desktop app.
Check the hostname and certificate before entering the key. The form exchanges the key
for an HTTP-only, Secure, SameSite=Strict session cookie valid for up to 12 hours.
Sign out from the header. After expiry, refresh the page to sign back in. API clients
can use `Authorization: Bearer <key>` over HTTPS. Avoid logging authorization headers,
cookies, form bodies and contact search queries.

## Operations

- **Updates and rotation.** Load the new image or change the key in Infisical, then
  rerun the play with `--tags deploy`. Docker recreates the container for a changed key
  or image. A restart invalidates every session. For manual deployments, recreate the
  container with the new environment and the same bind mount.
- **Storage.** The workspace initializes automatically. The mount is the workspace root,
  with `data/people`, `data/raw` and `data/.sondergraph` inside it. For migration, stop
  writers, copy the existing workspace including hidden files, and ensure UID 1654 has
  read/write access. Use a dedicated local filesystem. The private
  [SELinux Z label](https://docs.docker.com/engine/storage/bind-mounts/) applies to the whole
  mount. Avoid shared directories and network filesystems.
- **Recovery.** Stop the container and other writers, back up the entire workspace
  encrypted off-host, and restart. Test a restore to a separate directory before upgrades.
  Roll back by restoring a compatible backup and redeploying the previous image tag.
- **Diagnosis.** Check `sudo docker logs --tail 100 sondergraph` and
  `sudo journalctl -u caddy -n 100` locally. Check permissions and SELinux labels for
  startup failures. A 403 on sign-in usually means the browser origin and HTTPS Host differ.
- **Tests.** Build for your local Docker architecture with `docker build -t sondergraph:local .`.
  Run `node tests/hosted.mjs` and, after `npm --prefix web ci`, `node web/tests/browser.mjs`.
  The latter uses headless Edge on Windows or Chrome on Linux, or set `BROWSER_PATH`.
  Tests use disposable containers and synthetic data.
