import { isCousin } from '../cousins'
import { genderCode, relationshipLabel, type Link, type Session } from './model'

type Step = { id: string; kind: string; gender: string }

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

// Compute once from the signed-in person's full tree. Moving focus or filtering
// to ancestors must never change the point of view or hide a connecting path.
export function familyRelationships(session: Session) {
  const neighbours = new Map<string, Step[]>()
  const genders = new Map(session.people.map(p =>
    [p.id, genderCode(p.profile.gender ?? session.contacts?.[p.id]?.gender)]))
  for (const link of session.links) {
    if (!genders.has(link.from) || !genders.has(link.to)) continue
    for (const viewer of [link.from,link.to]) {
      const id = viewer === link.to ? link.from : link.to
      const steps = neighbours.get(viewer) ?? []
      steps.push({ id, kind: relativeKind(link,viewer), gender: genders.get(id)! })
      neighbours.set(viewer,steps)
    }
  }

  const labels = new Map([[session.myId, 'You']])
  const queue: {id:string; path:Step[]}[] = [{ id:session.myId, path:[] }]
  // Resolve ancestry before taking shortcuts through a spouse, generic blood
  // link or reverse cousin link. Each pass visits a person at most once.
  for (const lineageOnly of [true,false]) {
    for (const {id,path} of queue) {
      for (const step of neighbours.get(id) ?? []) {
        if (lineageOnly) {
          // Go up to a common ancestor and then down. Going back up through
          // a child would also walk into a co-parent's unrelated branch.
          if (!['parent','child','sibling'].includes(step.kind)) continue
          if (step.kind !== 'child' && path.length && path.at(-1)?.kind !== 'parent') continue
        }
        if (labels.has(step.id)) continue

        // A shared biological parent implies siblings even without a sibling edge.
        // This also handles first cousins connected only through grandparents.
        const next = step.kind === 'child' && path.at(-1)?.kind === 'parent'
          ? [...path.slice(0,-1), {...step,kind:'sibling'}]
          : [...path,step]
        labels.set(step.id,describe(next))
        queue.push({id:step.id,path:next})
      }
    }
  }
  // Prefer a side recorded explicitly from this viewer's perspective.
  for (const step of neighbours.get(session.myId) ?? []) {
    if (isCousin(step.kind)) labels.set(step.id,describe([step]))
  }
  return labels
}
