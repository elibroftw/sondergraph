<script lang="ts">
  import { prefix } from '../server'
  import { cousinDescription, isCousin } from '../cousins'
  import { community, relations, relationshipLabel, type Profile, type Session } from './model'
  import ProfileFields from './ProfileFields.svelte'

  let { session, reload, logout }: { session: Session; reload: () => Promise<void>; logout: () => void } = $props()
  type Choice = { id: string; name: string; claimable: boolean }
  let choices = $state<Choice[]>([])
  let phone = $state('')
  let password = $state('')
  let challenge = $state('')
  let code = $state('')
  let joining = $state(false)
  let phrase = $state('')
  let profile = $state<Profile>({ name: '' })
  let relation = $state('child')
  let relativeId = $state('')
  let newRelative = $state('')
  let claimId = $state('')
  let error = $state(location.search.includes('login=failed') ? 'Facebook sign-in was cancelled or failed.' : '')
  let busy = $state(false)

  async function lookup() {
    choices = (await community<Choice[]>('choices', { phrase })).sort((a,b) => a.name.localeCompare(b.name))
    profile.name = session.display ?? ''
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    busy = true
    error = ''
    try {
      if (session.status === 'anonymous') {
        if (!challenge) {
          const result = await community<{ challenge: string }>('auth/start', { phone, password, phrase })
          challenge = result.challenge
          password = ''
        } else {
          await community('auth/check', { challenge, code })
          code = ''
          challenge = ''
          await reload()
          if ((session.status as string) === 'applicant' && phrase) await lookup()
        }
      } else if (session.status === 'applicant') {
        if (!choices.length) await lookup()
        else {
          await community('join', { phrase, profile, claimId, relativeId: relativeId === '+' ? null : relativeId,
            newRelative, relation })
          phrase = ''
          choices = []
          await reload()
        }
      }
    } catch (e) { error = e instanceof Error ? e.message : String(e) }
    finally { busy = false }
  }
</script>

<section class="family-card entry">
  {#if session.status === 'pending'}
    <span class="family-kicker">Application received</span>
    <h2>Waiting for approval</h2>
    <p>The community administrator will review your connection. You can return and sign in again later.</p>
    <button class="primary" onclick={reload}>Check status</button>
    <button onclick={logout}>Sign out</button>
  {:else}
    <form onsubmit={submit}>
      {#if session.status === 'anonymous'}
        {#if challenge}
          <h2>Check WhatsApp</h2>
          <p>Enter the code sent to {phone}. It expires in five minutes.</p>
          <label>Verification code<input inputmode="numeric" autocomplete="one-time-code" required bind:value={code} /></label>
          <button class="primary" disabled={busy}>Verify number</button>
          <button type="button" onclick={() => { challenge = ''; code = ''; error = '' }}>Start over</button>
        {:else}
          <h2>{joining ? 'Join the family' : 'Welcome back'}</h2>
          <p>{joining ? 'Use a one-time referral from a member.' : 'Sign in to explore your family tree.'}</p>
          <label>International phone number<input type="tel" required bind:value={phone} placeholder="+91 98765 43210" autocomplete="tel" /></label>
          {#if joining}
            <label>Secret phrase<input required bind:value={phrase} placeholder="firstname-random-letters" autocomplete="off" autocapitalize="none" spellcheck={false} /></label>
          {:else}
            <label>Password, if enabled<input type="password" autocomplete="current-password" bind:value={password} /></label>
          {/if}
          <small>Continuing requests a verification code by WhatsApp. Your sign-in number is private.</small>
          <button class="primary" disabled={busy}>{busy ? 'Requesting code…' : 'Send WhatsApp code'}</button>
          {#if session.facebook}
            <a class="facebook" href={prefix + "/api/community/auth/facebook"}>{joining ? 'Sign up' : 'Sign in'} with Facebook</a>
          {/if}
          <button type="button" disabled={busy} onclick={() => { joining = !joining; password = ''; phrase = ''; error = '' }}>
            {joining ? 'Already a member? Sign in' : 'Have a referral? Join the family'}
          </button>
        {/if}
      {:else if !choices.length}
        <h2>Confirm your referral</h2>
        <label>Secret phrase<input required placeholder="firstname-random-letters" autocomplete="off" autocapitalize="none" spellcheck={false} bind:value={phrase} /></label>
        <button class="primary" disabled={busy}>Find relatives</button>
        <button type="button" onclick={logout}>Sign out</button>
      {:else}
        <h2>Where do you fit in?</h2>
        <label>Already listed in the tree?
          <select bind:value={claimId} onchange={e => { profile.name = choices.find(p => p.id === e.currentTarget.value)?.name ?? session.display ?? '' }}>
            <option value="">Create my profile</option>
            {#each choices.filter(c => c.claimable) as c}<option value={c.id}>{c.name}</option>{/each}
          </select>
        </label>
        <ProfileFields bind:profile subregions={session.subregions} />
        <label>Who are you related to?
          <select required bind:value={relativeId}>
            <option value="">Choose a name</option>
            <option value="+">+ Add a new name</option>
            {#each choices.filter(c => c.id !== claimId) as c}<option value={c.id}>{c.name}</option>{/each}
          </select>
        </label>
        {#if relativeId === '+'}<label>Relative’s name<input required maxlength="100" bind:value={newRelative} /></label>{/if}
        <label>My relationship to them
          <select bind:value={relation}>
            {#each Object.keys(relations) as key}<option value={key}>{relationshipLabel(key,profile.gender)}</option>{/each}
          </select>
        </label>
        {#if isCousin(relation)}
          {@const name = relativeId === '+' ? newRelative : choices.find(c=>c.id===relativeId)?.name}
          {#if name && profile.name}<small>{cousinDescription(relation,profile.name,name)}</small>{/if}
        {/if}
        <button class="primary" disabled={busy}>Submit for approval</button>
        <button type="button" onclick={() => { choices = []; phrase = ''; error = '' }}>Change referral</button>
      {/if}
    </form>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  .entry { margin:clamp(28px,8vh,96px) auto; width:min(100%,510px) }
  .facebook { text-align:center; font-weight:600 }
</style>
