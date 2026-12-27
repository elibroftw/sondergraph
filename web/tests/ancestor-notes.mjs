import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { generateKey, readPrivateKey } from 'openpgp'

// Use the same two signed-in browser contexts as the rest of the hosted tests.
// The member starts out related only by marriage.
export async function exerciseNotes({admin,member,post,state,field,click,folder,origin,fits}) {
  const chris=(await state(member)).myId
  const pass='Private test passphrase for Robin'
  const pass2='A second unique test passphrase'
  const first='The secret of the blue cottage'
  const second='A separate encrypted recollection'
  const posts=[]
  const record=req=>{if(req.url().includes('/api/community/notes/')) posts.push(req.postData() ?? '')}
  admin.on('request',record)
  member.on('request',record)
  const openNotes=async page=>{
    await field(page,'Find a family member','Jamie Ancestor')
    await page.locator('.results button').click()
    await click(page,'Encrypted notes')
  }
  const enroll=async (page,password,importKey=false)=>{
    await field(page,'Notes passphrase',password)
    await field(page,'Confirm notes passphrase',password)
    if (importKey) {
      const {privateKey}=await generateKey({type:'ecc',userIDs:[{name:'Test member'}],passphrase:password})
      await page.getByText('Use an existing encrypted key').click()
      await page.getByLabel('Encrypted private key (.asc)').setInputFiles({
        name:'test.asc',mimeType:'application/pgp-keys',buffer:Buffer.from(privateKey)
      })
    }
    await click(page,importKey ? 'Import notes key' : 'Create notes key')
    await page.getByText('Unlocked on this device').waitFor({timeout:20000})
  }
  const write=async (page,text)=>{
    await field(page,'New encrypted note',text)
    await click(page,'Encrypt and save')
    await page.getByText('Encrypted note saved.').waitFor()
  }
  const unlock=async (page,password)=>{
    await field(page,'Notes passphrase',password)
    await click(page,'Unlock notes')
  }
  assert.equal((await post(admin,'notes/list',{owner:'founder',ancestorId:'parent'})).status(),403)
  assert.equal((await post(member,'profile',{profile:{name:'Chris Example',deceased:true}})).status(),400)
  await click(admin,'Manage')
  await click(admin,'Add person')
  await field(admin,'Full name','Jamie Ancestor')
  await admin.getByLabel('Deceased',{exact:true}).check()
  await click(admin,'Save profile')
  await admin.getByRole('combobox',{name:'Of',exact:true}).selectOption('parent')
  await click(admin,'Add connection')
  await admin.getByText('Connection added.').waitFor()
  const ancestorId=(await state(admin)).people.find(p=>p.profile.name==='Jamie Ancestor').id
  await click(admin,'Tree')
  await openNotes(admin)
  await enroll(admin,pass)
  await write(admin,first)
  await admin.getByText(first).waitFor()
  await click(admin,'Lock notes')
  assert.equal(await admin.getByText(first).count(),0)
  await unlock(admin,'not the right passphrase')
  await admin.getByRole('alert').filter({hasText:'Could not unlock'}).waitFor()
  await click(admin,'Close notes')
  const data=async()=>JSON.parse(await readFile(join(folder,'data','community.json'),'utf8'))
  const entry=(await data()).ancestorNotes[0]
  assert.deepEqual(Object.keys(entry.shares),['founder'])
  assert.match(entry.ciphertext,/^-----BEGIN PGP MESSAGE-----/)
  const firstKey=(await data()).noteKeys.founder
  const stored=await readPrivateKey({armoredKey:firstKey.protectedKey})
  assert.ok(stored.getKeys().every(k=>!k.isDecrypted()))
  assert.equal((await post(admin,'notes/key',{owner:'founder',...firstKey})).status(),409)
  assert.equal((await post(member,'notes/list',{owner:chris,ancestorId})).status(),403)
  assert.equal((await post(member,'notes/list',{owner:'founder',ancestorId})).status(),403)
  assert.equal((await post(member,'notes/add',{owner:chris,ancestorId,id:entry.id})).status(),403)
  const link={from:ancestorId,to:chris,kind:'adoptive'}
  assert.equal((await post(admin,'connection',{link})).status(),200)
  await member.reload()
  await openNotes(member)
  await enroll(member,pass2,true)
  await member.getByText(/older note is waiting/).waitFor()
  await fits(member)
  const pending=await (await post(member,'notes/list',{owner:chris,ancestorId})).json()
  assert.equal(pending.notes[0].ciphertext,null)
  assert.equal(pending.notes[0].share,null)
  assert.equal((await post(member,'notes/share',{owner:chris,ancestorId,id:entry.id,shares:entry.shares})).status(),403)
  await click(member,'Close notes')
  await admin.reload()
  await openNotes(admin)
  await unlock(admin,pass)
  await admin.getByText(first).waitFor()
  const shared=(await data()).ancestorNotes[0]
  assert.equal(shared.ciphertext,entry.ciphertext)
  assert.ok(shared.shares[chris] && shared.shares[chris]!==shared.shares.founder)
  await openNotes(member)
  await member.getByText(first).waitFor()
  assert.equal((await post(member,'notes/delete',{owner:chris,ancestorId,id:entry.id})).status(),403)
  await click(member,'Lock notes')
  await write(member,second)
  assert.equal(await member.getByText(second).count(),0)
  await unlock(member,pass2)
  await member.getByText(second).waitFor()
  await click(admin,'Close notes')
  await openNotes(admin)
  await admin.getByText(second).waitFor()
  const response=JSON.stringify(await state(admin))
  assert.doesNotMatch(response,/PGP (MESSAGE|PRIVATE KEY)|ancestorNotes|noteKeys/)
  const sealed=JSON.stringify(await data())
  for (const value of [first,second,pass,pass2]) {
    assert.ok(!sealed.includes(value))
    assert.ok(!posts.some(body=>body.includes(value)))
  }
  assert.ok(posts.length>5)
  const ownKey=await (await member.request.get(origin+'/api/community/notes/key')).json()
  assert.equal(ownKey.owner,chris)
  assert.ok(!JSON.stringify(ownKey).includes(firstKey.protectedKey))
  const imported=await readPrivateKey({armoredKey:ownKey.key.protectedKey})
  assert.deepEqual(imported.getUserIDs(),['Test member'])
  assert.ok(imported.getKeys().every(k=>!k.isDecrypted()))
  const deleteOwn=async (page,message)=>{
    page.once('dialog',d=>d.accept())
    await page.locator('dialog article').filter({hasText:message}).getByRole('button',{name:'Delete note'}).click()
    await page.getByText(message).waitFor({state:'hidden'})
    await click(page,'Close notes')
  }
  await deleteOwn(member,second)
  assert.equal((await post(admin,'connection',{link,remove:true})).status(),200)
  assert.equal((await post(member,'notes/list',{owner:chris,ancestorId})).status(),403)
  assert.equal((await post(admin,'remove-member',{id:ancestorId})).status(),409)
  await deleteOwn(admin,first)
  assert.equal((await post(admin,'remove-member',{id:ancestorId})).status(),200)
  await admin.reload()
  await admin.getByText('109 people').waitFor()
  admin.off('request',record)
  member.off('request',record)
  console.log('OpenPGP on two devices, late enrollment, ancestry, locked writes, removal and plaintext isolation passed')
}
