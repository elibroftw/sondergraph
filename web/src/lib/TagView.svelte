<script lang="ts">
  import Icon from './Icon.svelte'
  import * as d3 from 'd3'
  import { api, ApiError } from './api'
  import { tierHue } from './format'

  let {
    onselect = () => {},
    reachable = false,
  }: {
    onselect?: (id: string) => void
    reachable?: boolean
  } = $props()

  type Group = { tag: string; count: number; members: { id: string; name: string; tier: string }[] }

  let svgElement: SVGSVGElement | undefined = $state()
  let loading = $state(true)
  let error = $state<string | null>(null)
  let groups = $state<Group[]>([])
  let taggedPeople = $state(0)
  let tagCount = $state(0)

  // The most members drawn per tag before summarising. A tag with 178 people would otherwise
  // be a solid ring of overlapping dots with no room for any other tag on screen.
  const MAX_MEMBERS = 12

  /** Space reserved outside each bubble for the member dots and their names. */
  const ORBIT_RESERVE = 30

  /** Widest a member name may be drawn before being clipped. */
  const MAX_NAME_CHARS = 13

  /**
   * Colours sampled from a wide range, ordered by popularity.
   *
   * Sizing already encodes frequency, so colour is free to encode something else useful:
   * which cluster is which, at a glance, when tags interleave.
   */
  const palette = [
    '#9274f6',
    '#2bc3b0',
    '#f472b6',
    '#34d399',
    '#fbbf24',
    '#60a5fa',
    '#fb923c',
    '#e879f9',
    '#4ade80',
    '#f87171',
    '#38bdf8',
    '#c084fc',
  ]

  /**
   * Lays the tags out as a bubble field rather than a force simulation.
   *
   * A force layout was wrong here: the tags are not connected by anything, so the only forces
   * would be repulsion and gravity, which produces an arrangement that differs on every load
   * and means nothing. Placing the largest tag first and packing the rest into the remaining
   * space makes size comparable, which is the entire point of the view.
   */
  /**
   * Packs circles into a rectangle without letting any escape it.
   *
   * The previous version spiralled outward until a position was free, and after 4000 attempts
   * gave up and *kept* whatever position it had reached - which is off the canvas. That is why
   * most tags were invisible: the packer was silently failing and drawing them outside the
   * frame. Escaping the rectangle is now impossible by construction.
   *
   * Placement is a bounded spiral restricted to the rectangle; if the spiral is exhausted the
   * circle is placed at the point with the most clearance, so overlapping is preferred to
   * disappearing.
   */
  function pack(
    items: { index: number; radius: number; outer: number }[],
    width: number,
    height: number,
  ) {
    const placed: { index: number; x: number; y: number; radius: number; outer: number }[] = []

    const clamp = (item: { outer: number }, x: number, y: number) => ({
      // An item larger than the box cannot be clamped; centre it and let it clip.
      x: Math.min(Math.max(x, item.outer + 4), Math.max(item.outer + 4, width - item.outer - 4)),
      y: Math.min(Math.max(y, item.outer + 4), Math.max(item.outer + 4, height - item.outer - 4)),
    })

    const clearanceAt = (item: { outer: number }, x: number, y: number) => {
      let best = Infinity

      for (const p of placed) {
        const dx = p.x - x
        const dy = p.y - y
        best = Math.min(best, Math.sqrt(dx * dx + dy * dy) - p.outer - item.outer)
      }

      return best
    }

    let angle = 0
    let distance = 0

    for (const item of items) {
      let chosen: { x: number; y: number } | null = null

      // The spiral is bounded by the canvas diagonal, so it cannot walk off forever.
      const maxDistance = Math.sqrt(width * width + height * height)

      angle = 0
      distance = 0

      while (distance <= maxDistance) {
        const raw = clamp(
          item,
          width / 2 + Math.cos(angle) * distance,
          height / 2 + Math.sin(angle) * distance * 0.85,
        )

        if (clearanceAt(item, raw.x, raw.y) >= 6) {
          chosen = raw
          break
        }

        angle += 0.35
        distance += 2.5
      }

      if (!chosen) {
        // Nothing free: take the roomiest spot inside the box rather than leaving the frame.
        let best = { x: width / 2, y: height / 2 }
        let bestClearance = -Infinity

        for (let gx = item.outer + 4; gx <= width - item.outer - 4; gx += Math.max(12, item.outer / 2)) {
          for (let gy = item.outer + 4; gy <= height - item.outer - 4; gy += Math.max(12, item.outer / 2)) {
            const clearance = clearanceAt(item, gx, gy)

            if (clearance > bestClearance) {
              bestClearance = clearance
              best = { x: gx, y: gy }
            }
          }
        }

        chosen = best
      }

      placed.push({ index: item.index, x: chosen.x, y: chosen.y, radius: item.radius, outer: item.outer })
    }

    return placed
  }

  function render() {
    if (!svgElement || groups.length === 0) {
      return
    }

    const svg = d3.select(svgElement)
    svg.selectAll('*').remove()

    const width = svgElement.clientWidth || 900
    const height = svgElement.clientHeight || 560

    svg.attr('viewBox', `0 0 ${width} ${height}`)

    // Reserve room for people around each group. Area represents member count,
    // with limits so the smallest tags stay usable and the largest stay in frame.
    const total = groups.reduce((sum, group) => sum + group.count, 0)
    const unit = Math.sqrt(width * height * .23 / (Math.PI * Math.max(total, 1)))
    const radiusFor = (count: number) =>
      Math.max(31, Math.min(Math.sqrt(count) * unit, Math.min(width, height) * .23))

    const placed = pack(
      groups.map((g, index) => ({
        index,
        radius: radiusFor(g.count),
        outer: radiusFor(g.count) + ORBIT_RESERVE,
      })),
      width,
      height,
    )

    const root = svg.append('g')

    const bubble = root
      .append('g')
      .selectAll('g')
      .data(placed)
      .join('g')
      .attr('transform', (d) => `translate(${d.x},${d.y})`)
      .style('cursor', 'pointer')
      .on('click', (_event, d) => {
        const group = groups[d.index]
        const first = group.members[0]

        if (first) {
          onselect(first.id)
        }
      })

    bubble
      .append('circle')
      .attr('r', (d) => d.radius)
      .attr('fill', (d) => palette[d.index % palette.length])
      .attr('fill-opacity', 0.14)
      .attr('stroke', (d) => palette[d.index % palette.length])
      .attr('stroke-opacity', 0.75)
      .attr('stroke-width', 1.4)

    bubble.append('title').text(d => groups[d.index].tag)

    // The tag name, above the count. Truncated rather than wrapped: a bubble is a fixed
    // shape, and text spilling outside it reads as a different tag's label.
    bubble
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('y', (d) => (d.radius > 46 ? -2 : 0))
      .attr('font-size', (d) => Math.max(11, Math.min(16, d.radius * 0.32)))
      .attr('font-weight', 750)
      .attr('fill', 'var(--text)')
      .attr('pointer-events', 'none')
      .text((d) => {
        const label = groups[d.index].tag
        const fontSize = Math.max(11, Math.min(16, d.radius * 0.32))

        // The budget has to be measured in the em of the font actually drawn. Dividing the
        // radius by a constant ignored the fact that the font size scales with the radius
        // too, so the two cancelled out and a 120px bubble was given no more characters
        // than a 26px one - which is why "double-degr…" was clipped inside a huge circle.
        //
        // 0.56em is a reasonable average advance width for the display face at these sizes;
        // the usable width is the chord across the bubble at the text's baseline.
        const usable = d.radius * 1.5
        const perChar = fontSize * 0.56
        const budget = Math.max(3, Math.floor(usable / perChar))

        return label.length > budget ? `${label.slice(0, budget - 1)}…` : label
      })

    // The count, which is what the size means.
    bubble
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('y', (d) => (d.radius > 46 ? 16 : 14))
      .attr('font-size', (d) => Math.max(10, Math.min(13, d.radius * 0.26)))
      .attr('fill', 'var(--secondary)')
      .attr('pointer-events', 'none')
      .text((d) => String(groups[d.index].count))

    // Members orbit the tag: a small dot per person, tinted by relationship tier, so the view
    // shows who is filed where and not only how many.
    const dots = placed.flatMap((p) => {
      const group = groups[p.index]
      const shown = group.members.slice(0, MAX_MEMBERS)
      const ringRadius = p.radius + 13

      return shown.map((member, i) => {
        const angle = (2 * Math.PI * i) / Math.max(shown.length, 1) - Math.PI / 2

        return {
          ...member,
          tag: group.tag,
          right: Math.cos(angle) >= 0,
          x: p.x + Math.cos(angle) * ringRadius,
          y: p.y + Math.sin(angle) * ringRadius,
        }
      })
    })
    const orbit = root
      .append('g')
      .selectAll('g')
      .data(dots)
      .join('g')
      .attr('transform', (d) => `translate(${d.x},${d.y})`)
      .style('cursor', 'pointer')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', d => `${d.name} — ${d.tag}`)
      .on('keydown', (event, d) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onselect(d.id)
        }
      })
      .on('click', (_event, d) => onselect(d.id))

    orbit.append('circle').attr('r', 4.5).attr('fill', (d) => `hsl(${tierHue(d.tier)} 62% 52%)`)

    orbit.append('title').text((d) => `${d.name} — ${d.tag}`)

    // Fit names on either side of their dots without covering other names or tags.
    // A dot always retains its full tooltip and remains focusable in a crowded group.
    const labels = orbit
      .append('text')
      .text(d => d.name.length > MAX_NAME_CHARS ? d.name.slice(0, MAX_NAME_CHARS - 1) + '…' : d.name)
      .attr('dy', 4)
      .attr('font-size', 11)
      .attr('fill', 'var(--secondary)')

    const widths = labels.nodes().map(label => label.getComputedTextLength())
    const occupied = dots.map(d => ({ left: d.x - 5, right: d.x + 5, y: d.y }))
    labels.each(function (d, i) {
      for (const right of [d.right, !d.right]) {
        const left = right ? d.x + 8 : d.x - widths[i] - 8
        const end = left + widths[i]
        if (left < 4 || end > width - 4) continue
        if (occupied.some(r => Math.abs(r.y - d.y) < 16 && r.left < end + 2 && r.right > left - 2)) continue
        if (placed.some(p => {
          const dx = Math.max(left - p.x, p.x - end, 0)
          const dy = Math.max(Math.abs(p.y - d.y) - 7, 0)
          return Math.hypot(dx, dy) < p.radius + 2
        })) continue
        occupied.push({ left, right: end, y: d.y })
        this.setAttribute('x', String(left - d.x))
        return
      }
      this.remove()
    })
  }

  async function load() {
    loading = true
    error = null

    try {
      const result = await api.tagGraph(reachable)
      groups = result.groups
      taggedPeople = result.taggedPeople
      tagCount = result.tagCount
    } catch (e) {
      error = e instanceof ApiError ? e.message : String(e)
    } finally {
      loading = false
    }
  }

  $effect(() => {
    load()
  })

  // Redraw whenever the data or the element changes. The element only exists once data has
  // arrived, so both have to be watched - rendering from load() alone drew into nothing.
  $effect(() => {
    if (svgElement && groups.length > 0) {
      render()
    }
  })
</script>

{#if error}
  <p class="note-error" role="alert">{error}</p>
{/if}

{#if loading}
  <p class="muted">Loading tags…</p>
{:else if groups.length === 0}
  <div class="graph-empty">
    <Icon name="tag" size={32} />
    <h2>No tags recorded yet.</h2>
    <p class="muted">Open a contact and add a tag to start grouping them.</p>
  </div>
{:else}
  <div class="graph-summary">
    <span><strong>{tagCount}</strong> tags · <strong>{taggedPeople}</strong> people tagged</span>
    <span>Larger circles have more people. Select a circle or a name to open a contact.</span>
  </div>

  <div class="tag-canvas" style:--rows={Math.ceil(groups.length / 6)} style:--count={groups.length}>
    <svg
      class="graph-svg"
      bind:this={svgElement}
      role="group"
      aria-label="Tag landscape: {tagCount} tags across {taggedPeople} people, sized by how many carry each"
    ></svg>
  </div>
{/if}

<style>
  .tag-canvas { overflow: auto; max-height: max(480px, calc(100svh - 280px)); border-radius: var(--radius); }
  svg { min-height: calc(var(--rows) * 155px); }
  @media(max-width: 920px) { svg { min-height: calc(var(--count) * 50px); } }
  @media(max-width: 540px) { svg { min-height: calc(var(--count) * 105px); } }
</style>
