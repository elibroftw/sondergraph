<script lang="ts">
  import App from '../../App.svelte'
  import Community from './Community.svelte'
  import type { FamilyContact } from './model'

  // Mount the private workspace only on an explicit admin action. Leaving it
  // discards its contact list, selected person and search state.
  let workspace = $state(false)
  let firstVisit = $state(true)
  let initialContact = $state<FamilyContact>()
</script>

{#if workspace}
  <App onfamily={(contact) => { initialContact=contact; firstVisit = false; workspace = false }} />
{:else}
  <Community {firstVisit} {initialContact} onworkspace={() => (workspace = true)} />
{/if}
