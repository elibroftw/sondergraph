<script lang="ts">
  import { accents, currentAccent, defaultSettings, saveAccent } from './defaultSettings'
  import Icon from './Icon.svelte'
  let { inline=false }: { inline?:boolean } = $props()
  let dialog = $state<HTMLDialogElement>()
  let chosen=$state(currentAccent())
  let custom=$state(currentAccent().startsWith('#') ? currentAccent() : accents.lenerva.dark)
  let error=$state('')
  let busy=$state(false)
  async function choose(value:string) {
    error=''
    busy=true
    try { await saveAccent(value); chosen=value }
    catch (e) {error=e instanceof Error?e.message:'Could not save appearance.'}
    finally {busy=false}
  }
</script>

{#snippet panel()}
  <h3>Accent colour</h3>
  <p>Choose a preset or pick a colour. Text adjusts automatically for contrast.</p>
  <div class="presets">
    {#each Object.entries(accents) as [id,preset]}
      <button disabled={busy} aria-pressed={chosen===id} onclick={()=>choose(id)}>
        <i style:background={'light-dark('+preset.light+','+preset.dark+')'}></i>
        {preset.name}{id===defaultSettings.accent?' (default)':''}
      </button>
    {/each}
    <label>Custom colour
      <input type="color" value={custom} disabled={busy}
        onchange={e=>{custom=e.currentTarget.value;void choose(custom)}}/>
      <code>{custom}</code>
    </label>
    <button disabled={busy} onclick={()=>choose(defaultSettings.accent)}>Reset to default</button>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
{/snippet}

{#if inline}
  {@render panel()}
{:else}
  <button class="help-action" aria-label="Settings" aria-haspopup="dialog" title="Settings"
    onclick={()=>{chosen=currentAccent();dialog?.showModal()}}><Icon name="settings" size={18}/></button>
  <dialog bind:this={dialog} aria-label="Settings">
    <header><h2>Settings</h2><button aria-label="Close settings" onclick={()=>dialog?.close()}>×</button></header>
    {@render panel()}
  </dialog>
{/if}

<style>
  dialog{padding:24px;color:var(--text);background:var(--panel);border:1px solid var(--border);border-radius:var(--radius);width:min(440px,94vw)}
  dialog::backdrop{background:#0008}
  header,.presets label{display:flex;align-items:center;justify-content:space-between;gap:12px}
  h2{margin:0} p{color:var(--muted)}
  .presets{display:grid;gap:10px;margin-block:12px}
  .presets button{justify-content:flex-start;gap:12px;padding:12px}
  .presets button[aria-pressed=true]{color:var(--accent);border-color:var(--accent);background:var(--accent-soft)}
  .presets i{width:18px;height:18px;border-radius:50%}
  .presets label{padding:6px 12px;flex-wrap:wrap}
  .presets input{width:60px;height:36px;cursor:pointer;padding:2px}
</style>
