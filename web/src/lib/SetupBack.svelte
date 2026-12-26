<script lang="ts">
  let { onhome, label = 'Back to home' }: { onhome?: () => void; label?: string } = $props()

  function shortcut(event: KeyboardEvent) {
    if (onhome && 'sondergraphDesktop' in window && (event.ctrlKey || event.metaKey)
        && event.shiftKey && event.code === 'KeyO') {
      event.preventDefault()
      event.stopImmediatePropagation()
      onhome()
    }
  }
</script>

<svelte:window onkeydowncapture={shortcut} />

{#snippet arrow()}
  <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 12H4m7-7-7 7 7 7" />
  </svg>
{/snippet}

{#if onhome}
  <button class="setup-back" title={label} aria-label={label} onclick={onhome}>{@render arrow()}</button>
{:else if 'sondergraphDesktop' in window}
  <a href="/__sondergraph/back-to-setup" class="setup-back" title="Back to setup" aria-label="Back to setup">{@render arrow()}</a>
{/if}

<style>
  .setup-back { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%;
    background: transparent; border: 0; padding: 0; cursor: pointer;
    color: var(--text); flex-shrink: 0; }
  .setup-back:hover, .setup-back:focus-visible { background: var(--hover); color: var(--text); }
</style>
