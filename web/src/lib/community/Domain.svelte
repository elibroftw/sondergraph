<script lang="ts">
  import { onMount } from 'svelte'
  import { community } from './model'
  let info = $state<{host:string;token:string;domain?:string;url:string}>()
  let domain = $state('')
  let error = $state('')
  let busy = $state(false)
  async function load(value?: string) {
    if (busy) return
    busy = true
    error = ''
    try {
      if (value !== undefined) await community('domain',{domain:value})
      info = await community('domain')
      domain = info?.domain ?? ''
    } catch (e) {error = e instanceof Error ? e.message : String(e)}
    finally {busy = false}
  }
  onMount(() => { void load() })
</script>

<h3>Custom domain</h3>
{#if info}
  <p>Share <a href={info.url}>{info.url}</a> or use a domain you own.</p>
  <ol>
    <li>At your DNS provider, point the hostname to <code>{info.host}</code> with a CNAME. For a root domain, use ALIAS or CNAME flattening if supported. Leave the URL path out of DNS.</li>
    <li>Set a TXT record for <code>_sondergraph.{domain || 'your-domain.com'}</code> with this value <code>{info.token}</code>.</li>
    <li>Wait for DNS to update, then verify the hostname. This queries Cloudflare’s public DNS resolver. The server routes it to this workspace and Caddy obtains HTTPS.</li>
  </ol>
  {#if info.domain}<p>Connected to <strong>{info.domain}</strong></p>{/if}
  <form onsubmit={e => { e.preventDefault(); load(domain) }}>
    <label>Domain name<input required placeholder="family.example.com" bind:value={domain}/></label>
    <button disabled={busy || !domain}>Verify domain</button>
    {#if info.domain}<button type="button" disabled={busy} onclick={() => load('')}>Disconnect domain</button>{/if}
  </form>
{/if}
{#if error}<p role="alert">{error}</p>{/if}
<style>
  li { margin:.75em 0; font-size:14px }
  code { user-select:all; font-size:14px; color:var(--family-ink) }
</style>
