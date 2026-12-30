import { isCousin } from '../cousins'
import { genderCode, relationshipLabel, type Link, type Session } from './model'
import { roleKey } from './relationshipNames'

type Step = { kind: string; gender: string }

// A cousin's side belongs to the person at the "to" end. It need not be
// the same on the way back. Parent links point from parent to child.
export function relativeKind(link: Link, viewer: string) {
  if (link.to === viewer) return link.kind
  if (link.parent) return link.kind === 'adoptive' ? 'adopted-child' : 'child'
  return isCousin(link.kind) ? 'cousin' : link.kind
}

function cousin(side: string) {
  return side === 'F' ? "Cousin (Mother's side)" : side === 'M' ? "Cousin (Father's side)" : 'Cousin'
}

function describe(path: Step[]) {
  const last = path[path.length - 1]
  const kinds = path.map(step => step.kind).join('/')
  const label = (step: Step) => {
    if (isCousin(step.kind)) return cousin(step.kind === 'maternal-cousin' ? 'F' : 'M')
    if (step.kind === 'spouse') return step.gender === 'M' ? 'Husband' : step.gender === 'F' ? 'Wife' : 'Spouse'
    return relationshipLabel(step.kind, step.gender)
  }

  if (kinds === 'parent/sibling/child') return cousin(path[0].gender)
  if (kinds === 'child/parent') return 'Co-parent'
  if (path.length === 2 && ['marriage','community','blood'].includes(path[0].kind)) {
    const article = path[0].kind === 'blood' ? 'an' : 'a'
    return `${label(last)} of ${article} ${label(path[0]).toLowerCase()}`
  }
  if (kinds === 'sibling/child') {
    return last.gender === 'F' ? 'Niece' : last.gender === 'M' ? 'Nephew' : "Sibling's Child"
  }
  if (path.length >= 2 && (last.kind === 'parent' || last.kind === 'child') &&
      path.every(step => step.kind === last.kind)) {
    const grand = 'Grand' + label(last).toLowerCase()
    return path.length === 2 ? grand : 'Great-' + 'great-'.repeat(path.length - 3) + grand.toLowerCase()
  }
  return path.map(label).join("'s ")
}

function namedRelationship(path: Step[], names: Session['relationshipNames'], english = describe(path)) {
  const key = path.map(roleKey).join('.')
  let name = names?.[key]
  if (!name && path.map(s => s.kind).join('/') === 'parent/sibling/child') {
    const side = path[0].gender
    name = names?.[side === 'F' ? 'maternal-cousin' : side === 'M' ? 'paternal-cousin' : 'cousin']
  }
  return name && name !== english ? name + ' · ' + english : english
}

export function connectionLabel(session: Session, kind: string, gender?: string | null) {
  const step = {kind,gender:genderCode(gender)}
  return namedRelationship([step],session.relationshipNames,relationshipLabel(kind,gender))
}

// Keep the original links for drawing, even when two steps collapse into one
// word such as "sibling" in a relationship label.
export function familyPaths(root: string, links: Link[]) {
  type Hop = { id: string; kind: string; link: Link }
  const neighbours = new Map<string, Hop[]>()
  for (const link of links) {
    for (const viewer of [link.from, link.to]) {
      const id = viewer === link.to ? link.from : link.to
      const steps = neighbours.get(viewer) ?? []
      steps.push({ id, kind: relativeKind(link, viewer), link })
      neighbours.set(viewer, steps)
    }
  }

  const previous = new Map<string, { from: string; kind: string; link: Link }>()
  const queue = [root]
  // Prefer lineage, then direct marriages into that lineage. A generic
  // connection to an aunt's husband should not hide the specific relationship.
  for (const pass of ['lineage','spouses','other']) {
    for (const from of queue) {
      for (const { id, kind, link } of neighbours.get(from) ?? []) {
        if (id === root || previous.has(id)) continue
        if (pass === 'spouses' && kind !== 'spouse') continue
        if (pass === 'lineage') {
          // Go up to a common ancestor and then down. Going back up through
          // a child would also walk into a co-parent's unrelated branch.
          if (!['parent','child','sibling'].includes(kind)) continue
          if (kind !== 'child' && from !== root && previous.get(from)?.kind !== 'parent') continue
        }
        previous.set(id, { from, kind, link })
        queue.push(id)
      }
    }
  }

  function pathTo(id: string) {
    if (!previous.has(id)) return null
    const nodes = [id]
    const edges = new Set<Link>()
    while (id !== root) {
      const step = previous.get(id)!
      edges.add(step.link)
      id = step.from
      nodes.push(id)
    }
    return { ids: new Set(nodes.reverse()), edges }
  }

  return { previous, pathTo }
}

// Compute from the signed-in person's full tree, independent of the current view.
export function familyRelationships(session: Session) {
  const genders = new Map(session.people.map(p =>
    [p.id, genderCode(p.profile.gender ?? session.contacts?.[p.id]?.gender)]))
  const links = session.links.filter(l => l.kind !== 'partner' && genders.has(l.from) && genders.has(l.to))
  const { previous, pathTo } = familyPaths(session.myId, links)
  const labels = new Map([[session.myId, 'You']])
  const descriptions = new Map<string, Step[]>()
  for (const [id, { from, kind }] of previous) {
    const path = descriptions.get(from) ?? []
    const step = { kind, gender: genders.get(id)! }
    // A shared parent implies siblings even without a sibling edge.
    const next = kind === 'child' && path.at(-1)?.kind === 'parent'
      ? [...path.slice(0,-1), {...step,kind:'sibling'}]
      : [...path,step]
    descriptions.set(id, next)
    labels.set(id, namedRelationship(next, session.relationshipNames))
  }
  // Prefer a side recorded explicitly from this viewer's perspective.
  for (const { from, to, kind } of links) {
    if (to === session.myId && isCousin(kind)) {
      const explicit = [{kind,gender:genders.get(from)!}]
      labels.set(from,namedRelationship(explicit,session.relationshipNames))
      descriptions.set(from,explicit)
    }
  }
  return { labels, pathTo, descriptions }
}
