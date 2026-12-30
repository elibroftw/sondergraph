<script lang="ts">
  import { connection, sharedParents } from './familyLinks'
  import type { Link, Person } from './model'

  let {links, people, from, to, kind, newName}: {
    links: Link[]; people: Person[]; from: string; to: string; kind: string; newName?: string
  } = $props()
  const suggestions = $derived((from && to) || newName ? sharedParents(links,connection(from,to,kind)) : [])
  const name = (id: string) => id ? people.find(p => p.id === id)?.profile.name : newName
</script>

{#if suggestions.length}
  <fieldset>
    <legend>Shared children</legend>
    <small>Keep only the parent links that apply. These count toward ancestry and access to family notes.</small>
    {#each suggestions as link (JSON.stringify([link.from,link.to]))}
      <label class="family-check">
        <input type="checkbox" name="sharedChildren" value={link.to} checked />
        Add {name(link.from)} as a parent of {name(link.to)}
      </label>
    {/each}
  </fieldset>
{/if}

<style>
  fieldset { min-width:0; margin:0; padding:10px 14px 14px; border:1px solid var(--border); border-radius:10px }
  legend { font-size:14px; font-weight:700 }
  label { margin-top:10px }
</style>
