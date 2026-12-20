<template>
  <div class="att ui-root ui-scroll">
    <header class="att-head">
      <div class="min-w-0">
        <h1 class="att-title">Live Attendance</h1>
        <p class="att-file" :title="view.xlsx">{{ fileName || 'No Excel loaded' }}</p>
      </div>
      <span class="att-phase" :class="view.phase"> <span class="dot"></span>{{ phaseLabel }} </span>
      <button
        v-if="view.phase === 'stopped'"
        class="ui-btn ui-btn-primary att-toggle"
        :disabled="!view.xlsx"
        @click="send('attendance-start')"
      >
        Start Server
      </button>
      <button v-else class="ui-btn ui-btn-danger att-toggle" @click="send('attendance-stop')">
        Stop Server
      </button>
    </header>

    <!-- Always shown (dashes while stopped), so starting the server doesn't move anything -->
    <section class="att-stats" :class="{ idle: !status }">
      <div v-for="st in stats" :key="st.label" :class="{ alert: st.alert }">
        <b>{{ st.value }}</b
        ><span>{{ st.label }}</span>
      </div>
    </section>

    <div v-if="view.error" class="att-banner error">{{ view.error }}</div>
    <div v-if="status?.error" class="att-banner warn">{{ status.error }}</div>
    <div v-for="w in status?.warnings || []" :key="w" class="att-banner warn">{{ w }}</div>

    <p v-if="view.phase === 'stopped'" class="att-empty">
      Start the server to get the links for reception, the Dualpresenter operator and the awards
      table. Reception's changes are written to the loaded Excel (Names › Attending).
    </p>

    <!-- Local links -->
    <section v-if="status?.running" class="att-section">
      <div class="att-section-head">
        <h2>Local links <span class="hint">same Wi-Fi · realtime</span></h2>
        <select
          v-if="status.addresses.length > 1"
          v-model="address"
          class="ui-select"
          title="Network address"
        >
          <option v-for="a in status.addresses" :key="a" :value="a">{{ a }}</option>
        </select>
      </div>
      <p v-if="!status.addresses.length" class="att-note">
        Not connected to a network. Connect to the venue Wi-Fi or a router.
      </p>
      <div v-else class="att-links">
        <div v-for="l in localLinks" :key="l.url" class="att-link">
          <div class="att-link-body">
            <div class="att-link-role">{{ l.label }}</div>
            <div class="att-link-url" :title="l.url">{{ l.url }}</div>
            <div class="att-link-actions">
              <button class="ui-btn" @click="copy(l.url)">
                {{ copied === l.url ? 'Copied' : 'Copy' }}
              </button>
              <button class="ui-btn" @click="showQr(l)">QR Code</button>
              <button class="ui-btn" @click="send('attendance-open-link', l.url)">Open</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Cloudflare links: off by default, switched on here -->
    <section class="att-section">
      <div class="att-section-head">
        <h2>Cloudflare links <span class="hint">any network · 2 s polling</span></h2>
        <input
          type="checkbox"
          class="ui-switch"
          title="Cloudflare links"
          :checked="view.tunnelEnabled"
          @change="send('attendance-set-tunnel', ($event.target as HTMLInputElement).checked)"
        />
      </div>
      <p v-if="!view.tunnelEnabled" class="att-note">
        Off. Turn on when devices can't reach this computer over the Wi-Fi (AP isolation). Anyone
        with the link and its key can open the pages; the link changes at every start. Needs
        cloudflared, which DualPresenter offers to download.
      </p>
      <p v-else-if="!status?.running" class="att-note">
        On. The links appear here once the server is running.
      </p>
      <div v-else-if="view.download !== null" class="att-note">
        Downloading cloudflared…
        <progress :value="view.download >= 0 ? view.download : undefined" max="1"></progress>
      </div>
      <div v-else-if="view.cloudflaredMissing" class="att-note">
        cloudflared is not installed.
        <button class="ui-btn ui-btn-primary" @click="send('attendance-download-cloudflared')">
          Download cloudflared
        </button>
      </div>
      <div v-else-if="status.tunnel === 'starting'" class="att-note">Starting the tunnel…</div>
      <div v-else-if="status.tunnel === 'error'" class="att-note error">
        Tunnel failed: {{ status.tunnelError }}
        <button class="ui-btn" @click="send('attendance-retry-tunnel')">Retry</button>
      </div>
      <template v-else-if="status.tunnel === 'on'">
        <div class="att-links">
          <div v-for="l in tunnelLinks" :key="l.url" class="att-link">
            <div class="att-link-body">
              <div class="att-link-role">{{ l.label }}</div>
              <div class="att-link-url" :title="l.url">{{ l.url }}</div>
              <div class="att-link-actions">
                <button class="ui-btn" @click="copy(l.url)">
                  {{ copied === l.url ? 'Copied' : 'Copy' }}
                </button>
                <button class="ui-btn" @click="showQr(l)">QR Code</button>
                <button class="ui-btn" @click="send('attendance-open-link', l.url)">Open</button>
              </div>
            </div>
          </div>
        </div>
        <p class="att-note small">The Cloudflare link changes every time the server starts.</p>
      </template>
    </section>

    <footer class="att-foot">
      <p>
        Keep this computer awake and on power. If devices can't connect locally, allow incoming
        connections for DualPresenter in the firewall, or use your own router / a phone hotspot.
      </p>
      <button class="ui-btn" :disabled="!view.xlsx" @click="send('attendance-open-folder')">
        Show Log &amp; Backup
      </button>
    </footer>

    <!-- Big QR code, shown on demand so it can be scanned from across the desk -->
    <div v-if="bigQr" class="qr-overlay" @click="bigQr = null">
      <div class="qr-panel" @click.stop>
        <div class="qr-role">{{ bigQr.label }}</div>
        <img v-if="bigQr.image" :src="bigQr.image" alt="" class="qr-big" draggable="false" />
        <div v-else class="qr-big"></div>
        <div class="qr-url">{{ bigQr.url }}</div>
        <button class="ui-btn ui-btn-primary" @click="bigQr = null">Close</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import QRCode from 'qrcode'

interface AttendanceStatus {
  running: boolean
  xlsx: string
  port: number | null
  addresses: string[]
  token: string
  kids: number
  attending: number
  blocks: number
  warnings: string[]
  events: number
  pendingOperator: number
  pendingTable: number
  tunnel: 'off' | 'starting' | 'on' | 'error'
  tunnelUrl: string | null
  tunnelError: string | null
  error: string | null
}

interface AttendanceView {
  phase: 'stopped' | 'starting' | 'running'
  xlsx: string
  status: AttendanceStatus | null
  tunnelEnabled: boolean
  cloudflaredMissing: boolean
  download: number | null
  error: string | null
}

const ipc = window.electron.ipcRenderer
const send = (channel: string, ...args: unknown[]): void => ipc.send(channel, ...args)

const view = ref<AttendanceView>({
  phase: 'stopped',
  xlsx: '',
  status: null,
  tunnelEnabled: false,
  cloudflaredMissing: false,
  download: null,
  error: null
})
const status = computed(() => view.value.status)
const address = ref('')
const copied = ref('')
// QR code being shown big (null = none)
const bigQr = ref<{ label: string; url: string; image: string } | null>(null)

const fileName = computed(() => view.value.xlsx.split(/[\\/]/).pop() || '')
const stats = computed(() => {
  const s = status.value
  const v = (n: number | undefined): string | number => (s ? (n ?? 0) : '—')
  return [
    { label: 'children', value: v(s?.kids), alert: false },
    { label: 'attending', value: v(s?.attending), alert: false },
    { label: 'changes', value: v(s?.events), alert: false },
    {
      label: 'for the operator',
      value: v(s?.pendingOperator),
      alert: (s?.pendingOperator ?? 0) > 0
    },
    { label: 'for the table', value: v(s?.pendingTable), alert: (s?.pendingTable ?? 0) > 0 }
  ]
})
const phaseLabel = computed(
  () => ({ stopped: 'Stopped', starting: 'Starting…', running: 'Running' })[view.value.phase]
)

const ROLES = [
  { role: 'reception', label: 'Reception' },
  { role: 'operator', label: 'Dualpresenter operator' },
  { role: 'table', label: 'Awards table' }
]
const linksFor = (base: string): { label: string; url: string }[] => {
  const k = encodeURIComponent(status.value?.token || '')
  return ROLES.map((r) => ({ label: r.label, url: `${base}/?k=${k}&r=${r.role}` }))
}
const localLinks = computed(() => {
  const s = status.value
  if (!s?.port || !address.value) return []
  return linksFor(`http://${address.value}:${s.port}`)
})
const tunnelLinks = computed(() =>
  status.value?.tunnelUrl ? linksFor(status.value.tunnelUrl) : []
)

// Keep the chosen address while it exists, otherwise use the main one
watch(
  () => status.value?.addresses,
  (list) => {
    if (!list?.length) address.value = ''
    else if (!list.includes(address.value)) address.value = list[0]
  },
  { immediate: true }
)

const showQr = async (l: { label: string; url: string }): Promise<void> => {
  bigQr.value = { ...l, image: '' }
  try {
    const image = await QRCode.toDataURL(l.url, { margin: 2, width: 1024 })
    if (bigQr.value?.url === l.url) bigQr.value.image = image
  } catch (e) {
    console.error('QR code failed:', e)
  }
}

// Close the QR code if its link goes away (server stopped, tunnel restarted)
watch([localLinks, tunnelLinks], ([a, b]) => {
  if (bigQr.value && ![...a, ...b].some((l) => l.url === bigQr.value?.url)) bigQr.value = null
})

const onKeyDown = (e: KeyboardEvent): void => {
  if (e.key === 'Escape') bigQr.value = null
}

let copiedTimer: ReturnType<typeof setTimeout> | undefined
const copy = async (text: string): Promise<void> => {
  await navigator.clipboard.writeText(text)
  copied.value = text
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = ''), 1500)
}

const onView = (_: unknown, v: AttendanceView): void => {
  view.value = v
}

let removeListener: (() => void) | undefined
onMounted(async () => {
  document.title = 'Live Attendance'
  removeListener = ipc.on('attendance-view', onView)
  document.addEventListener('keydown', onKeyDown)
  view.value = await ipc.invoke('attendance-get')
})
onUnmounted(() => {
  removeListener?.()
  document.removeEventListener('keydown', onKeyDown)
  clearTimeout(copiedTimer)
})
</script>

<style scoped>
.att {
  height: 100vh;
  overflow-y: auto;
  padding: 1.25rem 1.5rem 1.5rem;
  font-size: 13px;
  -webkit-user-select: none;
  user-select: none;
}
.att-head {
  display: flex;
  align-items: center;
  gap: 0.875rem;
  margin-bottom: 1rem;
}
.att-head > .min-w-0 {
  flex: 1;
}
.att-title {
  font-size: 20px;
  font-weight: 700;
  margin: 0;
}
.att-file {
  color: var(--ui-text-2);
  margin: 0.125rem 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Fixed widths: the status text and the Start/Stop button change while the server starts */
.att-phase {
  min-width: 5.5rem;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--ui-text-2);
  white-space: nowrap;
}
.att-toggle {
  min-width: 6.5rem;
}
.att-phase .dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--ui-text-3);
}
.att-phase.starting .dot {
  background: var(--ui-orange);
}
.att-phase.running .dot {
  background: var(--ui-green);
}
.att-banner {
  border-radius: var(--ui-radius);
  padding: 0.6rem 0.8rem;
  margin-bottom: 0.5rem;
}
.att-banner.error {
  background: var(--ui-red-soft);
  color: #ff8a80;
}
.att-banner.warn {
  background: rgba(255, 159, 10, 0.16);
  color: #ffc46b;
}
.att-stats {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 0.5rem;
  margin: 0.75rem 0 1.25rem;
}
.att-stats > div {
  background: var(--ui-surface);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  padding: 0.5rem 0.6rem;
  display: flex;
  flex-direction: column;
}
.att-stats b {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}
.att-stats span {
  color: var(--ui-text-2);
  font-size: 11px;
}
.att-stats.idle b {
  color: var(--ui-text-3);
}
.att-stats .alert b {
  color: var(--ui-orange);
}
.att-empty {
  color: var(--ui-text-2);
  line-height: 1.5;
  margin: 1.5rem 0;
}
.att-section {
  margin-bottom: 1.25rem;
}
.att-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.5rem;
}
.att-section h2 {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
}
.hint {
  color: var(--ui-text-3);
  font-weight: 400;
  margin-left: 0.375rem;
}
/* One link per line: role and address on the left, buttons on the right */
.att-links {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.att-link {
  background: var(--ui-surface);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-lg);
  padding: 0.625rem 0.75rem;
}
.qr-overlay {
  position: fixed;
  inset: 0;
  z-index: 10;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
}
.qr-panel {
  background: var(--ui-bg-popover);
  box-shadow: var(--ui-shadow-popover);
  border-radius: var(--ui-radius-lg);
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  max-width: 100%;
  max-height: 100%;
}
.qr-role {
  font-size: 18px;
  font-weight: 700;
}
.qr-big {
  /* As big as the window allows, leaving room for the title, link and button */
  width: min(560px, calc(100vw - 6rem), calc(100vh - 11rem));
  aspect-ratio: 1;
  border-radius: var(--ui-radius);
  background: #fff;
  image-rendering: pixelated;
}
.qr-url {
  color: var(--ui-text-2);
  font-family: var(--ui-font-mono);
  font-size: 11px;
  max-width: min(560px, calc(100vw - 6rem));
  overflow-wrap: anywhere;
  text-align: center;
  -webkit-user-select: text;
  user-select: text;
}
.att-link-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 1rem;
  align-items: center;
}
.att-link-role {
  grid-column: 1;
  grid-row: 1;
  font-weight: 600;
  font-size: 14px;
}
.att-link-url {
  color: var(--ui-text-2);
  font-family: var(--ui-font-mono);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  grid-column: 1;
  grid-row: 2;
  margin-top: 0.125rem;
  -webkit-user-select: text;
  user-select: text;
}
.att-link-actions {
  grid-column: 2;
  grid-row: 1 / span 2;
  display: flex;
  gap: 0.375rem;
}
.att-note {
  color: var(--ui-text-2);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.625rem;
  line-height: 1.5;
}
.att-note.error {
  color: #ff8a80;
}
.att-note.small {
  font-size: 11px;
  margin-top: 0.5rem;
}
.att-note progress {
  width: 200px;
}
.att-foot {
  border-top: 1px solid var(--ui-border);
  padding-top: 0.875rem;
  display: flex;
  align-items: center;
  gap: 1rem;
  color: var(--ui-text-3);
  font-size: 11px;
  line-height: 1.5;
}
.att-foot p {
  flex: 1;
  margin: 0;
}
</style>
