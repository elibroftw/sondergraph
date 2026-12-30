<script lang="ts">
  import Icon from './Icon.svelte'

  let { tags, availableTags, busy, onadd }: {
    tags: string[]
    availableTags: string[]
    busy: boolean
    onadd: (value: string, existing: boolean) => Promise<boolean>
  } = $props()

  const id = $props.id()
  let value = $state('')
  let open = $state(false)
  let active = $state(-1)
  const key = (s: string) => s.trim().toLowerCase().replaceAll(' ', '-')
  const term = $derived(key(value))
  const assigned = $derived(new Set(tags.map(key)))
  const matches = $derived.by(() => {
    if (!open) return []
    const result = availableTags.filter(tag => !assigned.has(key(tag)) && key(tag).includes(term))
    // Keep frequency order within each group, with prefix matches first.
    return [...result.filter(t => key(t).startsWith(term)), ...result.filter(t => !key(t).startsWith(term))].slice(0, 6)
  })

  function close() {
    open = false
    active = -1
  }

  async function add(suggestion?: string) {
    if (busy) return
    const existing = suggestion ?? availableTags.find(t => t === value.trim())
      ?? availableTags.find(t => key(t) === term)
    const tag = existing ?? value.trim()
    if (!tag || assigned.has(key(tag))) return
    close()
    if (await onadd(tag, !!existing)) value = ''
  }

  function keydown(e: KeyboardEvent) {
    if (e.isComposing) return
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      close()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      void add(matches[active])
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      open = true
      if (!matches.length) return
      e.preventDefault()
      if (e.key === 'ArrowDown') active = (active + 1) % matches.length
      else active = active <= 0 ? matches.length - 1 : active - 1
      document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' })
    }
  }
</script>

<div class="inline-add">
  <input bind:value role="combobox" aria-label="Add a tag"
    aria-autocomplete="list" aria-controls={id} aria-expanded={matches.length > 0}
    aria-activedescendant={matches[active] ? id + '-' + active : undefined}
    placeholder="Add a tag…" autocomplete="off" readonly={busy}
    onfocus={() => open = true} onclick={() => open = true} onblur={close}
    oninput={() => { open = true; active = -1 }} onkeydown={keydown} />
  <button disabled={busy || !term || assigned.has(term)} onclick={() => add()}>Add</button>
</div>
{#if matches.length}
  <div class="tag-suggestions" {id} role="listbox" aria-label="Existing tags">
    {#each matches as tag, i (tag)}
      <button type="button" id={id + '-' + i} role="option" aria-selected={active === i} tabindex="-1"
        onmousedown={e => e.preventDefault()} onclick={() => add(tag)}>
        <Icon name="tag" size={14} />{tag}
      </button>
    {/each}
  </div>
{/if}

<style>
  .tag-suggestions {
    margin-top: 5px; border: 1px solid var(--border); border-radius: 9px;
    background: var(--panel-raised); padding: 4px;
  }
  .tag-suggestions button {
    display: flex; justify-content: start; width: 100%; padding: 8px; text-align: left;
    font-size: 13px; gap: 9px; background: transparent; border: none; border-radius: 6px;
  }
  .tag-suggestions button:hover, .tag-suggestions button[aria-selected="true"] {
    background: var(--accent-soft); color: var(--accent-bright);
  }
</style>
