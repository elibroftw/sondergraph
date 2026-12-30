// Keys describe the path from the viewer. They are independent of display
// language, a relative's name and the order in which connections were entered.
export const marathiNames = {
  'mother.sister': 'Moushie',
  'mother.sister.husband': 'Mousha',
  'mother.brother': 'Mama',
  'father.sister': 'Athu',
  'father.brother': 'Kaka',
}
export const portugueseNames = {
  'mother.sister': 'Tia', 'mother.sister.husband': 'Tio',
  'mother.brother': 'Tio', 'mother.brother.wife': 'Tia',
  'father.sister': 'Tia', 'father.sister.husband': 'Tio',
  'father.brother': 'Tio', 'father.brother.wife': 'Tia',
}

const roles = new Map([
  ['parent', ['mother','father']], ['sibling', ['sister','brother']],
  ['child', ['daughter','son']], ['spouse', ['wife','husband']],
  ['adoptive', ['adoptive-mother','adoptive-father']],
  ['adopted-child', ['adopted-daughter','adopted-son']],
])
const labels = new Map([
  ['adoptive','adoptive parent'], ['marriage','relative by marriage'],
  ['community','community connection'], ['blood','other blood relative'], ['cousin','cousin'],
  ['maternal-cousin',"cousin (mother's side)"], ['paternal-cousin',"cousin (father's side)"],
])
const tokens = new Set([...roles.keys(), ...[...roles.values()].flat(), ...labels.keys()])
export const commonRelationships = [
  ...Object.keys(portugueseNames), 'maternal-cousin','paternal-cousin',
  'mother.mother','mother.father','father.mother','father.father',
  'brother.son','brother.daughter','sister.son','sister.daughter',
  'sister.husband','brother.wife','husband.mother','husband.father','wife.mother','wife.father',
  ...[...roles.values()].flat(), ...roles.keys(), 'cousin',
]

export function roleKey({kind,gender}: {kind:string; gender:string}) {
  const pair = roles.get(kind)
  if (!pair || !gender) return kind
  return gender === 'F' ? pair[0] : pair[1]
}

export function relationshipTitle(key: string) {
  const text = key.split('.').map(token => labels.get(token) ?? token.replaceAll('-', ' ')).join("'s ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function validPath(key: string) {
  return key.length <= 120 && key.split('.').every(token => tokens.has(token))
}

export function validRelationshipNames(names: Record<string,string>) {
  return names && typeof names === 'object' && !Array.isArray(names) && Object.keys(names).length <= 100 &&
    Object.entries(names).every(([key,value]) => validPath(key) && typeof value === 'string' &&
      value.trim() && value.length <= 48 && !/\p{Cc}/u.test(value))
}
