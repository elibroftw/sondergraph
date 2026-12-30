// Network-free adapter for the signed mobile bundle. The native document picker
// chooses a single JSON document and the bridge exposes no arbitrary file paths.
import type { PersonDetail } from './api'
import type { NoteKey, Note } from './community/noteCrypto'
import { cleanMilestone } from './community/milestones'
import { addOfflineConnection, connection } from './community/familyLinks'
import { validRelationshipNames } from './community/relationshipNames'
import { TIERS, tierFilters, tierLabel } from './format'
import { isCousin } from './cousins'
import { ancestorsOf, genderCode, type Link, type Session } from './community/model'

type Contact = PersonDetail & { parents: string[]; maternalCousins?:string[]; paternalCousins?:string[]; body: string; removedPhones?:string[] }
const hasSignal = (p: Contact) => !!p.hasSignal || p.accounts.some(a => a.platform.toLowerCase() === 'signal')
const contactView = (p: Contact) => ({ ...p, hasSignal: hasSignal(p) })
const digits = (phone:string) => phone.replace(/\D/g,'')
async function phoneKey(phone:string) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(digits(phone)))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('')
}
type Party = { slug: string; name: string; members: string[] }
interface Workspace {
  version: 1
  accent?: string
  people: Contact[]
  parties: Party[]
  sites?: string[]
  family: Session
  noteKey?: NoteKey
  ancestorNotes?: (Note & {ancestorId:string})[]
  privateContacts?: Record<string,string>
  pins: {place:string; latitude:number; longitude:number}[]
}
declare global {
  interface Window { SondergraphStorage?: { read(): string | null; save(data: string): boolean; openSite(url:string): void } }
}
const store = window.SondergraphStorage!
const response = (value:unknown = {}) => Response.json(value)
const reject = (error:string) => Response.json({error}, {status:400})
const id = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
  byte=>byte.toString(16).padStart(2,'0')).join('')
function counts(values:string[]) {
  const result:Record<string,number> = Object.create(null)
  for (const value of values) result[value]=(result[value]??0)+1
  return result
}
const unique = <T>(values:T[]) => [...new Set(values)]
const options = {tree:true,contactDetails:true,profile:true,referrals:true,accountSecurity:true}
function blank(): Workspace {
  return {version:1,people:[],parties:[],pins:[],family:{
    preview:true,hub:false,personal:false,admin:true,facebook:false,status:'approved',password:false,
    defaultPage:'tree',features:options,memberFeatures:options,myId:'me',author:'Me',name:'Family community',
    people:[{id:'me',profile:{name:'Me'}}],links:[],queue:[],referrals:[]
  }}
}
function create(name:string, phones:string[]=[], emails:string[]=[], accounts:Contact['accounts']=[]): Contact {
  return {id:id(),name,phones,emails,accounts,aliases:[],locations:[],parents:[],tags:[],sources:['manual'],
    friendsWith:[],listedBy:[],knownThrough:null,metThrough:[],isMe:false,tier:'unknown',tierLabel:'Unrated',
    gender:null,preferred:null,preferredLabel:'',howWeMet:null,howWeMetLabel:'',needsFixing:false,placeholderName:false,
    notAContact:false,kind:'person',kindLabel:'Person',noteCount:0,notes:[],body:''}
}

let current: Workspace | undefined
async function operation(path:string, init?:RequestInit):Promise<Response> {
  if (!current) {
    const raw = store.read()
    if (raw === null) return reject('Could not open this workspace. Choose the file again from Sites.')
    const workspace: Workspace = raw ? JSON.parse(raw) : blank()
    if (workspace.version !== 1 || !Array.isArray(workspace.people) || !workspace.family?.preview ||
        !workspace.family.admin || !Array.isArray(workspace.parties)) return reject('Choose a Sondergraph mobile workspace.')
    current = workspace
  }
  const url = new URL(path,location.href)
  const q = url.searchParams
  const [route, key, field, extra] = url.pathname.slice(5).split('/').map(decodeURIComponent)
  const method = init?.method || 'GET'
  const write = method !== 'GET'
  const data = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
  const db = write ? structuredClone(current) : current
  const people = db.people, find = (key:string) => people.find(p=>p.id===key)
  const family = db.family
  const save = (result:unknown={}) => {
    if (!store.save(JSON.stringify(db))) return reject('Could not save this workspace. Check storage space and file access.')
    current = db
    return response(result)
  }
  if (route==='health') return response({hosted:false,workspace:{ok:true,root:'On device'}})
  if (route==='appearance') {
    if (!write) return response({accent:db.accent})
    db.accent=data.accent
    return save()
  }
  if (route==='sites') {
    if (!write) return response(db.sites ?? [])
    db.sites = (db.sites ?? []).filter(url => url !== data.address)
    if (!data.remove) db.sites.unshift(data.address)
    return save(db.sites)
  }
  if (route==='stats') {
    const tags=counts(people.flatMap(p=>p.tags).map(t=>t.trim()).filter(t=>t&&t.toLowerCase()!=='mycontacts'))
    return response({people:people.length,withPhone:people.filter(p=>p.phones.length).length,
      multiSource:people.filter(p=>p.sources.length>1).length,
      platforms:counts(people.flatMap(p=>p.accounts.map(a=>a.platform))),
      tags:Object.keys(tags).sort((a,b)=>tags[b]-tags[a] || a.localeCompare(b)),
      sources:counts(people.flatMap(p=>p.sources)),tiers:counts(people.flatMap(tierFilters))})
  }
  if (route==='places') {
    const places=people.flatMap(p=>p.locations.map(l=>l.place))
    return response({places:unique(places).map(value=>({value,count:places.filter(v=>v===value).length}))})
  }
  if (route==='channels'||route==='connections') {
    const values=people.map(p=>route==='channels'?p.preferred:p.howWeMet).filter(Boolean)
    return response({channels:unique([...values,'Phone','WhatsApp','Email','In person']).map(value=>({value,label:value})),inUse:[],suggested:true})
  }
  if (route==='community') {
    const matches = () => {
      const contacts:NonNullable<Session['contacts']> = Object.create(null)
      for (const {id,profile} of family.people) {
        if (id === family.myId) continue
        const contact = find(db.privateContacts?.[id] ?? '') ??
          people.find(p => profile.whatsApp && p.phones.some(n => digits(n) === digits(profile.whatsApp!))) ??
          people.find(p => p.name.trim().toLowerCase() === profile.name.trim().toLowerCase())
        if (contact) contacts[id] = {id:contact.id,gender:contact.genderInferred ? null : contact.gender}
      }
      return contacts
    }
    if (key==='session') return response({...family,manager:true,localOwner:people.find(p=>p.isMe)?.name,
      contacts:matches(),roles:{[family.myId]:'admin'},
      removable:family.people.filter(p=>p.id!==family.myId).map(p=>p.id)})
    if (key==='notes') {
      const owner = family.myId
      if (field==='key' && !write) return response({owner,key:db.noteKey ?? null})
      if (!write || data.owner!==owner) return reject('Reopen your workspace.')
      if (field==='key') {
        if (db.noteKey || !data.publicKey?.startsWith('-----BEGIN PGP PUBLIC KEY BLOCK-----') ||
            !data.protectedKey?.startsWith('-----BEGIN PGP PRIVATE KEY BLOCK-----')) return reject('Check your notes key.')
        db.noteKey={publicKey:data.publicKey,protectedKey:data.protectedKey}
        return save()
      }
      const ancestorId=data.ancestorId
      if (ancestorId===owner || !ancestorsOf(owner,family.links).has(ancestorId) ||
          !family.people.find(p=>p.id===ancestorId)?.profile.deceased) return reject('Choose a deceased ancestor.')
      const notes=db.ancestorNotes ??= []
      if (field==='list') return response({
        readers:db.noteKey ? [{id:owner,publicKey:db.noteKey.publicKey}] : [],
        notes:notes.filter(n=>n.ancestorId===ancestorId)
      })
      if (field==='add' && db.noteKey && !notes.some(n=>n.id===data.id) &&
          data.ciphertext?.startsWith('-----BEGIN PGP MESSAGE-----') && data.shares?.[owner]?.startsWith('-----BEGIN PGP MESSAGE-----')) {
        notes.push({ancestorId,id:data.id,authorId:owner,created:new Date().toISOString(),
          ciphertext:data.ciphertext,share:data.shares[owner],missing:[]})
        return save()
      }
      if (field==='delete') {
        db.ancestorNotes=notes.filter(n=>n.ancestorId!==ancestorId || n.id!==data.id || n.authorId!==owner)
        return save()
      }
      return reject('Unable to save the encrypted note.')
    }
    if (key==='remove-member') {
      if (db.ancestorNotes?.some(n=>n.ancestorId===data.id)) return reject('Delete the encrypted notes first.')
      if (data.id===family.myId) return reject('Cannot remove your own profile.')
      family.people=family.people.filter(p=>p.id!==data.id)
      family.milestones=family.milestones?.filter(m=>m.firstId!==data.id && m.secondId!==data.id)
      family.links=family.links.filter(l=>l.from!==data.id && l.to!==data.id)
      if (db.privateContacts) delete db.privateContacts[data.id]
      return save()
    }
    if (key==='milestone' && write) {
      const items = family.milestones ??= []
      const item = data.item
      const index = items.findIndex(m=>m.id===item.id)
      if ((item.id || data.remove) && index<0) return reject('This milestone no longer exists.')
      if (data.remove) items.splice(index,1)
      else {
        if (![item.firstId,item.secondId].every(pid=>family.people.some(p=>p.id===pid))) return reject('Choose people in this tree.')
        const clean = cleanMilestone(item)
        if (index<0 && data.connectMarriage && clean.title==='Marriage') {
          const error=addOfflineConnection(family,connection(clean.firstId,clean.secondId,'spouse'),data.sharedChildren)
          if (error) return reject(error)
        }
        if (index<0) items.push({...clean,id:id()})
        else items[index]=clean
      }
      return save()
    }
    if (key==='relationship-names') {
      if (!validRelationshipNames(data)) return reject('Choose up to 100 relationships and use 1–48 characters per name.')
      family.relationshipNames=data
      return save()
    }
    if (key==='history') {
      const city=data.city.trim(), text=data.text.trim()
      if (!city || city.length>100 || text.length>6000) return reject('Check the city name and wiki page length.')
      const pages = new Map(Object.entries(family.history ?? {}))
      if (text) pages.set(city,text)
      else pages.delete(city)
      family.history=Object.fromEntries(pages)
      return save()
    }
    if (key==='from-contact') {
      const name = data.name.trim(), whatsApp = (data.whatsApp || '').replace(/[ ()-]/g,'')
      if (!name || name.length>100 || (whatsApp && !/^\+[1-9]\d{6,14}$/.test(whatsApp)))
        return reject('Check the name and use an international phone number.')
      if (!family.people.some(p=>p.id===data.relativeId)) return reject('Choose someone in the tree.')
      if (family.people.some(p=>p.profile.name.toLowerCase()===name.toLowerCase() ||
        (whatsApp && p.profile.whatsApp===whatsApp))) return reject('This name or WhatsApp number is already in the tree.')
      const person = {id:id(),profile:{name,whatsApp,gender:genderCode(data.gender) || null}}
      if (data.contactId) {
        if (!find(data.contactId) || Object.values(matches()).some(c=>c.id===data.contactId))
          return reject('Choose a contact who is not already in the tree.')
        ;(db.privateContacts ??= {})[person.id]=data.contactId
      }
      family.people.push(person)
      const error=addOfflineConnection(family,connection(person.id,data.relativeId,data.relation),data.sharedChildren)
      if (error) return reject(error)
      return save({id:person.id})
    }
    if (key==='profile') {
      const item = {id:data.create?id():data.id,profile:data.profile}
      if (!item.profile.name.trim()) return reject('Enter a name.')
      if (item.id===family.myId && item.profile.deceased) return reject('Your own profile cannot be marked deceased.')
      if (data.create) family.people.push(item)
      else family.people=family.people.map(p=>p.id===item.id?item:p)
      if (item.id===family.myId) family.author=item.profile.name
      return save(item)
    }
    if (key==='connection') {
      const {from,to,kind}=data.link
      const parent=['adoptive','parent'].includes(kind)
      const matches=(l:Link)=>l.kind===kind && ((l.from===from&&l.to===to)||(!parent&&!isCousin(kind)&&l.from===to&&l.to===from))
      if (data.remove) family.links=family.links.filter(l=>!matches(l))
      else {
        const error=addOfflineConnection(family,connection(from,to,kind),data.sharedChildren)
        if (error) return reject(error)
      }
      return save()
    }
    if (key==='add-contact') {
      if (data.id===family.myId) return reject('You cannot add yourself to contacts.')
      const p=family.people.find(item=>item.id===data.id)?.profile
      if (!p || matches()[data.id]) return reject('Contact unavailable or already saved.')
      const person=create(p.name,p.whatsApp?[p.whatsApp]:[])
      people.push(person)
      ;(db.privateContacts ??= {})[data.id]=person.id
      return save()
    }
  }
  if (route==='contacts') {
    if (key==='exports') return response([])
    if (!(init?.body instanceof Blob) || q.get('format')!=='vcf') return reject('Choose a vCard. Import social ZIPs in a server or desktop workspace.')
    const text=(await init.body.text()).replace(/\r?\n[ \t]/g,'')
    let added=0, updated=0
    for (const card of text.split(/BEGIN:VCARD/i).slice(1)) {
      const fields=(name:string)=>card.split(/\r?\n/).filter(s=>s.split(/[;:]/)[0].toUpperCase()===name)
        .map(s=>s.slice(s.indexOf(':')+1).trim()).filter(Boolean)
      const name=fields('FN')[0], phones=fields('TEL'), emails=fields('EMAIL')
      if (!name) continue
      const gender=genderCode(fields('GENDER')[0]?.split(';')[0]) || null
      const keys=people.some(p=>p.removedPhones?.length) ? await Promise.all(phones.map(phoneKey)) : []
      const old=people.find(p=>p.phones.some(n=>phones.includes(n)) || p.emails.some(e=>emails.includes(e))) ??
        people.find(p=>p.name.toLowerCase()===name.toLowerCase() && keys.some(key=>p.removedPhones?.includes(key)))
      if (!old) {
        const person=create(name,unique(phones),emails)
        person.sources=['vcard']
        person.gender=gender
        people.push(person)
        added++
      } else {
        old.phones=unique([...old.phones,...phones.filter((_,i)=>!old.removedPhones?.includes(keys[i]))])
        old.emails=unique([...old.emails,...emails])
        old.gender ??= gender
        updated++
      }
    }
    if (!added&&!updated) return reject('No readable contacts.')
    return save({recordsSeen:added+updated,peopleCreated:added,peopleUpdated:updated,skipped:0,warnings:0})
  }
  if (route==='people' && !key) {
    if (write) {
      const person=create(data.name,data.phones,data.emails,data.accounts)
      if (data.hasSignal === true) person.hasSignal=true
      people.push(person)
      return save({person:contactView(person)})
    }
    const tiers:string[]=[]
    const query=(q.get('q')??'').toLowerCase()
    const signalQuery=/(?:^|\s)(?:has|platform|source|src|sm):"?signal"?(?=\s|$)/g
    const signalOnly=query.search(signalQuery)>=0
    const term=query.replace(signalQuery,'').replace(/(?:^|\s)(?:tier|rel|relationship):"?([a-z-]+)"?(?=\s|$)/g,
      (_,tier)=>{tiers.push(tier);return ' '}).trim()
    const filter=q.get('tier')
    const selected=filter?[filter]:tiers
    const platform=q.get('platform')
    const items=people.filter(p=>(!term||JSON.stringify({...p,hasSignal:p.hasSignal||undefined}).toLowerCase().includes(term)) &&
      (!signalOnly||hasSignal(p)) &&
      (!q.has('reachable')||p.phones.length>0) &&
      (!selected.length||tierFilters(p).some(t=>selected.includes(t))) && (!q.has('place')||p.locations.some(l=>l.place===q.get('place'))) &&
      (!platform||(platform==='signal'?hasSignal(p):p.accounts.some(a=>a.platform===platform))) && (!q.has('fixes')||!p.gender))
      .sort((a,b)=>a.name.localeCompare(b.name))
    if (q.has('network')) return response(items.map(p=>({...p,isPerson:p.kind==='person',
      locations:p.locations.map(l=>({...l,coordinates:db.pins.find(pin=>pin.place===l.place)??null}))})))
    return response({people:items.map(contactView),total:items.length,returned:items.length})
  }
  if (route==='people') {
    const p=find(key)
    if (!p) return reject('Contact unavailable.')
    if (!write) {
      if (field==='note') return response({personId:key,body:p.body})
      if (field==='links') return response({total:0,candidates:[]})
      return response(contactView(p))
    }
    if (!field && method==='DELETE') {
      db.people=people.filter(other=>other!==p)
      for (const other of db.people) {
        other.friendsWith=other.friendsWith.filter(v=>v!==key)
        other.parents=other.parents.filter(v=>v!==key)
        other.maternalCousins=other.maternalCousins?.filter(v=>v!==key)
        other.paternalCousins=other.paternalCousins?.filter(v=>v!==key)
        if (other.knownThrough?.id===key) other.knownThrough=null
      }
      for (const party of db.parties) party.members=party.members.filter(v=>v!==key)
    } else if (field==='note') {
      p.body=extra==='log' ? p.body+'\n'+data.body : data.body??''
      p.noteCount=p.body?1:0
    } else if (field==='tier') {
      const values:string[]=data.tiers??[data.tier]
      if (!Array.isArray(values)||values.some(t=>!TIERS.some(choice=>choice.value===t && t!=='all')
        || (t==='unknown'&&values.length>1))) return reject('Choose valid relationships or clear the selection.')
      p.tiers=unique(values.filter(t=>t!=='unknown'))
      p.tier=p.tiers[0]??'unknown'
      p.tierLabel=tierLabel(p.tier)
    } else if (field==='signal') {
      if (typeof data.hasSignal!=='boolean') return reject('Specify whether the contact has Signal.')
      if (data.hasSignal) p.hasSignal=true
      else delete p.hasSignal
    } else if (field==='do-not-contact') {
      if (typeof data.doNotContact!=='boolean') return reject('Choose a contact preference.')
      p.doNotContact=data.doNotContact
    } else if (field==='tags') p.tags=unique([...p.tags,...data.add??[]]).filter(t=>!data.remove?.includes(t))
    else if (field==='locations') {
      p.locations=p.locations.filter(l=>l.place!==data.place||l.kind!==data.kind)
      if (!data.remove) p.locations.push(data)
    } else if (field==='phones') {
      if (!p.phones.includes(data.remove)) return reject('Choose an existing number.')
      p.phones=p.phones.filter(n=>n!==data.remove)
      p.removedPhones=unique([...(p.removedPhones??[]),await phoneKey(data.remove)])
    } else if (field==='accounts') {
      if (method==='DELETE') p.accounts=p.accounts.filter(a=>a.platform!==q.get('platform')||a.handle!==q.get('handle'))
      else p.accounts.push(data)
    } else if (field==='friends') {
      const other=find(data.friendId??q.get('friendId'))
      if (!other || other===p) return reject('Choose another contact.')
      for (const [a,b] of [[p,other],[other,p]]) {
        a.friendsWith=method==='DELETE'?a.friendsWith.filter(f=>f!==b.id):unique([...a.friendsWith,b.id])
        a.listedBy=a.friendsWith
      }
    } else if (field==='known-through') {
      const other=find(data.personId)
      p.knownThrough=other?{id:other.id,name:other.name}:null
    } else if (field==='preferred') p.preferred=p.preferredLabel=data.channel??''
    else {
      if (data.isMe) people.forEach(other=>other.isMe=false)
      Object.assign(p,data)
      p.tierLabel=tierLabel(p.tier)
      p.howWeMetLabel=p.howWeMet??''
      p.kindLabel=p.kind
    }
    return save(p)
  }
  if (route==='graph') {
    if (key==='place') {
      db.pins=db.pins.filter(pin=>pin.place!==data.place); db.pins.push(data); return save(data)
    }
    if (key==='cousin') {
      const person=find(data.personId), cousin=find(data.cousinId)
      if (!person || !cousin || person===cousin || !isCousin(data.kind)) return reject('Choose two people and a side.')
      const maternal=data.kind==='maternal-cousin'
      const other=maternal?person.paternalCousins:person.maternalCousins
      if (!data.remove && other?.includes(cousin.id)) return reject('Unlink the existing cousin relationship before changing sides.')
      const field=maternal?'maternalCousins':'paternalCousins'
      const ids=person[field] ?? []
      person[field]=data.remove?ids.filter(id=>id!==cousin.id):unique([...ids,cousin.id])
      return save({saved:true})
    }
    if (key==='parent') {
      const child=find(data.childId)
      const ancestry=people.flatMap(p=>p.parents.map(from=>({from,to:p.id,parent:true,blood:true,kind:'parent'})))
      if (!child || ancestorsOf(data.parentId,ancestry).has(child.id)) return reject('Invalid parent relationship.')
      child.parents=data.remove?child.parents.filter(k=>k!==data.parentId):unique([...child.parents,data.parentId])
      return save()
    }
    const subset=q.has('reachable')?people.filter(p=>p.phones.length):people
    if (key==='tags') {
      const groups=unique(subset.flatMap(p=>p.tags)).map(tag=>({tag,members:subset.filter(p=>p.tags.includes(tag))}))
      return response({tagCount:groups.length,taggedPeople:subset.filter(p=>p.tags.length).length,
        groups:groups.map(g=>({...g,count:g.members.length}))})
    }
    const ids=new Set(subset.map(p=>p.id))
    const nodes=subset.map(p=>({...p,friendsWith:p.friendsWith.filter(f=>ids.has(f))}))
      .filter(p=>p.friendsWith.length||q.get('includeUnlinked')==='true')
    const edges=nodes.flatMap(p=>p.friendsWith.filter(f=>f>p.id).map(to=>({from:p.id,to,reciprocal:true,cluster:0})))
    return response({contacts:nodes.length,friendships:edges.length,oneWay:0,edges,nodes:nodes.map(p=>({...p,degree:p.friendsWith.length}))})
  }
  if (route==='guest-lists') {
    if (write) {db.parties=[...db.parties.filter(l=>l.slug!==key),{slug:key,...data}];return save()}
    const lists=db.parties.map(l=>({...l,count:l.members.length,missing:[]}))
    if (!key) return response({total:lists.length,lists})
    const list=lists.find(l=>l.slug===key)
    if (!list) return reject('Party unavailable.')
    if (field==='suggestions') {
      const suggestions=people.filter(p=>!list.members.includes(p.id)&&!p.isMe&&!p.doNotContact).map(p=>({...p,weight:1,distanceKm:null}))
      return response({notes:[],suggestions,count:suggestions.length})
    }
    return response({...list,groups:[{label:'Guests',unrecorded:false,count:list.count,people:people.filter(p=>list.members.includes(p.id))}]})
  }
  return reject('Open the hosted workspace to use this feature.')
}

// Keep the read/modify/write of a selected document serial, including vCard decoding.
let pending = Promise.resolve()
export function localRequest(path:string, init?:RequestInit) {
  const task=pending.then(()=>operation(path,init)).catch(()=>reject('Unable to read this mobile document. Reopen a valid workspace.'))
  pending=task.then(()=>{})
  return task
}
