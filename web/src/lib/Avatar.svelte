<script lang="ts">
  import { initials } from './format'

  let { name, size = 36 }: { name: string; size?: number } = $props()
  // Keep a person's colour consistent across the directory, guest list and trees.
  const hues = [258, 162, 211, 20, 326, 189, 42, 276]
  const hue = $derived(hues[Array.from(name).reduce((sum, c) => sum + c.charCodeAt(0), 0) % hues.length])
</script>

<span aria-hidden="true" style:--hue={hue} style:--size={size + 'px'}>{initials(name)}</span>

<style>
  span {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: var(--size);
    height: var(--size);
    border-radius: 50%;
    background: light-dark(hsl(var(--hue) 75% 92%), hsl(var(--hue) 36% 23%));
    color: light-dark(hsl(var(--hue) 56% 32%), hsl(var(--hue) 84% 81%));
    font: 750 calc(var(--size) * .36) var(--font-display);
    letter-spacing: .01em;
  }
</style>
