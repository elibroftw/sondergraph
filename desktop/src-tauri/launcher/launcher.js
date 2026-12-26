const address = document.querySelector('#server')
const statusLine = document.querySelector('#status')
const buttons = document.querySelectorAll('button')
address.value = localStorage.getItem('server') || 'sondergraph.lenerva.com'

async function recent(forget = false) {
  try {
    const path = await window.__TAURI__.core.invoke('recent_workspace', { forget })
    const label = document.querySelector('#path')
    label.textContent = label.title = path ?? ''
    document.querySelector('#recent').hidden = !path
    return path
  } catch (error) {
    statusLine.textContent = String(error)
  }
}
recent().then(path => {
  if (path && window.resumeLocalWorkspace) openWorkspace(null, true)
})
window.addEventListener('focus', () => recent())
document.querySelector('#forget').addEventListener('click', () => recent(true))
document.querySelector('#resume').addEventListener('click', () => openWorkspace(null, true))

async function openWorkspace(server, resume = false) {
  buttons.forEach(button => button.disabled = true)
  statusLine.className = ''
  statusLine.textContent = server ? 'Connecting…' : resume ? 'Opening workspace…' : 'Waiting for folder selection…'
  try {
    if (server) {
      const url = new URL(server.includes('://') ? server : 'https://' + server)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
          !/^\/(?:hub|community\/?|(?:community|workspace)\/[a-z0-9-]{3,48}\/?)?$/.test(url.pathname)) {
        throw new Error('Enter an HTTPS server or a Sondergraph workspace address.')
      }
      server = url.href
      localStorage.setItem('server', server)
    }
    await window.__TAURI__.core.invoke('open_workspace', { server, resume })
    if (!server) await recent()
    statusLine.textContent = ''
  } catch (error) {
    statusLine.className = 'error'
    statusLine.textContent = String(error)
  } finally {
    buttons.forEach(button => button.disabled = false)
  }
}

document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault()
  openWorkspace(address.value.trim())
})
document.querySelector('#local').addEventListener('click', () => openWorkspace(null))
document.querySelector('#family').addEventListener('click', () => openWorkspace('https://vasaikers.com'))
