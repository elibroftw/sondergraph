<script lang="ts">
  import type { Snippet } from 'svelte'
  import Icon from './Icon.svelte'

  let { ids, nameOf, children }: {
    ids: Set<string>
    nameOf: (id: string) => string
    children: Snippet
  } = $props()
</script>

<div class="relationship-path">
  <ol aria-label="Relationship path" aria-live="polite" aria-atomic="true">
    {#each [...ids] as id, i (id)}
      <li>
        {#if i}<Icon name="right" size={14} />{/if}
        <span>{i ? nameOf(id) : 'You'}</span>
      </li>
    {/each}
  </ol>
  {@render children()}
</div>

<style>
  .relationship-path, ol, li { display:flex; align-items:center; gap:6px; flex-wrap:wrap }
  .relationship-path { padding:10px 16px; border-top:1px solid var(--border); gap:10px; background:var(--panel) }
  ol { flex:1 1 240px; padding:0; margin:0; font-size:13px; list-style:none; font-weight:600; color:var(--secondary) }
  li { flex-wrap:nowrap; min-width:0; overflow-wrap:anywhere }
  li:first-child, li:last-child { font-weight:750; color:var(--accent-bright) }
  li :global(svg) { flex:none; color:var(--muted) }
  .relationship-path :global(button) { font-size:12px; padding:7px 10px }
</style>
