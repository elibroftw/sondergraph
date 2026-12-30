<script lang="ts">
  import { onMount, type Snippet } from 'svelte'
  import Brand from '../Brand.svelte'
  import AccountMenu from './AccountMenu.svelte'
  import Avatar from '../Avatar.svelte'
  import Appearance from '../Appearance.svelte'
  import Icon from '../Icon.svelte'
  import SetupBack from '../SetupBack.svelte'
  import WorkspaceExit from '../WorkspaceExit.svelte'
  import Tree from './Tree.svelte'
  import AncestorNotes from './AncestorNotes.svelte'
  import MilestoneEditor from './MilestoneEditor.svelte'
  import Join from './Join.svelte'
  import Domain from './Domain.svelte'
  import FromContacts from './FromContacts.svelte'
  import { cousinDescription, isCousin } from '../cousins'
  import type { FamilyContact } from './model'
  import { familyHome } from '../server'
  import ProfileFields from './ProfileFields.svelte'
  import { community, communityAuthor, relations, relationshipLabel, relationTo, seedConfig, type Person, type Session, type Profile, type Link } from './model'
  import { inferredSiblings, selectedChildren } from './familyLinks'
  import SharedChildren from './SharedChildren.svelte'
  import RelationshipNames from './RelationshipNames.svelte'
  import Wiki from './Wiki.svelte'
  import './community.css'

  let { onhome, onworkspace, firstVisit, initialContact, oncontact, masthead, initialSettings }: {
    masthead?:Snippet<[Snippet]>; initialSettings?:boolean
    onhome?: () => void; onworkspace?: (owner:string,id?:string) => void; firstVisit?: boolean
    initialContact?:FamilyContact; oncontact?:(id:string)=>void
  } = $props()
  type Page = 'Tree' | 'Referrals' | 'Review' | 'Manage' | 'Settings' | 'Profile' | 'Contacts' | 'Wiki'
  let candidate = $state<FamilyContact>()
  let page = $state<Page>('Tree')
  let session = $state<Session>()
  let notes = $state<AncestorNotes>()
  let milestoneEditor = $state<MilestoneEditor>()
  let error = $state('')
  let notice = $state('')
  let focus = $state('')
  let busy = $state(false)
  let referral = $state<{phrase: string; id: string; expires: string}>()
  let editing = $state('')
  let draft = $state<Profile>({ name: '' })
  let from = $state('')
  let to = $state('')
  let kind = $state('parent')
  let phone = $state('')
  let password = $state('')
  let newPassword = $state('')
  let code = $state('')
  let challenge = $state('')
  const people = $derived([...(session?.people ?? [])].sort((a,b) => a.profile.name.localeCompare(b.profile.name)))
  const nameOf = (id?:string) => people.find(p => p.id === id)?.profile.name ?? 'Unknown'
  const genderOf = (id:string) => people.find(p => p.id === id)?.profile.gender ?? session?.contacts?.[id]?.gender
  function pages(s: Session): Page[] {
    if (s.preview) return ['Tree', 'Manage', 'Wiki', 'Settings']
    const allowed: Page[] = []
    if (s.features?.tree) allowed.push('Tree')
    if (s.features?.tree && (s.manager || Object.keys(s.history ?? {}).length)) allowed.push('Wiki')
    if (s.manager) allowed.push('Manage', 'Review')
    if (s.features?.referrals) allowed.push('Referrals')
    if (s.features?.profile || s.features?.accountSecurity) allowed.push('Settings')
    return allowed
  }
  function home(s: Session): Page {
    const allowed = pages(s)
    return allowed.find(p => p.toLowerCase() === s.defaultPage) ?? allowed[0] ?? 'Tree'
  }
  const labels = $derived(session ? pages(session) : [])

  async function reload() {
    error = ''
    try {
      const next = await community<Session>('session')
      if (next.status === 'approved' && session?.status !== 'approved') {
        if (next.personal && next.admin && firstVisit && onworkspace) {
          onworkspace(next.people.find(p=>p.id===next.myId)?.profile.name ?? next.author)
          return
        }
        page = initialSettings && pages(next).includes('Settings') ? 'Settings' : home(next)
        if (initialContact && next.admin) {
          candidate = initialContact
          page = 'Contacts'
        }
        phone = next.phone ?? ''
      }
      session = next
      if (!next.people.some(p => p.id === focus)) focus = next.myId || ''
      if (next.status !== 'approved') page = 'Tree'
      if (!next.people.some(p => p.id === from)) from = next.myId || ''
      if (!next.people.some(p => p.id === to)) to = ''
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      session = undefined
    }
  }
  onMount(() => { reload() })

  function go(next: Page) {
    error = notice = password = newPassword = code = challenge = ''
    referral = undefined
    phone = session?.phone ?? ''
    page = next
    if (next === 'Review' || next === 'Tree' || next === 'Referrals') void reload()
  }
  function edit(person?: Person) {
    editing = person?.id ?? ''
    draft = person ? { ...person.profile } : { name: '' }
    go('Profile')
  }

  async function run(task: () => Promise<void>) {
    if (busy) return
    busy = true
    error = notice = ''
    try { await task() }
    catch (e) { error = e instanceof Error ? e.message : String(e) }
    finally { busy = false }
  }

  function update(route: string, payload: unknown, message: string) {
    return run(async () => {
      await community(route, payload)
      await reload()
      notice = message
    })
  }
  function logout() {
    notes?.lock()
    void run(async () => {
      await community('auth/logout', {})
      location.replace(familyHome)
    })
  }
  function save(event: SubmitEvent) {
    event.preventDefault()
    void run(async () => {
      const result = await community<{id:string}>('profile', { id: editing, profile: draft, create: !editing })
      focus = result.id
      from = result.id
      await reload()
      page = editing ? (session?.features?.tree ? 'Tree' : 'Settings') : 'Manage'
      notice = editing ? 'Profile saved.' : 'Person added. Choose a connection below.'
    })
  }
  function link(edge: Pick<Link, 'from'|'to'|'kind'>, remove = false, sharedChildren?: string[]) {
    void update('connection', { link: edge, remove, sharedChildren }, remove ? 'Connection removed.' : 'Connection added.')
  }
  function savePassword(event: SubmitEvent) {
    event.preventDefault()
    void run(async () => {
      if (!challenge) {
        const result = await community<{challenge:string}>('auth/start', { phone, password, settings:true })
        challenge = result.challenge
        password = ''
      } else {
        await community('auth/check', { challenge, code, newPassword, settings:true })
        challenge = code = newPassword = ''
        await reload()
        notice = 'Password saved. Sign in with your phone, password and WhatsApp code.'
      }
    })
  }
</script>

{#snippet account()}
  {#if session?.status === 'approved'}
    {@const s = session}
    <AccountMenu name={nameOf(s.myId)} role={s.admin ? 'Administrator' : s.manager ? 'Trusted advisor' : undefined}
      onprofile={s.features?.profile ? () => edit(people.find(p=>p.id===s.myId)) : undefined}
      onsettings={labels.includes('Settings') ? () => go('Settings') : undefined}
      onlogout={s.preview ? undefined : logout} />
    {#if !onhome && page === home(s)}<WorkspaceExit />{/if}
  {/if}
{/snippet}

{#if masthead}
  {@render masthead(account)}
{:else if session?.status === 'approved'}
  <div class="masthead">
    <div class="mast-inner family-mast"><Brand />{@render account()}</div>
  </div>
{/if}
<div class="community">
  <main>
    <header class="page-head">
      <div class="workspace-heading">
        {#if session?.status === 'approved' && page !== home(session)}
          {@const start = home(session)}
          <SetupBack label={start === 'Tree' ? 'Back to family tree' : 'Back to ' + start} onhome={() => go(start)} />
        {:else if onhome}<SetupBack {onhome} />{/if}
        <div>
          <span class="family-kicker">{session?.preview ? 'Private family workspace' : 'Family community'}</span>
          <h1>{session?.name || 'Sondergraph'}</h1>
        </div>
      </div>
      {#if !onhome && session?.status !== 'approved'}<WorkspaceExit />{/if}
    </header>

    {#if error}<div class="family-message" role="alert">{error}</div>{/if}
    {#if notice}<div class="family-message" role="status">{notice}</div>{/if}
    {#if !session}
      {#if error}<button onclick={reload}>Try again</button> <button onclick={logout}>Sign out</button>
      {:else}<p>Opening the community…</p>{/if}
    {:else if session.status !== 'approved'}
      <Join {session} {reload} {logout} />
    {:else}
      {@const s = session}
      {#if s.features?.tree}
        {#key s.myId}<AncestorNotes session={s} bind:this={notes} />{/key}
        {#if s.manager}
          <MilestoneEditor session={s} bind:this={milestoneEditor} reload={async()=>{
            await reload()
            if (page === 'Manage' && !error) notice='Milestone saved. You can view it on either profile in the tree.'
          }} />
        {/if}
      {/if}
      {#if labels.length > 1}
      <nav class="view-tabs" aria-label="Family community">
        {#each labels.filter(label => label !== 'Settings') as label}
          <button aria-current={label === page ? 'page' : undefined} onclick={() => go(label)}>
            <Icon name={label === 'Tree' ? 'tree' : label === 'Wiki' ? 'history' : label === 'Referrals' ? 'link' : 'people'} size={17} />
            {label}{label === 'Review' && s.queue.length ? ' (' + s.queue.length + ')' : ''}
          </button>
        {/each}
        {#if s.admin && onworkspace && !s.preview}
          <button class="private-workspace" onclick={() => onworkspace?.(nameOf(s.myId))}>Private workspace</button>
        {/if}
      </nav>
      {/if}
      {#if !labels.length}
        <p>No member features are enabled. Contact the administrator for access.</p>
      {:else if page === 'Tree' && s.features?.tree}
        <Tree session={s} bind:focus {edit} onnotes={person=>notes?.open(person)}
          onmilestone={(first,second,item)=>milestoneEditor?.open(first,second,item)} oncontact={id => {
          if (onworkspace) onworkspace(nameOf(s.myId),id)
          else oncontact?.(id)
        }} addContact={person => {
          const destination = s.preview ? 'your personal contacts' : 'your private workspace'
          const shared = person.profile.whatsApp ? ' and their shared WhatsApp number' : ''
          if (confirm('Copy ' + person.profile.name + shared + ' into ' + destination + '?'))
            void update('add-contact', { id: person.id }, 'Added to ' + destination + '.')
        }} />
      {:else if page === 'Wiki' && s.features?.tree}
        <Wiki session={s} {reload} />
      {:else if page === 'Referrals' && s.features?.referrals}
        <section class="family-card">
          <span class="family-kicker">One use · 7 days</span>
          <h2>Invite a relative</h2>
          {#if !s.preview}
            <p>Send the link and referral code privately to one person. The first submitted application uses up the code, even if the administrator declines it.</p>
            <button class="primary" disabled={busy} onclick={() => run(async () => {
              referral = await community('referrals', {})
              await reload()
            })}>Create referral</button>
            {#if referral}
              <div class="invitation">
                <small>Copy this one-time code now. It starts with your first name.</small>
                <code>{referral.phrase}</code>
                <button onclick={() => run(async () => {
                  await navigator.clipboard.writeText(location.origin + familyHome + '\nSecret phrase: ' + referral!.phrase)
                  notice = 'Invitation copied.'
                })}>Copy invitation</button>
              </div>
            {/if}
          {/if}
          {#if s.referrals.length}<h3>Active referrals</h3>{/if}
          {#each s.referrals as r}
            <div class="family-row">
              <span>{nameOf(r.issuer)} · {r.id.slice(0,6)}<small>Expires {new Date(r.expires).toLocaleString()}</small></span>
              <button disabled={busy} onclick={() => {
                if (referral?.id === r.id) referral = undefined
                void update('revoke',{ id:r.id },'Referral revoked.')
              }}>Revoke</button>
            </div>
          {/each}
        </section>
      {:else if page === 'Review' && s.manager}
        <section class="family-card">
          <h2>Membership requests</h2>
          {#each s.queue as entry}
            {@const relativeName = entry.relativeId ? nameOf(entry.relativeId) : entry.newRelative + ' (new person)'}
            <article>
              <span class="family-kicker">{entry.verification} verified · {new Date(entry.submitted).toLocaleDateString()}</span>
              <h3>{entry.profile.name}</h3>
              <p>{[entry.profile.occupation, entry.profile.subregion, entry.profile.place, entry.profile.about].filter(Boolean).join(' · ')}</p>
              {#if isCousin(entry.relation)}
                <p>{cousinDescription(entry.relation,entry.profile.name,relativeName)}</p>
              {:else}
                <p>{relationTo(entry.relation,entry.profile.gender)} <strong>{relativeName}</strong></p>
              {/if}
              <p>Referred by {nameOf(entry.referrer)}</p>
              {#if entry.claimId}<p>Requests ownership of <strong>{nameOf(entry.claimId)}</strong>. Approval replaces that profile’s details.</p>{/if}
              <p>{entry.profile.whatsApp ?? ''} {entry.profile.messenger ?? ''}</p>
              <form onsubmit={e => {
                e.preventDefault()
                void update('review', { id:entry.id, approve:true, sharedChildren:selectedChildren(e.currentTarget) }, 'Membership approved.')
              }}>
                <SharedChildren {people} links={s.links} from={entry.claimId ?? ''} to={entry.relativeId ?? ''}
                  newName={entry.claimId ? relativeName : entry.profile.name} kind={entry.relation === 'partner' ? 'spouse' : entry.relation}/>
                <div class="manage-actions">
                  <button class="primary" disabled={busy}>{entry.relation === 'partner' ? 'Confirm marriage and approve' : 'Approve'}</button>
                  <button type="button" disabled={busy} onclick={() => update('review', { id:entry.id, approve:false }, 'Request declined.')}>Decline</button>
                </div>
              </form>
            </article>
          {:else}<p>No requests awaiting approval.</p>{/each}
          <button onclick={reload}>Refresh requests</button>
        </section>
      {:else if page === 'Contacts' && s.manager}
        <FromContacts {people} {focus} links={s.links} initial={candidate} privateAccess={s.admin} contacts={s.contacts} oncancel={() => go('Manage')}
          ondone={async id => {
            await reload()
            focus = from = id
            to = ''
            page = 'Tree'
            notice = 'Added to the family tree.'
          }}/>
      {:else if page === 'Manage' && s.manager}
        {@const role = s.roles?.[from]}
        <section class="manage">
          <div class="manage-heading">
            <div>
              <h2>People and relationships</h2>
              <p>Add relatives before they join. They can claim their profile when they apply.</p>
            </div>
            <div class="manage-actions">
              <button onclick={() => { candidate=undefined; go('Contacts') }}><Icon name="people" size={17} />From contacts</button>
              <button class="primary" onclick={() => edit()}><Icon name="plus" size={17} />Add person</button>
            </div>
          </div>

          <div class="manage-columns">
            <div class="family-card">
              <h3><Icon name="link" />New connection</h3>
              <form onsubmit={e => { e.preventDefault(); link({ from, to, kind }, false, selectedChildren(e.currentTarget)) }}>
                <label>Person<select bind:value={from} required>
                  {#each people as p}<option value={p.id}>{p.profile.name}</option>{/each}
                </select></label>
                <label>Relationship
                  <select bind:value={kind}>
                    {#each Object.keys(relations).filter(key => !['child','adopted-child'].includes(key)) as key}
                      <option value={key}>{relationshipLabel(key,genderOf(from))}</option>
                    {/each}
                  </select>
                </label>
                <label>{kind === 'spouse' ? 'Other person' : 'Of'}<select required bind:value={to}>
                  <option value="">Choose another person</option>
                  {#each people as p}<option disabled={p.id === from} value={p.id}>{p.profile.name}</option>{/each}
                </select></label>
                {#if isCousin(kind)}
                  <small>{to && from !== to ? cousinDescription(kind,nameOf(from),nameOf(to)) : 'Choose whose side of the family to record under “Of”.'}</small>
                {/if}
                <SharedChildren {people} links={s.links} {from} {to} {kind}/>
                <button class="primary" disabled={busy || !to || from === to}>Add connection</button>
              </form>
            </div>
            <div class="family-card">
              <h3><Icon name="people" />Connections for {nameOf(from)}</h3>
              {#each s.links.filter(edge => edge.from === from || edge.to === from) as edge}
                <div class="family-row">
                  <Avatar name={nameOf(edge.from)} />
                  <span>{nameOf(edge.from)}<small>{isCousin(edge.kind)
                    ? cousinDescription(edge.kind,nameOf(edge.from),nameOf(edge.to))
                    : relationTo(edge.kind,genderOf(edge.from)) + ' ' + nameOf(edge.to)}</small></span>
                  {#if edge.kind === 'partner'}
                    <button class="add-milestone" onclick={() => { to = edge.from === from ? edge.to : edge.from; kind = 'spouse' }}>Review marriage</button>
                  {/if}
                  <button class="add-milestone" aria-label={'Add milestone for '+nameOf(edge.from)+' and '+nameOf(edge.to)} title="Add milestone"
                    onclick={()=>milestoneEditor?.open(edge.from,edge.to)}><Icon name="calendar" size={16}/></button>
                  <button disabled={busy} onclick={() => { if (confirm('Remove this connection?')) link(edge, true) }}>Unlink</button>
                </div>
              {:else}<p>No connections yet.</p>{/each}
              {#each inferredSiblings(s.links,from) as sibling}
                <div class="family-row">
                  <Avatar name={nameOf(sibling)} />
                  <span>{nameOf(sibling)}<small>{relationshipLabel('sibling',genderOf(sibling))} · Shared parent</small></span>
                </div>
              {/each}
            </div>
          </div>
        </section>
        <section class="family-card">
          <h3>Membership</h3>
          <label>Family member<select aria-label="Family member" bind:value={from}>
            {#each people as p}<option value={p.id}>{p.profile.name}</option>{/each}
          </select></label>
          <p>{role === 'admin' ? 'Administrator' : role === 'advisor' ? 'Trusted advisor' : role === 'member' ? 'Member' : 'Unclaimed profile'}</p>
          {#if s.admin && (role === 'member' || role === 'advisor')}
            <small>Trusted advisors can review requests, edit family profiles and wiki pages, and manage connections. They can remove only people they added within the last 24 hours.</small>
            <button disabled={busy} onclick={() => {
              const promote = role === 'member'
              if (confirm((promote ? 'Make ' : 'Remove ') + nameOf(from) + (promote ? ' a trusted advisor?' : ' as a trusted advisor?')))
                void update('role', {id:from, role:promote ? 'advisor' : 'member'}, 'Role updated.')
            }}>{role === 'member' ? 'Make trusted advisor' : 'Return to member'}</button>
          {:else if !s.admin}
            <small>You can remove people you added within the last 24 hours.</small>
          {/if}
          {#if s.removable?.includes(from)}
            <button disabled={busy} onclick={() => {
              if (confirm('Remove ' + nameOf(from) + ' from the community? Their profile, access, connections, shared milestones and unused referrals will be removed.'))
                void update('remove-member', {id:from}, 'Removed from the community.')
            }}>Remove from community</button>
          {/if}
        </section>
        {#if s.admin && s.hub}<section class="family-card"><Domain /></section>{/if}
      {:else if page === 'Profile' && s.features?.profile}
        <section class="family-card">
          <h2>{editing ? 'Edit profile' : 'Add a person'}</h2>
          <form onsubmit={save}>
            <ProfileFields bind:profile={draft} subregions={s.subregions} />
            {#if s.manager && (!editing || !s.roles?.[editing])}
              <label class="family-check"><input type="checkbox" bind:checked={draft.deceased} />Deceased</label>
              <small>Descendants can leave encrypted notes on a deceased person’s profile.</small>
            {/if}
            <button class="primary" disabled={busy}>Save profile</button>
            <button type="button" onclick={() => go(home(s))}>Cancel</button>
          </form>
        </section>
      {:else if page === 'Settings'}
        <section class="family-card">
          <h2>Settings</h2>
          {#if s.features?.profile}
            {@const me = people.find(p => p.id === s.myId)}
            {#if me}
              <div class="settings-profile">
                <Avatar name={me.profile.name} size={40} />
                <strong>{me.profile.name}</strong>
                <button onclick={() => edit(me)}><Icon name="edit" size={15} />Edit profile</button>
              </div>
            {/if}
          {/if}
          {#if s.features?.tree}
            {#if s.admin}<RelationshipNames session={s} {reload} />{/if}
            <h3>Encrypted family notes</h3>
            <button onclick={()=>notes?.open()}><Icon name="lock" size={15}/>Manage notes key</button>
          {/if}
          <Appearance inline />
          {#if s.preview}
            <h3>Start a family site</h3>
            <p>This tree lives in your private workspace. Download it to seed a new family server. The file includes profiles, shared contact details, connections, relationship names, milestones and their links. Keep it private.</p>
            <a download="community.local.json" href={'data:application/json;charset=utf-8,' + encodeURIComponent(seedConfig(s))}>Download family configuration</a>
          {:else if s.features?.accountSecurity}
            <h3>{s.password ? 'Change password' : 'Add a password'}</h3>
            <p>Once enabled, sign in with your phone, password and a WhatsApp code every time. Facebook sign-in alone will no longer open your account.</p>
            <form onsubmit={savePassword}>
              {#if challenge}
                <label>WhatsApp code<input required autocomplete="one-time-code" inputmode="numeric" bind:value={code} /></label>
                <button disabled={busy} class="primary">Verify and save password</button>
                <button type="button" onclick={() => go('Settings')}>Start over</button>
              {:else}
                <label>Verification phone<input type="tel" required readonly={!!s.phone} placeholder="+91 98765 43210" bind:value={phone} /></label>
                {#if s.password}<label>Current password<input type="password" autocomplete="current-password" required bind:value={password} /></label>{/if}
                <label>New password<input type="password" required autocomplete="new-password" minlength="12" maxlength="256" bind:value={newPassword} /></label>
                <small>Use at least 12 characters.</small>
                <button class="primary" disabled={busy}>Send verification code</button>
              {/if}
            </form>
          {/if}
        </section>
      {/if}
    {/if}
  </main>
  {#if session}
    {@const author = communityAuthor(session)}
    <footer>{author ? 'Started by ' + author + ' using' : 'Built with'} <a href="https://github.com/elibroftw/sondergraph" rel="noreferrer" target="_blank">Sondergraph</a></footer>
  {/if}
</div>
