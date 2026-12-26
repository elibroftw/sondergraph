// Run from the repo root after building web and tests/Community.TestHost in Release.
// Synthetic family and providers only. Both the browser and the test host stay on loopback.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const origin = 'https://127.0.0.1:' + socket.address().port
socket.close()
await once(socket, 'close')
const folder = await mkdtemp(join(tmpdir(), 'sondergraph-family-'))
const config = JSON.parse(await readFile('deploy/community.example.json', 'utf8'))
config.publicOrigin = origin
config.subregions={Vasai:['Chulne','Manickpur','Guru Nanak Nagar']}
config.people[1].profile.whatsApp='+15550100009'
for (let i = 0; i < 106; i++) {
  const id = 'relative-' + i
  config.people.push({ id, profile: { name: 'Relative ' + i } })
  config.links.push({ from: i < 5 ? 'parent' : 'relative-' + (Math.floor(i / 5) - 1), to: id, kind: 'parent' })
}
const file = join(folder, 'config.json')
const owner = '+15550100001'
const phone = '+15550100002'
let api, exited
const launch = () => spawn('dotnet', [
  'tests/Community.TestHost/bin/Release/net10.0/Community.TestHost.dll',
  resolve('src/Sondergraph.Api/wwwroot'), file,
], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true, env: {
  ...process.env, SONDERGRAPH_WORKSPACE: folder, SONDERGRAPH_COMMUNITY_ADMIN_PHONE: owner,
  TWILIO_VERIFY_SERVICE_SID: 'test', TWILIO_ACCOUNT_SID: 'test', TWILIO_AUTH_TOKEN: 'test',
  FACEBOOK_APP_ID: '123', FACEBOOK_APP_SECRET: 'test',
} })
const errors = []
let browser
const click = (page, name) => page.getByRole('button', {name, exact:true}).click()
const field = (page, name, value) => page.getByLabel(name, {exact:true}).fill(value)
const state = async p => (await p.request.get(origin + '/api/community/session')).json()
const post = (p, path, data = {}) => p.request.post(origin + '/api/community/' + path,
  { data, headers: { Origin: origin, 'X-Sondergraph': 'community' } })
const advance = p => p.request.post(origin + '/advance', {headers: {Origin: origin}})
const fits = async p => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
async function open(colorScheme, width = 1200, desktop = false) {
  const page = await browser.newPage({ colorScheme, viewport:{width,height:820}, ignoreHTTPSErrors: true })
  if (desktop) await page.addInitScript(() => { window.sondergraphDesktop = true })
  page.setDefaultTimeout(6500)
  page.on('pageerror', err => errors.push(err.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    errors.push('Unexpected external resource')
    return route.abort()
  })
  await page.goto(origin)
  await page.getByText('Welcome back').waitFor()
  assert.equal(await page.locator('.community').evaluate(el => getComputedStyle(el).colorScheme), colorScheme)
  await fits(page)
  return page
}
async function login(page, number, phrase) {
  if (phrase) {
    await click(page, 'Have a referral? Join the family')
    await field(page, 'Secret phrase', phrase)
  }
  await field(page, 'International phone number', number)
  await click(page, 'Send WhatsApp code')
  await field(page, 'Verification code', '123456')
  await click(page, 'Verify number')
}
async function invite(page) {
  await click(page, 'Referrals')
  await click(page, 'Create referral')
  return page.locator('.invitation code').innerText()
}
async function restart() {
  if (api) {
    await Promise.all(browser.contexts().map(c => c.close()))
    api.kill()
    await exited
  }
  await writeFile(file, JSON.stringify(config))
  api = launch()
  exited = once(api, 'exit')
  const lines = createInterface({input:api.stdout})
  await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error('Server timeout')), 15000)
    lines.on('line', line => {
      if (line.includes('Now listening on:')) {clearTimeout(timeout); ok()}
      if (/fail:|Exception/.test(line)) console.error(line)
    })
    lines.on('close', () => {clearTimeout(timeout); fail(Error('Test host exited'))})
  })
}
async function checkPrivate(page) {
  assert.equal(await page.getByRole('button',{name:'Private workspace'}).count(),0)
  for (const path of ['health','people','graph','guest-lists','stats','contacts/exports','workspace/browse']) {
    assert.equal((await page.request.get(origin + '/api/' + path)).status(),404,path)
  }
  for (const path of ['people','contacts/refresh?format=vcf','community/add-contact']) {
    const result = await page.request.post(origin + '/api/' + path, {
      headers:{Origin:origin,'X-Sondergraph':'community'},data:{id:'founder',name:'Disallowed'}
    })
    assert.equal(result.status(),404,path)
  }
}
try {
  await restart()
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' })
  const admin = await open('dark',1200,true)
  const exit = admin.getByRole('link',{name:'Exit workspace',exact:true})
  await exit.waitFor()
  assert.equal(await admin.locator('.workspace-heading .setup-back').count(),0)
  assert.deepEqual((await state(admin)).people, [])
  assert.equal((await post(admin,'referrals')).status(),403)
  assert.equal((await post(admin,'auth/start',{phone})).status(),403)
  assert.equal((await admin.request.post(origin + '/api/community/auth/start',{
    headers:{Origin:'https://example.org'}, data:{phone:owner}})).status(),403)
  await checkPrivate(admin)
  await login(admin, owner)
  await admin.getByText('108 people').waitFor()
  assert.equal(await admin.locator('.family-account .workspace-exit').count(),1)
  assert.equal(await admin.getByRole('button',{name:'Sign out'}).count(),1)
  assert.equal((await state(admin)).defaultPage,'tree')
  const health = await (await admin.request.get(origin+'/api/health')).json()
  assert.equal(health.workspace.root,join(folder,'admin-workspace'))
  assert.match(await admin.locator('.identity').innerText(),/Alex Sample\s+Administrator/)
  assert.equal(await admin.locator('aside .relationship').textContent(),'You')
  assert.equal(await admin.getByRole('button',{name:'Add to contacts'}).count(),0)
  assert.equal((await post(admin,'add-contact',{id:'founder'})).status(),400)
  await field(admin,'Find a family member','Robin Sample')
  await admin.locator('.results button').click()
  assert.equal(await admin.locator('aside .relationship').textContent(),'Parent')
  admin.once('dialog', d => d.accept())
  await click(admin,'Add to contacts')
  await admin.getByText('Added to your private workspace.').waitFor()
  assert.equal(await admin.getByRole('button',{name:'Add to contacts'}).count(),0)
  assert.equal((await post(admin,'add-contact',{id:'parent'})).status(),409)
  await click(admin,'Go to contact')
  await admin.locator('[data-person-id="robin-sample"]').waitFor()
  await admin.getByRole('complementary',{name:'Contact detail'}).getByRole('heading',{name:/Robin Sample/}).waitFor()
  assert.match(await admin.locator('.workspace-owner').innerText(),/Alex Sample\s+Administrator/)
  const patchContact=(field,data)=>admin.request.patch(origin+'/api/people/robin-sample/'+field,{headers:{Origin:origin},data})
  assert.ok((await patchContact('name',{name:'Robin Personal'})).ok())
  assert.ok((await patchContact('phones',{remove:'+15550100009'})).ok())
  assert.equal((await state(admin)).contacts.parent.id,'robin-sample')
  assert.equal((await post(admin,'add-contact',{id:'parent'})).status(),409)
  assert.equal(await exit.count(),0)
  await click(admin,'Network')
  await click(admin,'Back to home')
  await click(admin,'Party planner')
  await click(admin,'Back to home')
  await click(admin,'Back to family community')
  await admin.getByText('108 people').waitFor()
  await exit.waitFor()
  assert.equal((await admin.request.get(origin+'/api/workspace/browse')).status(),404)
  console.log('Admin workspace, explicit contact copy, Network and Party planner passed')
  assert.equal(await admin.locator('.stage path.blood').count(),107)
  await field(admin, 'Find a family member','Relative 105')
  await admin.locator('.results button').click()
  await admin.getByRole('heading',{name:'Relative 105',exact:true}).waitFor()
  await admin.waitForFunction(() => {
    const rect = document.querySelector('.stage .chosen').getBoundingClientRect()
    const box = document.querySelector('.stage').getBoundingClientRect()
    return Math.abs((rect.left + rect.right - box.left - box.right) / 2) < 1
  })
  await click(admin,'Ancestors')
  await admin.getByText('4 people').waitFor()
  assert.equal((await post(admin,'connection',{link:{from:'founder',to:'parent',kind:'parent'}})).status(),400)
  console.log('Private before sign-in, 108 people, centering, ancestor filter and cycle rejection passed')
  const phrase = await invite(admin)
  assert.match(phrase,/^alex-[a-z]{8}-[a-z]{8}$/)
  const member = await open('light',360)
  await login(member,phone,phrase)
  await field(member,'Full name','Chris Example')
  await field(member,'Occupation','Teacher')
  await field(member,'City or region','Vasai')
  await member.waitForFunction(()=>document.querySelector('#profile-areas')?.children.length===3)
  await field(member,'Village or neighbourhood','Chulne')
  await field(member,'Shared WhatsApp number','+15550100003')
  await member.getByLabel('Who are you related to?').selectOption('founder')
  await member.getByLabel('I am their').selectOption('marriage')
  await fits(member)
  await click(member,'Submit for approval')
  await member.getByText('Waiting for approval').waitFor()
  const pending = await state(member)
  await checkPrivate(member)
  assert.deepEqual(pending.people,[])
  assert.deepEqual(pending.queue,[])
  assert.equal((await post(member,'referrals')).status(),403)
  assert.equal((await post(member,'auth/start',{phone:'+15550100004',phrase})).status(),403)
  await click(admin,'Review')
  await click(admin,'Approve')
  await admin.getByText('Membership approved.').waitFor()
  await click(member,'Check status')
  await member.getByText('109 people').waitFor()
  await checkPrivate(member)
  assert.deepEqual((await state(member)).features,config.memberFeatures)
  assert.equal(await member.locator('.stage path:not(.blood)').count(),1)
  await fits(member)
  assert.equal(await member.getByRole('link',{name:'WhatsApp'}).getAttribute('href'),'https://wa.me/15550100003')
  assert.equal((await member.locator('.identity').innerText()).trim(),'Chris Example')
  assert.equal(await member.locator('aside .relationship').textContent(),'You')
  assert.equal(await member.getByRole('link',{name:'Save contact'}).count(),0)
  assert.equal((await state(member)).contacts,null)
  assert.equal((await state(member)).roles,null)
  await member.getByText('Chulne, Vasai',{exact:true}).waitFor()
  await field(member,'Find a family member','Robin Sample')
  await member.locator('.results button').click()
  assert.equal(await member.locator('aside .relationship').textContent(),'Parent of a relative by marriage')
  const vcard = await member.getByRole('link',{name:'Save contact'}).getAttribute('href')
  assert.ok(decodeURIComponent(vcard).includes('TEL;TYPE=CELL:+15550100009'))
  assert.ok(!decodeURIComponent(vcard).includes(phone))
  assert.equal((await post(member,'review',{id:'ignored',approve:true})).status(),403)
  assert.equal((await post(member,'add-contact',{id:'founder'})).status(),404)
  assert.equal((await post(member,'from-contact',{name:'Should fail',relativeId:'founder',relation:'parent'})).status(),403)
  assert.equal((await post(member,'profile',{id:'founder',profile:{name:'Other'}})).status(),403)
  const chris = (await state(member)).myId
  assert.equal((await post(member,'role',{id:chris,role:'advisor'})).status(),403)
  assert.equal((await post(member,'history',{city:'Vasai',text:'Denied'})).status(),403)
  assert.equal((await post(admin,'role',{id:'founder',role:'member'})).status(),400)
  await click(admin,'Manage')
  await admin.getByRole('combobox',{name:'Family member',exact:true}).selectOption(chris)
  admin.once('dialog',d=>d.accept())
  await click(admin,'Make trusted advisor')
  await admin.getByText('Role updated.').waitFor()
  await member.reload()
  await member.locator('.identity').getByText('Trusted advisor').waitFor()
  await fits(member)
  await checkPrivate(member)
  assert.equal((await state(member)).contacts,null)
  assert.equal((await post(member,'role',{id:chris,role:'member'})).status(),403)
  assert.equal((await post(member,'from-contact',{name:'A Person',contactId:'robin-sample',relativeId:'parent',relation:'sibling'})).status(),403)
  assert.equal((await post(member,'remove-member',{id:'parent'})).status(),403)
  assert.equal((await post(member,'remove-member',{id:'founder'})).status(),403)
  await click(member,'History')
  await click(member,'Add city history')
  await field(member,'City name','Vasai')
  await field(member,'City history','A local story.\n\nA second paragraph.')
  await click(member,'Publish history')
  await member.getByRole('heading',{name:'History of Vasai'}).waitFor()
  await click(member,'Edit history')
  await field(member,'City history','A local story.\n\nUpdated from an advisor.')
  await click(member,'Publish history')
  await member.getByText(/Updated from an advisor/).waitFor()
  const temporary = await (await post(member,'profile',{create:true,profile:{name:'New Relative'}})).json()
  assert.ok(temporary.id)
  const edge={from:temporary.id,to:'parent',kind:'maternal-cousin'}
  assert.equal((await post(member,'connection',{link:edge})).status(),200)
  assert.equal((await post(member,'connection',{link:{...edge,kind:'paternal-cousin'}})).status(),400)
  assert.equal((await post(member,'connection',{link:{from:'parent',to:temporary.id,kind:'paternal-cousin'}})).status(),200)
  assert.equal((await post(member,'remove-member',{id:temporary.id})).status(),200)
  assert.ok(!(await state(member)).links.some(l=>l.from===temporary.id || l.to===temporary.id))
  const second = await invite(member)
  assert.match(second,/^chris-[a-z]{8}-[a-z]{8}$/)
  console.log('Both themes, referral consumption, approval, access controls and non-blood relationship passed')

  const facebook = await open('dark', 390)
  await click(facebook, 'Have a referral? Join the family')
  // Stop at the first redirect. Browser interception does not cover subsequent redirects.
  const href = await facebook.getByRole('link', {name:'Sign up with Facebook'}).getAttribute('href')
  const response = await facebook.request.get(origin + href, {maxRedirects:0})
  assert.equal(response.status(),302)
  const url = new URL(response.headers().location)
  assert.equal(url.origin,'https://www.facebook.com')
  const callback = new URL(url.searchParams.get('redirect_uri'))
  assert.equal(callback.href,origin + '/signin-facebook')
  callback.searchParams.set('code','test-code')
  callback.searchParams.set('state',url.searchParams.get('state'))
  await facebook.goto(callback.href)
  await facebook.getByText('Confirm your referral').waitFor()
  await field(facebook,'Secret phrase',second)
  await click(facebook,'Find relatives')
  assert.equal(await facebook.getByLabel('Full name').inputValue(),'Morgan Example')
  await facebook.getByLabel('Who are you related to?').selectOption('+')
  await field(facebook,'Relative’s name','Jamie Example')
  await click(facebook,'Submit for approval')
  await facebook.getByText('Waiting for approval').waitFor()
  await click(member,'Review')
  await click(member,'Approve')
  await member.getByText('Membership approved.').waitFor()
  await click(facebook,'Check status')
  await facebook.getByText('111 people').waitFor()
  assert.equal((await state(facebook)).admin,false)
  await click(facebook,'History')
  await facebook.getByText(/A local story/).waitFor()
  assert.equal(await facebook.getByRole('button',{name:'Edit history'}).count(),0)
  const morgan=(await state(facebook)).myId
  assert.ok((await state(member)).removable.includes(morgan))
  const savedPath=join(folder,'data','community.json')
  const saved=JSON.parse(await readFile(savedPath,'utf8'))
  saved.creations[morgan].at=new Date(Date.now()-24*3600*1000).toISOString()
  await writeFile(savedPath,JSON.stringify(saved))
  assert.equal((await post(member,'remove-member',{id:morgan})).status(),403)
  assert.equal((await post(admin,'role',{id:chris,role:'member'})).status(),200)
  assert.equal((await post(member,'history',{city:'Vasai',text:'No longer allowed'})).status(),403)
  await click(admin,'Review')
  console.log('Advisor review, history, private workspace denial, cousin links, creator checks, expiry and demotion passed')
  console.log('Member referral, simulated Facebook OAuth callback, new relative and approval passed')

  const app = await open('light')
  const otherPhone = '+15550100005'
  const revoked = await (await post(member,'referrals')).json()
  assert.equal((await post(member,'revoke',{id:revoked.id})).status(),200)
  assert.equal((await post(app,'auth/start',{phone:otherPhone,phrase:revoked.phrase})).status(),403)
  const request = await (await post(member,'referrals')).json()
  await login(app,otherPhone,request.phrase)
  await app.getByLabel('Already listed in the tree?').selectOption('parent')
  await app.getByLabel('Who are you related to?').selectOption('founder')
  await app.getByLabel('I am their').selectOption('parent')
  await click(app,'Submit for approval')
  await app.getByText('Waiting for approval').waitFor()
  await click(admin,'Refresh requests')
  await click(admin,'Decline')
  await admin.getByText('Request declined.').waitFor()
  assert.equal((await state(app)).status,'applicant')
  const replacement = await (await post(admin,'referrals')).json()
  assert.equal((await post(app,'join',{phrase:replacement.phrase,profile:{name:'Robin Sample'},
    claimId:'parent',relativeId:'founder',relation:'parent'})).status(),200)
  await click(admin,'Refresh requests')
  await click(admin,'Approve')
  await admin.getByText('Membership approved.').waitFor()
  const claimed = await state(app)
  assert.equal(claimed.myId,'parent')
  assert.equal(claimed.people.length,111)
  assert.equal(claimed.links.filter(l => l.from === 'parent' && l.to === 'founder').length,1)
  console.log('Revocation, rejection, resubmission and profile claim without duplicates passed')

  const password = 'A test password only'
  await advance(member)
  await click(member,'Settings')
  await field(member,'New password',password)
  await click(member,'Send verification code')
  await field(member,'WhatsApp code','123456')
  await click(member,'Verify and save password')
  await member.getByText('Change password').waitFor()
  await click(member,'Sign out')
  await member.getByText('Welcome back').waitFor()
  await advance(member)
  assert.equal((await post(member,'auth/start',{phone})).status(),401)
  await advance(member)
  await field(member,'International phone number',phone)
  await field(member,'Password, if enabled',password)
  await click(member,'Send WhatsApp code')
  await field(member,'Verification code','987654')
  await click(member,'Verify number')
  await member.getByRole('alert').waitFor()
  assert.equal((await state(member)).status,'anonymous')
  await field(member,'Verification code','123456')
  await click(member,'Verify number')
  await member.getByText('111 people').waitFor()
  await advance(member)
  const expired = await post(member,'auth/start',{phone,password})
  const challenge = (await expired.json()).challenge
  assert.ok(challenge)
  assert.equal((await post(member,'auth/start',{phone,password})).status(),429)
  await advance(member)
  assert.equal((await post(member,'auth/check',{challenge,code:'123456'})).status(),401)
  const data = await readFile(join(folder,'data','community.json'),'utf8')
  for (const secret of [password, phrase, second]) assert.ok(!data.includes(secret))
  const publicState = JSON.stringify(await state(facebook))
  for (const secret of ['passwordHash', 'digest', owner, phone]) assert.ok(!publicState.includes(secret))
  assert.deepEqual(errors,[])
  console.log('Password enrollment, mandatory OTP, incorrect code and private sign-in details passed')

  const single = (await (await post(admin,'referrals')).json()).phrase
  assert.match(single,/^alex-[a-z]{8}-[a-z]{8}$/)
  assert.notEqual(single,phrase)
  assert.ok(!(await readFile(join(folder,'data','community.json'),'utf8')).includes(single))
  const applicants = await Promise.all([open('light'),open('dark')])
  for (const [i,p] of applicants.entries()) {
    const {challenge} = await (await post(p,'auth/start',{phone:'+1555010010'+i,phrase:single})).json()
    assert.ok(challenge)
    assert.equal((await post(p,'auth/check',{challenge,code:'123456'})).status(),200)
    assert.equal((await post(p,'choices',{phrase:single})).status(),200)
  }
  const apply = (p,i) => post(p,'join',{phrase:i ? single.toUpperCase() : single,
    profile:{name:'Concurrent '+i},relativeId:'founder',relation:'child'})
  assert.equal((await post(applicants[0],'join',{phrase:single,profile:{name:''}})).status(),400)
  const attempts = await Promise.all(applicants.map(apply))
  assert.deepEqual(attempts.map(r=>r.status()).sort(),[200,403])
  const queue = (await state(admin)).queue.filter(a=>a.profile.name.startsWith('Concurrent '))
  assert.equal(queue.length,1)
  assert.equal((await post(admin,'review',{id:queue[0].id,approve:false})).status(),200)
  assert.equal((await apply(applicants[0],0)).status(),403)
  console.log('First-name referral codes, one winner in simultaneous applications and no reuse after rejection passed')
  const oldInvite = (await (await post(app,'referrals')).json()).phrase
  config.defaultPage = 'referrals'
  config.memberFeatures = {tree:true,contactDetails:false,profile:false,referrals:false,accountSecurity:false}
  await restart()
  const restricted = await open('dark')
  assert.equal((await post(restricted,'auth/start',{phone:'+15550100110',phrase:single})).status(),403)
  await login(restricted,otherPhone)
  await restricted.getByText('111 people').waitFor()
  await checkPrivate(restricted)
  const snapshot = await state(restricted)
  assert.deepEqual(snapshot.features,config.memberFeatures)
  assert.deepEqual(snapshot.referrals,[])
  assert.ok(!JSON.stringify(snapshot).includes('+15550100003'))
  for (const label of ['Edit profile','Settings','Manage','Review','Referrals'])
    assert.equal(await restricted.getByRole('button',{name:label,exact:true}).count(),0)
  assert.equal(await restricted.getByRole('link',{name:'Save contact'}).count(),0)
  for (const [path,data] of [
    ['referrals',{}],['revoke',{id:'ignored'}],['profile',{profile:{name:'Changed'}}],
    ['auth/start',{settings:true,phone:otherPhone}],['auth/check',{settings:true,challenge:'invalid',code:'123456'}],
    ['auth/start',{phone:'+15550100008',phrase:oldInvite}]
  ]) assert.equal((await post(restricted,path,data)).status(),403,path)
  const founder = await open('light')
  await login(founder,owner)
  await founder.getByRole('button',{name:'Create referral'}).waitFor()
  const unrestricted = await state(founder)
  assert.ok(Object.values(unrestricted.features).every(Boolean))
  assert.deepEqual(unrestricted.memberFeatures,config.memberFeatures)
  assert.ok(JSON.stringify(unrestricted).includes('+15550100003'))
  const created = await founder.request.post(origin+'/api/people',{headers:{Origin:origin},
    data:{name:'Harper Private',phones:['+15550100444'],emails:['private@example.org']}})
  assert.ok(created.ok())
  await click(founder,'Manage')
  await click(founder,'From contacts')
  await field(founder,'Search contacts','Harper')
  await founder.getByRole('button',{name:/Harper Private/}).click()
  await founder.getByLabel('Relationship',{exact:true}).selectOption('parent')
  await founder.getByLabel('Related to',{exact:true}).selectOption('founder')
  await click(founder,'Add to tree')
  await founder.getByText('Added to the family tree.').waitFor()
  const added = await state(founder)
  const harper = added.people.find(p=>p.profile.name==='Harper Private')
  assert.ok(harper && !harper.profile.whatsApp)
  assert.ok(added.links.some(l=>l.from===harper.id && l.to==='founder' && l.kind==='parent'))
  const publicData=JSON.stringify(await state(restricted))
  assert.ok(!publicData.includes('+15550100444')&&!publicData.includes('private@example.org'))
  assert.equal((await post(founder,'from-contact',{name:'Harper Private',relativeId:'founder',relation:'parent'})).status(),409)
  await click(founder,'Manage')
  await click(founder,'From contacts')
  await founder.locator('input[type=file]').setInputFiles({name:'external.vcf',mimeType:'text/vcard',
    buffer:Buffer.from('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:June External\r\nTEL:+15550100888\r\nEND:VCARD\r\n')})
  await founder.getByRole('button',{name:/June External/}).click()
  await founder.getByLabel('Share as WhatsApp').selectOption('+15550100888')
  await founder.getByLabel('Relationship',{exact:true}).selectOption('marriage')
  await click(founder,'Add to tree')
  await founder.getByText('Added to the family tree.').waitFor()
  assert.ok((await state(founder)).people.some(p=>p.profile.whatsApp==='+15550100888'))
  console.log('Admin contact picker, private numbers, duplicate protection, member denial and explicit vCard sharing passed')
  await click(founder,'Private workspace')
  await founder.locator('[data-person-id="robin-sample"]').waitFor()
  await click(founder,'Sign out')
  await founder.getByText('Welcome back').waitFor()
  await checkPrivate(founder)
  console.log('Restricted member responses, blocked writes, admin override and workspace persistence passed')

  config.defaultPage = 'tree'
  config.memberFeatures = {tree:false,profile:true}
  await restart()
  const noTree = await open('light')
  await login(noTree,otherPhone)
  await noTree.getByRole('button',{name:'Create referral'}).waitFor()
  const account = await state(noTree)
  assert.equal(account.people.length,1)
  assert.equal(account.people[0].id,account.myId)
  assert.deepEqual(account.links,[])
  assert.equal(account.history,null)
  assert.equal(await noTree.getByRole('button',{name:'Tree',exact:true}).count(),0)
  await click(noTree,'Settings')
  await click(noTree,'Edit my profile')
  await click(noTree,'Save profile')
  await noTree.getByText('Profile saved.').waitFor()
  assert.deepEqual(errors,[])
  console.log('Disabled tree with a permitted landing page and self-service profile passed')
} catch (e) {
  for (const context of browser?.contexts() ?? []) for (const page of context.pages())
    console.error(await page.locator('body').innerText({timeout:1000}).then(t => t.slice(0,350)).catch(() => 'Page closed'))
  console.error(errors)
  throw e
} finally {
  await browser?.close()
  api?.kill()
  await exited
  await rm(folder, {recursive:true,force:true})
}
