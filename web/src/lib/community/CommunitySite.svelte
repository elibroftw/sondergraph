<script lang="ts">
  import App from '../../App.svelte'
  import Community from './Community.svelte'
  import type { FamilyContact } from './model'

  // Mount the private workspace only on an explicit admin action. Leaving it
  // discards its contact list, selected person and search state.
  let owner = $state('')
  let initialPersonId = $state<string>()
  let firstVisit = $state(true)
  let initialContact = $state<FamilyContact>()
</script>

{#if owner}
  <App {owner} {initialPersonId} onfamily={(contact) => { initialContact=contact; firstVisit = false; owner = '' }} />
{:else}
  <Community {firstVisit} {initialContact} onworkspace={(name,id) => { initialPersonId=id; owner=name }} />
{/if}
