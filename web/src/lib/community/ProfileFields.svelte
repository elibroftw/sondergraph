<script lang="ts">
  import type { Profile } from './model'
  let { profile = $bindable(), subregions = {} }: { profile: Profile; subregions?:Record<string,string[]> } = $props()
  const cities = $derived(Object.keys(subregions))
  const city = $derived(cities.find(c => c.toLowerCase() === profile.place?.trim().toLowerCase()))
  const areas = $derived(city ? subregions[city] : [])
</script>

<label>Full name<input required autocomplete="name" maxlength="100" bind:value={profile.name} /></label>
<div class="family-pair">
  <label>Occupation<input maxlength="120" placeholder="What do you do?" bind:value={profile.occupation} /></label>
  <label>Gender (optional)
    <select bind:value={profile.gender}>
      <option value={null}>Unspecified</option>
      <option value="F">Female</option>
      <option value="M">Male</option>
    </select>
  </label>
</div>
<div class="family-pair">
  <label>City or region<input list="profile-cities" maxlength="100" autocomplete="address-level2" bind:value={profile.place}
    oninput={() => { if (areas.includes(profile.subregion ?? '')) profile.subregion='' }} /></label>
  <datalist id="profile-cities">{#each cities as name}<option value={name}></option>{/each}</datalist>
  <label>Village or neighbourhood<input list="profile-areas" maxlength="100" autocomplete="address-level3"
    placeholder={areas.length ? 'Choose or type an area' : 'Village, neighbourhood or subregion'} bind:value={profile.subregion} /></label>
  <datalist id="profile-areas">{#each areas as area}<option value={area}></option>{/each}</datalist>
</div>
<label>About<input maxlength="600" placeholder="Interests, family history or where you grew up" bind:value={profile.about} /></label>
<div class="family-pair">
  <label>Shared WhatsApp number<input type="tel" placeholder="+91 98765 43210" maxlength="40" bind:value={profile.whatsApp} /></label>
  <label>Messenger username<input maxlength="80" placeholder="Username only" bind:value={profile.messenger} /></label>
</div>
<small>These details are visible to approved members. Leave contact fields empty to keep them private.</small>
