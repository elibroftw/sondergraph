<script lang="ts">
  import { api, ApiError, type Channel, type LocationSummary } from './api'
  import { readableName, TIERS, tierHue, tierLabel } from './format'
  import TagInput from './TagInput.svelte'

  let {
    personId,
    onfamily,
    doNotContact,
    hasSignal,
    signalAccount,
    tiers,
    availableTags,
    tags,
    locations,
    preferred,
    howWeMet,
    phones,
    emails,
    friendsWith,
    listedBy,
    knownThrough,
    metThrough,
    onchange,
    onselect,
  }: {
    personId: string
    onfamily?: () => void
    doNotContact: boolean
    hasSignal: boolean
    signalAccount: boolean
    tiers: string[]
    availableTags: string[]
    tags: string[]
    locations: LocationSummary[]
    preferred: string | null
    howWeMet: string | null
    phones: string[]
    emails: string[]
    friendsWith: string[]
    listedBy: string[]
    knownThrough: { id: string; name: string } | null
    metThrough: { id: string; name: string; tier: string }[]
    onchange: () => void | Promise<void>
    onselect: (id: string) => void
  } = $props()

  // Friend ids resolved to names, for display. Loaded lazily because the list is only
  // meaningful once someone has recorded a friendship.
  let friendNames = $state<Record<string, string>>({})
  let friendQuery = $state('')
  let friendMatches = $state<{ id: string; name: string }[]>([])
  let friendBusy = $state(false)
  let friendError = $state<string | null>(null)

  // Defensive against a response that omits the field: a missing array must render as an
  // empty list, not throw inside the panel and leave it stuck loading.
  const friends = $derived(friendsWith ?? [])

  $effect(() => {
    if (friends.length === 0) {
      friendNames = {}
      return
    }

    api
      .people(friendsWith.join(' '), 'all')
      .then((page) => {
        const map: Record<string, string> = {}
        for (const person of page.people) map[person.id] = person.name
        friendNames = map
      })
      .catch(() => {
        friendNames = {}
      })
  })

  // ── Known through ────────────────────────────────────────────────────────────────
  // Same search-then-pick shape as the mutuals box, because it is the same job: find a
  // person by name and record a link to them. Reusing the shape keeps the panel predictable.
  let throughQuery = $state('')
  let throughMatches = $state<{ id: string; name: string }[]>([])
  let throughError = $state<string | null>(null)

  async function searchThrough() {
    const q = throughQuery.trim()

    if (q.length < 2) {
      throughMatches = []
      return
    }

    try {
      const page = await api.people(q, 'all')
      // The person cannot have introduced themselves, and the current introducer is already
      // shown above, so neither is offered.
      throughMatches = page.people
        .filter((p) => p.id !== personId && p.id !== knownThrough?.id)
        .slice(0, 6)
        .map((p) => ({ id: p.id, name: p.name }))
    } catch {
      throughMatches = []
    }
  }

  async function setThrough(id: string) {
    busy = true
    throughError = null

    try {
      await api.setKnownThrough(personId, id)
      throughQuery = ''
      throughMatches = []
      onchange()
    } catch (e) {
      throughError = describe(e)
    } finally {
      busy = false
    }
  }

  async function clearKnownThrough() {
    busy = true
    throughError = null

    try {
      await api.setKnownThrough(personId, null)
      onchange()
    } catch (e) {
      throughError = describe(e)
    } finally {
      busy = false
    }
  }

  async function searchFriends() {
    const q = friendQuery.trim()

    if (q.length < 2) {
      friendMatches = []
      return
    }

    try {
      const page = await api.people(q, 'all')
      // Exclude the person themselves and anyone already listed.
      friendMatches = page.people
        .filter((p) => p.id !== personId && !friends.includes(p.id))
        .slice(0, 6)
        .map((p) => ({ id: p.id, name: p.name }))
    } catch {
      friendMatches = []
    }
  }

  async function linkFriend(id: string) {
    friendBusy = true
    friendError = null

    try {
      await api.addFriend(personId, id)
      friendQuery = ''
      friendMatches = []
      onchange()
    } catch (e) {
      friendError = e instanceof ApiError ? e.message : String(e)
    } finally {
      friendBusy = false
    }
  }

  async function unlinkFriend(id: string) {
    friendBusy = true
    friendError = null

    try {
      await api.removeFriend(personId, id)
      onchange()
    } catch (e) {
      friendError = e instanceof ApiError ? e.message : String(e)
    } finally {
      friendBusy = false
    }
  }

  // Channels come from the server, derived from what people actually use. Nothing is cached
  // here beyond the current render, so a channel disappears as soon as its last user changes.
  // Stored as { value, label } so the select can show "WhatsApp" while writing "whatsapp".
  let channels = $state<{ value: string; label: string }[]>([])

  let placeInput = $state('')
  let kindInput = $state('other')
  let busy = $state(false)
  let error = $state<string | null>(null)

  $effect(() => {
    api
      .channels()
      .then((result) => {
        // The server returns every selectable channel. Showing only in-use ones left a
        // fresh workspace with a near-empty dropdown and no way to choose anything that had
        // not already been picked - which, with the create-new flow gone, meant some
        // channels were simply unreachable.
        channels = result.channels.map((c) => ({ value: c.value, label: c.label }))
      })
      .catch(() => {
        channels = []
      })
  })

  // Draft mirrors the saved value; blur and Enter commit it. Unchanged text is not
  // written, so clicking through contacts does not churn the files.
  let metDraft = $state('')

  let lastPerson = $state<string | null>(null)
  $effect(() => {
    if (personId === lastPerson) {
      return
    }

    lastPerson = personId
    metDraft = howWeMet ?? ''
  })

  const saveMet = () =>
    run(async () => {
      const value = metDraft.trim()

      if (value === (howWeMet ?? '')) {
        return
      }

      await api.setHowWeMet(personId, value || null)
    })

  // The dropdown is the only way to set a channel now, so there is no free-text path and
  // no typo warning. Channels still come from the server, derived from what is in use.
  const setPreferred = (value: string) => run(async () => {
    await api.setPreferred(personId, value || null)
  })

  const choices = TIERS.filter(t => t.value !== 'all' && t.value !== 'unknown')

  function describe(e: unknown): string {
    if (e instanceof ApiError) return e.hint ? `${e.message} — ${e.hint}` : e.message
    return e instanceof Error ? e.message : String(e)
  }

  async function run(action: () => Promise<void>) {
    if (busy) return false
    busy = true
    error = null
    try {
      await action()
      await onchange()
      return true
    } catch (e) {
      error = describe(e)
      return false
    } finally {
      busy = false
    }
  }

  function toggleTier(value: string) {
    const next = tiers.includes(value) ? tiers.filter(t => t !== value) : [...tiers, value]
    return run(() => api.setTiers(personId, next))
  }

  const addTag = (value: string, existing: boolean) =>
    run(async () => { await api.changeTags(personId, [value], [], existing) })

  const removeTag = (tag: string) => run(async () => { await api.changeTags(personId, [], [tag]) })

  const addLocation = () =>
    run(async () => {
      const place = placeInput.trim()
      if (!place) return
      await api.setLocation(personId, place, kindInput)
      placeInput = ''
      kindInput = 'other'
    })

  const removeLocation = (place: string) => run(async () => { await api.setLocation(personId, place, 'other', true) })
</script>

{#if error}
  <p class="note-error" role="alert">{error}</p>
{/if}

<div class="contact-preference" class:marked={doNotContact}>
  {#if onfamily}<button onclick={onfamily}>Add to family</button>{/if}
  <button class="signal" aria-pressed={hasSignal || signalAccount} disabled={busy || signalAccount}
    title={signalAccount ? 'Signal account saved under Social' : 'Mark Signal availability without a username or phone number'}
    onclick={() => run(() => api.setSignal(personId, !hasSignal))}>
    <span aria-hidden="true">{hasSignal || signalAccount ? '✓' : '+'}</span> Has Signal
  </button>
  <button class="warning" aria-pressed={doNotContact} disabled={busy} title="Show a warning and exclude from party suggestions"
    onclick={() => run(() => api.setDoNotContact(personId, !doNotContact))}>
    <span aria-hidden="true">{doNotContact ? '✓' : '⊘'}</span> Do not contact
  </button>
  {#if doNotContact}
    <span role="status">Excluded from party suggestions. Select again to clear.</span>
  {/if}
</div>

<section>
  <h3>Relationships</h3>
  <div class="tier-picker" role="group" aria-label="Relationships">
    {#each choices as { value } (value)}
      {@const selected = tiers.includes(value)}
      <button type="button" aria-pressed={selected} disabled={busy} style:--hue={tierHue(value)}
        onclick={() => toggleTier(value)}>
        <span aria-hidden="true">{selected ? '✓' : '+'}</span>{tierLabel(value)}
      </button>
    {/each}
  </div>
  <p class="tier-help">{tiers.length ? tierLabel(tiers[0]) + ' is primary.' : 'Unrated.'} Select all that apply.</p>
</section>

<section>
  <h3>Tags</h3>

  {#if tags.length > 0}
    <ul class="tag-list" aria-label="Tags">
      {#each tags as tag (tag)}
        <li>
          <span class="tag">{tag}</span>
          <button
            class="tag-remove"
            title="Remove {tag}"
            aria-label="Remove tag {tag}"
            disabled={busy}
            onclick={() => removeTag(tag)}
          >×</button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">No tags yet.</p>
  {/if}

  {#key personId}
    <TagInput {tags} {availableTags} {busy} onadd={addTag} />
  {/key}
</section>

<section>
  <h3>Notes</h3>

  <!-- The free-text note about this person: how you met, where they work, what to remember.
       It replaced a separate markdown note editor, which duplicated this field with more
       machinery. Existing note files were migrated into it, since their contents were the
       same kind of thing - "Met in 2021", "Elementary school". -->
  <textarea
    class="met-input"
    bind:value={metDraft}
    rows="2"
    placeholder="e.g. Met at Maya's wedding in 2019; we worked together at Acme"
    aria-label="Notes"
    disabled={busy}
    onblur={saveMet}
    onkeydown={(e) => {
      // Enter saves, Shift+Enter adds a line: a description may span two lines but saving
      // should not require reaching for the mouse.
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        saveMet()
      }
    }}
  ></textarea>
</section>

<!-- Contact details sit next to the notes rather than at the top of the panel. They were
     pushed below seven unrelated sections and became hard to find, but hoisting them above
     the notes overcorrected: the note is what you wrote about the person, and it belongs
     first. Everything that identifies or reaches someone is grouped here. -->
{#if phones.length > 0}
  <section>
    <h3>Phone</h3>
    <ul class="plain">
      {#each phones as phone (phone)}
        <li>
          <a href="tel:{phone.replace(/[^+\d]/g, '')}">{phone}</a>
          <button class="account-remove" disabled={busy} title="Remove number" aria-label={'Remove phone ' + phone}
            onclick={() => {
              if (confirm('Remove ' + phone + ' from this contact?')) run(() => api.removePhone(personId, phone))
            }}>×</button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if emails.length > 0}
  <section>
    <h3>Email</h3>
    <ul class="plain">
      {#each emails as email (email)}
        <li><a href="mailto:{email}">{email}</a></li>
      {/each}
    </ul>
  </section>
{/if}

<section>
  <h3>Known through</h3>

  <!-- The introducer relationship, from both ends. Only the outgoing link is stored - on the
       person who was introduced - so the reverse is computed and shown here. That is what lets
       you see, on one page, who brought this person in AND who you met because of them,
       instead of having to open the other contact to find out. -->
  {#if knownThrough}
    <p class="known-through-line">
      Introduced by
      <button class="friends-name" onclick={() => onselect(knownThrough.id)}>
        {readableName(knownThrough.name)}
      </button>
      <button
        disabled={busy}
        class="account-remove"
        title="Clear the introducer"
        aria-label="Clear the introducer"
        onclick={() => clearKnownThrough()}
      >×</button>
    </p>
  {:else}
    <p class="muted hint-line">No introducer recorded.</p>
  {/if}

  <div class="inline-add">
    <input
      bind:value={throughQuery}
      placeholder={knownThrough ? 'Change the introducer…' : 'Who introduced them?'}
      aria-label="Search for the person who introduced them"
      oninput={searchThrough}
    />
  </div>

  {#if throughMatches.length > 0}
    <ul class="friends-matches">
      {#each throughMatches as match (match.id)}
        <li>
          <button disabled={busy} onclick={() => setThrough(match.id)}>{match.name}</button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if metThrough.length > 0}
    <h4 class="social-subhead">Met through them</h4>
    <ul class="friends-list">
      {#each metThrough as person (person.id)}
        <li>
          <button class="friends-name" onclick={() => onselect(person.id)}>
            {readableName(person.name)}
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if throughError}
    <p class="note-error" role="alert">{throughError}</p>
  {/if}
</section>

<section>
  <h3>Mutuals</h3>

  <!-- A mutual link is one-directional: this list is who *this person* says they know. Those
       who say it back are marked, because "I know Ada" and "Ada and I know each other" are
       different claims and the graph draws them differently. -->
  <ul class="friends-list">
    {#each friends as id (id)}
      {@const mutual = (listedBy ?? []).some((other) => other === id)}
      <li>
        <button class="friends-name" onclick={() => onselect(id)} title="Open {friendNames[id] ?? id}">
          {readableName(friendNames[id] ?? id)}
        </button>

        {#if mutual}
          <span class="mutual-mark" title="They list you back">⇄</span>
        {:else}
          <span class="mutual-mark one-way" title="They do not list you back">→</span>
        {/if}

        <button disabled={friendBusy} onclick={() => unlinkFriend(id)} aria-label="Unlink {id}">×</button>
      </li>
    {/each}
  </ul>

  {#if friends.length === 0}
    <p class="muted hint-line">No mutuals recorded.</p>
  {/if}

  <div class="inline-add">
    <input
      bind:value={friendQuery}
      placeholder="Link a contact…"
      aria-label="Search contacts to link as mutuals"
      oninput={searchFriends}
    />
  </div>

  {#if friendMatches.length > 0}
    <ul class="friends-matches">
      {#each friendMatches as match (match.id)}
        <li>
          <button disabled={friendBusy} onclick={() => linkFriend(match.id)}>{match.name}</button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if friendError}
    <p class="note-error" role="alert">{friendError}</p>
  {/if}
</section>

<section>
  <h3>Preferred method of comm.</h3>

  <div class="inline-add">
    <select
      value={preferred ?? ''}
      aria-label="Preferred method of comm."
      onchange={(e) => setPreferred((e.target as HTMLSelectElement).value)}
      disabled={busy}
    >
      <option value="">Not set</option>
      {#each channels as channel (channel.value)}
        <option value={channel.value}>{channel.label}</option>
      {/each}

      <!-- Keep the current value selectable even if it is no longer in use elsewhere:
           otherwise the dropdown would silently show "Not set" for a person who has one. -->
      {#if preferred && !channels.some((c) => c.value === preferred)}
        <option value={preferred}>{preferred}</option>
      {/if}
    </select>
  </div>

</section>

<section>
  <h3>Locations</h3>

  {#if locations.length > 0}
    <ul class="plain">
      {#each locations as location (location.place + location.kind)}
        <li class="location-row">
          <span>{location.place}</span>
          {#if location.kind !== 'other'}
            <span class="reason">({location.kind})</span>
          {/if}
          <button
            class="tag-remove"
            title="Remove {location.place}"
            aria-label="Remove location {location.place}"
            disabled={busy}
            onclick={() => removeLocation(location.place)}>×</button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">No locations yet.</p>
  {/if}

  <div class="inline-add">
    <input
      bind:value={placeInput}
      placeholder="Add a place…"
      aria-label="Add a location"
      onkeydown={(e) => { if (e.key === 'Enter') addLocation() }}
    />
    <select bind:value={kindInput} aria-label="Location kind">
      <option value="other">other</option>
      <option value="home">home</option>
      <option value="work">work</option>
    </select>
    <button disabled={busy || !placeInput.trim()} onclick={addLocation}>Add</button>
  </div>
</section>

<style>
  .contact-preference { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 14px; font-size: 12px; }
  .contact-preference button { padding: 7px 10px; font-size: 13px; }
  .signal[aria-pressed="true"] { color: var(--accent); border-color: currentColor; background: var(--accent-soft); }
  .marked .warning { color: var(--danger); border-color: currentColor; background: var(--danger-soft); }
  .marked [role="status"] { flex-basis: 100%; color: var(--danger); }
  .tier-picker { display: flex; flex-wrap: wrap; gap: 6px; }
  .tier-picker button { padding: 6px 9px; font-size: 13px; gap: 5px; }
  .tier-picker span { width: 12px; font-weight: 800; }
  .tier-picker [aria-pressed="true"] {
    background: light-dark(hsl(var(--hue) 72% 95%), hsl(var(--hue) 67% 65% / .15));
    color: light-dark(hsl(var(--hue) 65% 31%), hsl(var(--hue) 88% 79%));
    border-color: color-mix(in srgb, currentColor 45%, transparent);
  }
  .tier-help { color: var(--muted); font-size: 12px; margin: 8px 0 0; }
</style>
