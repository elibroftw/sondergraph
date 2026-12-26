export const cousins = {
  'maternal-cousin': "Mother's side cousin",
  'paternal-cousin': "Father's side cousin",
}
export type CousinKind = keyof typeof cousins
export function isCousin(kind: string): kind is CousinKind {
  return Object.hasOwn(cousins, kind)
}

// The second person is the reference point. Each end can record its own side.
export function cousinDescription(kind: CousinKind, cousin: string, person: string) {
  const parent = kind === 'maternal-cousin' ? 'mother' : 'father'
  return `${cousin} is a cousin on ${person}’s ${parent}’s side.`
}

// Both directions can carry information, but draw a single curve for the pair.
export function uniqueCousinEdges<T extends {from:string; to:string; kind:string}>(links:T[]) {
  const seen = new Set<string>()
  return links.filter(link => {
    if (!isCousin(link.kind)) return true
    const pair = JSON.stringify([link.from,link.to].sort())
    if (seen.has(pair)) return false
    seen.add(pair)
    return true
  })
}

// Place unranked siblings and cousins alongside a known relative without creating a parent link.
export function placePeers(ranks:Map<string,number>, links:{from:string;to:string;kind:string}[]) {
  const peers = new Map<string,string[]>()
  for (const {from,to,kind} of links) {
    if (!isCousin(kind) && kind !== 'sibling') continue
    if (!peers.has(from)) peers.set(from,[])
    if (!peers.has(to)) peers.set(to,[])
    peers.get(from)!.push(to)
    peers.get(to)!.push(from)
  }
  const queue = [...peers.keys()].filter(id => ranks.has(id))
  for (const id of queue) {
    for (const other of peers.get(id)!) {
      if (ranks.has(other)) continue
      ranks.set(other,ranks.get(id)!)
      queue.push(other)
    }
  }
  for (const id of peers.keys()) if (!ranks.has(id)) ranks.set(id,0)
}
