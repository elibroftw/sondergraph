<script lang="ts">
  import { tick } from 'svelte'
  import { geoEquirectangular, geoPath, geoGraticule10, pointer, select, zoom, zoomIdentity, type ZoomBehavior } from 'd3'
  import { feature } from 'topojson-client'
  import type { Topology, GeometryCollection } from 'topojson-specification'
  import Avatar from './Avatar.svelte'
  import Icon from './Icon.svelte'
  import { api, type NetworkPerson } from './api'
  import { contactCount, mapLevels, maxMapZoom, type MapMarker, type MapPlace, type PlacePin } from './mapClusters'

  let { people, onselect, reload }: {
    people: NetworkPerson[]
    onselect: (id: string) => void
    reload: () => Promise<void>
  } = $props()

  const projection = geoEquirectangular().scale(960 / (2 * Math.PI)).translate([480, 240])
  const path = geoPath(projection)
  const grid = path(geoGraticule10())
  const world = import('world-atlas/countries-110m.json').then(module => {
    const atlas = module.default as unknown as Topology<{ countries: GeometryCollection }>
    return path(feature(atlas, atlas.objects.countries))
  })

  let mapWidth = $state(0)
  let expanded = $state.raw(new Set<string>())
  let placeList: HTMLDivElement | undefined = $state()
  let chosen = $state('')
  let editing = $state(false)
  let lat = $state<number>()
  let lon = $state<number>()
  let busy = $state(false)
  let error = $state('')
  let svg: SVGSVGElement
  let transform = $state(zoomIdentity)
  let behavior: ZoomBehavior<SVGSVGElement, unknown>

  const groups = $derived.by(() => {
    const locations = new Map<string, MapPlace>()
    for (const person of people) {
      for (const location of person.locations) {
        const key = location.place.trim().toLowerCase()
        const group = locations.get(key) ?? { name: location.place, point: location.coordinates, contacts: [] as NetworkPerson[] }
        if (group.contacts.at(-1)?.id !== person.id) group.contacts.push(person)
        locations.set(key, group)
      }
    }
    return [...locations.values()].sort((a, b) => b.contacts.length - a.contacts.length || a.name.localeCompare(b.name))
  })
  const missing = $derived(people.filter(person => !person.locations.length))
  const pins = $derived(groups.flatMap(group => {
    if (!group.point) return []
    const xy = projection([group.point.longitude, group.point.latitude])
    return xy ? [{ group, x: xy[0], y: xy[1] }] : []
  }))

  const pixelsPerUnit = $derived((mapWidth || 960) / 960)
  const levels = $derived(mapLevels(pins, pixelsPerUnit))
  const level = $derived(Math.max(0, Math.min(levels.length - 1, Math.floor(Math.log2(transform.k)))))
  const markers = $derived(levels[level].filter(m => {
    const x = transform.applyX(m.x)
    const y = transform.applyY(m.y)
    return x >= 0 && x <= 960 && y >= 0 && y <= 480
  }))
  const mapped = $derived(contactCount(pins))
  // Resolve the selection against the live pins so filters and pin edits also
  // update the place list. A selected group stays visible as its markers split.
  const breakdown = $derived(pins.filter(pin => expanded.has(pin.group.name)))
  const grouped = $derived(breakdown.length > 1)
  const active = $derived(breakdown.length === 1 ? breakdown[0].group : groups.find(g => g.name === chosen) ?? groups[0])
  const total = $derived(contactCount(breakdown))
  const shared = $derived(total < breakdown.reduce((sum, p) => sum + p.group.contacts.length, 0))

  // Try each label below and above its pin, reserving space for all markers first.
  // Use screen coordinates so text stays the same size throughout the zoom.
  const labels = $derived.by(() => {
    if (!level || !mapWidth) return []
    const spots = markers.map(m => ({
      x: transform.applyX(m.x) * pixelsPerUnit, y: transform.applyY(m.y) * pixelsPerUnit,
      radius: m.pins.length > 1 ? 23 : 19, pins: m.pins,
    }))
    const taken = spots.map(p => ({ x: p.x, y: p.y, w: p.radius, h: p.radius }))
    const result = []
    for (const spot of spots) {
      if (spot.pins.length > 2) continue
      const name = spot.pins.map(p => p.group.name).join(' · ')
      if (name.length > 28) continue
      const w = name.length * 4 + 6
      const x = Math.max(w, Math.min(mapWidth - w, spot.x))
      for (const offset of [spot.radius + 12, -spot.radius - 12]) {
        const y = spot.y + offset
        if (y < 10 || y > mapWidth / 2 - 10) continue
        if (taken.some(b => Math.abs(x - b.x) < w + b.w && Math.abs(y - b.y) < 10 + b.h)) continue
        taken.push({ x, y, w, h: 10 })
        result.push({ name, x, y })
        break
      }
    }
    return result
  })

  function choose(group: MapPlace) {
    expanded = new Set()
    chosen = group.name
    error = ''
    editing = false
  }

  function focusMap(x: number, y: number, scale: number) {
    const target = zoomIdentity.translate(480, 240).scale(scale).translate(-x, -y)
    const bounded = behavior.constrain()(target, [[0, 0], [960, 480]], behavior.translateExtent())
    const canvas = select(svg).interrupt()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      behavior.transform(canvas, bounded)
    } else {
      canvas.transition().duration(350).call(behavior.transform, bounded)
    }
  }

  function openMarker(marker: MapMarker, keyboard = false) {
    if (marker.pins.length === 1) {
      choose(marker.pins[0].group)
      return
    }

    // Coincident places cannot be separated at any scale. Show the list in place.
    if (marker.pins.some(p => p.x !== marker.x || p.y !== marker.y)) {
      focusMap(marker.x, marker.y, marker.splitZoom)
    }
    if (editing) return
    expanded = new Set(marker.pins.map(p => p.group.name))
    error = ''
    if (keyboard) void tick().then(() => placeList?.querySelector('button')?.focus())
  }

  function openPlace(pin: PlacePin) {
    choose(pin.group)
    // A row may be part of a tighter group. Find the first level that isolates
    // this pin, or just its inseparable neighbours at the same coordinates.
    const separate = levels.findIndex(layer => layer.some(m =>
      m.pins.includes(pin) && m.pins.every(p => p.x === pin.x && p.y === pin.y)))
    focusMap(pin.x, pin.y, Math.max(transform.k, separate < 0 ? maxMapZoom : 2 ** separate))
  }

  function reset() {
    expanded = new Set()
    behavior.transform(select(svg), zoomIdentity)
  }

  function edit() {
    const place = active
    choose(place)
    lat = place.point?.latitude
    lon = place.point?.longitude
    editing = true
  }

  async function save() {
    if (lat == null || lon == null) return
    busy = true
    try {
      await api.setCoordinates(chosen, lat, lon)
      editing = false
      await reload()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }

  $effect(() => {
    behavior = zoom<SVGSVGElement, unknown>().scaleExtent([1, maxMapZoom])
      .translateExtent([[0, 0], [960, 480]])
      .on('zoom', event => { transform = event.transform })
    const canvas = select(svg)
    canvas.call(behavior).on('click.place', event => {
      if (!editing || event.defaultPrevented) return
      const coords = projection.invert?.(transform.invert(pointer(event, svg)))
      if (coords) {
        lon = +coords[0].toFixed(5)
        lat = +coords[1].toFixed(5)
      }
    })
    return () => { canvas.interrupt().on('.zoom', null).on('.place', null) }
  })
</script>

<div class="layout">
  <div>
    <div class="ocean" class:placing={editing} bind:clientWidth={mapWidth}>
      <svg bind:this={svg} viewBox="0 0 960 480" role="group" aria-label="Map of contact locations">
        <g transform={transform.toString()}>
          <path d={grid} fill="none" stroke="var(--border)" stroke-width=".55" vector-effect="non-scaling-stroke" />
          {#await world then countries}
            <path d={countries} fill="var(--land)" stroke="var(--panel)" stroke-width=".7" vector-effect="non-scaling-stroke" />
          {:catch}<text x="28" y="30" fill="var(--text)">Map boundaries unavailable</text>{/await}
          {#each markers as marker (marker.pins[0].group.name)}
            {@const cluster = marker.pins.length > 1}
            {@const current = marker.pins.some(p => grouped ? expanded.has(p.group.name) : p.group === active)}
            {@const label = marker.count.toLocaleString() + (marker.count === 1 ? ' contact' : ' contacts')}
            {@const description = cluster
              ? label + ' across ' + marker.pins.length + ' places'
              : marker.pins[0].group.name + ', ' + label}
            {@const radius = cluster ? 18 : 14}
            <g class="pin" class:cluster class:current
              transform={`translate(${marker.x},${marker.y}) scale(${1 / (pixelsPerUnit * transform.k)})`}
              role="button" tabindex="0" aria-label={description + (cluster ? '. Show places' : '')}
              onclick={event => { event.stopPropagation(); openMarker(marker) }}
              onkeydown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  openMarker(marker, true)
                }
              }}>
              <title>{description}{cluster ? ' · Select to see places' : ''}</title>
              {#if cluster || current}<circle r={radius + 5} opacity=".28" />{/if}
              {#if cluster}<circle r={radius + 3} fill="none" stroke="currentColor" stroke-width="1.5" />{/if}
              <circle r={radius} stroke="var(--panel)" stroke-width="2" />
              <text text-anchor="middle" dy=".35em"
                font-size={Math.min(14, (radius * 2.5) / String(marker.count).length)}>{marker.count}</text>
            </g>
          {/each}
          {#if editing && lon != null && lat != null}
            {@const xy = projection([lon, lat])}
            {#if xy}<circle cx={xy[0]} cy={xy[1]} r={9 / (pixelsPerUnit * transform.k)} fill="var(--magenta)" pointer-events="none" />{/if}
          {/if}
        </g>
        <g class="city-labels" transform={`scale(${1 / pixelsPerUnit})`} aria-hidden="true">
          {#each labels as label}
            <text x={label.x} y={label.y} dy=".35em">{label.name}</text>
          {/each}
        </g>
      </svg>
      <div class="controls">
        <button aria-label="Zoom in" onclick={() => behavior.scaleBy(select(svg), 2) }><Icon name="plus" size={16} /></button>
        <button aria-label="Zoom out" onclick={() => behavior.scaleBy(select(svg), .5) }><Icon name="minus" size={16} /></button>
        <button onclick={reset}><Icon name="fit" size={15} />Reset</button>
      </div>
    </div>
    <div class="graph-caption">
      <span>{mapped.toLocaleString()} {mapped === 1 ? 'contact' : 'contacts'} mapped · {pins.length} of {groups.length} {groups.length === 1 ? 'place' : 'places'} · {missing.length} {missing.length === 1 ? 'contact' : 'contacts'} without a location</span>
      {#if markers.some(m => m.pins.length > 1)}
        <span class="hint">Select a ring to see the places in it.</span>
      {/if}
      <span>Natural Earth</span>
    </div>
    {#if missing.length}
      <details>
        <summary>Contacts without a location</summary>
        {#each missing as person}
          <button class="contact" onclick={() => onselect(person.id)}>{person.name}</button>
        {/each}
      </details>
    {/if}
  </div>
  <section class="locations" aria-label="Places">
    {#if active}
      <label><span>Place</span>
        <select value={grouped ? '' : active.name} disabled={busy}
          onchange={event => choose(groups.find(group => group.name === event.currentTarget.value)!)}>
          {#if grouped}<option value="" disabled>{breakdown.length} grouped places</option>{/if}
          {#each groups as group}
            <option value={group.name}>{group.name} ({group.contacts.length}){group.point ? '' : ' · unplaced'}</option>
          {/each}
        </select>
      </label>
      {#if grouped}
        <div class="breakdown">
          <div class="group-heading">
            <strong aria-live="polite">{total.toLocaleString()} {total === 1 ? 'contact' : 'contacts'}</strong>
            <button aria-label="Close place group" onclick={() => (expanded = new Set())}><Icon name="close" size={16} /></button>
          </div>
          {#if shared}<p>People linked to several places count once in the total.</p>{/if}
          <div bind:this={placeList} role="group" aria-label="Places in this group">
            {#each breakdown as pin (pin.group.name)}
              <button class="place-person" onclick={() => openPlace(pin)}>
                <Icon name="pin" size={16} />
                <span>{pin.group.name}</span>
                <strong>{pin.group.contacts.length.toLocaleString()}</strong>
                <Icon name="right" size={15} />
              </button>
            {/each}
          </div>
        </div>
      {:else}
        {#if editing && active.name === chosen}
          <form onsubmit={e => { e.preventDefault(); save() }}>
            <p>Click the map or enter coordinates. This updates the place for everyone in this workspace.</p>
            <label>Latitude<input type="number" required min="-90" max="90" step="any" bind:value={lat} /></label>
            <label>Longitude<input type="number" required min="-180" max="180" step="any" bind:value={lon} /></label>
            <button disabled={busy} class="primary">Save pin</button>
            <button type="button" disabled={busy} onclick={() => (editing = false)}>Cancel</button>
          </form>
        {:else}
          <button class="edit-pin" onclick={edit}><Icon name="edit" size={15} />{active.point ? 'Edit pin' : 'Place on map'}</button>
        {/if}
        {#if error}<p role="alert" class="note-error">{error}</p>{/if}
        <h3><Icon name="pin" size={17} />{active.name}</h3>
        {#each active.contacts as person}
          <button class="place-person" onclick={() => onselect(person.id)}>
            <Avatar name={person.name} size={30} />
            <span>{person.name}</span>
            <Icon name="right" size={15} />
          </button>
        {/each}
      {/if}
    {:else}
      <p>Add a location on a contact’s page to place it on this map.</p>
    {/if}
  </section>
</div>

<style>
  .layout { display: grid; grid-template-columns: minmax(0,1fr) clamp(254px,22vw,320px); gap: 20px; }
  .ocean {
    --land: light-dark(#b0bfdc,#484f6a);
    position: relative; overflow: hidden; border-radius: var(--radius); border: 1px solid var(--border);
    background: light-dark(#edf3ff,#181f32); cursor: grab;
  }
  .placing { cursor: crosshair; }
  svg { display: block; width: 100%; touch-action: none; }
  .controls { position: absolute; top: 12px; left: 12px; display: flex; gap: 4px; }
  .controls button { padding: 7px 9px; box-shadow: var(--shadow-panel); font-size: 12px; }
  .pin { cursor: pointer; color: var(--accent); fill: currentColor; }
  .pin:focus:not(:focus-visible) { outline: none; }
  .cluster { cursor: zoom-in; }
  .city-labels {
    pointer-events: none; text-anchor: middle; font-size: 12px; font-weight: 750;
    fill: var(--text); paint-order: stroke; stroke: var(--panel); stroke-width: 3.5px; stroke-linejoin: round;
  }
  .hint { display: inline-flex; align-items: center; gap: 8px; }
  .hint::before { content: ''; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); outline: 1px solid var(--accent); outline-offset: 2px; }
  .current, .pin:hover, .pin:focus { color: light-dark(#006d64, #5ee3c4); }
  .pin text { fill: var(--accent-contrast); font-weight: 800; }
  .group-heading { display: flex; align-items: center; justify-content: space-between; margin: 16px 0 8px; font-size: 17px; }
  .group-heading button { padding: 5px; color: var(--muted); }
  .breakdown p { font-size: 12px; color: var(--muted); margin: 0 0 12px; }
  .breakdown .place-person { padding-block: 12px; border-top: 1px solid var(--rule); border-radius: 0; }
  .breakdown .place-person strong { color: var(--accent); font-variant-numeric: tabular-nums; }
  .locations { padding: 18px; background: var(--panel); border-radius: var(--radius); border: 1px solid var(--border);
    max-height: 64vh; overflow: auto; overflow-wrap: anywhere; }
  label { display: block; font-size: 13px; color: var(--secondary); font-weight: 650; }
  input, select { display: block; width: 100%; margin: 6px 0 12px; color: var(--text); }
  .edit-pin { background: transparent; padding: 4px 0; border: none; color: var(--accent); }
  .edit-pin:hover { color: var(--accent-bright); }
  h3 { display: flex; align-items: center; gap: 7px; font-size: 16px; padding-top: 20px; margin: 15px 0 8px; border-top: 1px solid var(--border); }
  h3 :global(svg) { color: var(--accent); }
  .place-person { width: 100%; padding: 8px 5px; text-align: left; border: none; gap: 10px; }
  .place-person span { flex: 1; }
  .contact { margin: 3px; }
  details { margin-top: 15px; font-size: 13px; }
  summary { margin-bottom: 10px; }
  @media(max-width: 780px) {
    .layout { grid-template-columns: minmax(0,1fr); }
    .controls { position: static; padding: 6px; border-top: 1px solid var(--border); }
  }
</style>
