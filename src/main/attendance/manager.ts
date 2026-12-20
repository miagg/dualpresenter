// Live Attendance, main-process side. Starts the attendance server in its own utility process
// (worker.ts) on the loaded Excel, keeps the Cloudflare tunnel in line with the preference and
// reports status to the Live Attendance window and the menu.
import { app, BrowserWindow, dialog, utilityProcess, UtilityProcess } from 'electron'
import { randomBytes } from 'crypto'
import fs from 'fs'
import path from 'path'
import { downloadCloudflared, findCloudflared } from './cloudflared'
import type { AttendanceStatus, FromWorker, ToWorker } from './protocol'

export const ATTENDANCE_PORT = Number(process.env['DUALPRESENTER_ATTENDANCE_PORT']) || 8765
export const ATTENDANCE_MENU_ID = 'live-attendance'
export const ATTENDANCE_ALERT_MENU_ID = 'live-attendance-alert'

export type AttendancePhase = 'stopped' | 'starting' | 'running'

// What the Live Attendance window shows
export interface AttendanceView {
  phase: AttendancePhase
  xlsx: string
  status: AttendanceStatus | null
  tunnelEnabled: boolean
  cloudflaredMissing: boolean
  // 0..1 while cloudflared downloads, -1 when the size is unknown, null when not downloading
  download: number | null
  error: string | null
  // Changes the operator still has to make in the Excel by hand (also while the server is off)
  pendingOperator: number
}

interface Options {
  getExcelPath: () => string
  isTunnelEnabled: () => boolean
  // Token in every link; kept between runs so printed or bookmarked local links keep working
  getToken: () => string | undefined
  saveToken: (token: string) => void
  // Whether the user left the server on, so it starts again with the app
  isWanted: () => boolean
  setWanted: (on: boolean) => void
  getParentWindow: () => BrowserWindow | null
  openWindow: () => void
  onChange: (view: AttendanceView) => void
}

class AttendanceManager {
  private opts: Options | null = null
  private proc: UtilityProcess | null = null
  private phase: AttendancePhase = 'stopped'
  private xlsx = ''
  private status: AttendanceStatus | null = null
  private error: string | null = null
  private download: number | null = null
  private cloudflaredMissing = false
  // Tunnel binary last sent to the worker (null = off)
  private sentTunnel: string | null = null
  private prompting = false
  private launching = false
  // Resolves when the last stopped server process has exited (and freed its port)
  private exited: Promise<void> = Promise.resolve()

  init(opts: Options): void {
    this.opts = opts
  }

  isRunning(): boolean {
    return this.phase !== 'stopped'
  }

  view(): AttendanceView {
    return {
      phase: this.phase,
      xlsx: this.xlsx || this.opts?.getExcelPath() || '',
      status: this.status,
      tunnelEnabled: this.opts?.isTunnelEnabled() ?? false,
      cloudflaredMissing: this.cloudflaredMissing,
      download: this.download,
      error: this.error,
      pendingOperator: this.pendingOperator()
    }
  }

  private changed(): void {
    this.opts?.onChange(this.view())
  }

  private send(msg: ToWorker): void {
    this.proc?.postMessage(msg)
  }

  private token(): string {
    let t = this.opts!.getToken()
    if (!t) {
      t = randomBytes(12).toString('base64url')
      this.opts!.saveToken(t)
    }
    return t
  }

  // Started by the user: also starts with the app from now on
  start(): void {
    this.opts?.setWanted(true)
    void this.launch()
  }

  // Stopped by the user: stays off after a restart
  stop(): void {
    this.opts?.setWanted(false)
    this.halt()
  }

  private async launch(): Promise<void> {
    if (!this.opts || this.proc || this.launching) return
    this.launching = true
    try {
      // Reuse the same port (and so the same local links) when restarting
      await this.exited
    } finally {
      this.launching = false
    }
    if (this.proc) return
    const xlsx = this.opts.getExcelPath()
    if (!xlsx || !fs.existsSync(xlsx)) {
      this.error = 'Open the Dualpresenter Excel first.'
      this.changed()
      return
    }
    let html: string
    try {
      html = fs.readFileSync(path.join(app.getAppPath(), 'resources', 'attendance.html'), 'utf8')
    } catch (e) {
      this.error = `Attendance page missing: ${(e as Error).message}`
      this.changed()
      return
    }

    this.xlsx = xlsx
    this.error = null
    this.status = null
    this.sentTunnel = null
    this.phase = 'starting'

    const proc = utilityProcess.fork(path.join(__dirname, 'attendanceWorker.js'), [], {
      serviceName: 'DualPresenter Live Attendance',
      stdio: 'inherit'
    })
    this.proc = proc
    proc.on('message', (msg: FromWorker) => {
      if (this.proc !== proc) return
      if (msg.type === 'status') {
        const first = this.phase === 'starting' && msg.status.running
        this.status = msg.status
        if (msg.status.running) this.phase = 'running'
        this.changed()
        if (first) void this.applyTunnel(true)
      } else if (msg.type === 'fatal') {
        this.error = msg.message
      }
    })
    proc.on('exit', (code) => {
      if (this.proc !== proc) return
      this.proc = null
      this.phase = 'stopped'
      this.status = null
      this.sentTunnel = null
      if (!this.error && code !== 0)
        this.error = `The attendance server stopped unexpectedly (code ${code}).`
      this.changed()
    })
    proc.postMessage({
      type: 'start',
      xlsx,
      dataDir: path.join(path.dirname(xlsx), 'Live Attendance'),
      html,
      port: ATTENDANCE_PORT,
      token: this.token()
    } satisfies ToWorker)
    this.changed()
  }

  private halt(): void {
    const proc = this.proc
    if (!proc) return
    this.exited = new Promise((resolve) => proc.once('exit', () => resolve()))
    this.proc = null
    this.phase = 'stopped'
    this.status = null
    this.sentTunnel = null
    this.error = null
    proc.postMessage({ type: 'stop' } satisfies ToWorker)
    // In case it doesn't exit on its own
    setTimeout(() => proc.kill(), 3000).unref()
    this.changed()
  }

  // Changes the operator still has to make in the Excel by hand. While the server is off they are
  // read from its log, so they aren't forgotten when the app restarts or the server is stopped.
  pendingOperator(): number {
    if (this.status) return this.status.pendingOperator
    const xlsx = this.opts?.getExcelPath()
    if (!xlsx) return 0
    const base = path.basename(xlsx, path.extname(xlsx))
    const log = path.join(path.dirname(xlsx), 'Live Attendance', `log - ${base}.json`)
    try {
      const events = JSON.parse(fs.readFileSync(log, 'utf8')) as { operator_ok?: boolean }[]
      return events.filter((e) => !e.operator_ok).length
    } catch {
      return 0
    }
  }

  // Debug: forget every logged change, after asking. The Excel is left as it is.
  async clearLog(): Promise<void> {
    const xlsx = this.isRunning() ? this.xlsx : this.opts?.getExcelPath()
    if (!xlsx) return
    const parent = this.opts?.getParentWindow()
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: ['Clear Log', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Clear Live Attendance log',
      message: 'Clear all attendance changes?',
      detail:
        'Every change is removed from the log of ' +
        `"${path.basename(xlsx)}". The Excel itself is not changed. This can't be undone.`
    }
    const { response } = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options)
    if (response !== 0) return
    if (this.proc) {
      this.send({ type: 'clear-log' })
      return
    }
    const base = path.basename(xlsx, path.extname(xlsx))
    fs.rmSync(path.join(path.dirname(xlsx), 'Live Attendance', `log - ${base}.json`), {
      force: true
    })
    this.changed()
  }

  showWindow(): void {
    this.opts?.openWindow()
  }

  // Called whenever the app (re)loads its Excel, including at start-up: follows the loaded file
  // while the server is on, and starts it if the user left it on
  excelPathChanged(xlsx: string): void {
    if (!xlsx) {
      if (this.isRunning()) this.halt()
      else this.changed()
    } else if (this.isRunning()) {
      if (path.resolve(xlsx) !== path.resolve(this.xlsx)) {
        this.halt()
        void this.launch()
      }
    } else if (this.opts?.isWanted() && !this.launching) {
      void this.launch()
    } else this.changed()
  }

  // The Cloudflare preference changed
  tunnelSettingChanged(): void {
    this.cloudflaredMissing = false
    this.changed()
    void this.applyTunnel(true)
  }

  // Start or stop the tunnel to match the preference. With prompt, asks to download cloudflared
  // if it is missing.
  async applyTunnel(prompt: boolean): Promise<void> {
    if (this.phase !== 'running') return
    if (!this.opts?.isTunnelEnabled()) {
      if (this.sentTunnel !== null) {
        this.sentTunnel = null
        this.send({ type: 'tunnel', bin: null })
      }
      return
    }
    if (this.sentTunnel) return

    const bin = findCloudflared()
    if (bin) {
      this.cloudflaredMissing = false
      this.sentTunnel = bin
      this.send({ type: 'tunnel', bin })
      this.changed()
      return
    }

    this.cloudflaredMissing = true
    this.changed()
    if (!prompt || this.prompting || this.download !== null) return
    this.prompting = true
    const parent = this.opts.getParentWindow()
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      buttons: ['Download cloudflared', 'Not Now'],
      defaultId: 0,
      cancelId: 1,
      title: 'cloudflared is not installed',
      message: 'Cloudflare links need cloudflared, which is not installed.',
      detail:
        'DualPresenter can download the official cloudflared from Cloudflare (about 20–55 MB) ' +
        'into its own data folder. Local links work without it.'
    }
    try {
      const { response } = parent
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)
      if (response === 0) await this.installCloudflared()
    } finally {
      this.prompting = false
    }
  }

  // Start the tunnel again after it failed (no internet at the time, cloudflared crashed)
  retryTunnel(): void {
    if (this.phase !== 'running') return
    this.sentTunnel = null
    void this.applyTunnel(true)
  }

  async installCloudflared(): Promise<void> {
    if (this.download !== null) return
    this.download = 0
    this.changed()
    let lastSent = 0
    try {
      await downloadCloudflared((p) => {
        this.download = p
        // Don't flood the window with progress messages
        const now = Date.now()
        if (now - lastSent > 150) {
          lastSent = now
          this.changed()
        }
      })
      this.download = null
      this.cloudflaredMissing = false
      this.changed()
      await this.applyTunnel(false)
    } catch (e) {
      this.download = null
      this.changed()
      const parent = this.opts?.getParentWindow()
      const options: Electron.MessageBoxOptions = {
        type: 'error',
        title: 'Download failed',
        message: 'cloudflared could not be downloaded.',
        detail: `${(e as Error).message}\n\nOn a Mac you can also install it with: brew install cloudflared`
      }
      if (parent) void dialog.showMessageBox(parent, options)
      else void dialog.showMessageBox(options)
    }
  }

  // App quitting: stop without changing whether it starts next time
  shutdown(): void {
    this.halt()
  }
}

export const attendance = new AttendanceManager()
