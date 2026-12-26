// Presentation only. Preserve source spelling, identifiers and mixed-case names.
export function personName(value: string) {
  if (/[@_:/\\]/.test(value)) return value
  return value.replace(/[\p{L}\p{M}]+/gu, word => {
    if (word !== word.toLowerCase() && word !== word.toUpperCase()) return word
    if (/^(II|III|IV|VI|VII|VIII|IX)$/.test(word)) return word
    return word.toLowerCase().replace(/^\p{L}/u, first => first.toUpperCase())
  })
}

export function formatPerson<T extends {name: string; isPerson?: boolean; kind?: string}>(person: T) {
  if (person.isPerson === false || (person.kind && person.kind !== 'person')) return person
  return { ...person, name: personName(person.name) }
}
