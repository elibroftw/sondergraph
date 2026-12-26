// Smoke test of the actual Docker entrypoint, with an empty volume and no live accounts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { get } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'

const docker = (...args) => execFileSync('docker', args, {encoding:'utf8'}).trim()
const id = docker('run', '--rm', '-d', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
  '-p','127.0.0.1::8080', '--mount','type=bind,source=' + resolve('deploy/community.example.json') + ',target=/config/community.json,readonly',
  '-e','SONDERGRAPH_COMMUNITY_CONFIG=/config/community.json', '-e','SONDERGRAPH_COMMUNITY_ADMIN_PHONE=+15550100001',
  '-e','TWILIO_VERIFY_SERVICE_SID=test', '-e','TWILIO_ACCOUNT_SID=test','-e','TWILIO_AUTH_TOKEN=test',
  '-e','FACEBOOK_APP_ID=123', '-e','FACEBOOK_APP_SECRET=test', process.argv[2] ?? 'sondergraph:local')
try {
  const port = Number(docker('port',id,'8080/tcp').split(':').at(-1))
  const read = (path, host = 'family.example.com') => new Promise((ok, fail) => {
    get({host:'127.0.0.1',port,path,headers:{host}}, res => {
      let body = ''
      res.on('data', d => { body += d })
      res.on('end', () => ok({status:res.statusCode, body, headers:res.headers}))
    }).on('error',fail)
  })
  for (let i = 0; i < 60; ++i) {
    try { await read('/'); break } catch { await delay(250) }
  }
  assert.equal((await read('/')).headers.location,'/community')
  assert.equal((await read('/contacts')).headers.location,'/community')
  assert.equal((await read('/community','another.example.com')).status,403)
  const page = await read('/community')
  assert.equal(page.status,200)
  assert.match(page.body, /<script type="module"/)
  assert.equal(page.headers['cache-control'],'no-store')
  for (const route of ['/api/health','/api/people','/api/graph','/api/workspace','/api/community/add-contact'])
    assert.equal((await read(route)).status,404)
  const session = JSON.parse((await read('/api/community/session')).body)
  assert.equal(session.status,'anonymous')
  assert.equal(session.preview,false)
  assert.equal(session.admin,false)
  assert.equal(session.defaultPage,'tree')
  assert.equal(session.features,null)
  assert.equal(session.memberFeatures,null)
  assert.equal(session.facebook,true)
  assert.deepEqual(session.people,[])
  assert.deepEqual(session.links,[])
  const login = await read('/api/community/auth/facebook')
  assert.equal(login.status,302)
  const redirect = new URL(login.headers.location)
  assert.equal(redirect.searchParams.get('redirect_uri'),'https://family.example.com/signin-facebook')
  console.log('Community Docker entrypoint, HTTPS host, anonymous privacy, OAuth callback and disabled personal endpoints passed')
} finally {
  docker('stop','-t','3',id)
}
