// From the repository root, after npm --prefix web run build and dotnet build -c Release.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile, stat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

const folder = await mkdtemp(join(tmpdir(), 'sondergraph-test ü-'))
const api = spawn('dotnet', [
  'src/Sondergraph.Api/bin/Release/net10.0/Sondergraph.Api.dll',
  '--web-root', resolve('src/Sondergraph.Api/wwwroot'),
  '--handshake', '--desktop-workspace', folder, '--port', '0',
], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  env: { ...process.env, SONDERGRAPH_RECENT_FILE: join(folder, 'recent.txt') } })
const exited = once(api, 'exit')
let browser
async function assertListOnly(page) {
  assert.equal(await page.locator('aside.detail').count(), 0)
  const list = await page.getByRole('region', { name: 'Contacts', exact: true }).boundingBox()
  const search = await page.getByRole('searchbox', { name: 'Search contacts' }).boundingBox()
  assert.equal(list.x, search.x)
  assert.equal(list.width, search.width)
}

try {
  const lines = createInterface({ input: api.stdout })
  const ready = await new Promise((accept, reject) => {
    lines.on('line', line => {
      if (line.startsWith('{"event":"server.ready"')) accept(JSON.parse(line))
    })
    lines.on('close', () => reject(Error('API stopped before handshake')))
  })
  assert.equal(ready.workspace, folder)
  assert.equal(await readFile(join(folder, 'recent.txt'), 'utf8'), folder)
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ colorScheme })
    page.setDefaultTimeout(8000)
    await page.goto(ready.url)
    const add = page.getByRole('button', { name: 'Add contact', exact: true })
    for (const width of [1180, 720, 360]) {
      await page.setViewportSize({ width, height: 820 })
      const search = await page.getByRole('searchbox').boundingBox()
      const circle = await add.boundingBox()
      await assertListOnly(page)
      assert.equal(circle.width, circle.height)
      assert.equal(circle.x + circle.width, search.x + search.width)
      assert.ok(circle.y > search.y + search.height)
      assert.ok(circle.y < search.y + search.height + 20)
    }
    await add.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await page.setViewportSize({ width: 1180, height: 820 })
    await page.locator('.workspace-btn').click()
    const choose = page.getByRole('button', { name: 'Use this directory' })
    await choose.hover()
    const contrast = await choose.evaluate(async button => {
      await Promise.all(button.getAnimations().map(animation => animation.finished))
      const styles = getComputedStyle(button)
      const canvas = document.createElement('canvas').getContext('2d')
      function luminance(color) {
        canvas.fillStyle = color
        canvas.fillRect(0, 0, 1, 1)
        const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data, channel => {
          const x = channel / 255
          return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4
        })
        return r * .2126 + g * .7152 + b * .0722
      }
      const text = luminance(styles.color)
      const background = luminance(styles.backgroundColor)
      return (Math.max(text, background) + .05) / (Math.min(text, background) + .05)
    })
    assert.ok(contrast >= 4.5, 'Low picker contrast in ' + colorScheme)
    await choose.click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    console.log(colorScheme, 'add button and folder selection passed, hover contrast', contrast.toFixed(2))
    await page.close()
  }
  const page = await browser.newPage()
  // Mirror the desktop shell's shortcut without opening a native window.
  await page.addInitScript(() => {
    window.sondergraphDesktop = true
    window.addEventListener('keydown', event => {
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyO') window.setupShortcut = true
    })
  })
  page.on('pageerror', e => console.error(e.message))
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(7500)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const tab = name => page.getByRole('tab', { name, exact: true }).click()
  const card = (name, phone, extra = '') => ['BEGIN:VCARD','VERSION:3.0','FN:' + name,'TEL:' + phone,extra,'END:VCARD',''].join('\r\n')
  const path = join(folder, 'data', 'raw', 'contacts.vcf')
  const initial = card('Alex Sample', '15550111') + card('Taylor Sample', '15550112') + card('Lee Other', '15550113')
  await writeFile(path, initial)
  await page.goto(ready.url)
  const refresh = async counts => {
    await click('Refresh contacts')
    await page.getByRole('combobox', { name: 'Contact export' }).waitFor()
    await click('Apply update')
    await page.getByRole('dialog').getByText(counts).waitFor()
    await click('Done')
  }
  await refresh('3 added · 0 updated')
  await page.locator('[data-person-id="alex-sample"]').waitFor()
  await assertListOnly(page)
  await writeFile(path, initial.replace('TEL:15550112','TEL:15550112\r\nEMAIL:tester@example.org\r\nCATEGORIES:Friends,Bookclub'))
  await refresh('0 added · 1 updated')
  const person = join(folder, 'data','people','taylor-sample','person.md')
  const before = await stat(person)
  await refresh('0 added · 0 updated')
  assert.equal((await stat(person)).mtimeMs, before.mtimeMs)
  const base = ready.url + '/api'
  const logo = page.locator('.brand svg')
  const logoColor = () => logo.evaluate(el=>getComputedStyle(el).color)
  assert.equal(await logoColor(),'rgb(0, 191, 255)')
  await click('Settings')
  await click('Sondergraph violet')
  await page.getByRole('button',{name:'Sondergraph violet',pressed:true}).waitFor()
  assert.notEqual(await logoColor(),'rgb(0, 191, 255)')
  await page.getByRole('dialog').locator('input[type=color]').fill('#ff7b90')
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.brand svg')).color==='rgb(255, 123, 144)')
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('.brand svg') && getComputedStyle(document.querySelector('.brand svg')).color==='rgb(255, 123, 144)')
  await click('Settings')
  await click('Reset to default')
  await page.getByRole('button',{name:'Lenerva (default)',pressed:true}).waitFor()
  await click('Close settings')
  assert.equal(await logoColor(),'rgb(0, 191, 255)')
  console.log('Lenerva, classic and custom accent, logo, desktop persistence and reset passed')
  const noPhone=await page.request.post(base+'/people',{data:{name:'No Phone'}})
  assert.equal(noPhone.ok(),true)
  await page.reload()
  await page.locator('[data-person-id="no-phone"]').waitFor()
  await click('Reachable')
  await page.locator('[data-person-id="no-phone"]').waitFor({state:'detached'})
  await page.locator('[data-person-id="alex-sample"]').waitFor()
  assert.equal(await page.locator('[data-person-id]').count(),3)
  assert.equal((await (await page.request.get(base+'/people?network=true&reachable=true')).json()).length,3)
  assert.equal((await (await page.request.get(base+'/graph?includeUnlinked=true&reachable=true')).json()).contacts,3)
  await page.getByRole('searchbox').fill('Taylor')
  await page.locator('[data-person-id="alex-sample"]').waitFor({state:'detached'})
  await page.locator('[data-person-id="taylor-sample"]').waitFor()
  assert.equal(await page.locator('[data-person-id]').count(),1)
  await click('Clear')
  await page.locator('[data-person-id="no-phone"]').waitFor()
  await click('Reachable')
  await page.locator('[data-person-id="no-phone"]').waitFor({state:'detached'})
  await click('Reachable')
  await page.locator('[data-person-id="no-phone"]').waitFor()
  assert.ok((await page.request.delete(base+'/people/no-phone')).ok())
  await page.reload()
  console.log('Reachable phone-only list, combined search, Clear, toggle and network filter passed')
  const blocked = await page.request.post(base + '/contacts/refresh?source=../contacts.vcf',
    { headers: { 'Content-Type': 'application/octet-stream' } })
  assert.equal(blocked.status(), 409)
  const invalid = await page.request.post(base + '/contacts/refresh?format=zip',
    { data: Buffer.from('bad archive'), headers: { 'Content-Type': 'application/octet-stream' } })
  assert.equal(invalid.status(), 400)
  console.log('VCF refresh, repeat without rewrites, invalid source and archive passed')
  const located = await page.request.patch(base + '/people/alex-sample/locations', { data: { place: 'Toronto', kind: 'home' } })
  assert.equal(located.status(), 200)
  await click('Network')
  await page.getByLabel('Include people without recorded friendships').check()
  await page.getByRole('img', { name: /with 3 contacts/ }).waitFor()
  await tab('Family tree')
  await click('Choose contacts')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: /Lee Other/ }).uncheck()
  await click('Show selected (2)')
  await page.getByLabel('Parent', { exact: true }).selectOption('alex-sample')
  await page.getByLabel('Child', { exact: true }).selectOption('taylor-sample')
  await click('Link parent and child')
  await page.locator('.tree .member').first().waitFor()
  assert.equal(await page.locator('.tree .member').count(), 2)
  const cycle = await page.request.patch(base + '/graph/parent', { data: { parentId: 'taylor-sample', childId: 'alex-sample' } })
  assert.equal(cycle.status(), 400)
  await tab('Map')
  await page.getByText('2 of 3 contacts').waitFor()
  await click('Place on map')
  await page.getByLabel('Latitude').fill('43.65')
  await page.getByLabel('Longitude').fill('-79.38')
  await click('Save pin')
  await page.locator('g.pin').waitFor()
  await click('Zoom in')
  await click('Reset')
  await tab('Family tree')
  await page.locator('.tree .member').first().waitFor()
  await click('Back to contacts')
  await page.getByRole('searchbox').fill('Sample')
  await page.locator('[data-person-id="lee-other"]').waitFor({ state: 'hidden' })
  await click('Network')
  await tab('Map')
  await page.getByText('2 of 2 filtered contacts').waitFor()
  await page.locator('g.pin').waitFor()
  await tab('Family tree')
  await page.locator('summary').filter({ hasText: 'Manage 1 family link' }).click()
  await click('Unlink')
  await page.locator('.tree').waitFor({ state: 'hidden' })
  await click('Back to contacts')
  await assertListOnly(page)
  await page.locator('[data-person-id="alex-sample"]').click()
  const detail = page.getByRole('complementary', { name: 'Contact detail' })
  await detail.getByRole('heading', { name: /Alex Sample/ }).waitFor()
  assert.ok((await page.locator('.list').boundingBox()).width < (await page.locator('.search').boundingBox()).width)
  await click('Delete contact')
  await click('Yes, delete')
  await detail.waitFor({ state: 'detached' })
  await page.locator('[data-person-id="taylor-sample"]').waitFor()
  await assertListOnly(page)
  console.log('Full-width list before selection and after deletion passed')
  const setup = page.getByRole('link', { name: 'Back to setup' })
  for (const action of ['Network', 'Party planner', 'Family community']) {
    await setup.waitFor()
    assert.equal(await setup.getAttribute('href'), '/__sondergraph/back-to-setup')
    await click(action)
    assert.equal(await setup.count(), 0)
    await click('Back to home')
  }
  await click('Network')
  await page.keyboard.press('Control+Shift+KeyO')
  await setup.waitFor()
  assert.equal(await page.evaluate(() => !!window.setupShortcut), false)
  console.log('Feature arrows and keyboard shortcut return home before setup')
  await page.getByRole('searchbox').fill('')
  const memberFeatures = {tree:true, contactDetails:false, profile:false, referrals:false, accountSecurity:true}
  await writeFile(join(folder, 'data', 'community.config.json'), JSON.stringify({
    name: 'Test family', author:'Community admin', founderId:'founder',
    people:[{id:'founder',profile:{name:'Community admin'}}], links:[], defaultPage:'tree',memberFeatures,
  }))
  await click('Family community')
  await click('Manage')
  await click('Add person')
  await page.getByLabel('Full name').fill('River Tester')
  await page.getByLabel('Occupation').fill('Architect')
  await click('Save profile')
  await page.getByRole('combobox', { name: 'Of', exact: true }).selectOption('founder')
  await click('Add connection')
  await page.getByText('Connection added.').waitFor()
  await click('Settings')
  const link = await page.getByRole('link',{name:'Download family configuration'}).getAttribute('href')
  const seed = JSON.parse(decodeURIComponent(link.split(',')[1]))
  assert.equal(seed.people.length, 2)
  assert.equal(seed.defaultPage,'tree')
  assert.deepEqual(seed.memberFeatures,memberFeatures)
  assert.equal(seed.links.length, 1)
  assert.deepEqual(Object.keys(seed.links[0]), ['from','to','kind'])
  assert.equal('accounts' in seed,false)
  await click('Back to family tree')
  await click('Center on Community admin')
  await click('Ancestors')
  await page.locator('.stage path.blood').waitFor({state:'attached'})
  assert.equal(await page.locator('.stage .node').count(), 2)
  await click('Center on River Tester')
  await page.waitForFunction(() => document.querySelectorAll('.stage .node').length === 1)
  await click('Back to home')
  await setup.waitFor()
  assert.equal(await page.getByText('River Tester').count(), 0)
  await click('Family community')
  await page.getByRole('searchbox').fill('Architect')
  await page.locator('.results button').first().click()
  page.once('dialog', d => d.accept())
  await click('Add to contacts')
  await page.getByText('Added to your personal contacts.').waitFor()
  await click('Back to home')
  await page.locator('[data-person-id="river-tester"]').waitFor()
  console.log('Private family workspace, ancestors, search and explicit contact copy passed')
  assert.deepEqual(errors, [])
  console.log('Network, selection, family links, cycle rejection, offline map, filters and persisted pins passed')
} finally {
  await browser?.close()
  api.kill()
  await exited
  await rm(folder, { recursive: true, force: true })
}
