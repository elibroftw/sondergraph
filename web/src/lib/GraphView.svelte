<script lang="ts">
  import { TIERS } from './format'
  import Icon from './Icon.svelte'
  import SetupBack from './SetupBack.svelte'
  import * as d3 from 'd3'
  import { api, ApiError, type Filters } from './api'
  import ContactViews from './ContactViews.svelte'
  import TagView from './TagView.svelte'

  let {
    filters,
    onclose,
    onselect = () => {},
  }: {
    filters: Filters
    onclose: () => void
    onselect?: (id: string) => void
  } = $props()

  type View = 'friendships' | 'tags' | 'family' | 'map'
  let view = $state<View>('friendships')
  let includeUnlinked = $state(false)

  type ApiNode = { id: string; name: string; isMe: boolean; tier: string; degree: number }
  type ApiEdge = { from: string; to: string; cluster: number; reciprocal: boolean }

  // d3 mutates node positions, so the simulation works on its own copies.
  type SimNode = d3.SimulationNodeDatum & { id: string; name: string; isMe: boolean; tier: string; degree: number }
  type SimLink = d3.SimulationLinkDatum<SimNode> & { cluster: number; reciprocal: boolean }

  let svgElement: SVGSVGElement | undefined = $state()
  let loading = $state(true)
  let error = $state<string | null>(null)
  let contacts = $state(0)
  let friendships = $state(0)
  let oneWay = $state(0)
  let empty = $state(false)

  // Held until the <svg> exists. The element lives inside the !empty branch, so it is not
  // mounted while data is still loading - calling render() straight from load() silently
  // drew nothing because svgElement was still undefined.
  let pending: { nodes: ApiNode[]; edges: ApiEdge[] } | null = $state(null)

  let simulation: d3.Simulation<SimNode, SimLink> | undefined
  let zoom: d3.ZoomBehavior<SVGSVGElement, unknown> | undefined

  // Spread across the hue wheel rather than a violet ramp. Neighbouring tiers were
  // indistinguishable at node size (best / close / friend were all lavender), which defeats
  // the point of colouring them.
  const tierColour: Record<string, string> = {
    me: 'var(--accent)',
    family: '#f472b6',
    'extended-family': '#fb923c',
    best: '#e879f9',
    close: '#a78bfa',
    friend: '#60a5fa',
    acquaintance: '#34d399',
    business: '#facc15',
    unknown: '#94a3b8',
  }

  /**
   * Draws the network with a d3 force simulation.
   *
   * The previous version placed nodes on fixed rings in a 100-unit viewBox and drew labels
   * at a constant offset above each circle. That offset was expressed in the same scaled
   * units as everything else, so it looked fine at one zoom level and wrong at every other;
   * and nothing could be moved, so a hairball stayed a hairball.
   *
   * This follows the established d3 pattern: forceCentre to pin "you", forceLink to keep
   * friends near their connections, forceManyBody to push unrelated nodes apart, and
   * forceCollide so circles never overlap. d3.drag lets a node be repositioned and pinned;
   * d3.zoom scales the whole group, so labels keep their relation to their circles.
   */
  function render(nodes: ApiNode[], edges: ApiEdge[]) {
    if (!svgElement) {
      return
    }

    simulation?.stop()

    const svg = d3.select(svgElement)
    svg.selectAll('*').remove()

    // Leave space for the outer names before users start panning or zooming.
    const extent = Math.min(1100, 250 + Math.sqrt(nodes.length) * 68)
    const width = Math.max(svgElement.clientWidth, extent)
    const height = Math.max(svgElement.clientHeight, extent)
    svg.attr('viewBox', `0 0 ${width} ${height}`)

    const simNodes: SimNode[] = nodes.map((n) => ({
      id: n.id,
      name: n.name,
      isMe: n.isMe,
      tier: n.tier,
      degree: n.degree,
    }))

    const byId = new Map(simNodes.map((n) => [n.id, n]))

    const simLinks: SimLink[] = edges
      .map((e) => ({
        source: byId.get(e.from),
        target: byId.get(e.to),
        cluster: e.cluster,
        reciprocal: e.reciprocal,
      }))
      .filter((l) => l.source && l.target) as SimLink[]

    // Everything lives inside one group so zoom and pan move labels with their circles.
    const root = svg.append('g')

    // Arrowheads for one-way links. Defined once per render and referenced by id; the marker
    // is offset so the tip lands on the circle's edge rather than under it.
    const defs = svg.append('defs')

    for (const [id, colour] of [
      ['arrow-one', 'var(--accent)'],
      ['arrow-rec', 'var(--accent)'],
    ] as const) {
      defs
        .append('marker')
        .attr('id', id)
        .attr('viewBox', '0 -6 12 12')
        // markerUnits defaults to strokeWidth, which scales the 5px marker by a 1.8px stroke
        // and leaves it invisible on a wide canvas. userSpaceOnUse pins the size to the
        // drawing so both line weights get an arrowhead the same, readable size.
        .attr('markerUnits', 'userSpaceOnUse')
        .attr('refX', 17)
        .attr('refY', 0)
        .attr('markerWidth', 11)
        .attr('markerHeight', 11)
        .attr('orient', 'auto-start-reverse')
        .append('path')
        .attr('d', 'M0,-3.5L9,0L0,3.5')
        .attr('fill', colour)
    }

    // Every link is drawn as a line from source to target. The pair keeps the direction the
    // claim was made in, so a one-way link is a single arrow pointing at the person listed and
    // a reciprocal pair is one line with an arrowhead at each end.
    const link = root
      .append('g')
      .selectAll('line')
      .data(simLinks)
      .join('line')
      .attr('stroke', (d) => (d.cluster === 1 ? 'var(--spoke)' : 'var(--edge)'))
      .attr('stroke-width', (d) => (d.cluster === 1 ? 1 : 1.8))
      // The user's own spokes are not a claim about anyone else, so they get no arrowhead.
      .attr('marker-end', (d) => {
        if (d.cluster === 1) return null
        return d.reciprocal ? 'url(#arrow-rec)' : 'url(#arrow-one)'
      })
      .attr('marker-start', (d) => (d.cluster === 2 && d.reciprocal ? 'url(#arrow-rec)' : null))

    const node = root
      .append('g')
      .selectAll<SVGGElement, SimNode>('g')
      .data(simNodes)
      .join('g')
      .attr('class', 'gnode')
      .classed('center', (d) => d.isMe)

    node
      .append('circle')
      .attr('r', (d) => (d.isMe ? 14 : Math.min(7 + d.degree * 1.6, 13)))
      .attr('fill', (d) => tierColour[d.tier] ?? '#94a3b8')
      .attr('stroke', 'var(--panel)')
      .attr('stroke-width', 2)
      .style('cursor', 'grab')

    // The label sits just under the circle and moves with it: it is part of the node group,
    // not a separate text element positioned by hand.
    node
      .append('text')
      // The centre shows the name of whoever is marked as you. It was hardcoded to "You",
      // which hid the fact that the centre is now a real record.
      .text((d) => d.name)
      .attr('text-anchor', 'middle')
      .attr('y', (d) => (d.isMe ? 31 : 25))
      .attr('font-size', (d) => (d.isMe ? 14 : 12))
      .attr('font-family', 'inherit')
      .attr('fill', (d) => (d.isMe ? 'var(--accent-bright)' : 'var(--text)'))
      .attr('font-weight', (d) => (d.isMe ? 800 : 600))
      .attr('pointer-events', 'none')

    node.append('title').text((d) => d.name)

    const simulationRef = d3
      .forceSimulation(simNodes)
      // "You" stays in the middle: the whole picture is your relationships.
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('charge', d3.forceManyBody().strength(-420))
      .force('link', d3.forceLink(simLinks).distance((d) => (d.cluster === 1 ? 150 : 90)).strength(0.35))
      // Collision keeps circles apart so labels have room.
      .force('collide', d3.forceCollide<SimNode>().radius((d) => (d.isMe ? 26 : 22)))

    const me = simNodes.find((n) => n.isMe)

    if (me) {
      me.fx = width / 2
      me.fy = height / 2
    }

    simulation = simulationRef

    node.call(
      d3
        .drag<SVGGElement, SimNode>()
        .on('start', (event, d) => {
          if (!event.active) simulationRef.alphaTarget(0.3).restart()
          d.fx = d.x
          d.fy = d.y
        })
        .on('drag', (event, d) => {
          // "You" is pinned to the centre by design, so it does not move.
          if (d.isMe) return
          d.fx = event.x
          d.fy = event.y
        })
        .on('end', (event, d) => {
          if (!event.active) simulationRef.alphaTarget(0)
          // Leaving fx/fy set pins the node where it was dropped, which is what a reader
          // expects after deliberately moving something. Double-click releases it.
          if (d.isMe) return
        }),
    )

    node.on('dblclick', (event, d) => {
      event.preventDefault()
      if (d.isMe) return
      d.fx = null
      d.fy = null
      simulationRef.alphaTarget(0.2).restart()
    })

    simulationRef.on('tick', () => {
      link
        .attr('x1', (d) => (d.source as SimNode).x!)
        .attr('y1', (d) => (d.source as SimNode).y!)
        .attr('x2', (d) => (d.target as SimNode).x!)
        .attr('y2', (d) => (d.target as SimNode).y!)

      node.attr('transform', (d) => `translate(${d.x},${d.y})`)
    })

    const zoomRef = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.25, 4])
      .on('zoom', (event) => {
        root.attr('transform', event.transform)
      })

    zoom = zoomRef
    svg.call(zoomRef)

    // A visible hint that the graph is pannable, since an SVG does not look draggable.
    svg.style('cursor', 'grab')
  }

  async function load() {
    loading = true
    error = null

    try {
      const result = await api.graph(includeUnlinked, filters.reachable)
      contacts = result.contacts
      friendships = result.friendships
      oneWay = result.oneWay
      empty = result.contacts === 0
      pending = { nodes: result.nodes as ApiNode[], edges: result.edges as ApiEdge[] }
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e)
    } finally {
      loading = false
    }
  }

  function reset() {
    if (simulation && svgElement && zoom) {
      d3.select(svgElement).transition().duration(400).call(zoom.transform, d3.zoomIdentity)
      simulation.alpha(0.8).restart()
    }
  }

  // Draws whenever both the data and the element are available.
  $effect(() => {
    if (view === 'friendships' && pending && svgElement) {
      render(pending.nodes, pending.edges)
    }
  })

  $effect(() => {
    if (view === 'friendships') load()

    return () => simulation?.stop()
  })
</script>

<main class="graph-view">
  <header class="page-head">
    <div class="workspace-heading"><SetupBack onhome={onclose} /><h1>Network</h1></div>
    <div class="page-actions">
      {#if view === 'friendships'}
        <button onclick={reset}><Icon name="fit" size={16} />Reset view</button>
        <button onclick={load}><Icon name="refresh" size={16} />Relayout</button>
      {/if}
    </div>
  </header>

  <div class="view-tabs" role="tablist" aria-label="Network view">
    <button
      role="tab"
      aria-selected={view === 'friendships'}
      onclick={() => (view = 'friendships')}
    >
      <Icon name="network" size={17} />Friendships
    </button>
    <button
      role="tab"
      aria-selected={view === 'tags'}
      onclick={() => (view = 'tags')}
    >
      <Icon name="tag" size={17} />Tags
    </button>
    <button role="tab" aria-selected={view === 'family'}
      onclick={() => (view = 'family')}><Icon name="tree" size={17} />Family tree</button>
    <button role="tab" aria-selected={view === 'map'}
      onclick={() => (view = 'map')}><Icon name="map" size={17} />Map</button>
  </div>

  {#if view === 'map' || view === 'family'}
    <ContactViews {view} {filters} {onselect} />
  {:else if view === 'tags'}
    <TagView onselect={onselect} reachable={filters.reachable} />
  {:else}
    <div class="graph-summary">
      {#if !loading && !error}
        <span><strong>{contacts.toLocaleString()}</strong> people · <strong>{friendships.toLocaleString()}</strong> friendships{oneWay > 0 ? ' (' + oneWay + ' one-way)' : ''}</span>
      {/if}
      <label><input type="checkbox" bind:checked={includeUnlinked} disabled={loading} />
        Include people without recorded friendships</label>
    </div>

    {#if error}
      <p class="note-error" role="alert">{error}</p>
    {/if}

    {#if loading}
      <p class="muted">Loading the network…</p>
    {:else if empty}
      <div class="graph-empty">
        <Icon name="network" size={32} />
        <h2>{includeUnlinked ? 'No people to show yet.' : 'No friendships recorded yet.'}</h2>
        <p class="muted">
          Open a contact and use <strong>Mutuals</strong> to link people who know each other.
        </p>
      </div>
    {:else}
      <svg
        class="graph-svg"
        bind:this={svgElement}
        role="img"
        aria-label="Friend network: you at the centre with {contacts} contacts"
      ></svg>
      <div class="legend">
        {#each TIERS as tier}
          {#if pending?.nodes.some(node => node.tier === tier.value)}
            <span><i style:background={tierColour[tier.value]}></i>{tier.label}</span>
          {/if}
        {/each}
      </div>
      <div class="graph-caption">
        <span>Drag a person to move them, drag the background to pan, or scroll to zoom.</span>
        <span>Double-click a person to release them.</span>
      </div>
    {/if}
  {/if}
</main>

<style>
  .legend { display: flex; gap: 6px 18px; flex-wrap: wrap; margin-top: 14px; font-size: 12px; color: var(--secondary); }
  .legend span { display: flex; align-items: center; gap: 6px; }
  .legend i { width: 8px; height: 8px; border-radius: 50%; }
  @media(max-width: 600px) {
    .graph-svg { height: clamp(340px, 105vw, 510px); }
  }
</style>
