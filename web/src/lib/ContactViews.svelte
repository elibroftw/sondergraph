<script lang="ts">
  import { onMount } from 'svelte'
  import { api, type Filters, type NetworkPerson } from './api'
  import Icon from './Icon.svelte'
  import ContactMap from './ContactMap.svelte'
  import FamilyTree from './FamilyTree.svelte'

  let { filters, view, onselect }: {
    filters: Filters
    view: 'map' | 'family'
    onselect: (id: string) => void
  } = $props()

  let all = $state<NetworkPerson[]>([])
  let selection = $state<string[] | null>(null)
  let draft = $state<string[]>([])
  let search = $state('')
  let dialog: HTMLDialogElement
  let loading = $state(true)
  let error = $state('')

  const ids = $derived(selection && new Set(selection))
  const selected = $derived(all.filter(p => !ids || ids.has(p.id)))
  const matching = $derived(all.filter(p => (p.name + ' ' + p.id).toLowerCase().includes(search.trim().toLowerCase())))
  const filtered = $derived(filters.query || filters.fixes || filters.reachable || filters.place !== 'all'
    || filters.tier !== 'all' || filters.platform !== 'all')

  async function load() {
    try {
      error = ''
      all = (await api.networkPeople(filters)).sort((a, b) => a.name.localeCompare(b.name))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      loading = false
    }
  }

  onMount(() => { load() })

  function openChooser() {
    search = ''
    draft = selected.map(person => person.id)
    dialog.showModal()
  }
</script>

<div class="scope">
  <span><Icon name="people" size={16} /> {selected.length} of {all.length} {filtered ? 'filtered contacts' : 'contacts'}</span>
  <button onclick={openChooser} disabled={loading || !all.length}><Icon name="settings" size={16} />Choose contacts</button>
  {#if selection}<button onclick={() => (selection = null)}>Show all matches</button>{/if}
</div>
{#if error}
  <p role="alert">{error}</p><button onclick={load}>Retry</button>
{:else if loading}
  <p class="muted">Loading contacts…</p>
{:else if !selected.length}
  <p class="muted">No contacts in this view. Return to contacts to adjust the search or filters.</p>
{:else if view === 'family'}
  <FamilyTree people={selected} {onselect} reload={load} />
{:else}
  <ContactMap people={selected} {onselect} reload={load} />
{/if}

<dialog bind:this={dialog} aria-label="Choose contacts">
  <h2>Choose contacts</h2>
  <input type="search" bind:value={search} placeholder="Find a contact" aria-label="Find a contact" />
  <div class="scope">
    <button onclick={() => (draft = [...new Set([...draft, ...matching.map(p => p.id)])])}>Select matches</button>
    <button onclick={() => (draft = [])}>Clear selection</button>
  </div>
  <div class="options">
    {#each matching as person (person.id)}
      <label>
        <input type="checkbox" bind:group={draft} value={person.id} />
        <span>{person.name}</span><small>{person.id}</small>
      </label>
    {:else}<p>No matches</p>{/each}
  </div>
  <footer>
    <button onclick={() => dialog.close()}>Cancel</button>
    <button class="primary" disabled={!draft.length}
      onclick={() => { selection = draft.length === all.length ? null : [...draft]; dialog.close() }}>
      Show selected ({draft.length})
    </button>
  </footer>
</dialog>

<style>
  .scope, footer, label { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .scope { margin: 16px 0; color: var(--muted); font-size: 13px; }
  .scope > span { display: flex; gap: 8px; align-items: center; margin-right: auto; }
  .scope button { padding-block: 6px; }
  dialog { width: min(470px, 94vw); margin: auto; padding: 22px; background: var(--panel);
    border: 1px solid var(--border); border-radius: 14px; color: var(--text); }
  dialog::backdrop { background: #040a1c99; backdrop-filter: blur(3px); }
  h2 { margin: 0 0 16px; font-size: 18px; }
  input[type="search"] { width: 100%; padding: 10px; border: 1px solid var(--border); background: var(--panel-raised);
    color: var(--text); border-radius: 8px; }
  .options { max-height: 42vh; overflow-y: auto; }
  label { padding: 9px 4px; cursor: pointer; font-size: 14px; border-bottom: 1px solid var(--border); }
  label:hover { background: var(--hover); }
  input { accent-color: var(--accent); }
  small { margin-left: auto; color: var(--muted); }
  footer { margin-top: 20px; justify-content: end; }
</style>
