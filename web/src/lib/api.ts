import { siteFetch as fetch } from './server'
import type { CousinKind } from './cousins'
import { formatPerson } from './names'
// Typed client for the sondergraph API.
//
// All requests are relative, so the same code works when the UI is served by the API (the
// normal case) and when it is proxied during development. No base URL, no CORS.

/** How a person is summarised in the list view. */
export interface AccountSummary {
  platform: string
  handle: string
  displayName: string | null
  profileUrl: string | null
}

export interface LocationSummary {
  place: string
  kind: string
  note: string | null
}

export interface PersonSummary {
  id: string
  name: string
  tier: string
  tiers?: string[]
  tierLabel: string
  preferred: string | null
  preferredLabel: string
  howWeMet: string | null
  howWeMetLabel: string
  gender: string | null
  genderInferred?: boolean
  friendsWith: string[]
  /** People who list this person as a mutual. Used to show which links are returned. */
  listedBy: string[]

  /** Who introduced this person, by id and display name. */
  knownThrough: { id: string; name: string } | null

  /** People introduced through this contact. The other half of the same relationship. */
  metThrough: { id: string; name: string; tier: string }[]
  needsFixing: boolean
  placeholderName: boolean
  notAContact: boolean
  doNotContact?: boolean
  hasSignal?: boolean
  /** Whether this record is the user. At most one person has this set. */
  isMe: boolean
  kind: string
  kindLabel: string
  phones: string[]
  emails: string[]
  locations: LocationSummary[]
  accounts: AccountSummary[]
  sources: string[]
  tags: string[]
  noteCount: number
}

export interface PersonDetail extends PersonSummary {
  aliases: string[]
  notes: { fileName: string; body: string }[]
}

export interface Stats {
  people: number
  withPhone: number
  withEmail: number
  withLocation: number
  withNotes: number
  multiSource: number
  platforms: Record<string, number>
  sources: Record<string, number>
  tiers: Record<string, number>
  tags?: string[]
}

export interface WorkspaceState {
  ok: boolean
  root: string | null
  data: string | null
  error: string | null
  hint: string | null
}

export interface Health {
  status: string
  hosted: boolean
  version: string
  protocol: number
  workspace: WorkspaceState
}

export interface NoteResponse {
  personId: string
  body: string
}

export interface LinkCandidate {
  left: { id: string; name: string; sources: string[] }
  right: { id: string; name: string; sources: string[] }
  score: number
  evidence: { kind: string; detail: string; confidence: number }[]
  combined: string
}

export interface Channel {
  value: string
  label: string
  count: number
}

export interface ChannelsResponse {
  /** Every selectable channel, labelled. Complete, not just what is in use. */
  channels: { value: string; label: string }[]
  suggested: boolean
  inUse: Channel[]
}

export interface DuplicateGroup {
  name: string
  people: PersonSummary[]
}

export interface PersonPage {
  total: number
  returned: number
  people: PersonSummary[]
}

/** An error carrying the server's structured code, not just a message. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly hint: string | null,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/**
 * Sends a PATCH and returns the parsed body.
 *
 * Shared so the error shape is decoded once: every mutation needs the same treatment, and
 * duplicating it invites one endpoint silently reporting a bare status instead of the
 * server's structured message.
 */
async function patch<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    let detail: { error?: string; hint?: string; code?: string } = {}
    try {
      detail = await response.json()
    } catch {
      // Non-JSON error; the status text is all we have.
    }
    throw new ApiError(
      detail.error ?? response.statusText ?? 'Request failed',
      detail.code ?? 'Unknown',
      detail.hint ?? null,
      response.status,
    )
  }

  return (await response.json()) as T
}

/** POSTs JSON and returns the parsed body. */
async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    throw await toError(response)
  }

  return (await response.json()) as T
}

/** DELETEs and parses a JSON body, for endpoints that return the updated state. */
async function del2<T>(path: string): Promise<T> {
  const response = await fetch(path, { method: 'DELETE' })

  if (!response.ok) {
    throw await toError(response)
  }

  return (await response.json()) as T
}

/** DELETEs and returns nothing. */
async function del(path: string): Promise<void> {
  const response = await fetch(path, { method: 'DELETE' })

  if (!response.ok) {
    throw await toError(response)
  }
}

/**
 * Decodes the server's structured error shape.
 *
 * One helper so every mutation reports the same way; duplicating it invited one endpoint to
 * surface a bare status instead of the server's message and hint.
 */
async function toError(response: Response): Promise<ApiError> {
  let detail: { error?: string; hint?: string; code?: string } = {}

  try {
    detail = await response.json()
  } catch {
    // Non-JSON; the status text is all we have.
  }

  return new ApiError(
    detail.error ?? response.statusText ?? 'Request failed',
    detail.code ?? 'Unknown',
    detail.hint ?? null,
    response.status,
  )
}

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal })

  if (!response.ok) {
    // The API returns { error, hint, code } for failures. Falling back to the status text
    // keeps the UI from showing "undefined" when something upstream returns plain HTML.
    let body: { error?: string; hint?: string; code?: string } = {}

    try {
      body = await response.json()
    } catch {
      // Not JSON; the status text is all we have.
    }

    throw new ApiError(
      body.error ?? response.statusText ?? 'Request failed',
      body.code ?? 'Unknown',
      body.hint ?? null,
      response.status,
    )
  }

  return (await response.json()) as T
}

export interface ContactExport {
  id: string
  name: string
  modified: string
}

export interface RefreshReport {
  recordsSeen: number
  peopleCreated: number
  peopleUpdated: number
  skipped: number
  warnings: number
}

export interface Filters {
  query: string
  tier: string
  platform: string
  place: string
  fixes: boolean
  reachable?: boolean
}

export interface Coordinates {
  latitude: number
  longitude: number
}

export interface NetworkPerson {
  id: string
  name: string
  isPerson: boolean
  isMe: boolean
  tier: string
  tiers?: string[]
  parents: string[]
  maternalCousins?: string[]
  paternalCousins?: string[]
  locations: { place: string; kind: string; coordinates: Coordinates | null }[]
}

function searchParams({ query, tier, platform, place, fixes, reachable }: Filters) {
  const params = new URLSearchParams()

  if (query.trim()) {
    params.set('q', query.trim())
  }

  if (tier && tier !== 'all') {
    params.set('tier', tier)
  }

  if (platform && platform !== 'all') {
    params.set('platform', platform)
  }

  if (place && place !== 'all') {
    params.set('place', place)
  }

  if (fixes) {
    params.set('fixes', 'true')
  }
  if (reachable) params.set('reachable', 'true')

  return params
}

export const api = {
  networkPeople: (filters: Filters) => {
    const params = searchParams(filters)
    params.set('network', 'true')
    return request<NetworkPerson[]>('/api/people?' + params).then(rows => rows.map(formatPerson))
  },
  setParent: (parentId: string, childId: string, remove = false) =>
    patch<{ saved: boolean }>('/api/graph/parent', { parentId, childId, remove }),
  setCousin: (cousinId:string, personId:string, kind:CousinKind, remove=false) =>
    patch<{ saved: boolean }>('/api/graph/cousin', { cousinId, personId, kind, remove }),
  setCoordinates: (place: string, latitude: number, longitude: number) =>
    patch<Coordinates>('/api/graph/place', { place, latitude, longitude }),
  exports: () => request<ContactExport[]>('/api/contacts/exports'),
  refresh: async (source: File | string): Promise<RefreshReport> => {
    const params = new URLSearchParams()
    if (typeof source === 'string') params.set('source', source)
    else params.set('format', source.name.toLowerCase().split('.').pop() ?? '')
    const response = await fetch('/api/contacts/refresh?' + params, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: typeof source === 'string' ? null : source,
    })
    if (!response.ok) throw await toError(response)
    return response.json()
  },
  health: (signal?: AbortSignal) => request<Health>('/api/health', signal),

  stats: (signal?: AbortSignal) => request<Stats>('/api/stats', signal),

  people: (
    query: string,
    tier: string,
    platform = 'all',
    place = 'all',
    fixes = false,
    signal?: AbortSignal,
    reachable = false,
  ) => {
    const params = searchParams({ query, tier, platform, place, fixes, reachable })
    const suffix = params.toString()
    return request<PersonPage>(`/api/people${suffix ? `?${suffix}` : ''}`, signal)
      .then(page => ({ ...page, people: page.people.map(formatPerson) }))
  },

  person: (id: string, signal?: AbortSignal) =>
    request<PersonDetail>(`/api/people/${encodeURIComponent(id)}`, signal).then(person => ({
      ...formatPerson(person), knownThrough:person.knownThrough && formatPerson(person.knownThrough),
      metThrough:person.metThrough.map(formatPerson),
    })),

  duplicates: (signal?: AbortSignal) =>
    request<{ groups: number; duplicates: DuplicateGroup[] }>('/api/duplicates', signal),

  getNote: (id: string, signal?: AbortSignal) =>
    request<NoteResponse>(`/api/people/${encodeURIComponent(id)}/note`, signal),

  /** Saves the note. An empty body deletes it, matching the CLI and the server. */
  saveNote: async (id: string, body: string): Promise<void> => {
    const response = await fetch(`/api/people/${encodeURIComponent(id)}/note`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    })

    if (!response.ok) {
      let detail: { error?: string; hint?: string; code?: string } = {}
      try {
        detail = await response.json()
      } catch {
        // Non-JSON error; fall through to the status text.
      }
      throw new ApiError(
        detail.error ?? response.statusText,
        detail.code ?? 'Unknown',
        detail.hint ?? null,
        response.status,
      )
    }
  },

  setTiers: async (id: string, tiers: string[]): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/tier`, { tiers })
  },

  changeTags: async (id: string, add: string[], remove: string[], preserveSpelling = false): Promise<string[]> => {
    const result = await patch<{ tags: string[] }>(
      `/api/people/${encodeURIComponent(id)}/tags`,
      { add, remove, preserveSpelling },
    )
    return result.tags
  },

  setLocation: async (
    id: string,
    place: string,
    kind: string,
    remove = false,
  ): Promise<LocationSummary[]> => {
    const result = await patch<{ locations: LocationSummary[] }>(
      `/api/people/${encodeURIComponent(id)}/locations`,
      { place, kind, remove },
    )
    return result.locations
  },

  /**
   * Channels available for the dropdown.
   *
   * Derived server-side from the people who use them, so the list cannot hold a leftover.
   * When nobody has set one, the server returns sensible suggestions flagged as such.
   */
  channels: (signal?: AbortSignal) => request<ChannelsResponse>('/api/channels', signal),

  /** Cross-platform pairs worth linking, strongest evidence first. */
  links: (minScore = 0.5, signal?: AbortSignal) =>
    request<{ total: number; candidates: LinkCandidate[] }>(
      `/api/links?minScore=${minScore}`,
      signal,
    ),

  /** Merge suggestions for one contact. Cheap, but still debounced by the caller. */
  suggestions: (id: string, signal?: AbortSignal) =>
    request<{
      personId: string
      total: number
      candidates: {
        id: string
        name: string
        sources: string[]
        score: number
        evidence: string[]
        combined: string
      }[]
    }>(`/api/people/${encodeURIComponent(id)}/links`, signal),

  /** Points the server at a different workspace, validated before it is adopted. */
  switchWorkspace: async (path: string): Promise<{ root: string; data: string }> => {
    const response = await fetch('/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    })

    if (!response.ok) {
      throw await toError(response)
    }

    return (await response.json()) as { root: string; data: string }
  },

  /** Lists a directory's children, so the workspace picker can be navigated. */
  browse: (path?: string, signal?: AbortSignal) =>
    request<{
      path: string
      parent: string | null
      isWorkspace: boolean
      directories: { name: string; path: string; isWorkspace: boolean }[]
    }>(`/api/workspace/browse${path ? `?path=${encodeURIComponent(path)}` : ''}`, signal),

  /** The friend network: you at the centre, contacts and their friendships. */
  graph: (includeUnlinked = false, reachable = false, signal?: AbortSignal) =>
    request<{
      contacts: number
      friendships: number
      oneWay: number
      nodes: {
        id: string
        name: string
        isMe: boolean
        tier: string
        x: number
        y: number
        degree: number
      }[]
      edges: { from: string; to: string; cluster: number; reciprocal: boolean }[]
    }>('/api/graph?includeUnlinked=' + includeUnlinked + (reachable?'&reachable=true':''), signal)
      .then(graph => ({...graph, nodes:graph.nodes.map(formatPerson)})),

  /**
   * The tag landscape: every meaningful tag with its members, largest first.
   *
   * A separate call from `graph` because the two answer different questions - who knows whom,
   * versus how the contacts are filed - and the tag view needs everyone tagged, including the
   * people with no recorded friendships.
   */
  tagGraph: (reachable = false, signal?: AbortSignal) =>
    request<{
      tagCount: number
      taggedPeople: number
      groups: {
        tag: string
        count: number
        members: { id: string; name: string; tier: string }[]
      }[]
    }>('/api/graph/tags' + (reachable?'?reachable=true':''), signal)
      .then(graph => ({...graph,groups:graph.groups.map(g=>({...g,members:g.members.map(formatPerson)}))})),

  /** Records a friendship, on both records. */
  addFriend: async (id: string, friendId: string): Promise<string[]> => {
    const result = await post<{ friendsWith: string[] }>(
      `/api/people/${encodeURIComponent(id)}/friends`,
      { friendId },
    )
    return result.friendsWith
  },

  /** Removes a friendship, from both records. */
  removeFriend: async (id: string, friendId: string): Promise<string[]> => {
    const response = await fetch(
      `/api/people/${encodeURIComponent(id)}/friends?friendId=${encodeURIComponent(friendId)}`,
      { method: 'DELETE' },
    )

    if (!response.ok) {
      throw await toError(response)
    }

    return ((await response.json()) as { friendsWith: string[] }).friendsWith
  },

  setSignal: async (id: string, hasSignal: boolean): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/signal`, { hasSignal })
  },

  setDoNotContact: async (id: string, doNotContact: boolean): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/do-not-contact`, { doNotContact })
  },

  /**
   * Marks a record as not a contact, or restores it.
   *
   * The record is kept either way - a re-import would recreate anything deleted, and the
   * information is not wrong, the person just is not someone to keep.
   */
  setNotAContact: async (id: string, notAContact: boolean): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/not-a-contact`, { notAContact })
  },

  /**
   * Deletes a contact for good.
   *
   * Cleans up references in other contacts and is remembered, so a re-import will not recreate
   * the person. Distinct from `setNotAContact`, which keeps and hides the record.
   */
  deletePerson: async (id: string): Promise<void> => {
    await del2(`/api/people/${encodeURIComponent(id)}`)
  },

  /** Records who introduced a contact, or clears it. */
  setKnownThrough: async (id: string, personId: string | null): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/known-through`, { personId })
  },

  /**
   * Marks a contact as the user, or clears it.
   *
   * Setting it on a second record clears the first, so the graph keeps one centre.
   */
  setIsMe: async (id: string, isMe: boolean): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/me`, { isMe })
  },

  /** Sets what kind of entry a record is: person, business, place, organisation. */
  setKind: async (id: string, kind: string): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/kind`, { kind })
  },

  removePhone: async (id: string, phone: string): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/phones`, { remove: phone })
  },

  /** Records a person's gender, preserved exactly as typed. */
  setGender: async (id: string, gender: string | null): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/gender`, { gender })
  },

  /** Guest lists: named sets of people, with counts. */
  guestLists: (signal?: AbortSignal) =>
    request<{
      total: number
      lists: { slug: string; name: string; count: number; missing: number }[]
    }>('/api/guest-lists', signal),

  /** One guest list, grouped by recorded gender. */
  guestList: (slug: string, signal?: AbortSignal) =>
    request<{
      slug: string
      name: string
      notes: string | null
      date: string | null
      venue: string | null
      count: number
      missing: string[]
      groups: {
        label: string
        unrecorded: boolean
        count: number
        people: { id: string; name: string; doNotContact?: boolean }[]
      }[]
    }>(`/api/guest-lists/${encodeURIComponent(slug)}`, signal)
      .then(list => ({...list,groups:list.groups.map(g=>({...g,people:g.people.map(formatPerson)}))})),

  /** Creates or replaces a party: name, date, venue and the guest list. */
  saveGuestList: async (payload: {
    slug: string
    name: string
    notes?: string
    date?: string | null
    venue?: string | null
    members: string[]
  }): Promise<void> => {
    await patch(`/api/guest-lists/${encodeURIComponent(payload.slug)}`, {
      name: payload.name,
      notes: payload.notes,
      date: payload.date,
      venue: payload.venue,
      members: payload.members,
    })
  },

  /** Ranked suggestions for a party, excluding whoever is already invited. */
  partySuggestions: (slug: string, capacity?: number, signal?: AbortSignal) =>
    request<{
      slug: string
      count: number
      target: number
      notes: string[]
      suggestions: {
        id: string
        name: string
        tier: string
        tiers?: string[]
        tierLabel: string
        gender: string | null
        distanceKm: number | null
        weight: number
        sources: string[]
      }[]
    }>(
      `/api/guest-lists/${encodeURIComponent(slug)}/suggestions${capacity ? `?capacity=${capacity}` : ''}`,
      signal,
    ).then(result => ({...result,suggestions:result.suggestions.map(formatPerson)})),

  /** Places recorded on any person, most-used first. Derived, never stored. */
  places: (signal?: AbortSignal) =>
    request<{ total: number; places: { value: string; count: number }[] }>('/api/places', signal),

  /** How-you-know-them values in use, derived from the people who have one. */
  connections: (signal?: AbortSignal) =>
    request<ChannelsResponse>('/api/connections', signal),

  /**
   * Creates a contact by hand.
   *
   * The only way to add somebody with no export behind them. Returns the person so the caller
   * can open them immediately.
   */
  createPerson: async (input: {
    name: string
    hasSignal?: boolean
    phones?: string[]
    emails?: string[]
    accounts?: { platform: string; handle: string; profileUrl?: string }[]
  }): Promise<PersonSummary> => {
    const result = await post<{ person: PersonSummary }>('/api/people', input)
    return result.person
  },

  /** Adds an account for a platform with no export, e.g. a Signal number. */
  addAccount: async (
    id: string,
    platform: string,
    handle: string,
    profileUrl?: string,
  ): Promise<AccountSummary[]> => {
    const result = await post<{ accounts: AccountSummary[] }>(
      `/api/people/${encodeURIComponent(id)}/accounts`,
      { platform, handle, profileUrl },
    )
    return result.accounts
  },

  /** Removes an account by platform and handle. */
  removeAccount: async (id: string, platform: string, handle: string): Promise<AccountSummary[]> => {
    const qs = `platform=${encodeURIComponent(platform)}&handle=${encodeURIComponent(handle)}`
    const result = await del2<{ accounts: AccountSummary[] }>(
      `/api/people/${encodeURIComponent(id)}/accounts?${qs}`,
    )
    return result.accounts
  },

  /** Renames a person. The id is unchanged, so notes and merges stay attached. */
  rename: async (id: string, name: string): Promise<void> => {
    await patch(`/api/people/${encodeURIComponent(id)}/name`, { name })
  },

  /** Records how you know someone; the server returns a didYouMean hint on a near-match. */
  setHowWeMet: async (
    id: string,
    howWeMet: string | null,
  ): Promise<{ didYouMean: string | null }> =>
    patch(`/api/people/${encodeURIComponent(id)}/met`, { howWeMet }),

  /** Sets the preferred channel; the server returns a didYouMean hint on a near-match. */
  setPreferred: async (
    id: string,
    channel: string | null,
  ): Promise<{ didYouMean: string | null }> =>
    patch(`/api/people/${encodeURIComponent(id)}/preferred`, { channel }),

  /** Merges `absorbed` into `surviving`; the survivor keeps its id. */
  merge: async (surviving: string, absorbed: string): Promise<string> => {
    const result = await post<{ mergeId: string }>('/api/merges', { surviving, absorbed })
    return result.mergeId
  },

  unmerge: async (mergeId: string): Promise<void> => {
    await del(`/api/merges/${encodeURIComponent(mergeId)}`)
  },

  merges: (signal?: AbortSignal) =>
    request<{
      merges: {
        id: string
        at: string
        survivorId: string
        absorbedId: string
        reason: string | null
        undone: boolean
      }[]
    }>('/api/merges', signal),

  /** Appends a timestamped entry without replacing anything already written. */
  appendNote: async (id: string, body: string): Promise<void> => {
    const response = await fetch(`/api/people/${encodeURIComponent(id)}/note/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    })

    if (!response.ok) {
      throw new ApiError(response.statusText || 'Could not add the entry', 'Unknown', null, response.status)
    }
  },
}
