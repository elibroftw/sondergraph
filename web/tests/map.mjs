// Run from the repository root after building web. All locations are test fixtures.
import { chromium } from 'playwright-core'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const toronto = { place: 'Toronto', coordinates: { latitude: 43.65, longitude: -79.38 } }
const mississauga = { place: 'Mississauga', coordinates: { latitude: 43.59, longitude: -79.64 } }
const montreal = { place: 'Montreal', coordinates: { latitude: 45.5, longitude: -73.57 } }
const tokyo = { place: 'Tokyo', coordinates: { latitude: 35.68, longitude: 139.76 } }
const person = (name, ...locations) => ({ id: name, name, locations, isPerson: true, parents: [] })
const people = [
  person('Avery Cole', toronto, mississauga),
  person('Blair Fox', toronto),
  person('Chris Lee', mississauga),
  person('Dana Cruz', montreal),
  person('Evan Park', tokyo),
  person('Frankie Kim', { ...tokyo, place: 'Shinjuku' }),
  person('Gale Jones'),
]
const data = {
  health: { workspace: { ok: true, root: 'Test workspace' } },
  stats: { people: people.length, withPhone: 0, multiSource: 0, tiers: {} },
  people: { people: [], total: 0 },
  places: { places: [] },
  graph: { nodes: [], edges: [], contacts: 0, friendships: 0, oneWay: 0 },
}
const root = resolve('src/Sondergraph.Api/wwwroot')
const browser = await chromium.launch(process.env.BROWSER_PATH
  ? { executablePath: process.env.BROWSER_PATH } : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' })
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(6000)
const button = name => page.getByRole('button', { name, exact: true })
const canada = button('4 contacts across 3 places. Show places')
const ontario = button('3 contacts across 2 places. Show places')
const list = page.getByRole('group', { name: 'Places in this group' })

try {
  await page.route('**/*', route => {
    const { hostname, pathname, searchParams } = new URL(route.request().url())
    if (hostname !== 'localhost') return route.abort()
    if (!pathname.startsWith('/api/')) {
      return route.fulfill({ path: join(root, pathname === '/' ? 'index.html' : pathname) })
    }
    const json = searchParams.has('network') ? people : data[pathname.slice(5)] ?? {}
    return route.fulfill({ json })
  })
  await page.goto('http://localhost/')
  await button('Network').click()
  await page.getByRole('tab', { name: 'Map' }).click()
  await canada.waitFor()
  assert.equal(await canada.locator('text').textContent(), '4')
  assert.equal(await page.locator('g.pin').count(), 2)
  await page.getByText(/6 contacts mapped/).waitFor()

  await canada.click()
  await ontario.waitFor()
  await button('Montreal, 1 contact').waitFor()
  assert.deepEqual(await list.locator('strong').allTextContents(), ['2', '2', '1'])
  await page.getByText(/count once/).waitFor()
  await ontario.press('Enter')
  await button('Mississauga, 2 contacts').waitFor()
  await button('Toronto, 2 contacts').waitFor()
  assert.equal(await list.getByRole('button').count(), 2)
  await list.getByRole('button', { name: /Toronto/ }).click()
  await button('Edit pin').waitFor()
  assert.deepEqual(await page.locator('.place-person > span:last-of-type').allTextContents(), ['Avery Cole', 'Blair Fox'])

  await button('Reset').click()
  await canada.waitFor()
  await canada.hover()
  await page.mouse.wheel(0, -1100)
  await ontario.waitFor()
  await page.locator('.city-labels').getByText('Montreal', { exact: true }).waitFor()
  await button('Zoom out').click()
  await canada.waitFor()
  await button('Zoom in').click()
  await ontario.waitFor()
  await button('Reset').click()
  await canada.waitFor()

  // Two different place names can share a pin. Each must remain accessible.
  await button('2 contacts across 2 places. Show places').click()
  await list.getByRole('button', { name: /Shinjuku/ }).click()
  await button('Frankie Kim').waitFor()

  await button('Choose contacts').click()
  await button('Clear selection').click()
  await page.getByRole('checkbox', { name: /Avery Cole/ }).check()
  await button('Show selected (1)').click()
  await button('1 contact across 2 places. Show places').waitFor()
  await button('Show all matches').click()

  await page.setViewportSize({ width: 390, height: 840 })
  await canada.click()
  await ontario.waitFor()
  await list.getByRole('button', { name: /Toronto/ }).click()
  await button('Toronto, 2 contacts').waitFor()
  assert.deepEqual(errors, [])
  console.log('Map totals, nested groups, manual zoom, keyboard, coincident pins, filters and mobile layout passed')
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-700))
  throw error
} finally {
  await browser.close()
}
