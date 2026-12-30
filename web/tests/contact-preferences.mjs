// Run from the repository root after building the web app and the Release API.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright-core'

const folder = await mkdtemp(join(tmpdir(), 'sondergraph-preferences-'))
const server = spawn('dotnet', [
  'src/Sondergraph.Api/bin/Release/net10.0/Sondergraph.Api.dll',
  '--web-root', resolve('src/Sondergraph.Api/wwwroot'),
  '--handshake', '--desktop-workspace', folder, '--port', '0',
], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  env: { ...process.env, SONDERGRAPH_RECENT_FILE: join(folder, 'recent.txt') } })
const exited = once(server, 'exit')
let browser
try {
  const lines = createInterface({ input: server.stdout })
  const { url } = await new Promise((accept, reject) => {
    lines.on('line', line => {
      if (line.startsWith('{"event":"server.ready"')) accept(JSON.parse(line))
    })
    lines.on('close', () => reject(Error('API stopped before handshake')))
  })
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
  const request = (route, method = 'GET', data) => fetch(url + '/api/' + route, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const api = async (...args) => {
    const result = await request(...args)
    assert.ok(result.ok, args[0] + ' ' + result.status)
    return result.json()
  }
  for (const name of ['Alex Lee', 'River Park']) await api('people', 'POST', { name })
  const contact = 'people/alex-lee'
  await api(contact + '/tier', 'PATCH', { tier: 'extended-family' })
  await api('people/river-park/tags', 'PATCH', { add: ['Book Club', 'Work'], preserveSpelling: true })
  const parties = [{ slug: 'dinner', name: 'Dinner', members: ['alex-lee'] }, { slug: 'lunch', name: 'Lunch', members: [] }]
  for (const party of parties) await api('guest-lists/' + party.slug, 'PATCH', party)
  const people = await Promise.all([contact, 'people/river-park'].map(async path => {
    const person = await api(path)
    delete person.tiers // Simulate an older mobile document.
    return { ...person, parents: [], body: '' }
  }))

  for (const mobile of [false, true]) {
    const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1360, height: 850 },
      colorScheme: mobile ? 'light' : 'dark', hasTouch: mobile })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(9500)
    if (mobile) await page.addInitScript(seed => {
      localStorage.workspace ??= JSON.stringify(seed)
      window.SondergraphStorage = {
        read: () => localStorage.workspace,
        save: data => { localStorage.workspace = data; return true },
      }
    }, { version: 1, family: { preview: true, admin: true }, people, parties, pins: [] })

    const button = (name, pressed) => page.getByRole('button', { name, exact: true, pressed })
    const row = page.locator('[data-person-id="alex-lee"]')
    const toggle = async (name, previous) => {
      await button(name, previous).click()
      await button(name, !previous).waitFor()
    }
    if (mobile) await page.route('**/*', route => {
      const { hostname, pathname } = new URL(route.request().url())
      if (hostname !== 'local.sondergraph.invalid') return route.abort()
      return route.fulfill({ path: join(resolve('src/Sondergraph.Api/wwwroot'), pathname === '/' ? 'index.html' : pathname) })
    })
    await page.goto(mobile ? 'https://local.sondergraph.invalid/' : url)
    // The control should stay in the same spot when working through Needs fixing.
    const gender = page.getByRole('combobox', { name: 'Gender', exact: true })
    const river = page.locator('[data-person-id="river-park"]')
    await toggle('Needs fixing', false)
    await row.click()
    const first = await gender.boundingBox()
    const detail = await page.locator('.detail').boundingBox()
    assert.ok(first.width < 100 && first.y - detail.y < 60)
    assert.equal(await gender.inputValue(), '')
    await gender.selectOption('M')
    await row.waitFor({ state: 'detached' })
    await river.click()
    await button('Edit name for River Park').waitFor()
    assert.equal(await gender.inputValue(), '')
    assert.equal((await gender.boundingBox()).x, first.x)
    await gender.selectOption('F')
    await page.getByText('No one matches that filter.').waitFor()
    await page.reload()
    await row.click()
    assert.equal(await gender.inputValue(), 'M')
    await gender.selectOption('')
    await page.locator('.gender-input:enabled').waitFor()
    await toggle('Needs fixing', false)
    await river.waitFor({ state: 'detached' })
    await row.waitFor()
    await toggle('Needs fixing', true)
    await button('Extended family', true).waitFor()
    const source = page.getByRole('combobox', { name: 'Filter by source' })
    const readAlex = async () => mobile
      ? page.evaluate(() => JSON.parse(localStorage.workspace).people.find(p => p.id === 'alex-lee'))
      : api(contact)
    await toggle('Has Signal', false)
    await row.getByText('Signal', { exact: true }).waitFor()
    await page.reload()
    await source.selectOption('signal')
    await river.waitFor({ state: 'detached' })
    await row.click()
    await button('Has Signal', true).waitFor()
    const marked = await readAlex()
    assert.equal(marked.hasSignal, true)
    assert.deepEqual(marked.accounts, [])
    assert.deepEqual(marked.phones, [])
    assert.equal(marked.preferred, null)
    await toggle('Has Signal', true)
    await page.getByText('No one matches that filter.').waitFor()
    await source.selectOption('all')
    await button('+ Add account').click()
    await page.getByLabel('Platform', { exact: true }).selectOption('signal')
    await button('Mark as on Signal').click()
    await button('Has Signal', true).waitFor()
    assert.deepEqual((await readAlex()).accounts, [])
    await button('+ Add account').click()
    await page.getByLabel('Platform', { exact: true }).selectOption('signal')
    assert.equal(await button('Already on Signal').isDisabled(), true)
    await page.getByLabel('Handle', { exact: true }).fill('sample.42')
    await page.locator('.account-add').getByRole('button', { name: 'Add', exact: true }).click()
    const removeSignal = button('Remove signal account sample.42')
    await removeSignal.waitFor()
    assert.equal(await button('Has Signal', true).isDisabled(), true)
    assert.equal(await row.getByText('Signal', { exact: true }).count(), 1)
    await removeSignal.click()
    await removeSignal.waitFor({ state: 'detached' })
    await toggle('Has Signal', true)
    await toggle('Best friend', false)
    await row.getByText('Best friend').waitFor()
    await row.getByText('Extended family').waitFor()
    const tag = page.getByRole('combobox', { name: 'Add a tag' })
    await tag.fill('BOO')
    await page.getByRole('option', { name: 'Book Club' }).waitFor()
    await tag.press('ArrowDown')
    await tag.press('Enter')
    await button('Remove tag Book Club').waitFor()
    await tag.fill('wo')
    await page.getByRole('listbox', { name: 'Existing tags' }).getByRole('option', { name: 'Work' }).click()
    await button('Remove tag Work').waitFor()
    await tag.fill('book')
    assert.equal(await page.getByRole('option', { name: 'Book Club' }).count(), 0)
    await tag.fill('hiking')
    await tag.press('Enter')
    await button('Remove tag hiking').waitFor()
    await toggle('Do not contact', false)
    await row.locator('.contact-warning').waitFor()
    await page.reload()
    await row.locator('.contact-warning').waitFor()
    for (const name of ['Best friends', 'Extended family']) {
      await page.getByRole('tab', { name, exact: true }).click()
      await page.locator('[data-person-id="river-park"]').waitFor({ state: 'detached' })
      await row.getByText('Best friend').waitFor()
      assert.equal(await row.locator('.tier').count(), 2)
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (!mobile) {
      const stats = await api('stats')
      assert.equal(stats.people, 2)
      assert.deepEqual(stats.tiers, { 'extended-family': 1, best: 1, unknown: 1 })
      assert.equal((await api('people?q=rel:best')).total, 1)
      assert.equal((await request(contact + '/tier', 'PATCH', { tiers: ['best', 'bad-tier'] })).status, 400)
      assert.deepEqual((await api(contact)).tiers, ['extended-family', 'best'])
    }
    await button('Party planner').click()
    await page.locator('.party-name').filter({hasText:'Dinner'}).click()
    await page.locator('.party-guests .contact-warning').waitFor()
    await page.locator('.party-name').filter({hasText:'Lunch'}).click()
    await page.locator('.empty-guests').waitFor()
    await button('Add River Park').waitFor()
    assert.equal(await page.locator('.party-suggestions li').count(), 1)
    await page.reload()
    await row.click()
    await toggle('Do not contact', true)
    await toggle('Best friend', true)
    await button('Extended family', true).waitFor()
    await toggle('Extended family', true)
    await row.getByText('Unrated').waitFor()
    await button('Remove tag Book Club').click()
    await button('Remove tag Book Club').waitFor({ state: 'detached' })
    await button('Party planner').click()
    await page.locator('.party-name').filter({hasText:'Lunch'}).click()
    await button('Add Alex Lee').waitFor()
    await page.reload()
    await button('Add contact').click()
    const create = page.getByRole('dialog')
    await create.getByLabel('Name', { exact: true }).fill('Dana Chan')
    await create.getByRole('checkbox', { name: /Has Signal/ }).check()
    await create.getByRole('button', { name: 'Add contact' }).click()
    await button('Has Signal', true).waitFor()
    await page.getByRole('searchbox', { name: 'Search contacts' }).fill('has:signal')
    await row.waitFor({ state: 'detached' })
    await page.locator('[data-person-id]').getByText('Dana Chan').waitFor()
    assert.equal(await page.locator('[data-person-id]').count(), 1)
    assert.deepEqual(errors, [])
    console.log(mobile ? 'Offline' : 'Desktop', 'gender, relationships, autocomplete, Signal and contact warnings passed')
    await page.close()
  }
} finally {
  await browser?.close()
  server.kill()
  await exited
  await rm(folder, { recursive: true, force: true })
}
