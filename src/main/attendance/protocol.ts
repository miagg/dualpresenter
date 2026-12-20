// Messages between the main process (manager.ts) and the attendance utility process (worker.ts)

export interface StartMessage {
  type: 'start'
  xlsx: string
  // Folder for the change log and the one-off backup copy of the Excel
  dataDir: string
  // The web page served to reception / operator / awards table
  html: string
  // First port to try; the next free one up to +20 is used if it is taken
  port: number
  token: string
}

export type ToWorker =
  | StartMessage
  // Start the Cloudflare quick tunnel with this cloudflared binary, or stop it (null)
  | { type: 'tunnel'; bin: string | null }
  // Debug: forget every logged change (the Excel is left as it is)
  | { type: 'clear-log' }
  | { type: 'stop' }

export type TunnelState = 'off' | 'starting' | 'on' | 'error'

export interface AttendanceStatus {
  running: boolean
  xlsx: string
  port: number | null
  // IPv4 addresses of this machine, the one with the default route first
  addresses: string[]
  token: string
  kids: number
  attending: number
  blocks: number
  warnings: string[]
  events: number
  // Changes the Dualpresenter operator still has to confirm (Excel was open, write failed)
  pendingOperator: number
  // Changes the awards table still has to confirm
  pendingTable: number
  tunnel: TunnelState
  tunnelUrl: string | null
  tunnelError: string | null
  error: string | null
}

export type FromWorker =
  | { type: 'status'; status: AttendanceStatus }
  // Fatal start-up error (bad Excel, no free port); the process exits after sending it
  | { type: 'fatal'; message: string }
