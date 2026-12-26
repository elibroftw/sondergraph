// Requires Node 22+ and Docker. Only disposable containers and an anonymous volume are used.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const image = process.argv[2] ?? 'sondergraph:local'
const key = randomBytes(32).toString('hex')
const bearer = { Authorization: 'Bearer ' + key }
const docker = (...args) => execFileSync('docker', args, {
  env: { ...process.env, SONDERGRAPH_API_KEY: key }, encoding: 'utf8'
}).trim()

const missing = spawnSync('docker', ['run', '--rm', '--network', 'none', image], {
  encoding: 'utf8', timeout: 30000
})
assert.match(missing.stderr, /SONDERGRAPH_API_KEY/)
assert.equal(missing.status, 1)

const id = docker('run', '-d', '--rm', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
  '-p', '127.0.0.1::8080', '-e', 'SONDERGRAPH_API_KEY', image)
let base
async function request(path, status, options = {}) {
  const response = await fetch(base + path, { redirect: 'manual', ...options })
  assert.equal(response.status, status, path + ' returned ' + response.status)
  return response
}
async function ready() {
  for (let i = 0; i < 80; i++) {
    base = 'http://' + docker('port', id, '8080/tcp')
    const response = await fetch(base + '/api/health', { headers: bearer }).catch(() => null)
    if (response?.ok) {
      const health = await response.json()
      assert.equal(health.hosted, true)
      assert.equal(health.workspace.root, '/workspace')
      return
    }
    await delay(250)
  }
  throw new Error('Server did not become ready')
}

try {
  await ready()
  assert.match(await (await request('/', 200)).text(), /type="password"/)
  for (const path of ['/index.html', '/favicon.svg', '/api/health', '/api/people', '/other']) {
    await request(path, 401)
  }
  await request('/api/health', 401, { headers: { Authorization: 'Bearer bad' } })
  await request('/api/workspace/browse', 404, { headers: bearer })
  await request('/api/workspace', 404, { method: 'POST', headers: bearer })
  const origin = base.replace('http:', 'https:')
  const login = (value, expected, site = origin) => request('/session', expected, {
    method: 'POST', headers: { origin: site, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ key: value })
  })
  await login('bad', 401)
  await login(key, 403, 'https://elsewhere.example')
  const cookie = (await login(key, 302)).headers.get('set-cookie')
  for (const flag of ['secure', 'httponly', 'samesite=strict', 'path=/']) {
    assert.ok(cookie.toLowerCase().includes(flag))
  }
  assert.ok(!cookie.includes(key))
  const headers = { Cookie: cookie.split(';')[0] }
  const ui = await request('/', 200, { headers })
  assert.equal(ui.headers.get('cache-control'), 'no-store')
  const script = new URL((await ui.text()).match(/src="(\.?\/assets\/[^"]+\.js)"/)[1],ui.url).pathname
  await request(script, 200, { headers })
  await request(script, 401)
  const create = (expected, site) => request('/api/people', expected, {
    method: 'POST', headers: { ...headers, origin: site, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Hosted smoke test' })
  })
  await create(403, 'https://elsewhere.example')
  // Hold the same OS lock from another container sharing this volume.
  const holder = docker('run', '-d', '--rm', '--volumes-from', id, '--entrypoint', 'flock',
    image, '/workspace/data/.sondergraph/lock', 'sh', '-c', 'echo ready && sleep 30')
  try {
    for (let i = 0; i < 20 && docker('logs', holder) !== 'ready'; i++) await delay(100)
    assert.equal(docker('logs', holder), 'ready')
    await create(409, origin)
  } finally {
    docker('kill', holder)
  }
  await create(200, origin)
  const logout = await request('/logout', 302, { method: 'POST', headers: { ...headers, origin } })
  assert.match(logout.headers.get('set-cookie'), /expires=/i)
  docker('restart', id)
  await ready()
  await request('/api/health', 401, { headers })
  const people = await (await request('/api/people', 200, { headers: bearer })).json()
  assert.equal(people.total, 1)
  console.log('Hosted auth, isolation, cross-container locking and restart persistence passed.')
} finally {
  docker('stop', id)
}
