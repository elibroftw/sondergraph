<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import type { PrivateKey } from 'openpgp'
  import { ancestorsOf, community, type Person, type Session } from './model'
  import type { Inbox, NoteKey, Note } from './noteCrypto'
  import Icon from '../Icon.svelte'

  let { session }: { session:Session } = $props()
  let dialog:HTMLDialogElement
  let showing = $state(false)
  let ancestor = $state<Person>()
  let key = $state.raw<NoteKey | null>()
  let secret = $state.raw<PrivateKey>()
  let inbox = $state.raw<Inbox>()
  let text = $state.raw(new Map<string,string>())
  let password = $state('')
  let confirmPassword = $state('')
  let file = $state<File>()
  let draft = $state('')
  let error = $state('')
  let notice = $state('')
  let busy = $state(false)
  let timer:ReturnType<typeof setTimeout>
  let generation = 0
  const owner = $derived(session.myId)
  const nameOf = (id:string) => session.people.find(p=>p.id===id)?.profile.name ?? 'Former member'
  const available = $derived(inbox?.notes.filter(note=>note.share) ?? [])
  const waiting = $derived((inbox?.notes.length ?? 0) - available.length)

  function clearForm() {
    password = confirmPassword = draft = error = notice = ''
    file = undefined
    text = new Map()
  }
  export function lock() {
    ++generation
    clearTimeout(timer)
    secret = undefined
    clearForm()
    busy = false
  }
  function touch() {
    clearTimeout(timer)
    if (secret) timer = setTimeout(lock, 15 * 60 * 1000)
  }
  onDestroy(lock)

  function fetchKey() {
    return community<{owner:string; key:NoteKey | null}>('notes/key')
  }
  // Fetch only the sealed key at sign-in. No login credentials are used for PGP.
  onMount(() => { void fetchKey().then(r => {
    if (r.owner === owner && key === undefined) key = r.key
  }).catch(() => {}) })

  async function run(action:(ticket:number)=>Promise<void>) {
    if (busy) return
    const ticket = ++generation
    busy = true
    error = notice = ''
    try { await action(ticket) }
    catch (e) {
      if (ticket === generation) error = e instanceof Error ? e.message : 'Could not open notes.'
    } finally {
      if (ticket === generation) busy = false
    }
  }

  export function open(person?:Person) {
    clearForm()
    ancestor = person
    inbox = undefined
    showing = true
    dialog.showModal()
    touch()
    void run(async ticket => {
      const current = await fetchKey()
      if (ticket !== generation) return
      if (current.owner !== owner) throw new Error('Account changed. Reopen the family tree.')
      if (key?.publicKey !== current.key?.publicKey) secret = undefined
      key = current.key
      if (ancestor && key) await load(ticket)
    })
  }

  async function load(ticket:number) {
    const ancestorId = ancestor!.id
    const result = await community<Inbox>('notes/list',{owner,ancestorId})
    if (ticket !== generation) return
    // Independently check the recipient list against the tree in this session.
    const eligible = (id:string) => id !== ancestorId && ancestorsOf(id,session.links).has(ancestorId)
    if (!result.readers.every(r=>eligible(r.id)) ||
        !result.readers.some(r=>r.id===owner && r.publicKey===key?.publicKey))
      throw new Error('The family tree changed. Reopen the tree to refresh the readers.')
    inbox = result
    if (!secret) return
    const crypto = await import('./noteCrypto')
    const opened = new Map<string,string>()
    for (const note of result.notes) {
      if (!note.share || ticket !== generation || !secret) continue
      try {
        const value = await crypto.readNote(ancestorId,note,secret,result.readers)
        if (ticket !== generation) return
        opened.set(note.id,value.text)
        if (!value.shares) {
          error = 'A new reader’s key could not be used. Their access is still pending.'
        } else if (Object.keys(value.shares).length) {
          try {
            await community('notes/share',{owner,ancestorId,id:note.id,shares:value.shares})
          } catch {
            if (ticket === generation) error = 'Some new readers are still waiting. Reopen notes to retry.'
          }
        }
      } catch {
        if (ticket === generation) error = 'A note could not be verified or decrypted.'
      }
    }
    if (ticket === generation) text = opened
  }

  function enter(event:SubmitEvent) {
    event.preventDefault()
    if (!key && password.trim().length < 12) { error='Use at least 12 characters, excluding surrounding spaces.'; return }
    if (!key && password !== confirmPassword) { error='The passphrases do not match.'; return }
    void run(async ticket => {
      const crypto = await import('./noteCrypto')
      if (ticket !== generation) return
      try {
        if (key) {
          const unlocked = await crypto.unlock(key,password).catch(() => {
            throw new Error('Could not unlock your notes key. Check your passphrase.')
          })
          if (ticket !== generation) return
          secret = unlocked
        } else {
          if (file && (!file.size || file.size > 64000)) throw new Error('Choose an encrypted .asc file up to 64 KB.')
          const result = await crypto.enroll(password,await file?.text()).catch(() => {
            throw new Error('Could not set up your key. Check the passphrase and encrypted OpenPGP key.')
          })
          if (ticket !== generation) return
          await community('notes/key',{owner,...result.key})
          if (ticket !== generation) return
          key = result.key
          secret = result.unlocked
          notice = 'Your notes key is ready. Keep a backup and your passphrase safe.'
        }
      } finally {
        if (ticket === generation) password = confirmPassword = ''
      }
      touch()
      if (ancestor) await load(ticket)
    })
  }

  function save(event:SubmitEvent) {
    event.preventDefault()
    void run(async ticket => {
      const ancestorId=ancestor!.id
      const crypto=await import('./noteCrypto')
      const envelope=await crypto.encryptNote(ancestorId,owner,draft.trim(),inbox!.readers)
        .catch(()=>{ throw new Error('Could not encrypt for all readers. No note was saved.') })
      if (ticket !== generation) return
      await community('notes/add',{owner,ancestorId,...envelope})
      if (ticket !== generation) return
      draft=''
      notice='Encrypted note saved.'
      await load(ticket)
    })
  }
  function remove(note:Note) {
    if (!confirm('Permanently delete your encrypted note for every descendant?')) return
    void run(async ticket=>{
      await community('notes/delete',{owner,ancestorId:ancestor!.id,id:note.id})
      if (ticket === generation) await load(ticket)
    })
  }
</script>

<svelte:window onpagehide={lock} />
<dialog bind:this={dialog} aria-labelledby="notes-heading" onkeydown={touch} onpointerdown={touch}
  onclose={() => { ++generation; busy=false; showing=false; clearForm(); inbox=undefined; ancestor=undefined }}>
  {#if showing}
    <header>
      <div>
        <span class="family-kicker"><Icon name="lock" size={13} /> OpenPGP</span>
        <h2 id="notes-heading">{ancestor ? 'Notes about ' + ancestor.profile.name : 'Your notes key'}</h2>
      </div>
      <button aria-label="Close notes" onclick={()=>dialog.close()}><Icon name="close" /></button>
    </header>
    {#if ancestor}
      <p>For descendants by birth or adoption. When you read these notes, your device also shares earlier notes with newly enrolled descendants.</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if key === null}
      <h3>Set up your notes key</h3>
      <p>Choose a separate passphrase. This device will create a key and encrypt it before saving it. You’ll need the passphrase to read, and Sondergraph can’t recover it.</p>
      <form onsubmit={enter}>
        <label>Notes passphrase<input type="password" required minlength="12" maxlength="256" autocomplete="new-password" bind:value={password} /></label>
        <small>Use at least 12 characters. Keep a copy in your password manager.</small>
        <label>Confirm notes passphrase<input type="password" required autocomplete="new-password" bind:value={confirmPassword} /></label>
        <details>
          <summary>Use an existing encrypted key</summary>
          <p>Choose a dedicated password-protected OpenPGP v4 private key and enter its passphrase above. Its public identity will be visible to other readers.</p>
          <label>Encrypted private key (.asc)<input type="file" accept=".asc" onchange={e=>file=e.currentTarget.files?.[0]} /></label>
        </details>
        <button class="primary" disabled={busy}>{file ? 'Import notes key' : 'Create notes key'}</button>
      </form>
    {:else if key}
      <div class="key-row">
        <strong>{secret ? 'Unlocked on this device' : 'Notes locked'}</strong>
        {#if secret}<button onclick={lock}>Lock notes</button>{/if}
      </div>
      {#if !ancestor}
        <p>Keep the encrypted key and passphrase separately. The same key is used across devices for this account.</p>
        <a download="sondergraph-notes-private.asc" href={'data:application/pgp-keys;charset=utf-8,'+encodeURIComponent(key.protectedKey)}>Download encrypted key</a>
      {/if}
      {#if !secret && (!ancestor || available.length)}
        <form onsubmit={enter}>
          <label>Notes passphrase<input required type="password" autocomplete="current-password" bind:value={password}/></label>
          <button class="primary" disabled={busy}>Unlock notes</button>
        </form>
      {/if}
      {#if secret}<small>Locks after 15 minutes of inactivity or when you leave the community.</small>{/if}
      {#if inbox && ancestor}
        {#if waiting}<p>{waiting} older {waiting===1 ? 'note is' : 'notes are'} waiting for a previous reader to open them and share access.</p>{/if}
        {#if !inbox.notes.length}<p>No encrypted notes yet.</p>{/if}
        {#each [...available].reverse() as note (note.id)}
          {#if secret && text.has(note.id)}
            <article>
              <strong>{nameOf(note.authorId)}</strong>
              <small>{new Date(note.created).toLocaleString()}</small>
              <div class="body">{text.get(note.id)}</div>
              {#if note.authorId===owner}<button disabled={busy} onclick={()=>remove(note)}>Delete note</button>{/if}
            </article>
          {/if}
        {/each}
        {#if inbox.readers.length===1}
          <small>You’re the first enrolled reader.</small>
        {:else}
          <details class="audience">
            <summary>{inbox.readers.length} enrolled readers, including you</summary>
            <ul>
              {#each inbox.readers as reader (reader.id)}
                <li>{reader.id===owner ? 'You' : nameOf(reader.id)}</li>
              {/each}
            </ul>
          </details>
        {/if}
        <form onsubmit={save}>
          <label>New encrypted note<textarea required maxlength="5000" rows="4" bind:value={draft} spellcheck="false" autocomplete="off" disabled={busy}></textarea></label>
          {#if !secret}<small>You can write without unlocking existing notes.</small>{/if}
          <button class="primary" disabled={!draft.trim() || busy}>Encrypt and save</button>
        </form>
      {/if}
    {/if}
    {#if busy}<small aria-live="polite">Working…</small>{/if}
  {/if}
</dialog>

<style>
  dialog { background:var(--panel); color:var(--text); border:1px solid var(--border); border-radius:var(--radius);
    width:min(94vw,540px); max-height:90svh; overflow-wrap:anywhere; padding:clamp(16px,4vw,26px) }
  dialog::backdrop { background:#0009 }
  header,.family-kicker,.key-row { display:flex; align-items:center; gap:8px }
  header,.key-row { justify-content:space-between }
  header { align-items:flex-start }
  .family-kicker { margin-bottom:8px }
  .key-row { margin:16px 0 8px; flex-wrap:wrap }
  p,.body,details,a { font-size:14px; line-height:1.6 }
  .body { white-space:pre-wrap; margin:12px 0 }
  form { display:grid; gap:12px; margin-top:18px }
  summary { cursor:pointer }
  .audience { margin-top:14px; color:var(--secondary) }
  .audience ul { max-height:140px; overflow:auto; padding-left:22px }
  textarea { color:var(--text); background:var(--panel-raised); font:inherit; line-height:1.5;
    padding:12px; border:1px solid var(--border); border-radius:8px; resize:vertical; width:100% }
  button:disabled { cursor:default }
  [role=status] { color:var(--accent-bright) }
</style>
