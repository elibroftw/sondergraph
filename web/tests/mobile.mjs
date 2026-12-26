// Exercise the same bundled assets used in the APK, with a test document bridge.
import { chromium } from 'playwright-core'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const root = resolve('src/Sondergraph.Api/wwwroot')
const browser = await chromium.launch(process.env.BROWSER_PATH
  ? {executablePath:process.env.BROWSER_PATH} : {channel:process.platform==='win32'?'msedge':'chrome'})
const page = await browser.newPage({viewport:{width:390,height:840},colorScheme:'dark',hasTouch:true})
const errors = []
page.on('pageerror',e=>errors.push(e.message))
page.setDefaultTimeout(7000)
const click = name=>page.getByRole('button',{name,exact:true}).click()
const read = ()=>page.evaluate(()=>JSON.parse(localStorage.workspace))
try {
  await page.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.hostname!=='local.sondergraph.invalid'){errors.push(u.hostname);return r.abort()}
    return r.fulfill({path:join(root, u.pathname==='/'?'index.html':u.pathname)})
  })
  await page.addInitScript(()=>{window.SondergraphStorage={
    read:()=>localStorage.workspace??'',
    save:data=>{localStorage.workspace=data;return true},
    openSite:site=>{window.opened=site}
  }})
  await page.goto('https://local.sondergraph.invalid/')
  await click('My workspaces')
  await click('Add Vasaikers family')
  await click('vasaikers.com/')
  assert.equal(await page.evaluate(()=>window.opened),'https://vasaikers.com/')
  await click('Close')
  await click('Help')
  await page.getByText('2. Request your exports').waitFor()
  await click('Close')
  await click('Refresh contacts')
  await page.getByLabel('Contact file').setInputFiles({name:'contacts.vcf',mimeType:'text/vcard',
    buffer:Buffer.from('BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Mobile Test\r\nGENDER:M\r\nTEL:+15550100001\r\nEND:VCARD\r\n')})
  await click('Apply update')
  await click('Done')
  await page.getByText('Mobile Test',{exact:true}).first().click()
  assert.equal((await read()).people[0].name,'Mobile Test')
  await click('Add to family')
  assert.equal(await page.getByLabel('Gender (optional)').inputValue(),'M')
  assert.equal(await page.locator('option[value=sibling]').textContent(),'Brother')
  await page.getByLabel('Relationship',{exact:true}).selectOption('child')
  await click('Add to tree')
  await page.getByText('Added to the family tree.').waitFor()
  const tree=(await read()).family
  assert.equal(tree.people.length,2)
  assert.equal(tree.links[0].from,'me')
  assert.equal(tree.links[0].to,tree.people[1].id)
  assert.equal(tree.people[1].profile.whatsApp,'')
  assert.equal(await page.locator('aside .relationship').textContent(),'Son')
  assert.equal(await page.locator('aside .connection small').textContent(),'Parent')
  await click('Go to contact')
  page.once('dialog',d=>d.accept())
  await click('Remove phone +15550100001')
  await page.waitForFunction(()=>!JSON.parse(localStorage.workspace).people[0].phones.length)
  await page.reload()
  await page.getByText('Mobile Test',{exact:true}).first().waitFor()
  await click('Network')
  await page.getByRole('tab',{name:'Family tree'}).click()
  await page.getByRole('tab',{name:'Map'}).click()
  await click('Back to home')
  await click('Party planner')
  await click('Back to home')
  await click('Family community')
  await click('Account menu for Me')
  await click('Settings')
  await page.getByRole('heading',{name:'Settings',exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await click('Back to family tree')
  await click('Wiki')
  await page.getByRole('heading',{name:'Wiki',exact:true}).waitFor()
  await click('Add wiki page')
  await page.getByLabel('City name').fill('Vasai')
  await page.getByLabel('Page content').fill('Mobile wiki page')
  await click('Publish page')
  await page.getByText('Mobile wiki page',{exact:true}).waitFor()
  assert.equal(await page.title(),'Vasai Wiki')
  await click('Manage')
  await click('Add person')
  await page.getByLabel('Full name').fill('Mobile Relative')
  await click('Save profile')
  await page.getByText(/Person added/).waitFor()
  assert.equal((await read()).family.people.length,3)
  assert.deepEqual(errors,[])
  console.log('Bundled mobile assets, saved sites, guide, vCard import, offline reload, Network, map, parties and family editing passed')
} catch(e){
  console.error(errors,(await page.locator('body').innerText()).slice(0,390))
  throw e
} finally {await browser.close()}
