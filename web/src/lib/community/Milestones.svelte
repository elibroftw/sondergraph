<script lang="ts">
  import Icon from '../Icon.svelte'
  import type { Session } from './model'
  import { milestoneDate, webLink, type Milestone } from './milestones'

  let {session,focus,choose,edit}:{
    session:Session; focus:string; choose:(id:string)=>void
    edit:(first:string,second?:string,item?:Milestone)=>void
  } = $props()

  const timeline = $derived((session.milestones ?? [])
    .filter(m=>m.firstId===focus || m.secondId===focus)
    .sort((a,b)=>(a.date || 'z').localeCompare(b.date || 'z')))
  const names = $derived(new Map(session.people.map(p=>[p.id,p.profile.name])))
</script>

{#if timeline.length || (session.manager && session.people.length>1)}
  <section aria-label="Milestones">
    <div class="heading">
      <h3>Milestones</h3>
      {#if session.manager}
        <button aria-label="Add milestone" onclick={()=>edit(focus)}><Icon name="plus" size={14}/>Add</button>
      {/if}
    </div>
    {#if timeline.length}
      <ol>
        {#each timeline as event (event.id)}
          {@const other = event.firstId===focus ? event.secondId : event.firstId}
          <li>
            {#if session.manager}
              <button class="edit" aria-label={'Edit milestone '+event.title} title="Edit milestone" onclick={()=>edit(focus,other,event)}>
                <Icon name="edit" size={14}/>
              </button>
            {/if}
            {#if event.date}<time datetime={event.date}>{milestoneDate(event.date)}</time>{/if}
            <strong>{event.title}</strong> with
            <button class="other" onclick={()=>choose(other)}>{names.get(other)}</button>
            {#if event.place}<small>{event.place}</small>{/if}
            {#if event.story}
              {#if event.story.length>220 || event.story.split('\n').length>4}
                <details><summary>Read story</summary><p>{event.story}</p></details>
              {:else}<p>{event.story}</p>{/if}
            {/if}
            {#each event.media as link}
              {@const url=webLink(link.url)}
              {#if url}
                <a href={url.href} target="_blank" rel="noopener noreferrer" title={url.host}>
                  <Icon name="link" size={14}/><span>{link.label || url.host}{#if link.label}<small>{url.host}</small>{/if}</span>
                  <Icon name="external" size={14}/>
                </a>
              {/if}
            {/each}
          </li>
        {/each}
      </ol>
    {/if}
  </section>
{/if}

<style>
  section { border-top:1px solid var(--rule); padding-top:12px; margin:16px 0 }
  .heading,a { display:flex; align-items:center; gap:8px }
  .heading { justify-content:space-between }
  .heading h3 { margin:0; padding:0; font-size:14px; color:var(--secondary) }
  button { padding:5px 8px; font-size:12px }
  ol { padding:0; margin:14px 0 0 5px; list-style:none }
  li { position:relative; padding:0 0 18px 15px; font-size:13px; line-height:1.55; border-left:2px solid var(--border) }
  li:last-child { padding-bottom:0; border-color:transparent }
  li::before { content:''; width:8px; height:8px; border-radius:50%; background:var(--accent);
    box-shadow:0 0 0 4px var(--accent-soft); position:absolute; top:6px; left:-5px }
  time { display:block; color:var(--muted); font-size:12px; font-weight:650 }
  .edit { float:right; margin-left:6px; padding:6px; color:var(--secondary) }
  .other { display:inline; font:inherit; font-weight:700; color:var(--accent-bright); padding:0; border:0; background:none; text-align:left }
  .other:hover { text-decoration:underline }
  p { white-space:pre-wrap; margin:6px 0 }
  summary { cursor:pointer; margin:5px 0; color:var(--accent-bright) }
  a { background:var(--panel-raised); border:1px solid var(--border); border-radius:9px; padding:7px 9px;
    margin-top:8px; font-weight:650; font-size:12px; text-decoration:none }
  a:hover { border-color:var(--accent) }
  a span { flex:1; min-width:0 }
  a small { font-size:11px }
</style>
