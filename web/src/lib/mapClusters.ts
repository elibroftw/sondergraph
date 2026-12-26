import { quadtree } from 'd3'
import type { Coordinates, NetworkPerson } from './api'

export type MapPlace = { name: string; point: Coordinates | null; contacts: NetworkPerson[] }
export type PlacePin = { x: number; y: number; group: MapPlace }
export type MapMarker = { x: number; y: number; pins: PlacePin[]; count: number; splitZoom: number }

export const maxMapZoom = 256
const spacing = 48 // CSS pixels, including the outer ring of a group marker

export function contactCount(pins: PlacePin[]) {
  if (pins.length === 1) return pins[0].group.contacts.length
  const ids = new Set<string>()
  for (const { group } of pins) {
    for (const person of group.contacts) ids.add(person.id)
  }
  return ids.size
}

// Build from the closest view out. Each group is made of whole markers from the
// next level, so zooming in can only split a group. Panning never changes it.
export function mapLevels(pins: PlacePin[], pixelsPerUnit: number) {
  const levels: MapMarker[][] = []
  let finer: MapMarker[] = pins.map(pin => ({
    x: pin.x, y: pin.y, pins: [pin], count: pin.group.contacts.length, splitZoom: maxMapZoom,
  }))

  for (let level = Math.log2(maxMapZoom); level >= 0; level--) {
    const radius = spacing / (pixelsPerUnit * 2 ** level)
    const tree = quadtree<MapMarker>().x(m => m.x).y(m => m.y)
    for (const child of finer) {
      let marker = { ...child, pins: [...child.pins] }
      // A new centre can be close to a third marker. Check it again before insertion.
      let near = tree.find(marker.x, marker.y, radius)
      while (near) {
        tree.remove(near)
        if (near.pins.length > marker.pins.length) [marker, near] = [near, marker]
        const weight = near.pins.length / (marker.pins.length + near.pins.length)
        marker.x += (near.x - marker.x) * weight
        marker.y += (near.y - marker.y) * weight
        marker.pins.push(...near.pins)
        marker.splitZoom = Math.min(maxMapZoom, 2 ** (level + 1))
        marker.count = 0
        near = tree.find(marker.x, marker.y, radius)
      }
      tree.add(marker)
    }
    finer = tree.data()
    for (const marker of finer) {
      if (!marker.count) marker.count = contactCount(marker.pins)
    }
    levels[level] = finer
  }
  return levels
}
