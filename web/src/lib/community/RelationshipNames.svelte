<script lang="ts">
  import { tick } from 'svelte'
  import Icon from '../Icon.svelte'
  import { community, type Session } from './model'
  import { familyRelationships } from './kinship'
  import { commonRelationships, marathiNames, portugueseNames, relationshipTitle,
    roleKey, validPath, validRelationshipNames } from './relationshipNames'

  let {session,reload}: {session:Session; reload:()=>Promise<void>} = $props()
  let editing = $state(false)
  let busy = $state(false)
  let error = $state('')
  let saved = $state(false)
  let draft = $state<Record<string,string>>({})
  let form = $state<HTMLFormElement>()
  const count = $derived(Object.keys(session.relationshipNames ?? {}).length)
  const treeKeys = $derived.by(() => {
    const keys = new Set(commonRelationships)
    for (const path of familyRelationships(session).descriptions.values()) {
      const key = path.map(roleKey).join('.')
      if (validPath(key)) keys.add(key)
    }
    return [...keys]
  })
  const options = $derived(treeKeys.filter(key => !Object.hasOwn(draft,key)))

  function edit() {
    draft = {...session.relationshipNames}
    error = ''
    editing = true
    saved = false
  }

  async function add(key: string) {
    if (!key) return
    draft[key] = ''
    await tick()
    form?.querySelector<HTMLInputElement>('input[name="' + key + '"]')?.focus()
  }

  async function save() {
    if (busy) return
    const names = Object.fromEntries(Object.entries(draft).map(([k,v]) => [k,v.trim()]).filter(([,v]) => v))
    if (!validRelationshipNames(names)) {
      error = 'Choose up to 100 relationships and use 1–48 characters per name.'
      return
    }
    busy = true
    try {
      await community('relationship-names',names)
      await reload()
      editing = false
      saved = true
    } catch (e) { error = e instanceof Error ? e.message : 'Could not save relationship names.' }
    finally { busy = false }
  }
</script>

<section aria-label="Relationship names">
  <div class="heading">
    <div>
      <h3>Relationship names</h3>
      <small role="status">{saved ? 'Saved · ' : ''}{count ? count + (count === 1 ? ' custom name' : ' custom names') : 'English only'}</small>
    </div>
    {#if !editing}
      <button aria-label="Edit relationship names" onclick={edit}><Icon name="edit" size={15}/>Edit</button>
    {/if}
  </div>
  {#if editing}
    <form bind:this={form} onsubmit={e=>{e.preventDefault(); void save()}}>
      <p>Show your family’s words alongside English for everyone in this tree. Each person sees their own relationship.</p>
      <div class="manage-actions">
        <button type="button" onclick={()=>draft={...draft,...marathiNames}}>Use Marathi terms</button>
        <button type="button" onclick={()=>draft={...draft,...portugueseNames}}>Use Portuguese terms</button>
      </div>
      <small>Presets fill in aunts, uncles and their spouses. You can change any spelling or leave a name blank for English.</small>
      {#each Object.keys(draft) as key (key)}
        {@const title = relationshipTitle(key)}
        <div class="term">
          <label><span>{title}</span><input name={key} maxlength="48" autocomplete="off" dir="auto"
            placeholder="Family name for this relationship" bind:value={draft[key]}/></label>
          <button type="button" aria-label={'Remove name for ' + title} onclick={()=>delete draft[key]}><Icon name="close" size={16}/></button>
        </div>
      {/each}
      {#if options.length}
        <label>Add a relationship
          <select value="" onchange={e=>{void add(e.currentTarget.value); e.currentTarget.value=''}}>
            <option value="">Choose a relationship…</option>
            {#each options as key}<option value={key}>{relationshipTitle(key)}</option>{/each}
          </select>
        </label>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
      <div class="manage-actions">
        <button class="primary" disabled={busy}>Save names</button>
        <button type="button" disabled={busy} onclick={()=>editing=false}>Cancel</button>
        {#if Object.keys(draft).length}
          <button class="reset" type="button" disabled={busy} onclick={()=>draft={}}>Clear all</button>
        {/if}
      </div>
    </form>
  {/if}
</section>

<style>
  section { padding:18px 0; border-bottom:1px solid var(--rule) }
  .heading,.term { display:flex; gap:10px; align-items:center; justify-content:space-between }
  .heading h3 { margin:0 0 3px }
  form { grid-template-columns:minmax(0,1fr) }
  form p { font-size:14px }
  .term label { flex:1; grid-template-columns:1fr 1fr; align-items:center }
  .term button { padding:9px }
  .reset { margin-left:auto }
  @media(max-width:540px) {
    .term { align-items:flex-end }
    .term label { grid-template-columns:minmax(0,1fr) }
    .manage-actions button { padding:8px 10px; font-size:12px }
  }
</style>
