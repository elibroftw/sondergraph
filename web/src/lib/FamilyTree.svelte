<script lang="ts">
  import { api, type NetworkPerson } from './api'
  import Avatar from './Avatar.svelte'
  import { tierFilters } from './format'
  import RelationshipPath from './RelationshipPath.svelte'
  import { familyPaths } from './community/kinship'
  import Icon from './Icon.svelte'
  import { cousins, cousinDescription, placePeers, uniqueCousinEdges, type CousinKind } from './cousins'

  let { people, onselect, reload }: {
    people: NetworkPerson[]
    onselect: (id: string) => void
    reload: () => Promise<void>
  } = $props()
  let relation = $state<'parent' | CousinKind>('parent')
  let parent = $state('')
  let child = $state('')
  let busy = $state(false)
  let focus = $state('')
  let error = $state('')
  const members = $derived(people.filter(p => p.isPerson))
  const byId = $derived(new Map(members.map(p => [p.id, p])))
  const links = $derived(members.flatMap(child => child.parents
    .filter(id => byId.has(id)).map(from => ({ from, to:child.id, kind:'parent', parent:true, blood:true }))))

  const cousinLinks = $derived(members.flatMap(person => [
    ...(person.maternalCousins ?? []).map(from => ({from,to:person.id,kind:'maternal-cousin' as const})),
    ...(person.paternalCousins ?? []).map(from => ({from,to:person.id,kind:'paternal-cousin' as const})),
  ]).filter(l => byId.has(l.from)))
  const edges = $derived([...links, ...uniqueCousinEdges(cousinLinks).map(l => ({ ...l, parent:false, blood:true }))])
  const me = $derived(members.find(p => p.isMe))
  const paths = $derived(me && familyPaths(me.id, edges))
  const route = $derived(paths?.pathTo(focus))
  function selectMember(id:string) {
    if (paths?.previous.has(id)) focus = id
    else if (route && id === me?.id) focus = ''
    else onselect(id)
  }
  const count = $derived(links.length + cousinLinks.length)
  const duplicate = $derived(relation === 'parent' ? byId.get(child)?.parents.includes(parent) :
    cousinLinks.some(l => l.from === parent && l.to === child))

  // Topological layers allow several parents and shared ancestors without duplicating nodes.
  const tree = $derived.by(() => {
    const remaining = new Map<string, number>()
    const children = new Map<string, string[]>()
    for (const {from, to} of links) {
      if (!remaining.has(from)) remaining.set(from, 0)
      remaining.set(to, (remaining.get(to) ?? 0) + 1)
      const list = children.get(from) ?? []
      list.push(to)
      children.set(from, list)
    }
    const rows: string[][] = []
    let queue = [...remaining.keys()].filter(id => remaining.get(id) === 0)
    while (queue.length) {
      rows.push(queue)
      const next: string[] = []
      for (const id of queue) {
        for (const other of children.get(id) ?? []) {
          const count = remaining.get(other)! - 1
          remaining.set(other, count)
          if (!count) next.push(other)
        }
      }
      queue = next
    }
    const ranks = new Map<string,number>()
    rows.forEach((row,level) => row.forEach(id => ranks.set(id,level)))
    const cycle = ranks.size < remaining.size
    placePeers(ranks,cousinLinks)
    for (const [id,level] of ranks) {
      if (!remaining.has(id)) (rows[level] ??= []).push(id)
    }
    const width = Math.max(1, ...rows.map(row => row.length)) * 182 + 24
    const nodes = new Map<string, { x: number; y: number; person: NetworkPerson }>()
    rows.forEach((row, i) => row.forEach((id, j) => {
      nodes.set(id, { x: width / 2 + (j - (row.length - 1) / 2) * 182,
        y: 54 + i * 118, person: byId.get(id)! })
    }))
    return { width, height: rows.length * 118, nodes, cycle }
  })
  const unlinked = $derived(members.filter(p => !tree.nodes.has(p.id)
    && (p.isMe || members.length <= 16 || tierFilters(p).some(t => t === 'family' || t === 'extended-family'))))

  async function save(from: string, to: string, remove = false, kind:'parent' | CousinKind = 'parent') {
    busy = true
    error = ''
    try {
      if (kind === 'parent') await api.setParent(from, to, remove)
      else await api.setCousin(from, to, kind, remove)
      if (!remove) child = ''
      await reload()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
</script>

<div class="link-editor">
  <label>Link type
    <select aria-label="Link type" bind:value={relation} disabled={busy}>
      <option value="parent">Parent and child</option>
      {#each Object.entries(cousins) as [kind,label]}<option value={kind}>{label}</option>{/each}
    </select>
  </label>
  <label>{relation === 'parent' ? 'Parent' : 'Cousin'}
    <select aria-label={relation === 'parent' ? 'Parent' : 'Cousin'} bind:value={parent} disabled={busy}>
      <option value="">{relation === 'parent' ? 'Choose parent' : 'Choose cousin'}</option>
      {#each members as p}<option value={p.id}>{p.name}{p.isMe ? ' (you)' : ''}</option>{/each}
    </select>
  </label>
  <label>{relation === 'parent' ? 'Child' : 'Related to'}
    <select aria-label={relation === 'parent' ? 'Child' : 'Related to'} bind:value={child} disabled={busy}>
      <option value="">{relation === 'parent' ? 'Choose child' : 'Choose person'}</option>
      {#each members as p}<option value={p.id} disabled={p.id === parent}>{p.name}</option>{/each}
    </select>
  </label>
  <button class="primary" disabled={busy || !byId.has(parent) || !byId.has(child) || parent === child || duplicate}
    onclick={() => save(parent, child, false, relation)}><Icon name="link" size={16} />{relation === 'parent' ? 'Link parent and child' : 'Link cousins'}</button>
  {#if relation !== 'parent' && byId.has(parent) && byId.has(child)}
    <small>{cousinDescription(relation,byId.get(parent)!.name,byId.get(child)!.name)}</small>
  {/if}
</div>
{#if error}<p class="note-error" role="alert">{error}</p>{/if}
{#if tree.cycle}<p role="alert">Some relationships form a loop. Remove the incorrect link below.</p>{/if}
{#if tree.nodes.size}
  <div class="canvas">
    <div class="tree" class:tracing={!!route} style:width={tree.width + 'px'} style:height={tree.height + 'px'}>
      <svg width={tree.width} height={tree.height} aria-hidden="true">
        {#each edges as link}
          {@const a = tree.nodes.get(link.from)}
          {@const b = tree.nodes.get(link.to)}
          {#if a && b}
            {@const mid = a.y === b.y ? a.y - 60 : (a.y + b.y) / 2}
            <path class:traced={route?.edges.has(link)} class:cousin={!link.parent}
              d={link.parent ? `M${a.x} ${a.y} V${a.y + 59} H${b.x} V${b.y}`
                : `M${a.x} ${a.y} C${a.x} ${mid} ${b.x} ${mid} ${b.x} ${b.y}`} />
          {/if}
        {/each}
      </svg>
      {#each [...tree.nodes.values()] as node (node.person.id)}
        <button class="member" class:self={node.person.isMe} title={node.person.name}
          class:traced={route?.ids.has(node.person.id)} class:chosen={!!route && focus === node.person.id}
          style:left={node.x + 'px'} style:top={node.y + 'px'} onclick={() => selectMember(node.person.id)}>
          <Avatar name={node.person.name} size={32} />
          <strong>{node.person.name}</strong>
        </button>
      {/each}
    </div>
  </div>
  {#if route}
    <RelationshipPath ids={route.ids} nameOf={id => byId.get(id)!.name}>
      <button onclick={() => onselect(focus)}>Go to contact</button>
      <button aria-label="Clear path" onclick={() => focus = ''}><Icon name="close" size={15} /></button>
    </RelationshipPath>
  {/if}
{:else}
  <div class="graph-empty">
    <Icon name="tree" size={34} />
    <h2>Start your family tree</h2>
    <p class="muted">Choose a parent and child or link cousins directly without adding their parents.</p>
  </div>
{/if}
{#if count}
  <details>
    <summary>Manage {count} family {count === 1 ? 'link' : 'links'}</summary>
    {#each cousinLinks as link}
      <div class="row">
        <span>{cousinDescription(link.kind,byId.get(link.from)!.name,byId.get(link.to)!.name)}</span>
        <button disabled={busy} onclick={() => save(link.from,link.to,true,link.kind)}>Unlink</button>
      </div>
    {/each}
    {#each links as link}
      <div class="row">
        <span>{byId.get(link.from)!.name} is a parent of {byId.get(link.to)!.name}</span>
        <button disabled={busy} onclick={() => save(link.from, link.to, true)}>Unlink</button>
      </div>
    {/each}
  </details>
{/if}
{#if unlinked.length}
  <h3 class="section-label">Without visible links</h3>
  <div class="loose">
    {#each unlinked as person}
      <button onclick={() => onselect(person.id)}><Avatar name={person.name} size={26} />{person.name}</button>
    {/each}
  </div>
{/if}

<style>
  .link-editor, .loose, .row { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
  .link-editor { padding: 18px; margin: 12px 0 18px; background: var(--panel);
    border: 1px solid var(--border); border-radius: var(--radius); gap: 15px; }
  label { flex: 1 1 170px; min-width: 0; font-size: 13px; color: var(--muted); }
  select { display: block; height: 40px; width: 100%; padding: 9px; margin-top: 5px; color: var(--text);
    border-radius: 8px; border: 1px solid var(--border); background: var(--panel-raised); }
  .link-editor button { min-height: 40px; }
  .canvas { display: flex; min-height: 320px; max-height: 60vh; overflow: auto;
    background: var(--dots), var(--panel); border: 1px solid var(--border); border-radius: var(--radius); }
  .section-label { margin: 24px 0 12px; }
  .loose button { padding: 6px 12px 6px 8px; }
  @media(max-width: 650px) {
    .link-editor { display: grid; grid-template-columns: minmax(0,1fr); }
  }
  .tree { flex: none; position: relative; margin: auto; }
  .member { display: flex; align-items: center; gap: 8px; width: 164px; height: 58px; padding: 8px;
    background: var(--panel-raised); position: absolute; transform: translate(-50%,-50%); box-shadow: var(--shadow-panel); }
  path { fill:none; stroke:var(--accent); stroke-width:2; stroke-linejoin:round }
  path.cousin { stroke:var(--danger) }
  .tracing path:not(.traced) { opacity:.18 }
  path.traced { stroke-width:4 }
  .tracing .member:not(.traced,:hover,:focus-visible) { opacity:.58 }
  .member:hover, .member.traced, .self { border-color: var(--accent); }
  .member.chosen { box-shadow:0 0 0 4px var(--accent-soft), inset 0 0 0 1px var(--accent) }
  strong { overflow: hidden; text-overflow: ellipsis; text-align: left; white-space: nowrap; }
  details { margin-top: 16px; font-size: 14px; }
  summary { cursor: pointer; }
  .row { justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding: 6px 0; }
</style>
