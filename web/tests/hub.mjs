// Real PostgreSQL, test-only local phone provider, disposable HTTPS server.
import { spawn,execFileSync } from 'node:child_process'
import { mkdtemp,rm,readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'node:net'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true}).trim()
const host=createServer().listen(0,'127.0.0.1')
await once(host,'listening')
const origin='https://127.0.0.1:'+host.address().port
host.close()
const dir=await mkdtemp(join(tmpdir(),'sg-hub-'))
const password=randomBytes(22).toString('hex')
const pg=docker('run','--rm','-d','-e','POSTGRES_PASSWORD='+password,'-p','127.0.0.1::5432','postgres:17-alpine')
let api,browser,exited,page
const errors=[]
async function start(folder){
  if(api){ api.kill(); await exited }
  const port=docker('port',pg,'5432/tcp').split(':').at(-1)
  api=spawn('dotnet',['tests/Community.TestHost/bin/Release/net10.0/Community.TestHost.dll',
     resolve('src/Sondergraph.Api/wwwroot'),'--hub'],{windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,SONDERGRAPH_WORKSPACE:join(dir,folder),SONDERGRAPH_HUB_URL:origin,
      SONDERGRAPH_WORKSPACE_ID:'hubtest',TWILIO_ACCOUNT_SID:'fake',TWILIO_AUTH_TOKEN:'fake',TWILIO_VERIFY_SERVICE_SID:'fake',
      SONDERGRAPH_DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres?sslmode=disable'}})
  exited=once(api,'exit')
  const output=createInterface({input:api.stdout})
  await new Promise((ok,fail)=>{
    const timeout=setTimeout(()=>fail(Error('host startup timeout')),20000)
    output.on('line',l=>{
      if(l.includes('Now listening on:')) {clearTimeout(timeout);ok()}
      if(/fail:|Exception/.test(l))console.error(l)
    })
    output.on('close',()=>{clearTimeout(timeout);fail(Error('host failed'))})
  })
}
const click=name=>page.getByRole('button',{name,exact:true}).click()
const fill=(name,value)=>page.getByLabel(name,{exact:true}).fill(value)
const get=async path=>page.request.get(origin+path)
const post=async(path,data)=>page.request.post(origin+path,{data,headers:{Origin:origin,'X-Sondergraph':'community'}})
async function signup(kind,slug,phone) {
  await page.goto(origin)
  await page.locator('select').selectOption(kind)
  await fill('Your full name','Admin '+slug)
  await fill('Workspace name',slug+' family')
  await fill('Address',slug)
  await fill('International phone number',phone)
  await click('Send WhatsApp code')
  await fill('Verification code','123456')
  await click('Verify and create')
  await page.waitForURL(origin+'/'+kind+'/'+slug+'/')
}
try {
  for(let i=0;i<45;++i) {
    if(docker('inspect','--format','{{.State.Running}}',pg)==='true' && i>10) break
    await delay(320)
  }
  await delay(500)
  await start('first')
  browser=await chromium.launch(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{channel:process.platform==='win32'?'msedge':'chrome'})
  page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:410,height:860}})
  page.setDefaultTimeout(9000)
  page.on('pageerror',e=>errors.push(e.message))
  const prefix='/community/orchard'
  await signup('community','orchard','+15550100221')
  await page.getByText('1 person',{exact:true}).waitFor()
  await click('Manage')
  await page.getByText('Custom domain',{exact:true}).waitFor()
  assert.equal((await post(prefix+'/api/community/domain',{domain:'bad://invalid'})).status(),400)
  assert.equal((await get(prefix+'/api/people')).status(),200)
  assert.equal((await get('/api/people')).status(),404)
  assert.equal((await get('/community/missing/api/people')).status(),404)
  assert.ok((await post(prefix+'/api/community/profile',{create:true,profile:{name:'Test relative'}})).ok())
  assert.ok((await post(prefix+'/api/people',{name:'Private Example'})).ok())
  const archive=Buffer.from('First Name,Last Name,URL,Email Address,Company,Position,Connected On\nRae,Sample,https://www.linkedin.com/in/rae/,r@example.org,Example,Artist,12 Jan 2024\n')
  const upload=await page.request.post(origin+prefix+'/api/contacts/refresh?format=csv',{data:archive,
    headers:{Origin:origin,'Content-Type':'application/octet-stream'}})
  assert.equal(upload.status(),200)
  assert.equal((await upload.json()).peopleCreated,1)
  const firstCookies=(await page.context().cookies()).filter(c=>c.path===prefix)
  assert.ok(firstCookies.length)
  await signup('workspace','studio','+15550100222')
  await page.getByRole('searchbox',{name:'Search contacts'}).waitFor()
  assert.equal((await (await get('/workspace/studio/api/people')).json()).people.length,0)
  assert.equal((await (await get(prefix+'/api/people')).json()).people.length,2)
  const foreign=await page.request.get(origin+'/workspace/studio/api/people',{headers:{
    Cookie:firstCookies.map(c=>c.name+'='+c.value).join('; ')}})
  assert.equal(foreign.status(),404)
  assert.equal((await post('/workspace/studio/api/community/auth/logout',{})).status(),200)
  assert.equal((await get('/workspace/studio/api/people')).status(),404)
  assert.equal((await get(prefix+'/api/people')).status(),200)
  assert.equal((await post('/api/hub/start',{phone:'+15550100222'})).status(),429)
  // The two valid signups have already used two of the twenty hourly starts for this client.
  for (let i=0;i<18;i++)
    assert.equal((await post('/api/hub/start',{phone:'+155501003'+(10+i)})).status(),200)
  assert.equal((await post('/api/hub/start',{phone:'+15550100390'})).status(),429)
  console.log('Hub creation, community and private paths, isolated sessions, phone auth and LinkedIn import passed')
  await start('restored')
  await page.goto(origin+prefix+'/')
  await fill('International phone number','+15550100221')
  await click('Send WhatsApp code')
  await fill('Verification code','123456')
  await click('Verify number')
  await page.getByText('2 people',{exact:true}).waitFor()
  const people=await (await get(prefix+'/api/people')).json()
  assert.deepEqual(people.people.map(p=>p.name).sort(),['Private Example','Rae Sample'])
  const state=await readFile(join(dir,'restored','sites','community','orchard','data','community.json'),'utf8')
  assert.ok(!state.includes('Private Example'))
  assert.deepEqual(errors,[])
  console.log('Fresh-volume PostgreSQL restore of family accounts and private contacts passed')
} catch(e) {
  console.error(errors,await page?.locator('body').innerText().then(t=>t.slice(0,400)).catch(()=>''))
  throw e
} finally {
  await browser?.close()
  if(api){api.kill();await exited}
  docker('stop','-t','2',pg)
  await rm(dir,{recursive:true,force:true})
}
