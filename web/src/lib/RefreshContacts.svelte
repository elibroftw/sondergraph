<script lang="ts">
  import { onMount } from 'svelte'
  import { onDevice } from './server'
  import { api, type ContactExport, type RefreshReport } from './api'

  let { hosted, onclose, onrefresh }: {
    hosted: boolean
    onclose: () => void
    onrefresh: () => void
  } = $props()

  let dialog: HTMLDialogElement
  let exports = $state<ContactExport[]>([])
  let source = $state('')
  let file = $state<File>()
  let busy = $state(false)
  let loading = $state(true)
  let error = $state('')
  let report = $state<RefreshReport>()

  onMount(() => {
    dialog.showModal()
    api.exports().then(files => {
      exports = files
      source = files[0]?.id ?? ''
    }).catch(() => {
      error = 'Could not list workspace exports. You can still choose a file.'
    }).finally(() => { loading = false })
  })

  async function refresh() {
    const input = source || file
    if (!input || busy) return
    if (typeof input !== 'string' && (!/\.(vcf|zip|csv)$/i.test(input.name) || input.size > 64 * 1024 ** 2)) {
      error = 'Choose a .vcf, LinkedIn .csv or .zip up to 64 MiB.'
      return
    }
    busy = true
    error = ''
    try {
      report = await api.refresh(input)
      onrefresh()
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="refresh-title"
  oncancel={event => { if (busy) event.preventDefault() }} {onclose}>
  <h2 id="refresh-title">{report ? 'Refresh complete' : 'Refresh contacts'}</h2>
  {#if report}
    <div role="status">
      <p class="counts"><strong>{report.peopleCreated} added</strong> · {report.peopleUpdated} updated</p>
      <p>{report.recordsSeen} records read · {report.skipped} skipped · {report.warnings} warnings</p>
      {#if report.skipped || report.warnings}
        <p class="muted">Hidden, deleted or conflicting records are skipped. Some cards may have incomplete fields.</p>
      {/if}
    </div>
    <footer><button class="primary" onclick={() => dialog.close()}>Done</button></footer>
  {:else}
    {#if onDevice}<p>Choose a vCard (.vcf) to import on this device. Use the desktop or server for social exports.</p>
    {:else}<p>Choose a vCard, LinkedIn Connections.csv or an export ZIP from Google, Facebook, Instagram, LinkedIn, Discord or X. Existing notes and links stay intact.</p>{/if}
    {#if loading}
      <p>Checking workspace…</p>
    {:else}
      {#if exports.length}
        <label>Contact export
          <select bind:value={source} disabled={busy}>
            {#each exports as item}
              <option value={item.id}>{item.name} · {new Date(item.modified).toLocaleString()}</option>
            {/each}
            <option value="">Choose a file from this device…</option>
          </select>
        </label>
      {/if}
      {#if !source}
        <input type="file" accept={onDevice ? '.vcf' : '.vcf,.zip,.csv'} aria-label="Contact file" disabled={busy}
          onchange={event => { file = event.currentTarget.files?.[0]; error = '' }} />
        <p class="muted">{hosted ? 'The selected file will be sent to ' + location.host + '.' : 'Processed on this device.'}
          {#if !onDevice}To reuse an export, put it in the workspace’s <code>data/raw</code> folder.{/if}</p>
      {/if}
    {/if}
    {#if error}<p role="alert" class="note-error">{error}</p>{/if}
    <footer>
      <button disabled={busy} onclick={() => dialog.close()}>Cancel</button>
      <button class="primary" onclick={refresh} disabled={busy || (!source && !file)}>
        {busy ? 'Refreshing…' : 'Apply update'}
      </button>
    </footer>
  {/if}
</dialog>

<style>
  dialog { width: min(490px, 94vw); margin: auto; padding: 24px; background: var(--panel);
    color: var(--text); border: 1px solid var(--border); border-radius: 16px; box-shadow: var(--shadow-panel); }
  dialog::backdrop { background: #03091699; backdrop-filter: blur(3px); }
  h2, .counts { font: 650 19px var(--font-display); margin: 0; }
  p { line-height: 1.55; font-size: 14px; margin: 14px 0; }
  input, select { display: block; padding: 12px; background: var(--panel-raised); width: 100%;
    border: 1px solid var(--border); border-radius: 8px; margin-top: 6px; color: inherit; }
  footer { display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px; }
</style>
