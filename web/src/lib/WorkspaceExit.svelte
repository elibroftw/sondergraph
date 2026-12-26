<script lang="ts">
  import Icon from './Icon.svelte'
</script>

{#if 'sondergraphDesktop' in window}
  <a class="workspace-exit" href="/__sondergraph/back-to-setup"
    aria-label="Exit workspace" title="Exit workspace" aria-keyshortcuts="Control+Shift+O Meta+Shift+O">
    <Icon name="exit" size={20} />
  </a>
{/if}

<style>
  a.workspace-exit {
    display: grid;
    place-items: center;
    flex: none;
    width: 38px;
    height: 38px;
    border-radius: 8px;
    color: var(--secondary);
    background: transparent;
  }
  a.workspace-exit:hover, a.workspace-exit:focus-visible {
    color: var(--danger);
    background: var(--danger-soft);
  }
</style>
