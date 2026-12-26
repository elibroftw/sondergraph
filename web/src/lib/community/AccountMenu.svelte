<script lang="ts">
  import Avatar from '../Avatar.svelte'
  import Icon from '../Icon.svelte'

  let {name,role,onsettings,onlogout,onprofile}: {
    name:string; role?:string; onsettings?:()=>void; onlogout?:()=>void; onprofile?:()=>void
  } = $props()
  const id = $props.id()
  let open = $state(false)
  let root: HTMLDivElement
  let trigger: HTMLButtonElement

  function outside(event:Event) {
    if (open && !root.contains(event.target as Node)) open=false
  }

  function close() {
    open=false
    trigger.focus()
  }
</script>

<svelte:window onpointerdown={outside} onfocusin={outside}
  onkeydown={event => { if (open && event.key === 'Escape') close() }} />

<div class="account-menu" bind:this={root}>
  <button class="trigger" bind:this={trigger} aria-expanded={open} aria-controls={id}
    aria-label={'Account menu for ' + name} title={name} onclick={() => open=!open}>
    <span class="avatar"><Avatar {name} size={34} /></span>
    <span class="identity"><span>{name}</span>{#if role}<small>{role}</small>{/if}</span>
    <Icon name="down" size={16} />
  </button>
  <div class="dropdown" {id} hidden={!open}>
    <div class="account-name">{name}</div>
    {#if onprofile}
      <button onclick={() => { close(); onprofile?.() }}><Icon name="edit" size={16}/>Edit my profile</button>
    {/if}
    {#if onsettings}
      <button onclick={() => { close(); onsettings?.() }}><Icon name="settings" size={16}/>Settings</button>
    {/if}
    {#if onlogout}
      <button class="logout" onclick={() => { close(); onlogout?.() }}><Icon name="exit" size={16}/>Sign out</button>
    {/if}
  </div>
</div>

<style>
  .account-menu { position:relative; margin-left:auto; min-width:0; max-width:300px }
  .trigger { width:100%; padding:5px 8px; gap:9px; background:transparent; border-color:transparent; text-align:left }
  .trigger:hover, .trigger[aria-expanded=true] { background:var(--hover); border-color:var(--border) }
  .trigger :global(svg) { flex:none; color:var(--secondary) }
  .trigger[aria-expanded=true] :global(svg) { transform:rotate(180deg) }
  .identity { min-width:0; line-height:1.45; font-size:13px; font-weight:700 }
  .identity span, .identity small { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .identity small { color:var(--accent-bright); font-size:12px; font-weight:650 }
  .avatar { display:flex }
  .dropdown { position:absolute; z-index:20; top:calc(100% + 6px); right:0; width:min(230px, 78vw);
    border:1px solid var(--border); border-radius:12px; background:var(--panel);
    box-shadow:0 12px 36px #0002; padding:6px }
  .dropdown button { justify-content:flex-start; gap:10px; width:100%; min-height:42px; border:0; padding:10px }
  .account-name { display:none; font-weight:700; padding:8px 10px; overflow-wrap:anywhere; border-bottom:1px solid var(--rule) }
  .logout:hover { color:var(--danger); background:var(--danger-soft) }
  @media(max-width:900px) {
    .account-menu { max-width:48% }
    .account-name { display:block }
    .trigger { padding-inline:3px; gap:5px }
  }
  @media(max-width:540px) {
    .avatar { display:none }
    .identity { font-size:12px }
    .identity small { font-size:11px }
  }
</style>
