<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { select, zoom, zoomIdentity, type ZoomBehavior } from 'd3'
  import Avatar from '../Avatar.svelte'
  import Icon from '../Icon.svelte'
  import RelationshipPath from '../RelationshipPath.svelte'
  import { isCousin } from '../cousins'
  import { connectionLabel, familyRelationships, relativeKind } from './kinship'
  import { ancestorsOf, contactCard, layout, type Session, type Person } from './model'
  import { connection, inferredSiblings } from './familyLinks'

  import Milestones from './Milestones.svelte'
  import type { Milestone } from './milestones'

  let { session, focus = $bindable(), edit, addContact, oncontact, onnotes, onmilestone }: {
    onmilestone:(first:string,second?:string,item?:Milestone)=>void
    onnotes: (person:Person) => void
    oncontact: (id:string) => void
    session: Session
    focus: string
    edit: (person: Person) => void
    addContact: (person: Person) => void
  } = $props()

  let query = $state('')
  type View = 'everyone' | 'ancestors' | 'path'
  let view = $state<View>('everyone')
  let stage: HTMLDivElement
  let profilePanel = $state<HTMLElement>()
  let behavior: ZoomBehavior<HTMLDivElement, unknown>
  let transform = $state('translate(0px, 0px)')
  const people = $derived(new Map(session.people.map(p => [p.id, p])))
  const current = $derived(people.get(focus))
  const ancestors = $derived(ancestorsOf(session.myId, session.links))
  const relationships = $derived(familyRelationships(session))
  const subtitle = (id:string) => relationships.labels.get(id) ?? 'Relationship unknown'
  const route = $derived(relationships.pathTo(focus))
  const family = $derived(view === 'ancestors' ? ancestorsOf(focus, session.links) : view === 'path' ? route?.ids : null)
  const graph = $derived(layout(session.people.filter(p => !family || family.has(p.id)),
    view === 'path' && route ? [...route.edges] : session.links))
  // Paint the highlighted curves last so crossings stay legible.
  const edges = $derived(route ? [...graph.edges].sort((a,b) =>
    Number(route.edges.has(a.link)) - Number(route.edges.has(b.link))) : graph.edges)
  const matches = $derived(session.people.filter(p =>
    [p.profile.name, p.profile.occupation, p.profile.subregion, p.profile.place].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
  const connections = $derived.by(() => {
    const known = new Set(session.links.filter(l => l.to === focus && isCousin(l.kind)).map(l => l.from))
    const direct = session.links.filter(l => l.to === focus ||
      (l.from === focus && (!isCousin(l.kind) || !known.has(l.to))))
    return [...direct,...inferredSiblings(session.links,focus).map(id => connection(id,focus,'sibling'))]
  })

  function center(overview = false, animated = true) {
    if (!stage || !behavior) return
    const w = stage.clientWidth, h = stage.clientHeight
    const person = graph.nodes.get(focus)
    const toolbar = 48
    let scale = overview ? Math.min(1.1, w / graph.width, (h - toolbar) / graph.height) : 1
    let x = overview ? graph.width / 2 : person?.x ?? 0
    let y = overview ? graph.height / 2 : person?.y ?? 0
    if (!overview && person && route) {
      // Keep the selection centered unless a small adjustment lets us show
      // the full route. Extremely wide branches are easier to see in Path only.
      let left = x, right = x, top = y, bottom = y
      for (const id of route.ids) {
        const node = graph.nodes.get(id)
        if (!node) continue
        left = Math.min(left, node.x)
        right = Math.max(right, node.x)
        top = Math.min(top, node.y)
        bottom = Math.max(bottom, node.y)
      }
      // Include card edges, sibling curves above the cards and a little space.
      left -= 115
      right += 115
      top -= 82
      bottom += 60
      const fit = Math.min(1, w / (right - left), (h - toolbar) / (bottom - top))
      if (fit >= .6) {
        scale = fit
        const halfWidth = w / (2 * fit), halfHeight = (h - toolbar) / (2 * fit)
        x = Math.max(right - halfWidth, Math.min(left + halfWidth, x))
        y = Math.max(bottom - halfHeight, Math.min(top + halfHeight, y))
      }
    }
    const next = zoomIdentity.translate(w / 2, (h + toolbar) / 2).scale(scale).translate(-x, -y)
    const layer = select(stage).interrupt()
    if (animated && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      layer.transition().duration(260).call(behavior.transform, next)
    else layer.call(behavior.transform, next)
  }

  async function choose(id: string) {
    focus = id
    query = ''
    if (view === 'path' && !route) view = 'everyone'
    await tick()
    if (profilePanel) profilePanel.scrollTop = 0
    center(view === 'path')
  }

  async function toggle(value: View) {
    view = value
    await tick()
    center(true)
  }

  onMount(() => {
    behavior = zoom<HTMLDivElement, unknown>().scaleExtent([0.008, 2.5]).clickDistance(4)
      .on('zoom', event => {
        const t = event.transform
        transform = 'translate(' + t.x + 'px,' + t.y + 'px) scale(' + t.k + ')'
      })
    const surface = select(stage).call(behavior).on('dblclick.zoom', null)
    center(session.people.length <= 12, false)
    return () => { surface.interrupt().on('.zoom', null) }
  })
</script>

<div class="tree-tools">
  <div class="lookup search-field">
    <Icon name="search" />
    <input type="search" aria-label="Find a family member" placeholder="Search names, occupations or places" bind:value={query}
      onkeydown={e => { if (e.key === 'Enter' && matches.length) choose(matches[0].id) }} />
    {#if query.trim()}
      <div class="results">
        {#each matches as match (match.id)}
          <button onclick={() => choose(match.id)}>{match.profile.name} <small>{match.profile.occupation || match.profile.place || ''}</small></button>
        {:else}<p>No matches</p>{/each}
      </div>
    {/if}
  </div>
  <div class="segmented">
    <button aria-pressed={view === 'everyone'} onclick={() => toggle('everyone')}>Everyone</button>
    <button aria-pressed={view === 'ancestors'} onclick={() => toggle('ancestors')}>Ancestors</button>
  </div>
</div>
<div class="tree-layout">
  <div class="frame">
    <div class="stage" bind:this={stage} role="group" aria-label="Family hierarchy">
      <div class="plane" class:tracing={!!route} style:transform>
        <svg width={graph.width} height={graph.height} aria-hidden="true">
          {#each edges as edge}
            <path d={edge.path} class:blood={edge.link.blood}
              class:traced={route?.edges.has(edge.link)} />
          {/each}
        </svg>
        {#each [...graph.nodes.values()] as node, i (node.person.id)}
          {@const p = node.person}
          <button class="node" class:chosen={p.id === focus} class:traced={route?.ids.has(p.id)}
            style:left={node.x + 'px'} style:top={node.y + 'px'} title={p.profile.name + '\n' + subtitle(p.id)}
            aria-describedby={'family-relation-' + i}
            aria-label={'Center on ' + p.profile.name} onclick={() => choose(p.id)}>
            <Avatar name={p.profile.name} />
            <span><b>{p.profile.name}</b><small id={'family-relation-' + i}>{subtitle(p.id)}</small></span>
          </button>
        {/each}
      </div>
    </div>
    <div class="map-actions">
      <button aria-label="Zoom out" onclick={() => behavior.scaleBy(select(stage), 0.75)}><Icon name="minus" size={16} /></button>
      <button aria-label="Zoom in" onclick={() => behavior.scaleBy(select(stage), 1.33)}><Icon name="plus" size={16} /></button>
      <button onclick={() => center(true)}><Icon name="fit" size={15} />Fit tree</button>
      <button onclick={() => choose(session.myId)}><Icon name="focus" size={15} />Find me</button>
    </div>
    {#if route}
      <RelationshipPath ids={route.ids} nameOf={id => people.get(id)!.profile.name}>
        <button onclick={() => toggle(view === 'path' ? 'everyone' : 'path')}>
          <Icon name={view === 'path' ? 'tree' : 'focus'} size={15} />
          {view === 'path' ? 'Show everyone' : 'Path only'}
        </button>
      </RelationshipPath>
    {/if}
    <div class="legend">
      <span><i class="blood"></i>Blood</span>
      <span><i></i>Non-blood</span>
      <span>{graph.nodes.size} {graph.nodes.size === 1 ? 'person' : 'people'}</span>
    </div>
  </div>
  {#if current}
    {@const person = current}
    {@const p = current.profile}
    {@const contactId = session.contacts?.[focus]?.id}
    <aside aria-label="Family member" bind:this={profilePanel}>
      <Avatar name={p.name} size={58} />
      <h2>{p.name}</h2>
      <p class="relationship">{subtitle(focus)}</p>
      {#if p.deceased}<p>Deceased</p>{/if}
      {#if p.occupation}<strong>{p.occupation}</strong>{/if}
      {#if p.place || p.subregion}<p>{[p.subregion,p.place].filter(Boolean).join(', ')}</p>{/if}
      {#if p.about}<p>{p.about}</p>{/if}
      <div class="actions">
        {#if p.deceased && focus !== session.myId && ancestors.has(focus)}
          <button onclick={() => onnotes(person)}><Icon name="lock" size={15}/>Encrypted notes</button>
        {/if}
        {#if session.features?.contactDetails}
          {#if p.whatsApp}<a href={'https://wa.me/' + p.whatsApp.slice(1)} target="_blank" rel="noreferrer">WhatsApp</a>{/if}
          {#if p.messenger}<a href={'https://m.me/' + p.messenger} target="_blank" rel="noreferrer">Messenger</a>{/if}
          {#if !session.preview && !session.admin && focus !== session.myId}
            <a download={p.name + '.vcf'} href={contactCard(person)}>Save contact</a>
          {/if}
        {/if}
        {#if session.admin || (session.manager && session.roles?.[focus] !== 'admin') || (session.features?.profile && focus === session.myId)}
          <button onclick={() => edit(person)}><Icon name="edit" size={14} />Edit profile</button>
        {/if}
        {#if session.admin && session.contacts && focus !== session.myId}
          {#if contactId}
            <button onclick={() => oncontact(contactId)}><Icon name="right" size={15} />Go to contact</button>
          {:else}
            <button onclick={() => addContact(person)}><Icon name="plus" size={15} />Add to contacts</button>
          {/if}
        {/if}
      </div>
      <Milestones {session} {focus} {choose} edit={onmilestone} />
      <h3>Connections</h3>
      {#each connections as link}
        {@const other = link.from === focus ? link.to : link.from}
        {@const kind = relativeKind(link, focus)}
        <button class="connection" onclick={() => choose(other)}>
          <i class:blood={link.blood}></i>
          <Avatar name={people.get(other)?.profile.name ?? ''} size={32} />
          <span>{people.get(other)?.profile.name}<small>{connectionLabel(session,kind,
            people.get(other)?.profile.gender ?? session.contacts?.[other]?.gender)}</small></span>
          <Icon name="right" size={16} />
        </button>
      {:else}<p>No connections recorded yet.</p>{/each}
    </aside>
  {/if}
</div>

<style>
  .tree-tools,.segmented,.map-actions,.legend,.legend span,.actions,.connection,.node { display:flex; align-items:center; gap:8px }
  .tree-tools { margin:20px 0 14px; justify-content:space-between; flex-wrap:wrap }
  .segmented { padding:3px; border:1px solid var(--border); border-radius:10px; background:var(--panel); gap:2px }
  .segmented button { background:transparent; border-color:transparent; padding:6px 12px; color:var(--muted) }
  .segmented [aria-pressed=true] { background:var(--accent-soft); color:var(--accent-bright) }
  .lookup { position:relative; flex:1 1 260px; max-width:430px }
  .results { position:absolute; width:100%; z-index:3; background:var(--panel); border-radius:12px;
    top:calc(100% + 4px); padding:8px; box-shadow:0 18px 48px #0003; max-height:45vh; overflow:auto }
  .results button { width:100%; text-align:left; border:0; justify-content:space-between }
  .tree-layout { display:grid; grid-template-columns:minmax(0,1fr) clamp(305px,24vw,350px); gap:20px }
  .frame, aside { background:var(--panel); border:1px solid var(--border); border-radius:var(--radius); overflow:hidden }
  .frame { position:relative; display:flex; flex-direction:column; min-width:0 }
  .stage { background:var(--dots);
    position:relative; flex:auto; overflow:hidden; cursor:grab; height:clamp(390px, 100svh - 392px, 800px); touch-action:none }
  .stage:active { cursor:grabbing }
  .plane { position:absolute; inset:0; transform-origin:top left }
  svg { display:block; overflow:visible; pointer-events:none }
  path { stroke:var(--chosen-family); fill:none; stroke-width:2; stroke-linejoin:round; stroke-dasharray:7 4; opacity:.7 }
  .tracing path:not(.traced) { opacity:.18 }
  path.traced { stroke-width:4; opacity:1; vector-effect:non-scaling-stroke }
  path.blood { stroke:var(--blood-family); stroke-dasharray:none }
  .node { justify-content:start; position:absolute; width:194px; height:84px; padding:9px; transform:translate(-50%,-50%);
    border-radius:14px; background:var(--panel-raised); color:var(--text); text-align:left; box-shadow:0 4px 15px #0001 }
  .node:hover { background:var(--hover); border-color:var(--accent) }
  .tracing .node:not(.traced,:hover,:focus-visible) { opacity:.58 }
  .node.traced { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-soft) }
  .node.chosen { border-color:var(--accent); box-shadow:0 0 0 4px var(--accent-soft), inset 0 0 0 1px var(--accent) }
  .node span:last-child { min-width:0 }
  .node small { line-height:1.25; white-space:normal; display:-webkit-box; -webkit-box-orient:vertical;
    -webkit-line-clamp:2; line-clamp:2; overflow-wrap:anywhere }
  .node.chosen small, aside .relationship { color:var(--family-ink); font-weight:650 }
  aside .relationship { margin:0 0 12px; line-height:1.4 }
  .node b { font-weight:700; font-size:13px; display:-webkit-box; line-clamp:2; -webkit-line-clamp:2; -webkit-box-orient:vertical;
    line-height:1.35; overflow:hidden; overflow-wrap:anywhere }
  .map-actions { position:absolute; top:12px; left:12px; flex-wrap:wrap; gap:5px }
  .map-actions button { font-size:12px; padding:7px 9px; box-shadow:0 2px 5px #0001 }
  .legend { padding:12px 16px; border-top:1px solid var(--border); color:var(--muted); font-size:12px; gap:16px; flex-wrap:wrap }
  .legend span:last-child { margin-left:auto }
  i { width:20px; border-top:3px dashed var(--chosen-family); flex:none }
  i.blood { border-top:3px solid var(--blood-family) }
  aside { padding:20px; overflow:auto; max-height:calc(clamp(390px, 100svh - 392px, 800px) + 50px); overflow-wrap:anywhere }
  aside h2 { margin:12px 0 4px; font-size:20px }
  aside p { margin:6px 0; font-size:14px }
  aside h3 { color:var(--secondary); font-size:14px; padding-top:18px; border-top:1px solid var(--border) }
  .actions { margin:16px 0; flex-wrap:wrap }
  .actions button, .actions a { font-size:12px; padding:7px }
  small { display:block; color:var(--muted); font-size:12px; font-weight:500; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .connection { width:100%; text-align:left; border:0; padding:9px 4px; gap:10px }
  .connection span { flex:1; min-width:0 }
  .connection i { width:14px }
  .connection :global(svg) { color:var(--muted) }
  .actions a { display:inline-flex; align-items:center; border:1px solid var(--border); border-radius:8px; text-decoration:none }
  @media(max-width:540px) {
    .map-actions { top:8px; left:8px; gap:4px }
    .map-actions button { padding:6px 7px; gap:4px }
    .tree-tools { gap:10px }
  }
  @media(max-width:820px) { .tree-layout { grid-template-columns:minmax(0,1fr) } .stage { height:47vh } aside { max-height:none } }
</style>
