import { isCousin } from '../cousins'
import { ancestorsOf, relations, type Link, type Session } from './model'

type Edge = Pick<Link, 'from' | 'to' | 'kind'>

const between = (edge: Edge, a: string, b: string) =>
  (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)

export function connection(from: string, to: string, kind: string): Link {
  if (kind === 'child' || kind === 'adopted-child')
    return connection(to, from, kind === 'child' ? 'parent' : 'adoptive')
  return { from, to, kind, parent: kind === 'parent' || kind === 'adoptive',
    blood: isCousin(kind) || ['parent','blood','sibling'].includes(kind) }
}

// Derive these on demand. Removing a parent must not leave a stale sibling edge.
export function inferredSiblings(links: Link[], id: string) {
  const parents = new Set(links.filter(l => l.kind === 'parent' && l.to === id).map(l => l.from))
  const siblings = new Set(links.filter(l => l.kind === 'parent' && parents.has(l.from)).map(l => l.to))
  siblings.delete(id)
  for (const l of links) if (l.kind === 'sibling' && (l.from === id || l.to === id))
    siblings.delete(l.from === id ? l.to : l.from)
  return [...siblings]
}

function siblings(links: Link[], a: string, b: string) {
  return links.some(l => l.kind === 'sibling' && between(l,a,b)) || inferredSiblings(links,a).includes(b)
}

export function canMarry(links: Link[], a: string, b: string) {
  return a !== b && !siblings(links,a,b) && !ancestorsOf(a,links).has(b) && !ancestorsOf(b,links).has(a)
    && !links.some(l => l.kind === 'spouse' && between(l,a,b))
}

// Shared by the preview and the mobile file adapter. The server independently
// recomputes eligibility at save time. Empty IDs stand for a new profile.
export function sharedParents(links: Link[], edge: Link): Link[] {
  if (edge.kind !== 'parent' && edge.kind !== 'spouse') return []
  if (edge.kind === 'spouse' && !canMarry(links,edge.from,edge.to)) return []
  const all = [...links, edge]
  const spouses = (id: string) => all.filter(l => l.kind === 'spouse' && (l.from === id || l.to === id))
  const marriages = spouses(edge.from)
  if (marriages.length !== 1) return []
  const other = marriages[0].from === edge.from ? marriages[0].to : marriages[0].from
  if (spouses(other).length !== 1) return []
  const children = edge.kind === 'parent' ? [edge] :
    links.filter(l => l.kind === 'parent' && (l.from === edge.from || l.from === other))
  const result: Link[] = []
  for (const child of children) {
    if (all.some(l => l.parent && l.to === child.to && l !== child)) continue
    const parent = child.from === edge.from ? other : edge.from
    if (ancestorsOf(parent, all).has(child.to) || siblings(all,parent,child.to)) continue
    const link = connection(parent,child.to,'parent')
    result.push(link)
    all.push(link)
  }
  return result
}

export function selectedChildren(form: HTMLFormElement) {
  return new FormData(form).getAll('sharedChildren').map(String)
}

export function addOfflineConnection(family: Session, edge: Link, selected?: string[]) {
  const {from,to,kind} = edge
  const links = family.links
  if (!Object.hasOwn(relations, kind) || ![from,to].every(id => family.people.some(p => p.id === id)) ||
      from === to || (edge.parent && ancestorsOf(from,links).has(to)) ||
      links.some(l => (edge.parent && l.parent || isCousin(kind) && isCousin(l.kind))
        ? l.from === from && l.to === to : l.kind === kind && between(l,from,to)))
    return 'Invalid or duplicate connection.'
  if (kind === 'spouse') {
    if (!canMarry(links,from,to)) return 'Check the family links. Spouses cannot be siblings or direct ancestors.'
    family.links = links.filter(l => l.kind !== 'partner' || !between(l,from,to))
  }
  const extra = sharedParents(family.links,edge).filter(l => !selected || selected.includes(l.to)
    || (kind === 'parent' && selected.includes('')))
  family.links.push(edge,...extra)
}
