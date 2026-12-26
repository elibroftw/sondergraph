<script lang="ts">
  import './community.css'
  import WorkspaceExit from '../WorkspaceExit.svelte'
  let kind = $state('workspace')
  let phone = $state('')
  let slug = $state('')
  let author = $state('')
  let name = $state('')
  let code = $state('')
  let challenge = $state('')
  let error = $state('')
  let busy = $state(false)
  let sites = $state<{ name: string; url: string }[]>()
  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    error = ''
    busy = true
    try {
      const res = await fetch('/api/hub/' + (challenge ? 'create' : 'start'), {
        method: 'POST', headers: { 'Content-Type':'application/json', 'X-Sondergraph':'community' },
        body: JSON.stringify(challenge ? { kind, slug, name, author, challenge, code } : { phone })
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 409) challenge = code = ''
        throw new Error(body.error ?? (res.status === 429 ? 'Wait a minute before trying again.' : 'Please try again.'))
      }
      if (body.url) location.replace(body.url)
      else if (body.sites) { sites = body.sites; challenge = code = '' }
      else challenge = body.challenge
    } catch (e) { error = e instanceof Error ? e.message : String(e) }
    finally { busy = false }
  }
</script>

<div class="community">
  <main>
    <header class="page-head"><h1>sondergraph</h1><WorkspaceExit /></header>
    <section class="family-card">
      {#if sites}
        <h2>Your workspaces</h2>
        {#each sites as site}
          <a class="family-row" href={site.url}>{site.name} <small>{site.url}</small></a>
        {:else}<p>No workspaces owned by this number yet. To join a family, open the address in your invitation.</p>{/each}
        <button onclick={() => { sites = undefined; kind = 'workspace' }}>Create a workspace</button>
      {:else}
        <span class="family-kicker">Personal and family workspaces</span>
        <h2>{challenge ? 'Check WhatsApp' : 'Get started'}</h2>
        <form onsubmit={submit}>
          {#if challenge}
            <label>Verification code<input required inputmode="numeric" autocomplete="one-time-code" bind:value={code}/></label>
            <button class="primary" disabled={busy}>{kind === 'find' ? 'Find my workspaces' : 'Verify and create'}</button>
            <button type="button" onclick={() => { challenge = code = error = '' }}>Start over</button>
          {:else}
            <label>What would you like to do?
              <select bind:value={kind}>
                <option value="workspace">Create a private workspace</option>
                <option value="community">Start a family community</option>
                <option value="find">Find my existing workspaces</option>
              </select>
            </label>
            {#if kind !== 'find'}
              <label>Your full name<input required maxlength="100" bind:value={author}/></label>
              <label>Workspace name<input required maxlength="90" bind:value={name}/></label>
              <label>Address<input required minlength="3" maxlength="48" pattern="[a-z0-9\-]+" placeholder="your-name" bind:value={slug}/></label>
              <small>{location.host}/{kind}/{slug || 'your-name'}/</small>
              <small>One personal workspace and one community per verified number. The site title and founder name are public. Contacts are private.</small>
            {/if}
            <label>International phone number<input type="tel" required placeholder="+91 98765 43210" autocomplete="tel" bind:value={phone}/></label>
            <button class="primary" disabled={busy}>Send WhatsApp code</button>
            <small>Joining someone else’s family? Open the link they sent you and have your referral ready.</small>
          {/if}
        </form>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
    </section>
  </main>
</div>
