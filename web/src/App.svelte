<script lang="ts">
  import { onMount } from 'svelte'
  import { api, ApiError, type Health, type PersonDetail, type PersonSummary, type Stats } from './lib/api'
  import { people as peopleLabel, platformHue, platformLabel, resolvePlatform, SOURCES, TIERS, tierHue } from './lib/format'
  import Avatar from './lib/Avatar.svelte'
  import Icon from './lib/Icon.svelte'
  import StatsStrip from './lib/StatsStrip.svelte'
  import AddPerson from './lib/AddPerson.svelte'
  import SetupBack from './lib/SetupBack.svelte'
  import WorkspaceExit from './lib/WorkspaceExit.svelte'
  import RefreshContacts from './lib/RefreshContacts.svelte'
  import StartGuide from './lib/StartGuide.svelte'
  import PersonPanel from './lib/PersonPanel.svelte'
  import LinkReview from './lib/LinkReview.svelte'
  import WorkspacePicker from './lib/WorkspacePicker.svelte'
  import PartyView from './lib/PartyView.svelte'
  import GraphView from './lib/GraphView.svelte'
  import Community from './lib/community/Community.svelte'
  import { community, type FamilyContact } from './lib/community/model'
  import { familyHome, onDevice } from './lib/server'
  import Appearance from './lib/Appearance.svelte'
  import { loadAppearance } from './lib/defaultSettings'

  let { onfamily, initialPersonId, owner }: {
    onfamily?: (contact?:FamilyContact) => void; initialPersonId?:string; owner?:string
  } = $props()
  onMount(() => { if (initialPersonId) void selectPerson(initialPersonId) })
  function openContact(id:string) {
    initialContact = undefined
    page = 'Contacts'
    clearFilters()
    loadShell()
    void selectPerson(id)
  }
  let initialContact = $state<FamilyContact>()
  function addToFamily(person:PersonDetail) {
    const contact={id:person.id, name:person.name, phones:[...person.phones], gender:person.genderInferred ? null : person.gender}
    if (onfamily) return onfamily(contact)
    initialContact=contact
    page='Family community'
  }

  async function signOutFamily() {
    try {
      await community('auth/logout', {})
      location.replace(familyHome)
    } catch (e) { error = describe(e) }
  }

  // ---- state -------------------------------------------------------------------------

  let health = $state<Health | null>(null)
  let stats = $state<Stats | null>(null)
  let contacts = $state<PersonSummary[]>([])
  let total = $state(0)

  let query = $state('')
  let tier = $state('all')
  let platform = $state('all')
  let place = $state('all')
  let needsFixing = $state(false)
  let reachable = $state(false)
  let contactsRequest: AbortController | undefined
  let places = $state<{ value: string; count: number }[]>([])
  let selectedId = $state<string | null>(null)
  let selected = $state<PersonDetail | null>(null)

  let showLinks = $state(false)
  let showAddPerson = $state(false)
  let showRefresh = $state(false)
  let guide = $state<'sites' | 'help' | null>(null)
  const pages = [
    { name: 'Contacts', icon: 'people' },
    { name: 'Network', icon: 'network' },
    { name: 'Party planner', icon: 'calendar' },
    { name: 'Family community', icon: 'family' },
  ] as const
  type Page = typeof pages[number]['name']
  let page = $state<Page>('Contacts')

  function navigate(next: Page) {
    initialContact=undefined
    if (next === 'Family community' && onfamily) return onfamily()
    if (page === 'Family community' && next !== page) {
      loadContacts()
      loadShell()
    }
    page = next
  }

  let loading = $state(true)
  let detailLoading = $state(false)
  const showDetail = $derived(detailLoading || selected !== null)
  let error = $state<string | null>(null)

  // Server-side filtering is debounced: every keystroke would otherwise be a request, and
  // the search is over the whole graph rather than the current page.
  let searchTimer: ReturnType<typeof setTimeout> | undefined

  // ---- data loading ------------------------------------------------------------------

  async function loadShell() {
    try {
      health = await api.health()
      stats = health.workspace.ok ? await api.stats() : null
    } catch (e) {
      error = describe(e)
    }
  }

  async function loadContacts() {
    contactsRequest?.abort()
    const request = contactsRequest = new AbortController()
    loading = true
    error = null

    try {
      const page = await api.people(query, tier, platform, place, needsFixing, request.signal, reachable)
      if (request.signal.aborted) return
      contacts = page.people
      total = page.total
    } catch (e) {
      if (request.signal.aborted) return
      error = describe(e)
      contacts = []
      total = 0
    } finally {
      if (!request.signal.aborted) loading = false
    }
  }

  /**
   * Moves the selection up or down the contact list.
   *
   * Wraps at both ends so a long list can be walked without overshooting. Selection follows
   * the list order currently on screen, which is tier and reachability order, so the arrows
   * move through contacts in the order the user sees them rather than alphabetically.
   */
  function moveSelection(delta: number) {
    if (contacts.length === 0) {
      return
    }

    const current = contacts.findIndex((c) => c.id === selectedId)

    // With nothing selected, Down starts at the top and Up starts at the bottom, so the
    // first keypress does not skip past a contact. Treating both as zero made Up-from-nothing
    // land on the first row, which reads as a bug rather than a wrap.
    let next: number

    if (current < 0) {
      next = delta > 0 ? 0 : contacts.length - 1
    } else {
      next = (current + delta + contacts.length) % contacts.length
    }

    selectPerson(contacts[next].id)

    // Keep the selected row in view; otherwise the arrows appear to do nothing once the
    // selection reaches past the bottom of the scroll area.
    requestAnimationFrame(() => {
      document
        .querySelector(`.list li button[data-person-id="${contacts[next].id}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    })
  }

  /**
   * Whether a keystroke belongs to a text field rather than to the list.
   *
   * Without this the arrows would move the selection while someone is editing a note or
   * choosing from a dropdown — the most likely way to introduce a bug that only shows up
   * once editing is already in progress.
   */
  function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false
    }

    const tag = target.tagName

    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
  }

  function onGlobalKeydown(event: KeyboardEvent) {
    // Leave the browser's own behaviour alone for modified keys, and for anything typed
    // into a field.
    if (page !== 'Contacts' || showRefresh || showAddPerson || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) {
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveSelection(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveSelection(-1)
    }
  }

  async function selectPerson(id: string) {
    selectedId = id
    detailLoading = true

    try {
      const person = await api.person(id)
      if (selectedId === id) selected = person
    } catch (e) {
      if (selectedId !== id) return
      error = describe(e)
      selectedId = null
      selected = null
    } finally {
      if (selectedId === id || selectedId === null) detailLoading = false
    }
  }

  /**
   * Re-fetches the open person and the list after an edit.
   *
   * The list matters as much as the panel: changing a tier or renaming affects the row that
   * is displayed, and a stale list makes the edit look like it did not save.
   */
  async function refreshAfterEdit() {
    const id = selectedId
    if (!id) return

    try {
      const person = await api.person(id)
      if (selectedId === id) selected = person
    } catch (e) {
      if (selectedId === id) error = describe(e)
    }

    // Only reload the list when the current filter could be affected: a tier change while
    // filtered by tier can move someone out of view.
    loadContacts()
    loadShell()
  }

  function onSearchInput() {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(loadContacts, 180)
  }

  function onPlatformChange(next: string) {
    platform = next
    loadContacts()
  }

  function onPlaceChange(next: string) {
    place = next
    loadContacts()
  }

  // Places come from the server, derived from the people who have one, so the list cannot
  // accumulate entries nobody uses.
  function loadPlaces() {
    api
      .places()
      .then((result) => {
        places = result.places
      })
      .catch(() => {
        places = []
      })
  }

  // A smart query can contain its own filters, so the dropdown reflects what the query says.
  // Showing "All sources" while the query says platform:ig would be actively misleading.
  const queryPlatform = $derived(
    (() => {
      const raw = /\b(?:platform|source|src|sm):("?)([a-z]+)\1/i.exec(query)?.[2]
      return raw ? resolvePlatform(raw) : undefined
    })(),
  )
  const queryTier = $derived(/\b(?:tier|relationship|rel):("?)([a-z-]+)\1/i.exec(query)?.[2]?.toLowerCase())

  const activeFilters = $derived(
    [platform !== 'all', place !== 'all', tier !== 'all', needsFixing, reachable,
     queryPlatform !== undefined, queryTier !== undefined]
      .filter(Boolean).length,
  )

  function onTierChange(next: string) {
    tier = next
    loadContacts()
  }

  function clearFilters() {
    query = ''
    platform = 'all'
    place = 'all'
    tier = 'all'
    needsFixing = false
    reachable = false
    loadContacts()
  }

  function describe(e: unknown): string {
    if (e instanceof ApiError) {
      return e.hint ? `${e.message} — ${e.hint}` : e.message
    }

    return e instanceof Error ? e.message : String(e)
  }

  // Re-read everything after the data source changes, or the list would keep showing the
  // previous workspace until the next navigation.
  function reloadAll() {
    selectedId = null
    selected = null
    showLinks = false
    detailLoading = false
    loadPlaces()
    loadShell()
    loadContacts()
  }

  $effect(() => {
    loadPlaces()
    loadShell()
    loadContacts()
  })

  // window rather than a focusable list element: the contact list is not focusable today,
  // and making it so would change tab order for keyboard users in ways unrelated to this
  // feature.
  $effect(() => {
    window.addEventListener('keydown', onGlobalKeydown)
    return () => window.removeEventListener('keydown', onGlobalKeydown)
  })
</script>

{#if guide}
  <StartGuide startWithHelp={guide === 'help'} onclose={() => guide = null} />
{/if}
{#if showRefresh}
  <RefreshContacts hosted={health?.hosted ?? false} onclose={() => (showRefresh = false)}
    onrefresh={() => {
      showLinks = false
      loadPlaces()
      if (selectedId) refreshAfterEdit()
      else reloadAll()
    }} />
{/if}

{#if showAddPerson}
  <AddPerson
    oncreated={(id) => {
      showAddPerson = false
      loadShell()
      loadContacts()
      selectPerson(id)
    }}
    oncancel={() => (showAddPerson = false)}
  />
{/if}

<div class="masthead">
  <div class="mast-inner">
    <div class="brand">
      <svg viewBox="0 0 40 40" fill="none" width="34" height="34" aria-hidden="true">
        <g stroke="currentColor" stroke-width="3.6">
          <ellipse cx="20" cy="20" rx="8.5" ry="17.5" transform="rotate(45 20 20)"/>
          <ellipse cx="20" cy="20" rx="8.5" ry="17.5" transform="rotate(-45 20 20)"/>
        </g>
        <circle cx="20" cy="20" r="3.5" fill="currentColor"/>
      </svg>
      sondergraph
    </div>
    {#if !health || health.workspace.ok}
      <nav aria-label="Main">
        {#each pages as item}
          <button aria-current={item.name === page ? 'page' : undefined}
            aria-label={item.name === 'Contacts' && page !== 'Contacts' ? 'Back to contacts' : item.name}
            onclick={() => navigate(item.name)}>
            <Icon name={item.icon} />{item.name}
          </button>
        {/each}
      </nav>
    {/if}
    {#if page === 'Contacts'}
      {#if onDevice}
        <span class="workspace-label">On this device</span>
      {:else if onfamily}
        <div class="server">
          <span class="workspace-owner">{owner}<small>Administrator</small></span>
          <button onclick={signOutFamily}>Sign out</button>
        </div>
      {:else}
        <div class="workspace-actions">
          {#if health?.hosted}
            <form class="server" method="post" action="/logout">
              <span class="workspace-label">server</span>
              <strong>{location.host}</strong>
              <button type="submit">Sign out</button>
            </form>
          {:else if health}
            <WorkspacePicker
              current={health.workspace.ok ? health.workspace.root : null}
              onswitched={() => { void loadAppearance(); reloadAll() }}
            />
          {/if}
          <WorkspaceExit />
        </div>
      {/if}
    {:else if health?.workspace.ok}
      <span class="workspace-info" title={health.workspace.root ?? ''}>
        <Icon name="folder" size={17} />
        {#if owner}<span class="workspace-owner">{owner}<small>Administrator</small></span>
        {:else}<span>{health.hosted ? location.host : health.workspace.root?.split(/[\\/]/).filter(Boolean).at(-1)}</span>{/if}
      </span>
    {/if}
  </div>
</div>

{#if page === 'Family community'}
  <Community {initialContact} onhome={() => navigate('Contacts')} oncontact={openContact} />
{:else if page === 'Party planner'}
  <PartyView onclose={() => navigate('Contacts')} />
{:else if page === 'Network'}
  <GraphView
    filters={{ query, tier, platform, place, fixes: needsFixing, reachable }}
    onclose={() => navigate('Contacts')}
    onselect={(id) => {
      navigate('Contacts')
      selectPerson(id)
    }}
  />
{:else}
<main class="app">
  <header class="page-head">
    <div class="workspace-heading">
      {#if onfamily}<SetupBack onhome={() => onfamily?.()} label="Back to family community" />{/if}
      <h1>Contacts</h1>
    </div>
    {#if health?.workspace.ok}
      <div class="page-actions">
        <button aria-haspopup="dialog" onclick={() => guide = 'sites'}>
          <Icon name="folder" size={16} />My workspaces
        </button>
        {#if !onDevice}
          <button aria-expanded={showLinks} onclick={() => (showLinks = !showLinks)}>
            <Icon name="link" size={16} />{showLinks ? 'Hide possible links' : 'Review possible links…'}
          </button>
        {/if}
        <button aria-haspopup="dialog" onclick={() => (showRefresh = true)}>
          <Icon name="refresh" size={16} />Refresh contacts
        </button>
        <Appearance />
        <button class="help-action" aria-haspopup="dialog" aria-label="Help" title="Help" onclick={() => guide = 'help'}>
          <Icon name="help" size={18} />
        </button>
      </div>
    {/if}
  </header>

  {#if stats}<StatsStrip {stats} {reachable} ontoggle={() => {
    reachable = !reachable
    loadContacts()
  }} />{/if}

  {#if health && !health.workspace.ok}
    <!-- A missing workspace is the most likely first-run problem, so it gets a real
         explanation rather than an empty list. -->
    <div class="notice">
      <h2>No workspace found</h2>
      <p>{health.workspace.error}</p>
      {#if health.workspace.hint}<pre>{health.workspace.hint}</pre>{/if}
    </div>
  {:else}
    <div class="directory">
      <aside class="relationships" aria-label="Relationship filters">
        <h2 class="section-label">Relationships</h2>
        <div class="tier-options" role="tablist" aria-label="Filter by tier">
          {#each TIERS as option (option.value)}
            <button role="tab" aria-label={option.label}
              aria-selected={(queryTier ?? tier) === option.value}
              onclick={() => onTierChange(option.value)}>
              {#if option.value === 'all'}
                <Icon name="people" size={16} />
              {:else}
                <i class:unrated={option.value === 'unknown'} style:--hue={tierHue(option.value)}></i>
              {/if}
              {option.label}
              {#if stats && (!onDevice || option.value === 'all')}
                <span>{(option.value === 'all' ? stats.people : stats.tiers[option.value] ?? 0).toLocaleString()}</span>
              {/if}
            </button>
          {/each}
        </div>
        <button class="fix-filter" aria-pressed={needsFixing}
          onclick={() => { needsFixing = !needsFixing; loadContacts() }}
          title="Contacts with no gender, or named after an imported id">
          <Icon name="flag" size={16} />Needs fixing
        </button>
      </aside>

      <div class="results-column">
        <div class="search-field">
          <Icon name="search" size={19} />
          <input
            class="search"
            type="search"
            placeholder="Search names, handles, phone numbers…"
            bind:value={query}
            oninput={onSearchInput}
            aria-label="Search contacts"
          />
        </div>
        <div class="filters">
          <label class="source-filter">
            <Icon name="layers" size={16} />
            <select
              value={SOURCES.some((o) => o.value === queryPlatform) ? queryPlatform : platform}
              onchange={(e) => onPlatformChange((e.target as HTMLSelectElement).value)}
              aria-label="Filter by source"
            >
              {#each SOURCES as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
            <Icon name="down" size={14} />
          </label>

          <label class="source-filter">
            <Icon name="pin" size={16} />
            <select
              value={place}
              onchange={(e) => onPlaceChange((e.target as HTMLSelectElement).value)}
              aria-label="Filter by location"
            >
              <option value="all">All locations</option>
              {#each places as option (option.value)}
                <option value={option.value}>{option.value}</option>
              {/each}
            </select>
            <Icon name="down" size={14} />
          </label>

          <button
            class="add-contact"
            type="button"
            aria-label="Add contact"
            aria-haspopup="dialog"
            title="Add contact"
            onclick={() => (showAddPerson = true)}
          >
            <Icon name="plus" size={22} />
          </button>
        </div>
        {#if activeFilters > 0}
          <div class="query-hints" aria-live="polite">
            <span>{peopleLabel(total)} · {activeFilters} {activeFilters === 1 ? 'filter' : 'filters'} active{reachable ? ' · Reachable' : ''}</span>
            <button onclick={clearFilters}>Clear</button>
          </div>
        {/if}

        {#if error}
          <div class="error" role="alert">{error}</div>
        {/if}

        {#if showLinks}
          <LinkReview onlinked={refreshAfterEdit} />
        {/if}

        <div class:split={showDetail}>
          <section class="list" aria-label="Contacts">
            {#if loading}
              <p class="muted">Loading…</p>
            {:else if contacts.length === 0}
              <p class="muted">
                {query || tier !== 'all' || platform !== 'all' || place !== 'all' || needsFixing
                  ? 'No one matches that filter.'
                  : 'No contacts yet. Use the + button to add your first contact.'}
              </p>
            {:else}
              <div class="column-names" aria-hidden="true">
                <span>Name</span><span>Relationship</span><span>Sources</span><span>Contact</span>
              </div>
              <ul>
                {#each contacts as person (person.id)}
                  {@const accounts = person.accounts.slice(0, 3)}
                  <li>
                    <button
                      class:selected={person.id === selectedId}
                      data-person-id={person.id}
                      onclick={() => selectPerson(person.id)}
                    >
                      <span class="identity">
                        <Avatar name={person.name} />
                        <span class="name">{person.name}</span>
                      </span>

                      <span class="relationship">
                        <span class="tier" class:unrated={person.tierLabel === '-'} style:--hue={tierHue(person.tier)}>
                          {person.tierLabel === '-' ? 'Unrated' : person.tierLabel}
                        </span>
                      </span>

                      <span class="sources">
                        {#each [...new Set(accounts.map(a => a.platform))] as source (source)}
                          {@const count = accounts.filter(a => a.platform === source).length}
                          {@const key = source.toLowerCase()}
                          <span class="source" title={source} style:--hue={platformHue(source)}>
                            {#if key === 'instagram' || key === 'linkedin'}
                              <Icon name={key} size={14} />
                            {:else if key === 'vcard'}
                              <Icon name="book" size={15} />
                            {/if}
                            {platformLabel(source)}{count > 1 ? ' ×' + count : ''}
                          </span>
                        {:else}
                          <span class="absent">—</span>
                        {/each}
                      </span>

                      <span class="methods">
                        {#if person.phones.length}
                          <span class="fact" title="Phone numbers"><span class="visually-hidden">Phone numbers </span><Icon name="phone" size={15} />{person.phones.length}</span>
                        {/if}
                        {#if person.emails.length}
                          <span class="fact" title="Email addresses"><span class="visually-hidden">Email addresses </span><Icon name="mail" size={16} />{person.emails.length}</span>
                        {/if}
                        {#if !person.phones.length && !person.emails.length}<span class="absent">—</span>{/if}
                      </span>
                      <span class="open-indicator"><Icon name="right" size={16} /></span>
                    </button>
                  </li>
                {/each}
              </ul>

              {#if total > contacts.length}
                <p class="muted more">
                  Showing {contacts.length.toLocaleString()} of {peopleLabel(total)}.
                  Narrow the search to see more.
                </p>
              {/if}
            {/if}
          </section>

          {#if showDetail}
            <aside class="detail" aria-label="Contact detail">
              <button class="close-detail" aria-label="Close contact detail"
                onclick={() => { selectedId = null; selected = null; detailLoading = false }}>
                <Icon name="close" />
              </button>
              {#if detailLoading}
                <p class="muted">Loading…</p>
              {:else if selected}
                  <PersonPanel person={selected} onfamily={addToFamily} onchanged={refreshAfterEdit} onselect={selectPerson} ondeleted={reloadAll} />
              {/if}
            </aside>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</main>
{/if}
