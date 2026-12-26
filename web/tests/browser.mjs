// Run after docker build -t sondergraph:local . Uses an isolated browser profile and test data.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const key = randomBytes(32).toString('hex')
const docker = (...args) => execFileSync('docker', args, {
  env: { ...process.env, SONDERGRAPH_API_KEY: key }, encoding: 'utf8'
}).trim()

const server = docker('run', '--rm', '-d', '-e', 'SONDERGRAPH_API_KEY',
  '-p', '127.0.0.1::8443', 'sondergraph:local')
let proxy, browser
try {
  proxy = docker('run', '--rm', '-d', '--network', 'container:' + server, '--entrypoint', 'sh',
    'caddy:2', '-c', `exec caddy run --config - --adapter caddyfile <<'EOF'
https://localhost:8443 {
  tls internal
  reverse_proxy 127.0.0.1:8080
}
EOF`)
  const url = 'https://localhost:' + docker('port', server, '8443/tcp').split(':').at(-1)
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
  // This disposable Caddy has a private CA. Restrict all traffic to the test origin.
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  await page.route('**/*', route => new URL(route.request().url()).origin === url
    ? route.continue() : route.abort())
  const errors = []
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('401')) errors.push(msg.text())
  })
  page.on('response', r => {
    if (r.status() >= 400 && !['/session', '/favicon.ico'].includes(new URL(r.url()).pathname)) {
      errors.push(r.status() + ' ' + r.url())
    }
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const login = async value => {
    await page.getByLabel('API key').fill(value)
    await click('Sign in')
  }
  try {
    for (let i = 0; i < 15; i++) {
      const response = await page.goto(url).catch(() => null)
      if (response?.ok()) break
      await delay(300)
    }
    await login('invalid')
    await page.getByRole('alert').waitFor()
    await login(key)
    await page.getByText(new URL(url).host).waitFor()
    assert.equal(await page.locator('.workspace-btn').count(), 0)
    console.log('HTTPS sign-in and hosted workspace passed')
    await click('Add contact')
    await page.getByPlaceholder('Ada Lovelace').fill('Demo User')
    await page.getByPlaceholder('ada@example.com').fill('demo@example.com')
    await page.getByRole('dialog').getByRole('button', { name: 'Add contact' }).click()
    await page.locator('.stats dd').first().getByText('1', { exact: true }).waitFor()
    const notes = page.getByRole('textbox', { name: 'Notes', exact: true })
    await notes.fill('Test note')
    const saved = page.waitForResponse(r => r.url().endsWith('/met') && r.status() === 200)
    await notes.press('Enter')
    await saved
    await page.reload()
    const filtered = page.waitForResponse(r => r.url().includes('/api/people?') && r.url().includes('Demo'))
    await page.getByLabel('Search contacts').fill('Demo')
    await filtered
    await page.locator('[data-person-id]').click()
    assert.equal(await notes.inputValue(), 'Test note')
    console.log('Contact creation, search and notes passed')
    await click('Refresh contacts')
    await page.getByLabel('Contact file').setInputFiles({
      name: 'updated.vcf', mimeType: 'text/vcard',
      buffer: Buffer.from('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Demo User\r\nEMAIL:demo@example.com\r\nTEL:15550112\r\nEND:VCARD\r\n'),
    })
    await click('Apply update')
    await page.getByText('0 added · 1 updated').waitFor()
    await click('Done')
    await page.reload()
    await page.locator('[data-person-id="demo-user"]').click()
    assert.equal(await notes.inputValue(), 'Test note')
    assert.deepEqual((await (await page.request.get(url + '/api/people')).json()).people[0].phones, ['15550112'])
    console.log('Hosted vCard refresh and note preservation passed')
    await click('Network')
    await page.getByRole('tab', { name: 'Tags' }).click()
    await click('Back to contacts')
    await click('Party planner')
    await click('Back to contacts')
    await click('Sign out')
    await page.getByLabel('API key').waitFor()
    assert.equal((await page.request.get(url + '/api/health')).status(), 401)
    assert.deepEqual(errors, [])
    console.log('Network, party planner and logout passed')
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(0, 750))
    throw error
  }
} finally {
  await browser?.close()
  if (proxy) docker('stop', proxy)
  docker('stop', server)
}
