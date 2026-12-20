// Live Attendance: minimal reader/writer for the Dualpresenter workbook (Names + Flow sheets).
//
// The workbook holds dynamic-array formulas, x14 data validations and conditional formatting that
// spreadsheet libraries drop when they save, so the file is never re-saved through one. Writing
// only swaps the value of one Names!C cell in the sheet XML (and adds "Yes"/"No" to the shared
// strings if missing); every other part of the package is copied through unchanged.
//
// Runs inside the attendance utility process only (see worker.ts).
import fs from 'fs'
import path from 'path'
import { unzipSync, zipSync, strFromU8, strToU8, Zippable } from 'fflate'

// Accent-insensitive sort/search key ("Νικολαΐδη" → "ΝΙΚΟΛΑΙΔΗ")
export const akey = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toUpperCase()

// NFC, trimmed, single spaces
export const norm = (s: string | null | undefined): string =>
  (s || '').normalize('NFC').split(/\s+/).filter(Boolean).join(' ')

const byName = (a: string, b: string): number => {
  const ka = akey(a)
  const kb = akey(b)
  if (ka !== kb) return ka < kb ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

const XML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'"
}
const unescapeXml = (s: string): string =>
  s
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m])
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const colnum = (c: string): number => {
  let n = 0
  for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64
  return n
}

const textOf = (xml: string): string =>
  unescapeXml(Array.from(xml.matchAll(/<t[^>]*>(.*?)<\/t>/gs), (m) => m[1]).join(''))

type Row = Record<string, string | null>

class Workbook {
  files: Record<string, Uint8Array>
  sst: string[]
  namesPath: string
  names: Map<number, Row>
  flow: Map<number, Row>
  flowLast: number

  constructor(file: string) {
    this.files = unzipSync(new Uint8Array(fs.readFileSync(file)))
    const g = (n: string): string => {
      if (!this.files[n]) throw new Error(`Το αρχείο δεν είναι έγκυρο xlsx (λείπει ${n})`)
      return strFromU8(this.files[n])
    }
    const sst = this.files['xl/sharedStrings.xml'] ? g('xl/sharedStrings.xml') : ''
    this.sst = Array.from(sst.matchAll(/<si>.*?<\/si>/gs), (m) => textOf(m[0]))

    const wb = g('xl/workbook.xml')
    const rels = g('xl/_rels/workbook.xml.rels')
    const sheetPath: Record<string, string> = {}
    for (const m of wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
      const rel = rels.match(new RegExp(`<Relationship [^>]*Id="${m[2]}"[^>]*/>`))
      const target = rel?.[0].match(/Target="([^"]+)"/)?.[1]
      if (!target) continue
      sheetPath[unescapeXml(m[1])] = target.startsWith('/xl/') ? target.slice(1) : 'xl/' + target
    }
    if (!sheetPath['Names']) throw new Error('Το Excel δεν έχει φύλλο "Names"')
    if (!sheetPath['Flow']) throw new Error('Το Excel δεν έχει φύλλο "Flow"')
    this.namesPath = sheetPath['Names']
    this.names = this.rows(this.namesPath)
    this.flow = this.rows(sheetPath['Flow'])
    this.flowLast = this.flow.size ? Math.max(...this.flow.keys()) : 1
    // The Flow table's own range, so rows below the table are ignored
    for (const [n, b] of Object.entries(this.files)) {
      if (!n.startsWith('xl/tables/') || !n.endsWith('.xml')) continue
      const x = strFromU8(b)
      if (/displayName="Flow"/.test(x)) {
        const ref = x.match(/ref="A1:[A-Z]+(\d+)"/)
        if (ref) this.flowLast = parseInt(ref[1], 10)
      }
    }
  }

  private rows(p: string): Map<number, Row> {
    const xml = strFromU8(this.files[p])
    const out = new Map<number, Row>()
    for (const [, rnum, body] of xml.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/gs)) {
      const cells: Row = {}
      for (const [, col, attrs, inner] of body.matchAll(
        /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs
      )) {
        if (colnum(col) > 9) continue
        const v = (inner || '').match(/<v>(.*?)<\/v>/s)
        const t = attrs.match(/t="(\w+)"/)?.[1]
        let val: string | null = null
        if (t === 's' && v) val = this.sst[parseInt(v[1], 10)] ?? null
        else if (t === 'inlineStr') val = textOf(inner || '')
        else if (v) val = unescapeXml(v[1])
        cells[col] = val
      }
      out.set(parseInt(rnum, 10), cells)
    }
    return out
  }
}

export interface Kid {
  row: number
  name: string
  group: string
  att: boolean
}

export interface Block {
  n: number
  flowRow: number
  category: string
  presenter: string
  subtitle: string
  group: string
  members: Kid[]
}

export interface Placement {
  first: string | null
  block: number
  blocks: number
  category: string
  presenter: string
  subtitle: string
  group: string
  pos: number
  count: number
  prev: string | null
  next: string | null
}

export class Model {
  file: string
  mtime = 0
  namesPath = ''
  kids: Kid[] = []
  byName = new Map<string, Kid>()
  blocks: Block[] = []
  blockOf = new Map<string, Block>()
  warnings: string[] = []

  constructor(file: string) {
    this.file = file
    this.load()
  }

  load(): void {
    const mtime = fs.statSync(this.file).mtimeMs
    const wb = new Workbook(this.file)
    this.mtime = mtime
    this.namesPath = wb.namesPath

    const kids: Kid[] = []
    for (const r of [...wb.names.keys()].sort((a, b) => a - b)) {
      if (r === 1) continue
      const c = wb.names.get(r)!
      if (!c['A']) continue
      kids.push({ row: r, name: c['A'], group: c['B'] || '', att: (c['C'] || '').trim() === 'Yes' })
    }
    this.kids = kids
    this.byName = new Map(kids.map((k) => [k.name, k]))

    // Dualpresenter reads From/Until over each group's names in alphabetical order
    const groups = new Map<string, Kid[]>()
    for (const k of kids) {
      if (!groups.has(k.group)) groups.set(k.group, [])
      groups.get(k.group)!.push(k)
    }
    for (const g of groups.values()) g.sort((a, b) => byName(a.name, b.name))

    const blocks: Block[] = []
    const warn: string[] = []
    let cat = ''
    let title = ''
    let sub = ''
    for (let r = 2; r <= wb.flowLast; r++) {
      const c = wb.flow.get(r) || {}
      const t = c['B']
      if (t === 'Category') cat = norm(c['C'])
      else if (t === 'Title') {
        title = c['C'] || ''
        sub = c['D'] || ''
      } else if (t === 'Names' && c['E']) {
        const g = groups.get(c['E']) || []
        const nm = g.map((k) => k.name)
        const i = nm.indexOf(c['F'] || '')
        const j = nm.indexOf(c['G'] || '')
        if (i < 0 || j < 0) {
          warn.push(`Flow γραμμή ${r}: το From/Until δεν βρέθηκε στο group`)
          continue
        }
        blocks.push({
          n: blocks.length + 1,
          flowRow: r,
          category: cat,
          presenter: title || '—',
          subtitle: sub,
          group: c['E'],
          members: g.slice(i, j + 1)
        })
      }
    }
    this.blocks = blocks
    this.blockOf = new Map()
    for (const b of blocks)
      for (const k of b.members) if (!this.blockOf.has(k.name)) this.blockOf.set(k.name, b)
    for (const k of kids) {
      if (!this.blockOf.has(k.name) && k.att) {
        warn.push(`Το παιδί ${k.name} είναι Yes αλλά δεν ανήκει σε κανένα μπλοκ`)
      }
    }
    this.warnings = warn
  }

  // Where the award sits on the table if the child is (attending)
  placement(name: string, attending: boolean): Placement | null {
    const b = this.blockOf.get(name)
    if (!b) return null
    const others = b.members.filter((k) => k.att && k.name !== name).map((k) => k.name)
    const ordered = [...others, name].sort(byName)
    const i = ordered.indexOf(name)
    // First award of the group as it sits on the table right now (before this change)
    const before = (attending ? [...others] : [...others, name]).sort(byName)
    return {
      first: before[0] ?? null,
      block: b.n,
      blocks: this.blocks.length,
      category: b.category,
      presenter: b.presenter,
      subtitle: b.subtitle,
      group: b.group,
      pos: i + 1,
      count: ordered.length,
      prev: i > 0 ? ordered[i - 1] : null,
      next: i + 1 < ordered.length ? ordered[i + 1] : null
    }
  }

  // Shape the web page expects (same as the Python tool)
  public(): unknown {
    return {
      file: path.basename(this.file),
      warnings: this.warnings,
      kids: this.kids.map((k) => ({
        name: k.name,
        group: k.group,
        att: k.att,
        row: k.row,
        block: this.blockOf.get(k.name)?.n ?? null
      })),
      blocks: this.blocks.map((b) => ({
        n: b.n,
        category: b.category,
        presenter: b.presenter,
        group: b.group,
        attending: b.members.filter((k) => k.att).map((k) => k.name)
      }))
    }
  }
}

// Excel's lock file ("~$name.xlsx") next to the workbook means it is open in Excel
export function excelLock(file: string): string | null {
  const dir = path.dirname(file)
  const base = path.basename(file)
  try {
    for (const x of fs.readdirSync(dir)) {
      if (x.startsWith('~$') && (base.endsWith(x.slice(2)) || base.includes(x.slice(2)))) return x
    }
  } catch {
    // unreadable folder: treat as not locked, the write will report the real error
  }
  return null
}

// Sets Names!C<row> to value ("Yes"/"No"), touching nothing else in the package
export function writeAttending(file: string, namesPath: string, row: number, value: string): void {
  const files = unzipSync(new Uint8Array(fs.readFileSync(file)))
  const sstName = 'xl/sharedStrings.xml'
  let sst = files[sstName] ? strFromU8(files[sstName]) : null
  if (sst === null) throw new Error('λείπει το sharedStrings.xml')
  const sis = Array.from(sst.matchAll(/<si>.*?<\/si>/gs), (m) => m[0])
  const texts = sis.map(textOf)
  let idx = texts.indexOf(value)
  if (idx < 0) {
    sis.push(`<si><t>${escapeXml(value)}</t></si>`)
    idx = sis.length - 1
    sst = sst.replace(/uniqueCount="\d+"/, `uniqueCount="${sis.length}"`)
    sst = sst.replace(/(<sst[^>]*>).*<\/sst>/s, (_, open) => open + sis.join('') + '</sst>')
    files[sstName] = strToU8(sst)
  }

  let xml = strFromU8(files[namesPath])
  const m = new RegExp(`<c r="C${row}"((?:\\s+[^>]*?)?)(?:/>|>.*?</c>)`, 's').exec(xml)
  if (!m) throw new Error(`δεν βρέθηκε το κελί C${row} στο Names`)
  const attrs = m[1].replace(/\s+t="\w+"/g, '')
  xml =
    xml.slice(0, m.index) +
    `<c r="C${row}"${attrs} t="s"><v>${idx}</v></c>` +
    xml.slice(m.index + m[0].length)
  files[namesPath] = strToU8(xml)

  // Same entry order as the original ([Content_Types].xml first)
  const out: Zippable = {}
  for (const [name, bytes] of Object.entries(files)) out[name] = [bytes, { level: 6 }]
  const tmp = path.join(path.dirname(file), '.tmp_' + path.basename(file))
  fs.writeFileSync(tmp, zipSync(out))
  fs.renameSync(tmp, file)
}
