<script lang="ts">
  import type { Profile } from './model'
  let { profile = $bindable() }: { profile: Profile } = $props()
</script>

<label>Full name<input required autocomplete="name" maxlength="100" bind:value={profile.name} /></label>
<div class="family-pair">
  <label>Occupation<input maxlength="120" placeholder="What do you do?" bind:value={profile.occupation} /></label>
  <label>City or region<input maxlength="100" autocomplete="address-level2" bind:value={profile.place} /></label>
</div>
<label>About<input maxlength="600" placeholder="Interests, family history or where you grew up" bind:value={profile.about} /></label>
<div class="family-pair">
  <label>Shared WhatsApp number<input type="tel" placeholder="+91 98765 43210" maxlength="40" bind:value={profile.whatsApp} /></label>
  <label>Messenger username<input maxlength="80" placeholder="Username only" bind:value={profile.messenger} /></label>
</div>
<small>These details are visible to approved members. Leave contact fields empty to keep them private.</small>
