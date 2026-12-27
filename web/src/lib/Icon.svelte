<script module lang="ts">
  const paths = {
    external: 'M14 4h6v6m0-6L10 14m0-9H4v15h15v-6',
    lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
    history: 'M12 6Q7 3 2 5V20Q7 18 12 21Q17 18 22 20V5Q17 3 12 6V21',
    people: 'M15 20v-1.5c0-3.3-2.7-5-6.5-5S2 15.2 2 18.5V20 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 6.6 M17.5 14c3 .7 4.5 2 4.5 5.5',
    network: 'M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M10.5 8l-4 7M13.5 8l4 7M8 18h8',
    calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2 M7 3v4M17 3v4M3 10h18 M7.5 14h.1m4.4 0h.1m4.4 0h.1M7.5 17h.1m4.4 0h.1',
    tree: 'M10 3h4q1 0 1 1v4H9V4q0-1 1-1 M12 8v4m-7 4v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
    family: 'M12 21S2 15 2 8.5C2 3 9 1.5 12 6c3-4.5 10-3 10 2.5C22 15 12 21 12 21Z',
    search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5',
    phone: 'M6.4 3h-2A1.5 1.5 0 0 0 3 4.6C3.5 12.9 11.1 20.5 19.4 21a1.5 1.5 0 0 0 1.6-1.4v-3.2c0-.7-.5-1.3-1.1-1.5l-3.7-1a1.6 1.6 0 0 0-1.5.4l-1.5 1.5a15 15 0 0 1-5-5l1.5-1.5a1.6 1.6 0 0 0 .4-1.5l-1-3.7C8.9 3.5 8.3 3 7.6 3Z',
    mail: 'M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2 M3 7l9 6 9-6',
    layers: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
    pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    help: 'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 2.83q-1 .4-1 2.17m0 3v.1',
    folder: 'M3 6q0-2 2-2h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6Z M3 10h18',
    link: 'M9 15l6-6 M10 7l2.8-2.8a5 5 0 0 1 7 7L17 14M14 17l-2.8 2.8a5 5 0 0 1-7-7L7 10',
    refresh: 'M4 9a8.5 8.5 0 0 1 14-3l2 2M20 3v5h-5M20 15A8.5 8.5 0 0 1 6 18l-2-2M4 21v-5h5',
    flag: 'M5 22V4c6-5 9 4 15 0v10c-6 4-9-5-15 0',
    tag: 'M3 4q0-1 1-1h8l9 9q1 1 0 2l-7 7q-1 1-2 0l-9-9V4Z M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
    map: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16M15 5v16',
    fit: 'M3 9V4h5M16 4h5v5M3 15v5h5M16 20h5v-5',
    focus: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M12 2v4m0 12v4M2 12h4m12 0h4 M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    settings: 'M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    edit: 'm15 5 4 4M3 21l1-5L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20Z',
    spark: 'M10 4q1 9 9 9-8 1-9 9-1-8-8-9 7 0 8-9ZM18 2v6m-3-3h6',
    down: 'm6 9 6 6 6-6',
    right: 'm9 6 6 6-6 6',
    plus: 'M5 12h14M12 5v14',
    minus: 'M5 12h14',
    close: 'M6 6l12 12M18 6 6 18',
    exit: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5',
    book: 'M5 5q0-2 2-2h11q2 0 2 2v14q0 2-2 2H7q-2 0-2-2ZM3 7h3m-3 5h3m-3 5h3M15 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M9 17c.5-4 6.5-4 7 0',
    instagram: 'M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 7h.2',
    linkedin: 'M4 9v11M4 4v.1M10 9v11m0-6.5c0-6.5 10-6.5 10 0V20',
  }
  export type IconName = keyof typeof paths
</script>

<script lang="ts">
  let { name, size = 18 }: { name: IconName; size?: number } = $props()
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width={name === 'linkedin' ? 3.8 : 1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d={paths[name]} />
</svg>

<style>
  svg { flex: none; vertical-align: middle; }
</style>
