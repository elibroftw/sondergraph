// Tauri's development-only sidecar. Start Vite once the chosen workspace is ready.
// The pipe from Tauri is our lifetime signal, including when the launcher crashes.
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createServer } from 'vite'

if (!process.argv[2]) throw new Error('A workspace directory is required')
const windows = process.platform === 'win32'
const watcher = spawn('dotnet', [
  'watch', '--project', '../src/Sondergraph.Api', '--non-interactive', '--no-hot-reload',
  'run', '--no-launch-profile', '--', '--desktop-workspace', process.argv[2],
  '--port', '0', '--handshake',
], {
  env: { ...process.env, DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER: '1',
    DOTNET_WATCH_SUPPRESS_BROWSER_REFRESH: '1', DOTNET_WATCH_RESTART_ON_RUDE_EDIT: '1',
    DOTNET_WATCH_SUPPRESS_EMOJIS: '1', DOTNET_NOLOGO: '1' },
  windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'inherit'],
})

let vite, proxyOptions
let closing = false
async function close(code) {
  if (closing) return
  closing = true
  if (watcher.pid && watcher.exitCode == null && watcher.signalCode == null) {
    if (windows) spawnSync('taskkill.exe', ['/PID', String(watcher.pid), '/T', '/F'], { windowsHide: true })
    else process.kill(-watcher.pid, 'SIGTERM')
  }
  await vite?.close()
  process.exit(code)
}
process.stdin.resume().once('end', () => close(0))
process.on('SIGTERM', () => close(0))
process.on('SIGINT', () => close(0))
watcher.on('exit', code => close(code ?? 1))
watcher.on('error', error => { console.error(error); close(1) })

try {
  for await (const line of createInterface({ input: watcher.stdout })) {
    const start = line.indexOf('{"event":"server.ready"')
    if (start < 0) {
      console.error(line)
      continue
    }
    const event = JSON.parse(line.slice(start))
    if (!event.workspaceOk) {
      console.log(JSON.stringify(event))
      await close(1)
    }
    if (vite) {
      proxyOptions.target = event.url
      console.error('API restarted and ready')
      continue
    }
    process.env.SONDERGRAPH_API = event.url
    vite = await createServer({ clearScreen: false, server: {
      host: '127.0.0.1', port: 15191, cors: false,
      proxy: { '/api': { target: event.url, changeOrigin: true,
        configure(_proxy, options) { proxyOptions = options } } },
    } })
    await vite.listen()
    const url = vite.resolvedUrls.local[0]
    console.error('Vite ready at', url)
    console.log(JSON.stringify({ ...event, url }))
  }
} catch (error) {
  console.error(error)
  await close(1)
}
