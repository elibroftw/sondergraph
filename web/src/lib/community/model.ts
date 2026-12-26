import { siteFetch as fetch } from '../server'
export type Profile = {
  name: string
  occupation?: string
  place?: string
  about?: string
  whatsApp?: string
  messenger?: string
}
export type Person = { id: string; profile: Profile }
export type FamilyContact = { name:string; phones:string[] }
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
  referrals: { id: string; issuer: string; expires: string }[]
}
export const relations: Record<string, string> = {
  parent: 'Parent', child: 'Child', sibling: 'Sibling', blood: 'Other blood relative',
  partner: 'Spouse or partner', marriage: 'Relative by marriage', adoptive: 'Adoptive parent',
  'adopted-child': 'Adopted child', community: 'Community connection',
}

// Allow the owner to take the private tree to a new installation without transferring
// any personal workspace documents, identities, referrals or pending requests.
export function seedConfig(session: Session) {
  return JSON.stringify({
    name: session.name, author: session.author, founderId: session.myId,
    publicOrigin: session.publicOrigin || 'https://family.example.com',
    defaultPage: session.defaultPage, memberFeatures: session.memberFeatures,
    people: session.people,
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

// Layer by generation. Keep co-parents and siblings together where the ancestry allows.
export function layout(people: Person[], links: Link[]) {
  const byId = new Map(people.map(p => [p.id, p]))
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  const valid = links.filter(link => byId.has(link.from) && byId.has(link.to))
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
    row.forEach((person, i) => nodes.set(person.id, {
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
