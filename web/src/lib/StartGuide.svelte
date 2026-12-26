<script lang="ts">
  import {onMount} from 'svelte'
  import {defaultServer, onDevice, serverUrl, siteFetch} from './server'
  let { onclose, startWithHelp=false }: { onclose:()=>void; startWithHelp?:boolean } = $props()
  let dialog:HTMLDialogElement
  let help=$state(false)
  let address=$state(defaultServer)
  let sites=$state<string[]>([])
  let error=$state('')
  onMount(()=>{ help=startWithHelp; dialog.showModal(); void change() })
  async function change(input?:string,remove=false){
    error=''
    try{
      const response=await siteFetch('/api/sites',input?{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({address:serverUrl(input),remove})}:undefined)
      if(!response.ok) throw new Error('Check the address and workspace access.')
      sites=await response.json()
    }catch(e){error=e instanceof Error?e.message:String(e)}
  }
  function open(input:string){
    const url=serverUrl(input)
    if(onDevice) window.SondergraphStorage!.openSite(url)
    else location.assign(url)
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="guide-title">
  <header><h2 id="guide-title">{help?'Getting started':'My workspaces'}</h2>
    <button onclick={()=>dialog.close()} aria-label="Close">×</button>
  </header>
  <div class="switch">
    <button aria-pressed={!help} onclick={()=>help=false}>Saved sites</button>
    <button aria-pressed={help} onclick={()=>help=true}>Import guide</button>
  </div>
  {#if help}
    <h3>1. Choose where contacts live</h3>
    <p>Local workspaces stay on this device. When connected to a server, uploads go to that server. The private workspace starts empty. Importing contacts does not publish them to a family.</p>
    <h3>2. Request your exports</h3>
    <p>Start with your phone or Google Contacts. Export all contacts in vCard format (.vcf) or select Contacts in Google Takeout. Request a download from each social platform's account or privacy settings. You may have to wait for a download link.</p>
    <ul>
      <li><strong>Facebook and Instagram</strong> — in Accounts Center request connections, followers and following for all time. Choose JSON and keep each ZIP.</li>
      <li><strong>LinkedIn</strong> — request Connections. Use Connections.csv or its ZIP.</li>
      <li><strong>Discord</strong> — request an account data package including Account/user.json.</li>
      <li><strong>X</strong> — include both follower and following files in the archive for mutual contacts.</li>
    </ul>
    <h3>3. Import and review</h3>
    <p>Choose <strong>Refresh contacts</strong>, select one file, then <strong>Apply update</strong>. Start with the vCard. Repeat for the ZIPs. Each upload allows 64 MiB, including up to 32 MiB of contact records and 10,000 accounts. For larger downloads, create a smaller ZIP with only the connection files, keeping their original paths.</p>
    <p>Use <strong>Review possible links</strong> on desktop or server to check matches before merging. Keep the original files and an encrypted backup off the server. Refresh again when you have a newer export.</p>
    <h3>4. Join a family</h3>
    <p>Save the family address here. Open it, verify your number and supply the invitation phrase. Once approved, use Settings to edit your profile. The saved link never stores a password or invitation.</p>
  {:else}
    <p>Save your family or personal workspace here. Opening a site keeps its records separate.</p>
    <form onsubmit={e=>{e.preventDefault();change(address)}}>
      <label>Server or family address<input type="text" inputmode="url" required bind:value={address} /></label>
      <button>Save site</button>
    </form>
    {#each sites as item}
      <div class="saved"><button onclick={()=>open(item)}>{item.replace('https://','')}</button>
        <button aria-label={'Forget '+item} onclick={()=>change(item,true)}>Forget</button></div>
    {/each}
    {#if !sites.some(s=>s==='https://vasaikers.com/')}
      <button onclick={()=>change('https://vasaikers.com')}>Add Vasaikers family</button>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
  {/if}
</dialog>

<style>
  dialog{width:min(620px,94vw);max-height:88svh;overflow:auto;background:var(--panel);color:var(--text);padding:24px;border-radius:18px;border:1px solid var(--border)}
  dialog::backdrop{background:#0009}
  h2{margin:0;font-size:23px} h3{margin:22px 0 6px}
  p,li{font-size:14px;line-height:1.65;color:var(--muted)}
  form,.switch,.saved,header{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin-bottom:14px}
  header{justify-content:space-between;align-items:center}
  button,input{background:var(--panel-raised);font:inherit;color:var(--text);padding:10px 12px;border-radius:10px;border:1px solid var(--border);font-size:14px}
  button{cursor:pointer;overflow-wrap:anywhere}
  button:hover,button[aria-pressed=true]{border-color:var(--accent);color:var(--accent)}
  label,.saved button:first-child{flex:1;text-align:left;font-size:14px;min-width:190px}
  input{width:100%;display:block;margin-top:5px}
</style>
