<script lang="ts">
  import { tick } from 'svelte'
  import Avatar from '../Avatar.svelte'
  import Icon from '../Icon.svelte'
  import { community, type Session } from './model'
  import { canMarry, selectedChildren } from './familyLinks'
  import SharedChildren from './SharedChildren.svelte'
  import { cleanMilestone, type Milestone, type MilestoneLink } from './milestones'

  let {session,reload}:{session:Session; reload:()=>Promise<void>} = $props()
  const kinds = ['Marriage','Engagement','Anniversary','First meeting','Reunion','Adoption']
  const months = Array.from({length:12},(_,i)=>new Date(2000,i,1).toLocaleString(undefined,{month:'long'}))
  let dialog:HTMLDialogElement
  let form: HTMLFormElement
  let original = $state<Milestone>()
  let first = $state('')
  let second = $state('')
  let kind = $state('')
  let title = $state('')
  let year = $state('')
  let month = $state('')
  let day = $state('')
  let place = $state('')
  let story = $state('')
  let media = $state<MilestoneLink[]>([])
  let error = $state('')
  let busy = $state(false)
  let connect = $state(true)
  const offerMarriage = $derived(!original && kind === 'Marriage' && !!second && canMarry(session.links,first,second))
  const name = $derived(session.people.find(p=>p.id===first)?.profile.name ?? '')
  const others = $derived(session.people.filter(p=>p.id!==first).sort((a,b)=>a.profile.name.localeCompare(b.profile.name)))
  const connected = $derived(new Set(session.links.filter(l=>l.from===first || l.to===first)
    .map(l=>l.from===first ? l.to : l.from)))

  export async function open(personId:string, partnerId='', item?:Milestone) {
    if (!session.manager || busy) return
    first=personId
    second=partnerId
    original=item
    connect=true
    title=item?.title ?? 'Marriage'
    kind=kinds.includes(title) ? title : ''
    const parts=item?.date.split('-') ?? []
    year=parts[0] ?? ''
    month=parts[1] ?? ''
    day=parts[2] ?? ''
    place=item?.place ?? ''
    story=item?.story ?? ''
    media=item?.media.map(l=>({...l})) ?? []
    error=''
    await tick()
    dialog?.showModal()
  }

  async function save(remove=false) {
    if (busy || !session.manager) return
    if (remove && !confirm('Delete this milestone and its links from both profiles?')) return
    busy=true
    error=''
    try {
      const date = [year,month,day ? day.padStart(2,'0') : ''].filter(Boolean).join('-')
      const item = remove ? original : cleanMilestone({
        id:original?.id ?? '',firstId:first,secondId:second,title:kind || title,date,place,story,media
      })
      await community('milestone',{item,remove,connectMarriage:offerMarriage && connect,sharedChildren:selectedChildren(form)})
      await reload()
      dialog?.close()
    } catch (e) {
      error=e instanceof Error ? e.message : 'Unable to save the milestone.'
    } finally { busy=false }
  }

  async function addLink() {
    media.push({url:'',label:''})
    await tick()
    dialog.querySelector<HTMLInputElement>('.media-row:last-of-type input[type=url]')?.focus()
  }
</script>

<dialog bind:this={dialog} aria-labelledby="milestone-title" oncancel={e=>{if (busy) e.preventDefault()}}>
  <header>
    <h2 id="milestone-title">{original ? 'Edit milestone' : 'Add milestone'}</h2>
    <button aria-label="Close milestone" disabled={busy} onclick={()=>dialog.close()}><Icon name="close"/></button>
  </header>
  <form bind:this={form} onsubmit={e=>{e.preventDefault(); void save()}}>
    <div class="pair">
      <div class="person"><Avatar {name} size={32}/><strong>{name}</strong></div>
      <label>With
        <select aria-label="With" required bind:value={second}>
          <option value="">Choose another person</option>
          {#if connected.size}
            <optgroup label="Connections">
              {#each others.filter(p=>connected.has(p.id)) as p}<option value={p.id}>{p.profile.name}</option>{/each}
            </optgroup>
          {/if}
          {#if others.some(p=>!connected.has(p.id))}
            <optgroup label="Other family members">
              {#each others.filter(p=>!connected.has(p.id)) as p}<option value={p.id}>{p.profile.name}</option>{/each}
            </optgroup>
          {/if}
        </select>
      </label>
    </div>
    <div class="pair">
      <label>Milestone
        <select aria-label="Milestone" bind:value={kind} onchange={e=>{if (e.currentTarget.value==='' && kinds.includes(title)) title=''}}>
          {#each kinds as choice}<option>{choice}</option>{/each}
          <option value="">Other</option>
        </select>
      </label>
      {#if !kind}<label>Milestone title<input required maxlength="100" bind:value={title} placeholder="Started a family business" /></label>{/if}
    </div>
    {#if offerMarriage}
      <label class="family-check"><input type="checkbox" bind:checked={connect}/>Add a “Married to” connection in the tree</label>
      {#if connect}
        <SharedChildren people={session.people} links={session.links} from={first} to={second} kind="spouse"/>
      {/if}
    {/if}
    <fieldset>
      <legend>When</legend>
      <div class="date">
        <label>Year<input inputmode="numeric" maxlength="4" pattern={'[0-9]{4}'} placeholder="YYYY" bind:value={year}
          oninput={e=>{if(!e.currentTarget.value) month=day=''}} /></label>
        <label>Month<select aria-label="Month" disabled={year.length!==4} bind:value={month}
          onchange={e=>{if(!e.currentTarget.value) day=''}}>
          <option value="">Unknown</option>
          {#each months as m,i}<option value={String(i+1).padStart(2,'0')}>{m}</option>{/each}
        </select></label>
        <label>Day<input inputmode="numeric" disabled={!month} pattern={'[0-9]{1,2}'} maxlength="2" placeholder="DD" bind:value={day} /></label>
      </div>
    </fieldset>
    <label>Place<input maxlength="160" bind:value={place} placeholder="Venue, village or city" /></label>
    <label>Story<textarea rows="3" maxlength="3000" bind:value={story} placeholder="What do you remember about this day?"></textarea></label>
    <section>
      <div class="links-heading">
        <strong>Videos, photos and links</strong>
        <button type="button" disabled={media.length>=6} onclick={addLink}><Icon name="plus" size={14}/>Add link</button>
      </div>
      {#each media as link,i (link)}
        <div class="media-row">
          <label>Link {i+1}<input type="url" required maxlength="2048" placeholder="https://…" bind:value={link.url} /></label>
          <label>Label {i+1}<input maxlength="80" placeholder="Wedding video" bind:value={link.label} /></label>
          <button type="button" aria-label={'Remove link '+(i+1)} onclick={()=>media.splice(i,1)}><Icon name="close" size={16}/></button>
        </div>
      {/each}
    </section>
    <small>Visible on both profiles to everyone with tree access. Editing or deleting a milestone leaves tree connections in place.</small>
    {#if error}<div role="alert">{error}</div>{/if}
    <div class="actions">
      {#if original}<button class="remove" type="button" disabled={busy} onclick={()=>save(true)}>Delete milestone</button>{/if}
      <button type="button" disabled={busy} onclick={()=>dialog.close()}>Cancel</button>
      <button class="primary" disabled={busy || !second || (!kind && !title.trim())}>Save milestone</button>
    </div>
  </form>
</dialog>

<style>
  dialog { width:min(94vw,570px); max-height:92svh; padding:clamp(16px,3vw,26px); background:var(--panel);
    border:1px solid var(--border); border-radius:var(--radius); color:var(--text); overflow-wrap:anywhere }
  dialog::backdrop { background:#0009 }
  header,.actions,.person,.links-heading { display:flex; align-items:center; justify-content:space-between; gap:10px }
  header button,.media-row button { padding:8px }
  .person { justify-content:flex-start; min-width:0; padding-top:20px }
  form { display:grid; gap:15px; margin-top:15px; grid-template-columns:minmax(0,1fr) }
  .pair,.media-row,.date { display:grid; gap:10px; align-items:end; grid-template-columns:repeat(2,minmax(0,1fr)) }
  .pair:first-child { align-items:center }
  .date { grid-template-columns:1fr 1.6fr .8fr }
  fieldset { border:0; margin:0; padding:0; min-width:0 }
  legend { padding:0; font-weight:700; margin-bottom:8px }
  .links-heading,legend { font-size:14px }
  .links-heading button { padding:7px 9px; font-size:12px; flex:none }
  .media-row { grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) auto; margin-top:12px }
  textarea { resize:vertical; padding:10px; line-height:1.5; background:var(--panel-raised); color:inherit; font:inherit;
    border:1px solid var(--border); border-radius:8px; width:100% }
  input:disabled,select:disabled { opacity:.55 }
  .actions { justify-content:flex-end; flex-wrap:wrap }
  .remove { margin-right:auto; color:var(--danger) }
  @media(max-width:520px) {
    .pair { grid-template-columns:minmax(0,1fr) }
    .person { padding-top:0 }
    .media-row { grid-template-columns:minmax(0,1fr) auto }
    .media-row button { grid-area:1 / 2 / 3 / 3; align-self:center }
    .actions button { font-size:12px; padding:8px 10px }
  }
</style>
