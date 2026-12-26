<script lang="ts">
  import type { Stats } from './api'
  import Icon from './Icon.svelte'

  let { stats, reachable, ontoggle }: { stats: Stats; reachable:boolean; ontoggle:()=>void } = $props()
  const metrics = $derived([
    { label: 'People', value: stats.people, icon: 'people' },
    { label: 'Reachable', value: stats.withPhone, icon: 'phone' },
    { label: 'Multi-source', value: stats.multiSource, icon: 'layers' },
  ] as const)
</script>

<dl class="stats">
  {#each metrics as metric, index}
    <div class:active={metric.icon === 'phone' && reachable}>
      <dt><span><Icon name={metric.icon} size={21} /></span>
        {#if metric.icon === 'phone'}
          <button aria-pressed={reachable} onclick={ontoggle} title="Show contacts with phone numbers">{metric.label}</button>
        {:else}{metric.label}{/if}
      </dt>
      <dd>{metric.value.toLocaleString()}</dd>
      <svg viewBox="0 0 160 96" aria-hidden="true">
        {#each Array(23) as _, i}
          <ellipse cx="98" cy="52" rx={59 + i * .35} ry={24 + i * .7}
            transform="rotate({[-59, 8, -25][index] + i * 3.2} 98 52)" />
        {/each}
      </svg>
    </div>
  {/each}
</dl>

<style>
  .stats {
    display: grid;
    grid-template-columns: repeat(3,minmax(0,1fr));
    gap: clamp(8px,1.4vw,20px);
    margin: 0 0 26px;
  }
  .stats div {
    --tone: var(--accent);
    display: grid;
    grid-template-columns: 42px 1fr;
    gap: 2px 14px;
    position: relative;
    overflow: hidden;
    align-content: center;
    padding: 18px 22px;
    border-radius: var(--radius);
    background: linear-gradient(105deg, var(--panel) 30%, color-mix(in srgb,var(--tone) 8%,var(--panel)));
    border: 1px solid color-mix(in srgb, var(--tone) 12%, var(--border));
  }
  .stats div:nth-child(2) { --tone: light-dark(#008576, #52d5bb); }
  .stats div.active, .stats div:has(button:hover) { border-color: var(--tone); }
  .stats div.active { box-shadow: inset 0 0 0 1px var(--tone); }
  dt button { font:inherit; text-align:left; padding:0; color:inherit; background:none; border:none; }
  dt button::after { content:''; position:absolute; inset:0; z-index:1; }
  .stats div:has(button:focus-visible) { outline: 2px solid var(--tone); outline-offset: 2px; }
  .stats div:nth-child(3) { --tone: light-dark(#326ace, #75aaff); }
  dt { display: contents; font-size: 13px; font-weight: 600; color: var(--secondary); }
  dt span {
    grid-row: 1 / 3;
    display: grid;
    align-self: center;
    place-items: center;
    height: 42px;
    background: color-mix(in srgb, var(--tone) 13%, transparent);
    color: var(--tone);
    border-radius: 12px;
  }
  dd { grid-row: 1; grid-column: 2; margin: 0; font-size: 28px; font-weight: 760; line-height: 1.2; letter-spacing: -.035em; }
  div > svg {
    position: absolute;
    right: 0;
    top: 0;
    width: 48%;
    max-width: 190px;
    height: 100%;
    overflow: visible;
    fill: none;
    stroke: var(--tone);
    stroke-width: .7;
    opacity: .38;
    mask-image: linear-gradient(90deg,transparent,#000 65%);
  }
  @media(max-width: 860px) {
    .stats div { padding: 14px; grid-template-columns: 34px 1fr; gap: 2px 10px; }
    dt span { height: 34px; }
    dd { font-size: 23px; }
    div > svg { opacity: .2; width: 34%; }
  }
  @media(max-width: 600px) {
    .stats { gap: 6px; margin-bottom: 16px; }
    .stats div { display: flex; flex-direction: column-reverse; padding: 12px; }
    dt { display: block; font-size: 12px; }
    dt span, div > svg { display: none; }
    dd { font-size: 21px; }
  }
</style>
