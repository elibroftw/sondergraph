import { siteFetch as fetch } from '../server'
import type { Milestone } from './milestones'
import { cousins, placePeers, uniqueCousinEdges } from '../cousins'
import { formatPerson, personName } from '../names'
export type Profile = {
  name: string
  deceased?: boolean
  occupation?: string
  place?: string
  subregion?: string
  gender?: string | null
  about?: string
  whatsApp?: string
  messenger?: string
}
export type Person = { id: string; profile: Profile }
export type FamilyContact = { id?:string; name:string; phones:string[]; gender?:string|null; genderInferred?:boolean }
export type Link = { from: string; to: string; kind: string; blood: boolean; parent: boolean }
export type SignUp = {
  id: string; profile: Profile; relativeId?: string; newRelative?: string; claimId?: string
  relation: string; referrer: string; verification: string; submitted: string
}
export type MemberFeatures = {
  tree: boolean; contactDetails: boolean; profile: boolean; referrals: boolean; accountSecurity: boolean
}
export type Session = {
  hub: boolean; personal: boolean
  defaultPage: 'tree' | 'referrals' | 'settings'
  features: MemberFeatures | null
  memberFeatures?: MemberFeatures | null
  name: string; author: string; publicOrigin?: string; preview: boolean; facebook: boolean; admin: boolean
  status: 'anonymous' | 'approved' | 'pending' | 'applicant'
  phone?: string; display?: string; password: boolean; myId: string
  people: Person[]; links: Link[]; queue: SignUp[]
  manager?: boolean
  localOwner?: string | null
  roles?: Record<string, 'admin' | 'advisor' | 'member'> | null
  removable?: string[]
  contacts?: Record<string, {id:string; gender?:string|null}> | null
  subregions?: Record<string, string[]>
  history?: Record<string, string> | null
  relationshipNames?: Record<string, string> | null
  milestones?: Milestone[] | null
  referrals: { id: string; issuer: string; expires: string }[]
}
export const relations: Record<string, string> = {
  parent: 'Parent', child: 'Child', sibling: 'Sibling', ...cousins, blood: 'Other blood relative',
  spouse: 'Married to', marriage: 'Relative by marriage', adoptive: 'Adoptive parent',
  'adopted-child': 'Adopted child', community: 'Community connection',
}

export function genderCode(value?: string | null) {
  switch (value?.trim().toLowerCase()) {
    case 'f': case 'female': case 'woman': return 'F'
    case 'm': case 'male': case 'man': return 'M'
    default: return ''
  }
}
export function relationshipLabel(kind: string, gender?: string | null) {
  const code = genderCode(gender)
  if (code && kind === 'sibling') return code === 'F' ? 'Sister' : 'Brother'
  if (code && kind === 'parent') return code === 'F' ? 'Mother' : 'Father'
  if (code && kind === 'child') return code === 'F' ? 'Daughter' : 'Son'
  if (code && kind === 'adoptive') return code === 'F' ? 'Adoptive mother' : 'Adoptive father'
  if (code && kind === 'adopted-child') return code === 'F' ? 'Adopted daughter' : 'Adopted son'
  if (kind === 'partner') return 'Unconfirmed connection'
  if (kind === 'cousin') return 'Cousin'
  return relations[kind]
}

export function communityAuthor(session: Session) {
  if (!/^(community admin|me)$/i.test(session.author.trim())) return session.author
  return session.preview && session.localOwner ? personName(session.localOwner) : ''
}

export function relationTo(kind: string, gender?: string | null) {
  return kind === 'spouse' ? 'Married to' : kind === 'partner' ? 'Unconfirmed connection with'
    : relationshipLabel(kind,gender) + ' of'
}

// Allow the owner to take the private tree to a new installation without transferring
// any personal workspace documents, identities, referrals or pending requests.
export function seedConfig(session: Session) {
  return JSON.stringify({
    name: session.name, author: session.author, founderId: session.myId,
    publicOrigin: session.publicOrigin || 'https://family.example.com',
    defaultPage: session.defaultPage, memberFeatures: session.memberFeatures,
    subregions: session.subregions, history: session.history ?? {},
    relationshipNames: session.relationshipNames ?? {},
    people: session.people,
    milestones: session.milestones?.map(({id:_,...item})=>item) ?? [],
    links: session.links.map(({ from, to, kind }) => ({ from, to, kind })),
  }, null, 2)
}

export function contactCard(person: Person) {
  const { name, occupation, whatsApp, messenger } = person.profile
  const escape = (value: string) => value.replace(/[\\;,]/g, '\\$&')
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + escape(name), 'N:' + escape(name) + ';;;;']
  if (occupation) lines.push('TITLE:' + escape(occupation))
  if (whatsApp) lines.push('TEL;TYPE=CELL:' + whatsApp)
  if (messenger) lines.push('URL:https://m.me/' + messenger)
  return 'data:text/vcard;charset=utf-8,' + encodeURIComponent([...lines, 'END:VCARD', ''].join('\r\n'))
}

export async function community<T = void>(route: string, data?: unknown): Promise<T> {
  const response = await fetch('/api/community/' + route, data === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sondergraph': 'community' },
    body: JSON.stringify(data),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error ?? (response.status === 429
    ? 'Too many requests. Wait a minute and try again.' : 'The community server is unavailable.'))
  if (route === 'session') {
    const session = result as Session
    for (const p of [...session.people, ...session.queue]) p.profile = formatPerson(p.profile)
    if (session.display) session.display = personName(session.display)
  }
  if (route === 'choices') return result.map(formatPerson)
  return result as T
}

export function ancestorsOf(id: string, links: Link[]) {
  const ids = new Set<string>()
  const stack = [id]
  while (stack.length) {
    const current = stack.pop()!
    if (ids.has(current)) continue
    ids.add(current)
    for (const link of links) if (link.parent && link.to === current) stack.push(link.from)
  }
  return ids
}

// Join row segments at their ends. A sibling pair takes priority over a spouse
// or co-parent pair. Never interleave another family with a joined segment.
function orderRow(row:Person[], pairs:[string,string,boolean][]) {
  const blocks = new Map(row.map(person => [person.id, [person]]))
  for (const [a,b,siblings] of pairs) {
    const left = blocks.get(a), right = blocks.get(b)
    if (!left || !right || left === right) continue
    // Larger sibling groups may have a shared sibling in the middle. Attach
    // the next sibling at the nearer end, keeping the whole group together.
    const i = left.findIndex(p=>p.id===a), j = right.findIndex(p=>p.id===b)
    if (!siblings && ((i>0 && i<left.length-1) || (j>0 && j<right.length-1))) continue
    const block = [...(i < (left.length-1)/2 ? left.reverse() : left),
      ...(j > (right.length-1)/2 ? right.reverse() : right)]
    for (const p of block) blocks.set(p.id,block)
  }
  return [...new Set(blocks.values())].flat()
}

// Layer by generation. Keep co-parents and siblings together where the ancestry allows.
export function layout(people: Person[], links: Link[]) {
  const byId = new Map(people.map(p => [p.id, p]))
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  const valid = uniqueCousinEdges(links.filter(link => byId.has(link.from) && byId.has(link.to)))
  for (const { from, to, parent } of valid) {
    if (!parent) continue
    parents.set(to, [...parents.get(to) ?? [], from])
    children.set(from, [...children.get(from) ?? [], to])
  }
  const rank = new Map<string, number>()
  const waiting = new Map(people.map(p => [p.id, parents.get(p.id)?.length ?? 0]))
  const start = people.filter(p => !waiting.get(p.id)).map(p => p.id)
  for (const id of start) {
    for (const child of children.get(id) ?? []) {
      rank.set(child, Math.max(rank.get(child) ?? 0, (rank.get(id) ?? 0) + 1))
      waiting.set(child, waiting.get(child)! - 1)
      if (!waiting.get(child)) start.push(child)
    }
  }
  // Ancestors with less recorded history can sit alongside the other parent.
  for (const id of start.reverse()) {
    const next = children.get(id)
    if (next?.length) rank.set(id, Math.min(...next.map(child => rank.get(child)!)) - 1)
  }
  placePeers(rank, valid)
  const pairs:[string,string,boolean][] = []
  for (const edge of valid) if (edge.kind === 'sibling') pairs.push([edge.from,edge.to,true])
  // Adjacent pairs group a whole sibling set without drawing a line per pair.
  for (const ids of children.values()) for (let i=1; i<ids.length; i++) pairs.push([ids[i-1],ids[i],true])
  for (const edge of valid) if (edge.kind === 'spouse') pairs.push([edge.from,edge.to,false])
  for (const ids of parents.values()) for (let i=1; i<ids.length; i++) pairs.push([ids[i-1],ids[i],false])
  for (const edge of valid) {
    if (edge.parent) continue
    if (!rank.has(edge.from)) rank.set(edge.from, rank.get(edge.to) ?? 0)
    if (!rank.has(edge.to)) rank.set(edge.to, rank.get(edge.from) ?? 0)
  }
  const rows = new Map<number, Person[]>()
  for (const person of people) {
    const level = rank.get(person.id) ?? 0
    const row = rows.get(level) ?? []
    row.push(person)
    rows.set(level, row)
  }
  const nodes = new Map<string, { person: Person; x: number; y: number }>()
  const width = Math.max(1, ...[...rows.values()].map(row => row.length)) * 216 + 64
  for (const [level, row] of [...rows].sort(([a], [b]) => a - b)) {
    const parentX = (p: Person) => {
      const ids = parents.get(p.id) ?? []
      return ids.length ? ids.reduce((sum, id) => sum + (nodes.get(id)?.x ?? 0), 0) / ids.length : width
    }
    row.sort((a, b) => parentX(a) - parentX(b) || a.profile.name.localeCompare(b.profile.name))
    orderRow(row,pairs).forEach((person, i) => nodes.set(person.id, {
      person, x: width / 2 + (i - (row.length - 1) / 2) * 216, y: 90 + level * 160,
    }))
  }
  const edges = valid.map(link => {
    const a = nodes.get(link.from)!, b = nodes.get(link.to)!
    let path: string
    if (a.y === b.y) {
      const y = a.y - 72 - Math.min(Math.abs(a.x - b.x) / 50, 24)
      path = 'M' + a.x + ' ' + a.y + ' C' + a.x + ' ' + y + ' ' + b.x + ' ' + y + ' ' + b.x + ' ' + b.y
    } else {
      // Distinct curves avoid a shared horizontal bar that can imply false parentage.
      const mid = (a.y + b.y) / 2
      const offset = Math.sign(b.y - a.y) * 38
      path = 'M' + a.x + ' ' + (a.y + offset) + ' C' + a.x + ' ' + mid +
        ' ' + b.x + ' ' + mid + ' ' + b.x + ' ' + (b.y - offset)
    }
    return { link, path }
  })
  return { nodes, edges, width, height: 20 + rows.size * 160 }
}
