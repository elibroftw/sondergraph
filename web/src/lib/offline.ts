// Network-free adapter for the signed mobile bundle. The native document picker
// chooses a single JSON document and the bridge exposes no arbitrary file paths.
import type { PersonDetail } from './api'
import { TIERS } from './format'
import { ancestorsOf, type Link, type Session } from './community/model'

type Contact = PersonDetail & { parents: string[]; body: string }
type Party = { slug: string; name: string; members: string[] }
interface Workspace {
  version: 1
  accent?: string
  people: Contact[]
  parties: Party[]
  sites?: string[]
  family: Session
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
  if (route==='stats') return response({people:people.length,withPhone:people.filter(p=>p.phones.length).length,
    multiSource:people.filter(p=>p.sources.length>1).length,
    platforms:counts(people.flatMap(p=>p.accounts.map(a=>a.platform))),
    sources:counts(people.flatMap(p=>p.sources)),tiers:counts(people.map(p=>p.tier))})
  if (route==='places') {
    const places=people.flatMap(p=>p.locations.map(l=>l.place))
    return response({places:unique(places).map(value=>({value,count:places.filter(v=>v===value).length}))})
  }
  if (route==='channels'||route==='connections') {
    const values=people.map(p=>route==='channels'?p.preferred:p.howWeMet).filter(Boolean)
    return response({channels:unique([...values,'Phone','WhatsApp','Email','In person']).map(value=>({value,label:value})),inUse:[],suggested:true})
  }
  if (route==='community') {
    if (key==='session') return response(family)
    if (key==='from-contact') {
      const name = data.name.trim(), whatsApp = (data.whatsApp || '').replace(/[ ()-]/g,'')
      if (!name || name.length>100 || (whatsApp && !/^\+[1-9]\d{6,14}$/.test(whatsApp)))
        return reject('Check the name and use an international phone number.')
      if (!family.people.some(p=>p.id===data.relativeId)) return reject('Choose someone in the tree.')
      if (family.people.some(p=>p.profile.name.toLowerCase()===name.toLowerCase() ||
        (whatsApp && p.profile.whatsApp===whatsApp))) return reject('This name or WhatsApp number is already in the tree.')
      const person = {id:id(),profile:{name,whatsApp}}
      const child = data.relation==='child' || data.relation==='adopted-child'
      const kind = child ? (data.relation==='child' ? 'parent' : 'adoptive') : data.relation
      family.people.push(person)
      family.links.push({from:child?data.relativeId:person.id,to:child?person.id:data.relativeId,
        kind,parent:['parent','adoptive'].includes(kind),blood:['parent','blood','sibling'].includes(kind)})
      return save({id:person.id})
    }
    if (key==='profile') {
      const item = {id:data.create?id():data.id,profile:data.profile}
      if (!item.profile.name.trim()) return reject('Enter a name.')
      if (data.create) family.people.push(item)
      else family.people=family.people.map(p=>p.id===item.id?item:p)
      if (item.id===family.myId) family.author=item.profile.name
      return save(item)
    }
    if (key==='connection') {
      const {from,to,kind}=data.link
      const parent=['adoptive','parent'].includes(kind)
      const matches=(l:Link)=>l.kind===kind && ((l.from===from&&l.to===to)||(!parent&&l.from===to&&l.to===from))
      if (data.remove) family.links=family.links.filter(l=>!matches(l))
      else {
        if (from===to || family.links.some(matches) || (parent && ancestorsOf(from,family.links).has(to))) return reject('Invalid or duplicate connection.')
        family.links.push({from,to,kind,parent,blood:['parent','blood','sibling'].includes(kind)})
      }
      return save()
    }
    if (key==='add-contact') {
      const p=family.people.find(item=>item.id===data.id)!.profile
      if (people.some(c=>c.name===p.name || (p.whatsApp && c.phones.includes(p.whatsApp)))) return reject('Contact already exists.')
      people.push(create(p.name,p.whatsApp?[p.whatsApp]:[]))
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
      const old=people.find(p=>p.phones.some(n=>phones.includes(n)) || p.emails.some(e=>emails.includes(e)))
      if (!old) {const person=create(name,phones,emails); person.sources=['vcard']; people.push(person);added++}
      else {old.phones=unique([...old.phones,...phones]); old.emails=unique([...old.emails,...emails]);updated++}
    }
    if (!added&&!updated) return reject('No readable contacts.')
    return save({recordsSeen:added+updated,peopleCreated:added,peopleUpdated:updated,skipped:0,warnings:0})
  }
  if (route==='people' && !key) {
    if (write) {
      const person=create(data.name,data.phones,data.emails,data.accounts)
      people.push(person)
      return save({person})
    }
    const term=q.get('q')?.toLowerCase()??''
    const items=people.filter(p=>JSON.stringify(p).toLowerCase().includes(term) &&
      (!q.has('reachable')||p.phones.length>0) &&
      (!q.has('tier')||p.tier===q.get('tier')) && (!q.has('place')||p.locations.some(l=>l.place===q.get('place'))) &&
      (!q.has('platform')||p.accounts.some(a=>a.platform===q.get('platform'))) && (!q.has('fixes')||!p.gender))
      .sort((a,b)=>a.name.localeCompare(b.name))
    if (q.has('network')) return response(items.map(p=>({...p,isPerson:p.kind==='person',
      locations:p.locations.map(l=>({...l,coordinates:db.pins.find(pin=>pin.place===l.place)??null}))})))
    return response({people:items,total:items.length,returned:items.length})
  }
  if (route==='people') {
    const p=find(key)
    if (!p) return reject('Contact unavailable.')
    if (!write) {
      if (field==='note') return response({personId:key,body:p.body})
      if (field==='links') return response({total:0,candidates:[]})
      return response(p)
    }
    if (!field && method==='DELETE') {
      db.people=people.filter(other=>other!==p)
      for (const other of db.people) {
        other.friendsWith=other.friendsWith.filter(v=>v!==key)
        other.parents=other.parents.filter(v=>v!==key)
        if (other.knownThrough?.id===key) other.knownThrough=null
      }
      for (const party of db.parties) party.members=party.members.filter(v=>v!==key)
    } else if (field==='note') {
      p.body=extra==='log' ? p.body+'\n'+data.body : data.body??''
      p.noteCount=p.body?1:0
    } else if (field==='tags') p.tags=unique([...p.tags,...data.add??[]]).filter(t=>!data.remove?.includes(t))
    else if (field==='locations') {
      p.locations=p.locations.filter(l=>l.place!==data.place||l.kind!==data.kind)
      if (!data.remove) p.locations.push(data)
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
      p.tierLabel=TIERS.find(t=>t.value===p.tier)?.label??p.tier
      p.howWeMetLabel=p.howWeMet??''
      p.kindLabel=p.kind
    }
    return save(p)
  }
  if (route==='graph') {
    if (key==='place') {
      db.pins=db.pins.filter(pin=>pin.place!==data.place); db.pins.push(data); return save(data)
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
      const suggestions=people.filter(p=>!list.members.includes(p.id)&&!p.isMe).map(p=>({...p,weight:1,distanceKm:null}))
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
