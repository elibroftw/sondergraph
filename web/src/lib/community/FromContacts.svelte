<script lang="ts">
  import { onMount } from 'svelte'
  import { api } from '../api'
  import Avatar from '../Avatar.svelte'
  import { community, relations, type FamilyContact, type Person } from './model'

  let {people, initial, focus, ondone, oncancel}: {
    people:Person[]; initial?:FamilyContact; focus:string
    ondone:(id:string)=>void; oncancel:()=>void
  } = $props()
  let query = $state('')
  let results = $state<FamilyContact[]>([])
  let selected = $state<FamilyContact>()
  let fileContacts = $state<FamilyContact[]>()
  let name = $state(''), phone = $state(''), relation = $state(''), relativeId = $state('')
  let error = $state(''), loading = $state(false), busy = $state(false)
  const duplicate = $derived(people.find(p=>p.profile.name.trim().toLowerCase()===name.trim().toLowerCase()
    || (phone && p.profile.whatsApp === phone.replace(/[ ()-]/g,''))))
  const relative = $derived(people.find(p=>p.id===relativeId))
  onMount(()=>{
    relativeId=focus
    if (initial) choose(initial)
  })

  $effect(()=>{
    if (selected) return
    const term = query.trim(), source = fileContacts
    const controller = new AbortController()
    const {signal} = controller
    loading = true
    results = []
    const timer = setTimeout(async ()=>{
      try {
        const matches = source ? source.filter(p=>p.name.toLowerCase().includes(term.toLowerCase()) ||
          p.phones.some(n=>n.includes(term))) :
          (await api.people(term,'all','all','all',false,signal)).people.filter(p=>p.kind==='person' && !p.notAContact)
        if (!signal.aborted) results=matches.slice(0,40).map(({name,phones})=>({name,phones}))
      } catch { if (!signal.aborted) error='Could not search private contacts.' }
      finally { if (!signal.aborted) loading=false }
    },term ? 150 : 0)
    return ()=>{ controller.abort();clearTimeout(timer) }
  })

  function choose(contact?:FamilyContact) {
    selected=contact
    name=contact?.name ?? ''
    phone=error=''
  }
  // A separate desktop or phone address book can be searched locally without
  // uploading an entire vCard export to the family site.
  async function readFile(file?:File) {
    if (!file) return
    error=''
    try {
      if (file.size>16*1024*1024) throw new Error('Choose a vCard under 16 MiB.')
      const text=(await file.text()).replace(/\r?\n[ \t]/g,'')
      const contacts:FamilyContact[]=[]
      for (const card of text.split(/BEGIN:VCARD/i).slice(1)) {
        const fields=card.split(/\r?\n/)
        const field=(key:string)=>fields.filter(s=>s.split(/[;:]/)[0].toUpperCase().split('.').pop()===key)
          .map(line=>line.slice(line.indexOf(':')+1).trim().replace(/\\([\\,;])/g,'$1')).filter(Boolean)
        const label=field('FN')[0]
        if (label) contacts.push({name:label,phones:field('TEL').map(n=>n.replace(/^tel:/i,''))})
      }
      if (!contacts.length) throw new Error('No named contacts in this file.')
      fileContacts=contacts
      query=''
    } catch(e) { error=e instanceof Error?e.message:'Cannot read the file.' }
  }
  async function save(event:SubmitEvent) {
    event.preventDefault()
    if (busy || !selected || duplicate || !relative || !relation) return
    busy=true
    error=''
    try {
      const result=await community<{id:string}>('from-contact',{name,whatsApp:phone,relativeId,relation})
      ondone(result.id)
    } catch(e) {error=e instanceof Error?e.message:'Could not add this relative.'}
    finally {busy=false}
  }
</script>

<section class="family-card">
  <div class="title"><h2>Add from contacts</h2><button disabled={busy} onclick={oncancel}>Cancel</button></div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if selected}
    <form onsubmit={save}>
      <div class="title">
        <strong>{selected.name}</strong>
        <button type="button" onclick={()=>choose()}>Change contact</button>
      </div>
      <label>Name in the tree<input required maxlength="100" bind:value={name} /></label>
      {#if selected.phones.length}
        <label>Share as WhatsApp
          <select bind:value={phone}>
            <option value="">Keep numbers private</option>
            {#each selected.phones as number}<option value={number}>{number}</option>{/each}
          </select>
        </label>
        {#if phone}<label>International number<input required type="tel" bind:value={phone} /></label>{/if}
      {/if}
      <div class="family-pair">
        <label>Relationship<select aria-label="Relationship" required bind:value={relation}>
          <option value="">Choose relationship</option>
          {#each Object.entries(relations) as [key,label]}<option value={key}>{label}</option>{/each}
        </select></label>
        <label>Related to<select aria-label="Related to" required bind:value={relativeId}>
          {#each people as p}<option value={p.id}>{p.profile.name}</option>{/each}
        </select></label>
      </div>
      {#if duplicate}
        <p role="alert">{duplicate.profile.name} is already in the tree. Use New connection to link them, or give a different person a distinct name.</p>
      {:else if relation && relative}
        <p><strong>{name}</strong> · {relations[relation]} of <strong>{relative.profile.name}</strong></p>
      {/if}
      <small>Only the name, relationship and any WhatsApp number you choose will be shared. This creates a profile without sending an invitation or granting access.</small>
      <button class="primary" disabled={!!duplicate || !name.trim() || !relative || !relation || busy}>Add to tree</button>
    </form>
  {:else}
    <p>Search {fileContacts?'the selected file':'your private workspace'} and choose one person.</p>
    <label>Search contacts<input type="search" bind:value={query} placeholder="Name or phone number" /></label>
    <div class="matches" aria-busy={loading}>
      {#each results as contact}
        <button onclick={()=>choose(contact)}>
          <Avatar name={contact.name} size={32}/>
          <span>{contact.name}{#if contact.phones[0]}<small>{contact.phones[0]}</small>{/if}</span>
        </button>
      {:else}<p>{loading?'Searching…':'No matching contacts.'}</p>{/each}
    </div>
    {#if results.length===40}<small>Showing the first 40 matches. Type more to narrow the results.</small>{/if}
    {#if fileContacts}
      <button onclick={()=>{fileContacts=undefined;query=''}}>Search private workspace</button>
    {:else}
      <label>Use another address book (.vcf)
        <input type="file" accept=".vcf,text/vcard" onchange={e=>readFile(e.currentTarget.files?.[0])} />
      </label>
      <small>The file stays on this device. Only the profile you confirm is added.</small>
    {/if}
  {/if}
</section>

<style>
  .title {display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .matches {margin:12px 0;max-height:34svh;overflow:auto}
  .matches button {display:flex;justify-content:start;text-align:left;gap:14px;width:100%;padding:10px;border:0;border-bottom:1px solid var(--rule);border-radius:0}
  .matches button:hover {background:var(--accent-soft)}
  .matches span {min-width:0}
  .family-card small {margin-top:5px}
</style>
