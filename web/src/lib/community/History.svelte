<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { community, type Session } from './model'

  let { session, reload }: { session:Session; reload:()=>Promise<void> } = $props()
  const pages = $derived(Object.keys(session.history ?? {}).sort())
  const suggestions = $derived([...new Set([...Object.keys(session.subregions ?? {}),
    ...session.people.map(p => p.profile.place?.trim()).filter((city):city is string => !!city)])])
  let city = $state(untrack(() => pages[0] ?? suggestions[0] ?? ''))
  let draft = $state('')
  let editing = $state(false)
  let creating = $state(false)
  let busy = $state(false)
  let error = $state('')
  const existing = $derived(pages.find(key => key.toLowerCase() === city.trim().toLowerCase()))

  function edit() {
    creating = !existing
    draft = existing ? session.history?.[existing] ?? '' : ''
    editing = true
    error = ''
  }
  async function save(remove=false) {
    if (!session.manager || busy || !city.trim() || (creating && existing) || (!remove && !draft.trim())) return
    if (remove && !confirm('Remove the history of ' + city + ' for everyone?')) return
    busy = true
    error = ''
    try {
      const key = existing ?? city.trim()
      await community('history', {city:key, text:remove ? '' : draft.trim()})
      await reload()
      await tick()
      city = remove ? pages[0] ?? suggestions[0] ?? '' : key
      editing = false
    } catch(e) {
      error = e instanceof Error ? e.message : 'Could not save the history.'
    } finally { busy=false }
  }
</script>

<section class="family-card">
  {#if !editing}
    {#if pages.length > 1}
      <label>City<select bind:value={city}>{#each pages as name}<option>{name}</option>{/each}</select></label>
    {/if}
    {#if existing}
      <article>
        <h2>History of {existing}</h2>
        <p>{session.history?.[existing]}</p>
      </article>
    {:else}
      <h2>City history</h2>
      <p>Share the story of a place your family knows. Only members with tree access can read it.</p>
    {/if}
    {#if session.manager}
      {#if existing}<button onclick={edit}>Edit history</button>{/if}
      <button class="primary" onclick={() => { city = suggestions.find(s => !pages.includes(s)) ?? ''; edit() }}>Add city history</button>
    {/if}
  {:else if session.manager}
    <form onsubmit={e => {e.preventDefault(); void save()}}>
      <h2>History of {city || 'a city'}</h2>
      <label>City name<input list="history-cities" required maxlength="100" bind:value={city} disabled={busy || !creating} /></label>
      {#if creating && existing}<small>This city already has a page. Cancel to edit it.</small>{/if}
      <datalist id="history-cities">{#each suggestions as name}<option value={name}></option>{/each}</datalist>
      <label>City history<textarea rows="12" maxlength="6000" required bind:value={draft}
        placeholder="Share local stories, curious facts and sources."></textarea></label>
      <small>Visible to approved members with tree access. {draft.length} / 6000</small>
      <button class="primary" disabled={busy || !draft.trim() || !city.trim() || !!(creating && existing)}>Publish history</button>
      <button type="button" disabled={busy} onclick={() => { editing=false; city=pages[0] ?? ''; error='' }}>Cancel</button>
      {#if !creating}<button type="button" disabled={busy} onclick={() => save(true)}>Remove page</button>{/if}
    </form>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  article p { white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.75 }
  textarea { width:100%; resize:vertical; padding:12px; color:inherit; background:var(--panel); font:inherit;
    border:1px solid var(--rule); border-radius:8px; line-height:1.6 }
</style>
