// Self-hosted variable fonts. Bundled rather than loaded from a CDN: this is a local
// app that must work offline, and a font request is an unnecessary third-party leak.
import '@fontsource-variable/montserrat'
import '@fontsource-variable/manrope'
import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import CommunitySite from './lib/community/CommunitySite.svelte'
import Hub from './lib/community/Hub.svelte'
import { prefix } from './lib/server'
import { loadAppearance } from './lib/defaultSettings'

void loadAppearance()
const target = document.getElementById('app')!
const app = location.pathname === '/hub' ? mount(Hub, { target })
  : prefix || location.pathname.replace(/\/$/, '') === '/community'
  ? mount(CommunitySite, { target })
  : mount(App, { target })

export default app
