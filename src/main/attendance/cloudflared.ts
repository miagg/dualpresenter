// Finds cloudflared (for the Live Attendance Cloudflare tunnel) or downloads the official binary
// from Cloudflare's GitHub releases into the app's data folder.
import { app, net } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'

const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'

// Where a downloaded copy lives
export const downloadedPath = (): string => path.join(app.getPath('userData'), 'bin', exe)

// Apps started from the Finder don't get the shell's PATH, so also look in the usual places
function candidates(): string[] {
  const list = [downloadedPath()]
  if (process.platform === 'darwin')
    list.push('/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared')
  if (process.platform === 'linux') list.push('/usr/local/bin/cloudflared', '/usr/bin/cloudflared')
  if (process.platform === 'win32') {
    for (const base of [process.env['ProgramFiles'], process.env['ProgramFiles(x86)']]) {
      if (base) list.push(path.join(base, 'cloudflared', 'cloudflared.exe'))
    }
  }
  for (const dir of (process.env['PATH'] || '').split(path.delimiter)) {
    if (dir) list.push(path.join(dir, exe))
  }
  return list
}

export function findCloudflared(): string | null {
  for (const p of candidates()) {
    try {
      fs.accessSync(p, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK)
      if (fs.statSync(p).isFile()) return p
    } catch {
      // not here
    }
  }
  return null
}

function assetName(): string {
  const arm = process.arch === 'arm64'
  switch (process.platform) {
    case 'darwin':
      return arm ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz'
    case 'win32':
      // No Windows arm64 build; the x64 one runs under emulation
      return process.arch === 'ia32'
        ? 'cloudflared-windows-386.exe'
        : 'cloudflared-windows-amd64.exe'
    case 'linux':
      return arm ? 'cloudflared-linux-arm64' : 'cloudflared-linux-amd64'
    default:
      throw new Error(`No cloudflared download for ${process.platform}`)
  }
}

const run = (cmd: string, args: string[]): Promise<void> =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, (err, _out, stderr) =>
      err ? reject(new Error(stderr || err.message)) : resolve()
    )
  )

// Downloads the latest release; onProgress gets 0..1 (or -1 when the size is unknown)
export async function downloadCloudflared(onProgress: (p: number) => void): Promise<string> {
  const asset = assetName()
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`
  const res = await net.fetch(url)
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`)

  const total = Number(res.headers.get('content-length')) || 0
  const chunks: Uint8Array[] = []
  let got = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    got += value.length
    onProgress(total ? got / total : -1)
  }
  const bytes = Buffer.concat(chunks)

  const target = downloadedPath()
  const dir = path.dirname(target)
  fs.mkdirSync(dir, { recursive: true })
  if (asset.endsWith('.tgz')) {
    const tgz = path.join(dir, asset)
    fs.writeFileSync(tgz, bytes)
    try {
      await run('/usr/bin/tar', ['-xzf', tgz, '-C', dir, 'cloudflared'])
    } finally {
      fs.rmSync(tgz, { force: true })
    }
  } else {
    fs.writeFileSync(target + '.part', bytes)
    fs.renameSync(target + '.part', target)
  }
  if (process.platform !== 'win32') fs.chmodSync(target, 0o755)

  // Make sure it runs before saying it's installed
  await run(target, ['--version'])
  return target
}
