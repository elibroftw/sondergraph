<script lang="ts">
  import Icon from './Icon.svelte'
  import Avatar from './Avatar.svelte'
  import SetupBack from './SetupBack.svelte'
  import { api, ApiError } from './api'
  import { tierFilters, tierLabel } from './format'

  let { onclose }: { onclose: () => void } = $props()

  type Summary = { slug: string; name: string; count: number; missing: number }
  type Detail = {
    slug: string
    name: string
    notes: string | null
    date: string | null
    venue: string | null
    count: number
    missing: string[]
    groups: { label: string; unrecorded: boolean; count: number; people: { id: string; name: string; doNotContact?: boolean }[] }[]
  }
  type Suggestion = {
    id: string
    name: string
    tier: string
    tiers?: string[]
    gender: string | null
    distanceKm: number | null
    weight: number
  }

  let parties = $state<Summary[]>([])
  let active = $state<string | null>(null)
  let detail = $state<Detail | null>(null)
  let suggestions = $state<Suggestion[]>([])
  let notes = $state<string[]>([])
  let members = $state<string[]>([])

  // Editable party fields.
  let name = $state('')
  let date = $state('')
  let venue = $state('')

  let loading = $state(true)
  let busy = $state(false)
  let error = $state<string | null>(null)
  let creating = $state(false)

  function describe(e: unknown): string {
    if (e instanceof ApiError) return e.hint ? `${e.message} — ${e.hint}` : e.message
    return e instanceof Error ? e.message : String(e)
  }

  async function loadParties() {
    loading = true
    error = null

    try {
      const result = await api.guestLists()
      parties = result.lists
    } catch (e) {
      error = describe(e)
    } finally {
      loading = false
    }
  }

  async function open(slug: string) {
    active = slug
    error = null

    try {
      const d = await api.guestList(slug)
      detail = d as Detail
      members = d.groups.flatMap((g) => g.people.map((p) => p.id))
      name = d.name
      date = d.date ?? ''
      venue = d.venue ?? ''
      await loadSuggestions()
    } catch (e) {
      error = describe(e)
    }
  }

  async function loadSuggestions() {
    if (!active) return

    try {
      const result = await api.partySuggestions(active, Math.max(members.length, 20))
      suggestions = result.suggestions
      notes = result.notes
    } catch (e) {
      error = describe(e)
    }
  }

  async function save() {
    if (!active) return

    busy = true
    error = null

    try {
      await api.saveGuestList({
        slug: active,
        name: name.trim() || active,
        date: date || null,
        venue: venue || null,
        members,
      })

      await loadParties()
      await open(active)
    } catch (e) {
      error = describe(e)
    } finally {
      busy = false
    }
  }

  function accept(person: { id: string }) {
    if (!members.includes(person.id)) {
      members = [...members, person.id]
      suggestions = suggestions.filter((s) => s.id !== person.id)
    }
  }

  function decline(person: { id: string }) {
    suggestions = suggestions.filter((s) => s.id !== person.id)
  }

  function remove(id: string) {
    members = members.filter((m) => m !== id)
  }

  async function create() {
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

    if (!slug) {
      error = 'Give the party a name first.'
      return
    }

    busy = true
    error = null

    try {
      await api.saveGuestList({ slug, name: name.trim(), date: date || null, venue: venue || null, members: [] })
      creating = false
      name = ''
      date = ''
      venue = ''
      await loadParties()
      await open(slug)
    } catch (e) {
      error = describe(e)
    } finally {
      busy = false
    }
  }

  /** Everyone currently invited, with names resolved from the detail groups. */
  const invited = $derived(
    detail
      ? detail.groups.flatMap((g) => g.people.map((p) => ({ ...p, label: g.label })))
      : [],
  )

  const ratio = $derived.by(() => {
    const f = invited.filter((p) => p.label === 'F').length
    const m = invited.filter((p) => p.label === 'M').length
    return { f, m, other: invited.length - f - m }
  })

  $effect(() => {
    loadParties()
  })
</script>

<div class="party-view">
  <header class="page-head">
    <div class="workspace-heading"><SetupBack onhome={onclose} /><h1>Party planner</h1></div>
    <button class="primary" onclick={() => (creating = true)}><Icon name="plus" />New party</button>
  </header>

  {#if error}
    <p class="note-error" role="alert">{error}</p>
  {/if}

  <div class="party-body">
    <aside class="party-list">
      <h2 class="section-label">Parties</h2>
      {#if loading}
        <p class="muted">Loading…</p>
      {:else if parties.length === 0 && !creating}
        <p class="muted">No parties yet.</p>
      {/if}

      <ul>
        {#each parties as party (party.slug)}
          <li>
            <button class:active={party.slug === active} onclick={() => open(party.slug)}>
              <Icon name="calendar" size={17} />
              <span class="party-name">{party.name}</span>
              <span class="party-count">{party.count}</span>
            </button>
          </li>
        {/each}
      </ul>
    </aside>

    <main class="party-detail">
      {#if creating}
        <section class="party-card">
          <h2>New party</h2>
          <div class="party-fields">
            <label>Name<input bind:value={name} placeholder="Summer 2027" /></label>
            <label>Date<input type="date" bind:value={date} /></label>
            <label>Venue<input bind:value={venue} placeholder="Toronto" /></label>
          </div>
          <div class="page-actions">
            <button class="primary" disabled={busy} onclick={create}>Create</button>
            <button disabled={busy} onclick={() => (creating = false)}>Cancel</button>
          </div>
        </section>
      {:else if detail}
        <section class="party-card">
          <h2>Party details</h2>
          <div class="party-fields">
            <label>Name<input bind:value={name} /></label>
            <label>Date<input type="date" bind:value={date} /></label>
            <label>Venue<input bind:value={venue} placeholder="Toronto" /></label>
          </div>

          <div class="party-footer">
            <p class="party-tally">
              <Icon name="people" size={16} />
              <strong>{invited.length} invited</strong>
              · {ratio.f} F / {ratio.m} M{ratio.other > 0 ? ` / ${ratio.other} unrecorded` : ''}
            </p>
            <div class="page-actions">
              <button disabled={busy} onclick={loadSuggestions}><Icon name="refresh" size={16} />Refresh suggestions</button>
              <button class="primary" disabled={busy} onclick={save}>
                {busy ? 'Saving…' : 'Save party'}
              </button>
            </div>
          </div>
        </section>

        <div class="party-columns">
          <section class="party-card">
            <h2><Icon name="people" />Guest list <span class="party-count">{invited.length}</span></h2>

            {#if invited.length === 0}
              <div class="empty-guests">
                <Icon name="mail" size={28} />
                <strong>Nobody invited yet</strong>
                <span>Use the + beside a suggestion to add a guest.</span>
              </div>
            {/if}

            <ul class="party-guests">
              {#each invited as guest (guest.id)}
                <li>
                  <Avatar name={guest.name} size={32} />
                  <span class="party-guest-name">{guest.name}<small>{guest.label}</small>
                    {#if guest.doNotContact}<strong class="contact-warning">Do not contact</strong>{/if}
                  </span>
                  <button onclick={() => remove(guest.id)} title="Remove" aria-label="Remove {guest.name}"><Icon name="close" size={16} /></button>
                </li>
              {/each}
            </ul>

            {#if detail.missing.length > 0}
              <p class="party-missing">{detail.missing.length} entr(y/ies) no longer resolve</p>
            {/if}
          </section>

          <section class="party-card">
            <h2><Icon name="spark" />Suggestions <span class="party-count">{suggestions.length}</span></h2>

            {#if suggestions.length === 0}
              <p class="muted">No suggestions. Refresh, or add people by hand.</p>
            {/if}

            <ul class="party-suggestions">
              {#each suggestions as person (person.id)}
                <li>
                  <Avatar name={person.name} size={32} />
                  <span class="party-guest-name">{person.name}
                    <small>{[tierFilters(person).map(tierLabel).join(', '), person.gender,
                      person.distanceKm !== null ? person.distanceKm + ' km' : null].filter(Boolean).join(' · ')}</small>
                  </span>
                  <button class="accept" onclick={() => accept(person)} title="Add" aria-label="Add {person.name}">
                    <Icon name="plus" size={16} />
                  </button>
                  <button onclick={() => decline(person)} title="Not this one" aria-label="Dismiss {person.name}">
                    <Icon name="close" size={16} />
                  </button>
                </li>
              {/each}
            </ul>

            {#each notes as note (note)}
              <p class="party-note">{note}</p>
            {/each}
          </section>
        </div>
      {:else}
        <section class="party-card party-welcome">
          <Icon name="calendar" size={34} />
          <h2>{parties.length ? 'Select a party' : 'Plan your first party'}</h2>
          <p class="muted">{parties.length ? 'Choose a party to edit its details and guest list.' : 'Create a party to start building your guest list.'}</p>
          <button class="primary" onclick={() => (creating = true)}><Icon name="plus" />Create a party</button>
        </section>
      {/if}
    </main>
  </div>
</div>

<style>
  .party-body, .party-columns, .party-fields {
    display: grid;
    align-items: start;
    grid-template-columns: clamp(195px,18vw,244px) minmax(0,1fr);
    gap: 20px;
  }
  .party-columns { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .party-fields { grid-template-columns: minmax(0,1fr) minmax(158px,.7fr) minmax(0,1fr); margin: 18px 0; gap: 14px; }
  .party-fields label { display: grid; gap: 6px; font-weight: 650; font-size: 13px; color: var(--secondary); }
  .party-fields input { width: 100%; height: 40px; color: var(--text); }
  .party-card { padding: clamp(16px,1.6vw,24px); overflow-wrap: anywhere; }
  .party-detail > .party-card { margin-bottom: 20px; }
  .party-card h2 { font-size: 17px; display: flex; align-items: center; gap: 9px; margin: 0; }
  .party-card h2 :global(svg), .party-welcome > :global(svg), .empty-guests :global(svg) { color: var(--accent); }
  .party-welcome, .empty-guests {
    display: flex; align-items: center; justify-content: center;
    flex-direction: column; gap: 10px; text-align: center;
  }
  .party-welcome { min-height: 320px; background: var(--dots), var(--panel); }
  .party-welcome h2 { font-size: 23px; }
  .party-welcome p { margin: 0 0 10px; }
  .empty-guests { padding: 40px 12px; color: var(--muted); font-size: 13px; }
  .empty-guests strong { font-size: 15px; color: var(--secondary); }
  .party-footer, .party-tally { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .party-footer { justify-content: space-between; gap: 14px; }
  .party-tally, .party-note, .party-missing, .party-list p { font-size: 13px; color: var(--muted); }
  .party-tally { margin: 0; }
  .party-tally strong { color: var(--secondary); }
  .party-list p { padding-inline: 12px; }
  .party-name { overflow-wrap: anywhere; }
  .party-count { margin-left: auto; color: var(--muted); font-size: 12px; font-weight: 650; }
  h2 .party-count { padding: 4px 8px; border-radius: 6px; background: var(--panel-raised); color: var(--secondary); }
  ul { padding: 0; margin: 0; list-style: none; }
  .party-columns ul { margin-top: 12px; }
  .party-columns li { display: flex; align-items: center; gap: 10px; padding: 11px 0; border-top: 1px solid var(--rule); }
  .party-guest-name { font-weight: 700; flex: 1; }
  small { display: block; color: var(--muted); font-size: 12px; font-weight: 500; }
  small::first-letter { text-transform: uppercase; }
  .party-columns button { width: 30px; height: 30px; flex: none; padding: 0; color: var(--muted); }
  .party-columns button:hover { color: var(--danger); background: var(--danger-soft); }
  .party-columns .accept { color: var(--accent); background: var(--accent-soft); border-color: transparent; }
  .party-columns .accept:hover { background: var(--accent); color: var(--accent-contrast); }
  @media(max-width: 940px) {
    .party-body { grid-template-columns: minmax(0,1fr); }
    .party-list ul { display: flex; overflow-x: auto; }
    .party-list li { flex: none; max-width: 100%; }
  }
  @media(max-width: 640px) {
    .party-columns, .party-fields { grid-template-columns: minmax(0,1fr); }
  }
</style>
