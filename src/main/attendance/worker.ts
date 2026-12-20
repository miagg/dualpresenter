// Live Attendance server. Runs in its own Electron utility process (forked by manager.ts), so
// network requests, Excel writes and the Cloudflare tunnel never block the presentation.
//
// Reception marks a child as arrived / not arrived. The server:
//   * writes Attending (Yes/No) straight into the loaded Dualpresenter Excel (Names sheet,
//     column C); the app picks the change up with its own file watcher;
//   * shows the change to the Dualpresenter operator (written OK / must be done by hand);
//   * shows the awards table which award to add or remove, under which presenter and where.
//
// Pages: /?k=<token>&r=reception|operator|table. Realtime (SSE) on local addresses, 2 s polling
// through the tunnel (decided by the page from its hostname; &mode=live|poll overrides).
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import dgram from 'dgram'
import { ChildProcess, spawn } from 'child_process'
import { Model, Placement, excelLock, norm, writeAttending } from './workbook'
import type { AttendanceStatus, FromWorker, StartMessage, ToWorker, TunnelState } from './protocol'

interface AttendanceEvent {
  id: number
  time: string
  name: string
  group: string
  row: number
  attending: boolean
  place: Placement | null
  source: string
  undo_of: number | null
  excel: 'written' | 'manual' | 'error' | null
  excel_msg: string
  operator_ok: boolean
  table_ok: boolean
}

const MAX_BODY = 16 * 1024
const PORT_TRIES = 20

const parentPort = process.parentPort
const post = (msg: FromWorker): void => parentPort.postMessage(msg)

let cfg: StartMessage
let model: Model
let events: AttendanceEvent[] = []
let logPath = ''
let server: http.Server | null = null
let port: number | null = null
let addresses: string[] = []
const clients = new Set<http.ServerResponse>()
let watchTimer: NodeJS.Timeout | null = null
let heartbeatTimer: NodeJS.Timeout | null = null

let tunnel: ChildProcess | null = null
// cloudflared binary the main process asked for (null = tunnel off); used once the server listens
let tunnelBin: string | null = null
let tunnelState: TunnelState = 'off'
let tunnelUrl: string | null = null
let tunnelError: string | null = null
let lastError: string | null = null

// ---------------------------------------------------------------- state

function status(): AttendanceStatus {
  return {
    running: !!port,
    xlsx: cfg.xlsx,
    port,
    addresses,
    token: cfg.token,
    kids: model.kids.length,
    attending: model.kids.filter((k) => k.att).length,
    blocks: model.blocks.length,
    warnings: model.warnings,
    events: events.length,
    pendingOperator: events.filter((e) => !e.operator_ok).length,
    pendingTable: events.filter((e) => !e.table_ok).length,
    tunnel: tunnelState,
    tunnelUrl,
    tunnelError,
    error: lastError
  }
}

const sendStatus = (): void => post({ type: 'status', status: status() })

const snapshot = (): string => JSON.stringify({ model: model.public(), events })

function broadcast(): void {
  const payload = `data: ${snapshot()}\n\n`
  for (const c of clients) c.write(payload)
  sendStatus()
}

function saveLog(): void {
  const tmp = logPath + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(events, null, 1), 'utf8')
  fs.renameSync(tmp, logPath)
}

function reloadIfChanged(): boolean {
  const mtime = fs.statSync(cfg.xlsx).mtimeMs
  if (mtime === model.mtime) return false
  model.load()
  return true
}

const timeNow = (): string => new Date().toTimeString().slice(0, 8)

function setAttending(
  name: string,
  attending: boolean,
  undoOf: number | null
): { ok: boolean; error?: string; event?: AttendanceEvent } {
  try {
    reloadIfChanged()
  } catch (e) {
    lastError = `Excel: ${(e as Error).message}`
  }
  const k = model.byName.get(name)
  if (!k) return { ok: false, error: 'Άγνωστο όνομα' }
  if (k.att === attending) return { ok: false, error: `Είναι ήδη ${attending ? 'Yes' : 'No'}` }

  const yn = attending ? 'Yes' : 'No'
  const ev: AttendanceEvent = {
    id: events.length ? events[events.length - 1].id + 1 : 1,
    time: timeNow(),
    name,
    group: k.group,
    row: k.row,
    attending,
    place: model.placement(name, attending),
    source: 'reception',
    undo_of: undoOf,
    excel: null,
    excel_msg: '',
    operator_ok: false,
    table_ok: false
  }
  const lock = excelLock(cfg.xlsx)
  if (lock) {
    ev.excel = 'manual'
    ev.excel_msg = `Το Excel είναι ανοιχτό: αλλάξτε το με το χέρι, Names!C${k.row} → ${yn}`
  } else {
    try {
      writeAttending(cfg.xlsx, model.namesPath, k.row, yn)
      ev.excel = 'written'
      ev.operator_ok = true
      ev.excel_msg = `Γράφτηκε στο Excel (Names!C${k.row} → ${yn})`
    } catch (e) {
      ev.excel = 'error'
      ev.excel_msg = `Σφάλμα εγγραφής: ${(e as Error).message}. Αλλάξτε με το χέρι Names!C${k.row}`
    }
  }
  // Keep the in-memory state even when the Excel must be fixed by hand
  k.att = attending
  if (ev.excel === 'written') {
    try {
      model.load()
    } catch (e) {
      lastError = `Excel: ${(e as Error).message}`
    }
  }
  events.push(ev)
  saveLog()
  broadcast()
  return { ok: true, event: ev }
}

// Excel has to be closed and its file unchanged for this long before waiting changes are written
const RETRY_SETTLE_MS = 3000

// Changes that couldn't be written (the Excel was open, or the write failed) are written once
// the Excel is closed. Per child only the latest change counts (an undo cancels the change before
// it), and a cell that already holds that value (the operator typed it) is only marked done.
// Returns true if anything changed.
function retryPending(): boolean {
  const waiting = events.filter((e) => !e.operator_ok && e.excel !== 'written')
  if (!waiting.length || excelLock(cfg.xlsx)) return false
  if (Date.now() - fs.statSync(cfg.xlsx).mtimeMs < RETRY_SETTLE_MS) return false

  // Compare with what is in the file, not with the in-memory state
  model.load()
  let changed = false
  let failed: string | null = null
  for (const name of new Set(waiting.map((e) => e.name))) {
    const latest = events.filter((e) => e.name === name).pop()!
    const k = model.byName.get(name)
    if (!k) continue
    const yn = latest.attending ? 'Yes' : 'No'
    let msg: string
    if (k.att === latest.attending) {
      msg = `Υπάρχει ήδη στο Excel (Names!C${k.row} → ${yn})`
    } else {
      try {
        writeAttending(cfg.xlsx, model.namesPath, k.row, yn)
        k.att = latest.attending
        msg = `Γράφτηκε αυτόματα μετά το κλείσιμο του Excel (Names!C${k.row} → ${yn})`
      } catch (e) {
        failed = `Excel: ${(e as Error).message}`
        continue
      }
    }
    for (const e of waiting) {
      if (e.name !== name) continue
      e.operator_ok = true
      e.excel_msg = e.id === latest.id ? msg : `${e.excel_msg} · Αντικαταστάθηκε από #${latest.id}`
    }
    changed = true
  }
  if (failed) lastError = failed
  if (changed) {
    model.load()
    saveLog()
  }
  return changed
}

function ack(id: number, who: string): { ok: boolean } {
  for (const e of events) {
    if (e.id === id) {
      if (who === 'operator') e.operator_ok = true
      else e.table_ok = true
    }
  }
  saveLog()
  broadcast()
  return { ok: true }
}

// ---------------------------------------------------------------- HTTP

function sendJson(res: http.ServerResponse, code: number, body: unknown): void {
  const b = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': b.length,
    'Cache-Control': 'no-store'
  })
  res.end(b)
}

function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = new URL(req.url || '/', 'http://x')
  if (url.searchParams.get('k') !== cfg.token) {
    if (req.method === 'POST') return sendJson(res, 403, { ok: false, error: 'forbidden' })
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Λάθος κωδικός (k=...)')
    return
  }

  if (req.method === 'GET') {
    if (url.pathname === '/') {
      const b = Buffer.from(cfg.html, 'utf8')
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': b.length,
        'Cache-Control': 'no-store'
      })
      res.end(b)
    } else if (url.pathname === '/state') {
      const b = Buffer.from(snapshot(), 'utf8')
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': b.length,
        'Cache-Control': 'no-store'
      })
      res.end(b)
    } else if (url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      res.write(`data: ${snapshot()}\n\n`)
      clients.add(res)
      req.on('close', () => clients.delete(res))
    } else {
      res.writeHead(404)
      res.end()
    }
    return
  }

  if (req.method === 'POST') {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      body += chunk
      if (body.length > MAX_BODY) {
        sendJson(res, 413, { ok: false, error: 'too large' })
        req.destroy()
      }
    })
    req.on('end', () => {
      if (res.writableEnded) return
      let p: Record<string, unknown>
      try {
        p = JSON.parse(body || '{}')
      } catch {
        return sendJson(res, 400, { ok: false, error: 'invalid JSON' })
      }
      try {
        if (url.pathname === '/api/set') {
          const undo = typeof p.undo_of === 'number' ? p.undo_of : null
          return sendJson(res, 200, setAttending(norm(String(p.name ?? '')), !!p.attending, undo))
        }
        if (url.pathname === '/api/ack') {
          return sendJson(res, 200, ack(Number(p.id), String(p.who)))
        }
        sendJson(res, 404, { ok: false, error: 'not found' })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: (e as Error).message })
      }
    })
    return
  }

  res.writeHead(405)
  res.end()
}

function listen(first: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let p = first
    const srv = http.createServer(handle)
    srv.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE' && p < first + PORT_TRIES) {
        p++
        srv.listen(p, '0.0.0.0')
      } else reject(e)
    })
    srv.on('listening', () => {
      server = srv
      resolve(p)
    })
    srv.listen(p, '0.0.0.0')
  })
}

// The address of the interface with the default route (no packet is sent)
function primaryAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4')
    const done = (a: string | null): void => {
      try {
        s.close()
      } catch {
        /* already closed */
      }
      resolve(a)
    }
    s.on('error', () => done(null))
    s.connect(1, '10.255.255.255', () => {
      try {
        done(s.address().address)
      } catch {
        done(null)
      }
    })
  })
}

async function refreshAddresses(): Promise<void> {
  const all: string[] = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) all.push(a.address)
  }
  const primary = await primaryAddress()
  const next =
    primary && primary !== '0.0.0.0' ? [primary, ...all.filter((a) => a !== primary)] : all
  if (next.join() !== addresses.join()) {
    addresses = next
    sendStatus()
  }
}

// ---------------------------------------------------------------- Cloudflare quick tunnel

// A new quick-tunnel hostname needs a few seconds after cloudflared registers before it resolves.
// Opening it earlier makes devices cache "host not found" for a while, so the link is only shown
// once it should work.
const TUNNEL_SETTLE_MS = 10000
// cloudflared exits when its connection to Cloudflare drops for good; start a new tunnel then
const TUNNEL_RESTART_MS = 5000
let tunnelRestartTimer: NodeJS.Timeout | null = null

function setTunnel(state: TunnelState, url: string | null, error: string | null): void {
  tunnelState = state
  tunnelUrl = url
  tunnelError = error
  sendStatus()
}

function stopTunnel(): void {
  if (tunnelRestartTimer) clearTimeout(tunnelRestartTimer)
  tunnelRestartTimer = null
  const t = tunnel
  tunnel = null
  if (t && t.exitCode === null) t.kill()
  setTunnel('off', null, null)
}

function startTunnel(bin: string): void {
  if (tunnelRestartTimer) clearTimeout(tunnelRestartTimer)
  tunnelRestartTimer = null
  if (tunnel) stopTunnel()
  if (!port) return
  setTunnel('starting', null, null)
  let out = ''
  let url: string | null = null
  let settleTimer: NodeJS.Timeout | null = null
  let child: ChildProcess
  try {
    child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
  } catch (e) {
    setTunnel('error', null, (e as Error).message)
    return
  }
  tunnel = child
  const timeout = setTimeout(() => {
    if (tunnel === child && tunnelState === 'starting' && !settleTimer) {
      tunnel = null
      child.kill()
      setTunnel('error', null, 'No tunnel after 60 s (no internet, or Cloudflare blocked?)')
    }
  }, 60000)
  const onData = (d: Buffer): void => {
    out = (out + d.toString('utf8')).slice(-8000)
    if (tunnel !== child || tunnelState !== 'starting' || settleTimer) return
    url = url || out.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] || null
    if (url && /Registered tunnel connection/.test(out)) {
      clearTimeout(timeout)
      const ready = url
      settleTimer = setTimeout(() => {
        if (tunnel === child) setTunnel('on', ready, null)
      }, TUNNEL_SETTLE_MS)
    }
  }
  child.stdout?.on('data', onData)
  child.stderr?.on('data', onData)
  const ended = (reason: string): void => {
    clearTimeout(timeout)
    if (settleTimer) clearTimeout(settleTimer)
    if (tunnel !== child) return
    tunnel = null
    setTunnel('error', null, reason)
    if (tunnelBin) {
      const bin = tunnelBin
      tunnelRestartTimer = setTimeout(() => {
        tunnelRestartTimer = null
        if (tunnelBin === bin && !tunnel) startTunnel(bin)
      }, TUNNEL_RESTART_MS)
    }
  }
  child.on('error', (e) => ended(e.message))
  child.on('exit', (code) => {
    const lastLine =
      out
        .trim()
        .split('\n')
        .filter((l) => /ERR/.test(l))
        .pop() || ''
    ended(
      `cloudflared stopped (${code ?? 'signal'}) ${lastLine}`.trim() +
        ' – restarting, the link will change'
    )
  })
}

// ---------------------------------------------------------------- lifecycle

async function start(msg: StartMessage): Promise<void> {
  cfg = msg
  try {
    model = new Model(cfg.xlsx)
    fs.mkdirSync(cfg.dataDir, { recursive: true })
    const base = path.basename(cfg.xlsx, path.extname(cfg.xlsx))
    logPath = path.join(cfg.dataDir, `log - ${base}.json`)
    // One copy of the Excel as it was when the server started (overwritten at each start)
    fs.copyFileSync(cfg.xlsx, path.join(cfg.dataDir, `${base} (Backup).xlsx`))
    events = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : []
    port = await listen(cfg.port)
  } catch (e) {
    post({ type: 'fatal', message: (e as Error).message })
    process.exit(1)
  }

  await refreshAddresses()
  // Wi-Fi can change during the evening; keep the links up to date
  setInterval(() => void refreshAddresses(), 10000)

  // Pick up edits made to the Excel by others (the operator, Excel itself)
  watchTimer = setInterval(() => {
    try {
      const reloaded = reloadIfChanged()
      if (reloaded) lastError = null
      if (retryPending() || reloaded) broadcast()
    } catch (e) {
      // Often a half-written file while Excel saves; the next tick retries
      const m = `Excel: ${(e as Error).message}`
      if (m !== lastError) {
        lastError = m
        sendStatus()
      }
    }
  }, 2000)
  heartbeatTimer = setInterval(() => {
    for (const c of clients) c.write(': ping\n\n')
  }, 15000)
  sendStatus()
  if (tunnelBin) startTunnel(tunnelBin)
}

function shutdown(): void {
  if (watchTimer) clearInterval(watchTimer)
  if (heartbeatTimer) clearInterval(heartbeatTimer)
  if (tunnel && tunnel.exitCode === null) tunnel.kill()
  tunnel = null
  for (const c of clients) c.end()
  clients.clear()
  server?.close()
  process.exit(0)
}

parentPort.on('message', (e: Electron.MessageEvent) => {
  const msg = e.data as ToWorker
  if (msg.type === 'start') void start(msg)
  else if (msg.type === 'tunnel') {
    tunnelBin = msg.bin
    if (!port) return
    if (msg.bin) startTunnel(msg.bin)
    else stopTunnel()
  } else if (msg.type === 'clear-log') {
    events = []
    saveLog()
    broadcast()
  } else if (msg.type === 'stop') shutdown()
})

// Never leave cloudflared running without us
process.on('SIGTERM', shutdown)
process.on('exit', () => {
  if (tunnel && tunnel.exitCode === null) tunnel.kill()
})
