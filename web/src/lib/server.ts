// Caddy keeps the prefix intact. Never share a request URL across tenants.
export const prefix = location.pathname.match(/^\/(?:community|workspace)\/[a-z0-9-]+(?=\/|$)/)?.[0] ?? ''
export const familyHome = prefix ? prefix + '/' : '/community'
export const onDevice = location.hostname === 'local.sondergraph.invalid' && !!window.SondergraphStorage
export const siteFetch = (path: string, options?: RequestInit) => onDevice
  ? import('./offline').then(m => m.localRequest(path, options))
  : fetch(prefix + path, options)
export const defaultServer = 'https://sondergraph.lenerva.com'

export function serverUrl(input: string) {
  const value = input.trim()
  const url = new URL(value.includes('://') ? value : 'https://' + value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !/^\/(?:hub|community\/?|(?:community|workspace)\/[a-z0-9-]{3,48}\/?)?$/.test(url.pathname))
    throw new Error('Enter an HTTPS hostname or a Sondergraph workspace link.')
  return url.href
}
