import { onDevice, prefix, siteFetch } from './server'

export const accents = {
  lenerva: {name:'Lenerva', light:'#00bfff', dark:'#00bfff'},
  classic: {name:'Sondergraph violet', light:'#6542cf', dark:'#b39aff'},
} as const
export const defaultSettings = {accent:'lenerva'}
const key = 'sondergraph:appearance:' + prefix
const local = onDevice || (location.protocol==='http:' && 'sondergraphDesktop' in window)
const system = matchMedia('(prefers-color-scheme: light)')
let active = defaultSettings.accent

function valid(value:unknown):value is string {
  return typeof value==='string' && (Object.hasOwn(accents,value) || /^#[a-f0-9]{6}$/i.test(value))
}
export function currentAccent() { return active }

function luminance(rgb:number[]) {
  const [r,g,b]=rgb.map(v=> v/255<=0.04045 ? v/3294.6 : ((v/255+0.055)/1.055)**2.4)
  return .2126*r+.7152*g+.0722*b
}
// Keep the selected shade on the logo. Adjust text and controls until readable
// against both the panel and the button foreground in the current colour scheme.
function tone(hex:string,light:boolean) {
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
  for (let i=0;i<100 && (light?luminance(rgb)>.137:luminance(rgb)<.345);i++)
    for(let j=0;j<3;j++) rgb[j]=Math.round(rgb[j]*.9+(light?0:25.5))
  return 'rgb('+rgb.join(',')+')'
}
export function applyAccent(value:string) {
  if (!valid(value)) value=defaultSettings.accent
  active=value
  const preset=accents[value as keyof typeof accents]
  const light=system.matches
  const shade=preset ? (light?preset.light:preset.dark) : value
  const style=document.documentElement.style
  style.setProperty('--brand-accent',shade)
  style.setProperty('--accent',value==='classic'?shade:tone(shade,light))
  style.setProperty('--accent-bright',value==='classic'?(light?'#532bbd':'#c4b1ff'):
    'color-mix(in srgb, var(--accent) 85%, '+(light?'black':'white')+')')
  const icon=document.querySelector<HTMLLinkElement>('link[rel=icon]')
  if (icon) {
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><g fill="none" stroke="'+shade+'" stroke-width="3.6"><ellipse cx="20" cy="20" rx="8.5" ry="17.5" transform="rotate(45 20 20)"/><ellipse cx="20" cy="20" rx="8.5" ry="17.5" transform="rotate(-45 20 20)"/></g><circle cx="20" cy="20" r="3.5" fill="'+shade+'"/></svg>'
    icon.href='data:image/svg+xml,'+encodeURIComponent(svg)
  }
}
export async function loadAppearance() {
  let value:unknown
  try {
    if (local) {
      const resp=await siteFetch('/api/appearance')
      if (resp.ok) value=(await resp.json()).accent
    } else value=localStorage.getItem(key)
  } catch { /* Browser storage can be disabled. */ }
  applyAccent(valid(value)?value:defaultSettings.accent)
}
export async function saveAccent(value:string) {
  if (!valid(value)) throw new Error('Choose a valid colour.')
  if (local) {
    const response=await siteFetch('/api/appearance',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({accent:value})})
    if (!response.ok) throw new Error('Cannot save appearance to this workspace.')
  } else localStorage.setItem(key,value)
  applyAccent(value)
}
system.addEventListener('change',()=>applyAccent(active))
