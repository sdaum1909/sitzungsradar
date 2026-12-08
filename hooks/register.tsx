// Sitzungsradar: jede Sitzung schreibt einen Herzschlag in einen gemeinsamen Ordner,
// das Panel liest den Ordner und zeigt, was gerade über alle Projekte läuft.
import { atom, read, update } from 'claude-code'
import type { FsEntry, Hook, PluginOptions, Register, Timer } from 'claude-code'

import type { Herzschlag, ProjektDef, Radar } from '../types'

type Api = Parameters<Hook<'session.start'>>[0]
type Lage = 'frage' | 'freigabe' | 'arbeitet' | 'hintergrund' | 'wartet' | 'ruhig'

const PANE = 'sitzungsradar'
const TITEL = 'Sitzungsradar'
const TAKT_SCHREIBEN_MS = 20_000
const TAKT_LESEN_MS = 5_000
/** Ohne Herzschlag so lange gilt eine Sitzung als weg. */
const WEG_NACH_MS = 3 * 60_000
/**
 * Ersatz für Sitzungen ohne Freigabe-Signal (vor 0.2.4) und für Werkzeuge, die selbst
 * nachfragen: Läuft das jüngste Werkzeug so lange, wartet es vermutlich auf eine Freigabe.
 */
const FREIGABE_AB_MS = 60_000
/**
 * Ab dann zeigt eine gemeldete Freigabe ◆. Im Auto-Modus entscheidet erst der Klassifikator;
 * die kurze Frist hält das Zeichen still, solange er entscheidet.
 */
export const FREIGABE_SIGNAL_AB_MS = 3_000
const AUFRAEUMEN_NACH_MS = 24 * 60 * 60_000
const AUFRAEUMEN_TAKT_MS = 60_000
/** Ein Herzschlag ist ein paar hundert Bytes; was größer ist, stammt nicht vom Radar. */
const EIGEN_MAX_BYTES = 64 * 1024
const AUFTRAG_LAENGE = 140
/** Werkzeuge, die auf eine Antwort von dir warten. */
const FRAGT_DICH = new Set(['AskUserQuestion', 'ExitPlanMode'])

// Kapitel und Aufgabenliste setzt die Desktop-App über diese Werkzeuge.
const KAPITEL = 'mcp__ccd_session__mark_chapter'
const PLAN = 'mcp__ccd_turn__update_plan'
const ABSCHLUSS = 'mcp__ccd_turn__wrap_up'
const SPUR_WERKZEUGE = new Set([KAPITEL, PLAN, ABSCHLUSS])
/** So sieht die Kennung einer Sitzung in der Desktop-App aus. */
const HOST_ID = /^local_[A-Za-z0-9-]{1,64}$/
const linkVon = (hostId: string) => `claude://code/continue?session=${hostId}`
// Im Protokoll (JSONL) stehen Titel und Werkzeugaufrufe als eigene Datensätze.
const TITEL_MUSTER = /"type":"custom-title","customTitle":"((?:[^"\\]|\\.)*)"/g
const AUFRUF_MUSTER =
  /"type":"tool_use","id":"([^"]+)","name":"(mcp__ccd_session__mark_chapter|mcp__ccd_turn__update_plan|mcp__ccd_turn__wrap_up)","input":/g
/** Höchstens so viel liest ein Aufruf von $.fs.read. */
const BLOCK = 4 * 1024 * 1024
/** Beim ersten Blick höchstens so weit zurück. */
const SUCHE_MAX = 16 * 1024 * 1024
/** So viel liest jeder Blick noch einmal, falls ein Datensatz gerade halb geschrieben war. */
const UEBERLAPPUNG = 64 * 1024
const TEXT_LAENGE = 80
const PLAN_MAX = 30
const GESEHEN_MAX = 2000
/** So weit liest der Start von hinten im Protokoll, um die letzte Antwort zu finden. */
const ANTWORT_SUCHE = 1024 * 1024

// Tag ändern, wenn sich die Felder von Radar ändern: ein älterer Wert wird dann verworfen.
const radar = atom(
  { plugin: 'sitzungsradar', key: 'radar' } as const,
  { liste: [], gelesen: 0 },
  { shape: 'radar-4' },
)

type Einstellungen = {
  zeigeAuftrag: boolean
  ruhigAbMs: number
  beimStartOeffnen: boolean
  ordner: string
}

const einstellungen = (o: PluginOptions): Einstellungen => {
  const min =
    typeof o.ruhig_ab_minuten === 'number' && o.ruhig_ab_minuten > 0
      ? o.ruhig_ab_minuten
      : 15
  return {
    zeigeAuftrag: o.zeige_auftrag !== false,
    ruhigAbMs: min * 60_000,
    beimStartOeffnen: o.beim_start_oeffnen !== false,
    ordner: typeof o.ordner === 'string' ? o.ordner.trim().replace(/\/+$/, '') : '',
  }
}

const name = (pfad: string) => pfad.replace(/\/+$/, '').split('/').pop() || pfad

/** Projekt (Repo) und Worktree aus dem Arbeitsordner. */
export const projektVon = (ordner: string, stamm?: string) => {
  const wt = ordner.match(/^(.*)\/\.claude\/worktrees\/([^/]+)/)
  if (wt) return { projekt: name(wt[1] ?? ordner), zweig: wt[2] }
  if (stamm && stamm !== ordner && !ordner.startsWith(`${stamm}/`))
    return { projekt: name(stamm), zweig: name(ordner) }
  return { projekt: name(stamm ?? ordner) }
}

export const dauer = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  return `${Math.floor(h / 24)} Tagen`
}

const kuerzen = (t: string, n: number) =>
  t.length <= n ? t : n <= 1 ? '…' : `${t.slice(0, n - 1)}…`

const einzeilig = (t: string) => t.replace(/\s+/g, ' ').trim()

const werkzeugName = (t: string) => (t.startsWith('mcp__') ? t.split('__').pop() || t : t)

const modellKurz = (m?: string) => (m ? m.replace(/^claude-/, '').replace(/\[.*\]$/, '') : '')

/** Die gemeldete Freigabe, wenn sie lange genug offen ist, um dich zu brauchen. */
const offeneFreigabe = (h: Herzschlag, jetzt: number) =>
  h.status === 'arbeitet' && h.freigabe && jetzt - h.freigabe.seit >= FREIGABE_SIGNAL_AB_MS ? h.freigabe : undefined

/** Von Hand ruhig gestellte Sitzungen: Kennung → ihr statusSeit beim Klick. */
type Stumm = Readonly<Record<string, number>>

/**
 * Von Hand ruhig gestellt und noch nicht von selbst ruhig: Die Sitzung arbeitet nicht, und ihr
 * Status hat sich seit dem Klick nicht geändert. Der nächste Zug hebt das auf.
 */
export const gestelltVon = (h: Herzschlag, jetzt: number, ruhigAbMs: number, stumm?: Stumm) => {
  const seit = stumm?.[h.id]
  return (
    h.status !== 'arbeitet' &&
    jetzt - h.statusSeit < ruhigAbMs &&
    typeof seit === 'number' &&
    h.statusSeit <= seit
  )
}

export const lageVon = (h: Herzschlag, jetzt: number, ruhigAbMs: number, stumm?: Stumm): Lage => {
  if (h.status === 'arbeitet') {
    if (h.werkzeug && FRAGT_DICH.has(h.werkzeug.name)) return 'frage'
    if (offeneFreigabe(h, jetzt)) return 'freigabe'
    if (h.werkzeug && jetzt - h.werkzeug.seit >= FREIGABE_AB_MS) return 'freigabe'
    return 'arbeitet'
  }
  if (jetzt - h.statusSeit >= ruhigAbMs || gestelltVon(h, jetzt, ruhigAbMs, stumm)) return 'ruhig'
  return h.hintergrund ? 'hintergrund' : 'wartet'
}

const RANG: Record<Lage, number> = { frage: 0, freigabe: 1, wartet: 2, arbeitet: 3, hintergrund: 4, ruhig: 5 }
const ZEICHEN: Record<Lage, string> = {
  frage: '◆',
  freigabe: '◆',
  arbeitet: '●',
  hintergrund: '◐',
  wartet: '○',
  ruhig: '·',
}
const FARBE: Record<Lage, string | undefined> = {
  frage: 'permission',
  freigabe: 'permission',
  arbeitet: 'success',
  hintergrund: 'success',
  wartet: 'warning',
  ruhig: undefined,
}

/** Was das Stop-Signal über laufende Arbeit im Hintergrund meldet (nur die Felder, die das Radar braucht). */
type Aufgabe = { type: string; description: string; name?: string; agent_type?: string }
type Weckruf = { recurring: boolean }

/**
 * Hintergrund aus dem Stop-Signal: die erste Aufgabe mit ihrer Beschreibung, sonst der Weckruf.
 * Befehlszeilen bleiben draußen; sie können Geheimnisse tragen.
 */
export const hintergrundVon = (
  aufgaben: readonly Aufgabe[] = [],
  weckrufe: readonly Weckruf[] = [],
): Herzschlag['hintergrund'] => {
  const anzahl = aufgaben.length + weckrufe.length
  if (anzahl === 0) return undefined
  const erste = aufgaben[0]
  const roh = erste
    ? erste.description || erste.name || erste.agent_type || erste.type
    : weckrufe.some(w => w.recurring)
      ? 'wiederkehrender Weckruf'
      : 'Weckruf geplant'
  const text = einzeilig(roh.replace(/\.\.\. \[\+\d+ chars\]$/, '')) || 'Aufgabe'
  return { text: kuerzen(text, TEXT_LAENGE), anzahl }
}

const hintergrundText = (b: NonNullable<Herzschlag['hintergrund']>) =>
  `${b.text}${b.anzahl > 1 ? ` +${b.anzahl - 1}` : ''}`

export const ordnen = (liste: readonly Herzschlag[], jetzt: number, ruhigAbMs: number, stumm?: Stumm) =>
  liste
    .map(h => ({ h, lage: lageVon(h, jetzt, ruhigAbMs, stumm), gestellt: gestelltVon(h, jetzt, ruhigAbMs, stumm) }))
    .sort(
      (a, b) =>
        RANG[a.lage] - RANG[b.lage] ||
        a.h.projekt.localeCompare(b.h.projekt) ||
        (a.h.zweig ?? '').localeCompare(b.h.zweig ?? '') ||
        a.h.id.localeCompare(b.h.id),
    )

const herkunftVon = (h: Herzschlag) => `${h.projekt}${h.zweig ? ` › ${h.zweig}` : ''}`
/** Der Name, unter dem du die Sitzung kennst: ihr Titel, sonst Projekt und Worktree. */
const anzeigeVon = (h: Herzschlag) => h.titel || herkunftVon(h)
const hatSprung = (h: Herzschlag, eigeneId?: string) =>
  h.id !== eigeneId && !!h.hostId && HOST_ID.test(h.hostId)

/** Kapitel und Schritt, in einer Zeile oder, wenn sie nicht passt, in zweien. */
export const abschnittVon = (h: Herzschlag, breite: number): string[] => {
  const teile: string[] = []
  if (h.abschnitt) teile.push(`Abschnitt: ${h.abschnitt}`)
  const s = h.schritt
  // Läuft kein Schritt, sagt der Statussatz aus der Seitenleiste der App mehr als „Plan erledigt“.
  if (s && !s.fertig) teile.push(`Schritt ${s.nr}/${s.von}: ${s.text}`)
  else if (h.stand) teile.push(`Stand: ${h.stand}`)
  else if (s) teile.push(`Plan erledigt (${s.von}/${s.von})`)
  if (teile.length === 0) return []
  const eine = `  ${teile.join(' · ')}`
  if (eine.length <= breite || teile.length === 1) return [kuerzen(eine, breite)]
  return teile.map(t => kuerzen(`  ${t}`, breite))
}

// ---- Kapitel und Aufgabenliste -------------------------------------------------------

type Punkt = { text: string; status: 'pending' | 'in_progress' | 'completed' }
export type Spur = { abschnitt?: string; plan?: Punkt[]; stand?: string }
type Aufruf = { id: string; tool: string; a: Record<string, unknown> }

const zeile = (v: unknown) => (typeof v === 'string' ? kuerzen(einzeilig(v), TEXT_LAENGE) : '')
/** Der erste Satz: den zeigt die App als Status in ihrer Seitenleiste. */
export const ersterSatz = (v: unknown) =>
  typeof v === 'string' ? zeile(einzeilig(v).split(/(?<=[.!?])\s/)[0]) : ''

/** Wendet einen Aufruf von Kapitel, Aufgabenliste oder Abschluss an, so wie die App ihn liest. */
export function spurWeiter(s: Spur, tool: string, a: Record<string, unknown>): Spur {
  if (tool === KAPITEL) {
    const t = zeile(a.title)
    return t ? { ...s, abschnitt: t } : s
  }
  if (tool === ABSCHLUSS) {
    const stand = ersterSatz(a.recap) || s.stand
    const plan = s.plan?.map(p => ({ ...p, status: 'completed' as const }))
    return { ...s, ...(plan ? { plan } : {}), ...(stand ? { stand } : {}) }
  }
  if (tool !== PLAN) return s
  let plan: Punkt[] = (s.plan ?? []).map(p => ({ ...p }))
  if (Array.isArray(a.items))
    plan = a.items.slice(0, PLAN_MAX).map(p => {
      const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
      const status = o.status === 'in_progress' || o.status === 'completed' ? o.status : 'pending'
      return { text: zeile(o.content), status }
    })
  const stelle = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= plan.length ? v - 1 : -1
  if (Array.isArray(a.done))
    for (const d of a.done) {
      const p = plan[stelle(d)]
      if (p) p.status = 'completed'
    }
  const start = plan[stelle(a.start)]
  if (start) {
    for (const p of plan) if (p.status === 'in_progress') p.status = 'pending'
    start.status = 'in_progress'
  }
  if (a.advance === true) {
    const jetzt = plan.findIndex(p => p.status === 'in_progress')
    const laeuft = plan[jetzt]
    if (laeuft) laeuft.status = 'completed'
    let weiter = plan.findIndex((p, i) => i > jetzt && p.status === 'pending')
    if (weiter < 0) weiter = plan.findIndex(p => p.status === 'pending')
    const naechster = plan[weiter]
    if (naechster) naechster.status = 'in_progress'
  }
  return { ...s, plan }
}

/** Der laufende Schritt; sind alle erledigt, das; sonst der nächste offene. */
export function schrittVon(plan?: readonly Punkt[]): Herzschlag['schritt'] {
  if (!plan || plan.length === 0) return undefined
  const von = plan.length
  let i = plan.findIndex(p => p.status === 'in_progress')
  if (i < 0) {
    if (plan.every(p => p.status === 'completed')) return { text: '', nr: von, von, fertig: true }
    i = plan.findIndex(p => p.status === 'pending')
  }
  const p = plan[i]
  return p ? { text: p.text, nr: i + 1, von } : undefined
}

/** Das JSON-Objekt, das bei `i` beginnt, mit Rücksicht auf Zeichenketten. */
function objektAb(t: string, i: number): string | undefined {
  if (t[i] !== '{') return undefined
  let tiefe = 0
  let inText = false
  for (let j = i; j < t.length; j++) {
    const c = t[j]
    if (inText) {
      if (c === '\\') j++
      else if (c === '"') inText = false
      continue
    }
    if (c === '"') inText = true
    else if (c === '{' || c === '[') tiefe++
    else if ((c === '}' || c === ']') && --tiefe === 0) return t.slice(i, j + 1)
  }
  return undefined
}

/** Titel und Aufrufe in einem Stück Protokoll, in der Reihenfolge, in der sie stehen. */
export function protokollAuswerten(t: string): { titel?: string; aufrufe: Aufruf[] } {
  let titel: string | undefined
  for (const m of t.matchAll(TITEL_MUSTER)) {
    try {
      const v = zeile(JSON.parse(`"${m[1]}"`))
      if (v) titel = v
    } catch {
      // abgeschnitten
    }
  }
  const aufrufe: Aufruf[] = []
  for (const m of t.matchAll(AUFRUF_MUSTER)) {
    const roh = objektAb(t, (m.index ?? 0) + m[0].length)
    if (!roh || !m[1] || !m[2]) continue
    try {
      const a: unknown = JSON.parse(roh)
      if (a && typeof a === 'object' && !Array.isArray(a))
        aufrufe.push({ id: m[1], tool: m[2], a: a as Record<string, unknown> })
    } catch {
      // halb geschrieben: der nächste Blick liest es noch einmal
    }
  }
  return { titel, aufrufe }
}

export const zustandVon = (h: Herzschlag, lage: Lage, jetzt: number, gestellt = false) => {
  const w = h.werkzeug
  if (gestellt)
    return `ruhig gestellt · still seit ${dauer(jetzt - h.statusSeit)}${h.hintergrund ? ` · im Hintergrund: ${hintergrundText(h.hintergrund)}` : ''}`
  switch (lage) {
    case 'frage':
      return `fragt dich (${w?.name})`
    case 'freigabe': {
      const f = offeneFreigabe(h, jetzt)
      return f
        ? `wartet auf deine Freigabe seit ${dauer(jetzt - f.seit)} · ${f.name}`
        : `${w?.name} läuft seit ${dauer(jetzt - (w?.seit ?? jetzt))} · Freigabe?`
    }
    case 'arbeitet':
      return `arbeitet seit ${dauer(jetzt - h.statusSeit)}${w ? ` · ${w.name}${w.anzahl > 1 ? ` +${w.anzahl - 1}` : ''}` : ''}`
    case 'hintergrund':
      return `läuft im Hintergrund seit ${dauer(jetzt - h.statusSeit)}${h.hintergrund ? ` · ${hintergrundText(h.hintergrund)}` : ''}`
    case 'wartet':
      return `wartet auf dich seit ${dauer(jetzt - h.statusSeit)}`
    case 'ruhig':
      return `ruhig seit ${dauer(jetzt - h.statusSeit)}${h.hintergrund ? ` · im Hintergrund: ${hintergrundText(h.hintergrund)}` : ''}`
  }
}

export const kopfVon = (zeilen: readonly { lage: Lage }[]) => {
  const zahl = (l: Lage[]) => zeilen.filter(z => l.includes(z.lage)).length
  const teile = [`${zeilen.length} ${zeilen.length === 1 ? 'Sitzung' : 'Sitzungen'}`]
  const dran = zahl(['frage', 'freigabe'])
  const wartet = zahl(['wartet'])
  const arbeitet = zahl(['arbeitet'])
  const hinten = zahl(['hintergrund'])
  if (dran) teile.push(`${dran} ${dran === 1 ? 'braucht' : 'brauchen'} dich`)
  if (wartet) teile.push(`${wartet} ${wartet === 1 ? 'wartet' : 'warten'}`)
  if (arbeitet) teile.push(`${arbeitet} ${arbeitet === 1 ? 'arbeitet' : 'arbeiten'}`)
  if (hinten) teile.push(`${hinten} im Hintergrund`)
  return teile.join(' · ')
}

// ---- Projekte ------------------------------------------------------------------------

/** Projekte mit Status, Frist und Stand: eine Datei im Radar-Ordner, von Hand oder von einer Sitzung gepflegt. */
export const PROJEKTE_DATEI = 'projekte.json'
const PROJEKTE_MAX = 50
const MERKMALE_MAX = 30
const PROJEKTE_MAX_BYTES = 256 * 1024
const NAME_LAENGE = 60
const STAND_LAENGE = 300
/** So nennt der Systemprompt das Claude-Projekt, an dem eine Sitzung hängt. */
const PROJEKT_MUSTER = /This session is attached to the Project \*\*"([^"\n]{1,120})"\*\*/
const PROJEKT_ID = /^[0-9a-f][0-9a-f-]{7,63}$/i
/** Zuordnung „keinem Projekt“: dann greifen auch die Merkmale nicht. */
export const KEIN_PROJEKT = '-'

/** Zum Vergleichen: klein, ohne Akzente, nur Buchstaben und Ziffern. */
export const norm = (t: string) =>
  t
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

const kurzText = (v: unknown, n: number) => (typeof v === 'string' ? kuerzen(einzeilig(v), n) : '')

const datumVon = (t: string) => {
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return undefined
  const j = Number(m[1])
  const mo = Number(m[2])
  const ta = Number(m[3])
  const d = new Date(Date.UTC(j, mo - 1, ta))
  return d.getUTCFullYear() === j && d.getUTCMonth() === mo - 1 && d.getUTCDate() === ta ? { j, mo, ta } : undefined
}

/** Liest projekte.json: `{ "projekte": [...] }` oder gleich die Liste. Was nicht passt, steht in `fehler`. */
export function projekteAus(roh: string): { projekte: ProjektDef[]; fehler?: string } {
  let daten: unknown
  try {
    daten = JSON.parse(roh)
  } catch {
    return { projekte: [], fehler: `${PROJEKTE_DATEI} ist kein gültiges JSON.` }
  }
  const liste = Array.isArray(daten)
    ? daten
    : daten && typeof daten === 'object'
      ? (daten as { projekte?: unknown }).projekte
      : undefined
  if (!Array.isArray(liste))
    return { projekte: [], fehler: `${PROJEKTE_DATEI}: erwartet {"projekte": [{"name": "…"}]}.` }
  const projekte: ProjektDef[] = []
  const namen = new Set<string>()
  const hinweise: string[] = []
  let uebergangen = 0
  for (const e of liste) {
    if (projekte.length >= PROJEKTE_MAX) break
    const o = (e && typeof e === 'object' && !Array.isArray(e) ? e : {}) as Record<string, unknown>
    const name = kurzText(o.name, NAME_LAENGE)
    if (!norm(name) || namen.has(norm(name))) {
      uebergangen++
      continue
    }
    namen.add(norm(name))
    const p: ProjektDef = { name }
    const status = kurzText(o.status, 40)
    if (status) p.status = status
    const stand = kurzText(o.stand, STAND_LAENGE)
    if (stand) p.stand = stand
    if (typeof o.bis === 'string' && o.bis) {
      if (datumVon(o.bis)) p.bis = o.bis
      else hinweise.push(`„${name}“: Frist „${kuerzen(o.bis, 20)}“ ist kein Datum (JJJJ-MM-TT)`)
    }
    if (Array.isArray(o.merkmale)) {
      const m = o.merkmale
        .map(x => kurzText(x, NAME_LAENGE))
        .filter(x => norm(x).length >= 3)
        .slice(0, MERKMALE_MAX)
      if (m.length) p.merkmale = m
    }
    if (typeof o.id === 'string' && PROJEKT_ID.test(o.id)) p.id = o.id.toLowerCase()
    projekte.push(p)
  }
  if (uebergangen) hinweise.push(`${uebergangen} ${uebergangen === 1 ? 'Eintrag' : 'Einträge'} ohne Namen oder doppelt`)
  return hinweise.length ? { projekte, fehler: `${PROJEKTE_DATEI}: ${hinweise.join('; ')}.` } : { projekte }
}

/** Die Frist in Worten, nach Kalendertagen; `farbe`, wenn sie knapp oder vorbei ist. */
export function fristVon(bis: string | undefined, jetzt: number): { text: string; farbe?: string } | undefined {
  const d = bis ? datumVon(bis) : undefined
  if (!d) return undefined
  const heute = new Date(jetzt)
  const tage = Math.round(
    (Date.UTC(d.j, d.mo - 1, d.ta) - Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate())) / 86_400_000,
  )
  const zwei = (n: number) => String(n).padStart(2, '0')
  const datum = `${zwei(d.ta)}.${zwei(d.mo)}.${d.j === heute.getFullYear() ? '' : d.j}`
  if (tage < 0) return { text: `Frist seit ${-tage} ${tage === -1 ? 'Tag' : 'Tagen'} vorbei (${datum})`, farbe: 'error' }
  if (tage === 0) return { text: `Frist heute (${datum})`, farbe: 'warning' }
  if (tage === 1) return { text: `Frist morgen (${datum})`, farbe: 'warning' }
  return { text: `noch ${tage} Tage (bis ${datum})`, ...(tage <= 3 ? { farbe: 'warning' } : {}) }
}

/** Der Projektname aus dem Systemprompt, wenn die Sitzung an einem Claude-Projekt hängt. */
export function projektAusPrompt(abschnitte: readonly { text?: unknown }[] | undefined) {
  for (const s of abschnitte ?? []) {
    if (typeof s?.text !== 'string') continue
    const n = kurzText(s.text.match(PROJEKT_MUSTER)?.[1], NAME_LAENGE)
    if (norm(n)) return n
  }
  return undefined
}

const claudeProjektVon = (v: unknown): Herzschlag['claudeProjekt'] => {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const id = typeof o.id === 'string' && PROJEKT_ID.test(o.id) ? o.id.toLowerCase() : undefined
  const name = kurzText(o.name, NAME_LAENGE)
  if (!id && !norm(name)) return undefined
  return { ...(id ? { id } : {}), ...(norm(name) ? { name } : {}) }
}

export type Zuordnung = { name: string; def?: ProjektDef; wie: 'hand' | 'claude' | 'merkmal' }

const nachName = (defs: readonly ProjektDef[], name: string) => defs.find(p => norm(p.name) === norm(name))

/**
 * Zu welchem Projekt eine Sitzung zählt: zuerst die Zuordnung von Hand, dann das Claude-Projekt,
 * an dem sie hängt, zuletzt die Merkmale aus projekte.json in Titel, Repo und Worktree.
 */
export function projektVonSitzung(h: Herzschlag, defs: readonly ProjektDef[] = []): Zuordnung | undefined {
  const hand = kurzText(h.zuordnung, NAME_LAENGE)
  if (hand === KEIN_PROJEKT) return undefined
  if (norm(hand)) {
    const def = nachName(defs, hand)
    return { name: def?.name ?? hand, def, wie: 'hand' }
  }
  const c = claudeProjektVon(h.claudeProjekt)
  if (c) {
    const def = (c.id ? defs.find(p => p.id === c.id) : undefined) ?? (c.name ? nachName(defs, c.name) : undefined)
    return { name: def?.name ?? c.name ?? `Claude-Projekt ${c.id?.slice(0, 8)}`, def, wie: 'claude' }
  }
  const spuren = [h.titel, h.projekt, h.zweig].filter((x): x is string => typeof x === 'string').map(norm)
  for (const def of defs)
    for (const m of [def.name, ...(def.merkmale ?? [])]) {
      const n = norm(m)
      if (n.length >= 3 && spuren.some(s => s.includes(n))) return { name: def.name, def, wie: 'merkmal' }
    }
  return undefined
}

type Zeile = ReturnType<typeof ordnen>[number]
export type ProjektZeile = { name: string; def?: ProjektDef; zeilen: Zeile[]; lage?: Lage }

/**
 * Projekte in der Reihenfolge der Datei, danach die, die nur eine Sitzung kennt; jedes mit seinen
 * Sitzungen (schon geordnet) und der dringendsten Lage. `vonSitzung`: Kennung → Projektname.
 */
export function projekteOrdnen(defs: readonly ProjektDef[], zeilen: readonly Zeile[]) {
  const nach = new Map<string, ProjektZeile>()
  for (const def of defs) nach.set(norm(def.name), { name: def.name, def, zeilen: [] })
  const vonSitzung = new Map<string, string>()
  for (const z of zeilen) {
    const p = projektVonSitzung(z.h, defs)
    if (!p) continue
    let e = nach.get(norm(p.name))
    if (!e) {
      e = { name: p.name, zeilen: [] }
      nach.set(norm(p.name), e)
    }
    e.zeilen.push(z)
    vonSitzung.set(z.h.id, e.name)
  }
  const projekte = [...nach.values()].map(p => ({ ...p, lage: p.zeilen[0]?.lage }))
  return { projekte, vonSitzung }
}

export const projektKopfVon = (p: ProjektZeile) => `▸ ${p.name}${p.def?.status ? ` · ${p.def.status}` : ''}`

/** Frist und Sitzungen in einer Zeile; die Farbe kommt von der Frist. */
export const projektLageVon = (p: ProjektZeile, jetzt: number) => {
  const frist = fristVon(p.def?.bis, jetzt)
  const sitzungen = p.zeilen.length ? kopfVon(p.zeilen) : 'keine Sitzung auf diesem Mac'
  return { text: frist ? `${frist.text} · ${sitzungen}` : sitzungen, farbe: frist?.farbe }
}

/** Bricht nach Wörtern um, höchstens `n` Zeilen, jede zwei Zeichen eingerückt; der Rest endet mit „…“. */
export function umbrechen(t: string, breite: number, n: number): string[] {
  const zeilen: string[] = []
  let z = ''
  for (const w of einzeilig(t).split(' ')) {
    if (z && z.length + 1 + w.length > breite - 2) {
      zeilen.push(z)
      z = w
    } else z = z ? `${z} ${w}` : w
  }
  if (z) zeilen.push(z)
  if (zeilen.length > n) zeilen.splice(n - 1, zeilen.length, zeilen.slice(n - 1).join(' '))
  return zeilen.map(x => kuerzen(`  ${x}`, breite))
}

// Zustand dieser Sitzung. Ein Neuladen des Mods setzt ihn zurück; register() setzt ihn ebenfalls.
let cfg: Einstellungen = { zeigeAuftrag: true, ruhigAbMs: 15 * 60_000, beimStartOeffnen: true, ordner: '' }
/** Laufende Werkzeuge; `freigabeSeit`, solange eines auf eine Freigabe wartet. */
const laufend = new Map<string, { name: string; seit: number; freigabeSeit?: number }>()
let ordnerPfad: string | undefined
let eigene: Herzschlag | undefined
let schreibTakt: Timer | undefined
let leseTakt: Timer | undefined
let kette: Promise<void> = Promise.resolve()
let zuletztAufgeraeumt = 0
let statuszeile: string | undefined
let stand: Radar = { liste: [], gelesen: 0 }
let zaehler = 0
// Titel und Abschnitt dieser Sitzung, aus ihrem eigenen Protokoll und den Werkzeugaufrufen.
let titel: string | undefined
let spur: Spur = {}
let protokoll: { pfad: string; bis: number } | undefined
let protokollLaeuft: Promise<void> | undefined
const gesehen = new Set<string>()
/** Was nach dem letzten Zug im Hintergrund weiterläuft (aus dem Stop-Signal). */
let hintergrund: Herzschlag['hintergrund']
/** Der laufende Zug hat mit einem Abschluss geendet: dann ist nichts mehr offen, worauf er wartet. */
let abschlussImZug = false
/** Name des Claude-Projekts dieser Sitzung, aus dem Systemprompt. */
let projektName: string | undefined
/** projekte.json, zuletzt gelesen: der Text und was daraus wurde. */
let projekteRoh: string | undefined
let projekteGelesen: ReturnType<typeof projekteAus> = { projekte: [] }

function spurZuruecksetzen() {
  titel = undefined
  spur = {}
  protokoll = undefined
  protokollLaeuft = undefined
  gesehen.clear()
}

/** true, wenn die Aufruf-Id neu ist; merkt sie sich (begrenzt). */
function merken(id: string) {
  if (gesehen.has(id)) return false
  gesehen.add(id)
  if (gesehen.size > GESEHEN_MAX) {
    const alt = gesehen.values().next().value
    if (alt !== undefined) gesehen.delete(alt)
  }
  return true
}

function anwenden(fund: ReturnType<typeof protokollAuswerten>) {
  if (fund.titel) titel = fund.titel
  for (const a of fund.aufrufe) if (merken(a.id)) spur = spurWeiter(spur, a.tool, a.a)
}

/**
 * Liest das eigene Protokoll nur dort, wo es gewachsen ist. Beim ersten Blick von hinten
 * in Blöcken, bis Titel, Kapitel und Aufgabenliste gefunden sind (höchstens SUCHE_MAX).
 */
async function protokollLesenJetzt($: Api) {
  const info = await $.session.info()
  const pfad = info.transcriptPath
  if (!pfad) return
  const st = await $.fs.stat(pfad)
  if (st.kind !== 'file') return
  const groesse = st.size
  if (protokoll && protokoll.pfad === pfad && protokoll.bis === groesse) return

  if (!protokoll || protokoll.pfad !== pfad || groesse < protokoll.bis) {
    const funde: ReturnType<typeof protokollAuswerten>[] = []
    let ende = groesse
    let gelesen = 0
    let hatTitel = false
    let hatKapitel = false
    let hatPlan = false
    while (ende > 0 && gelesen < SUCHE_MAX) {
      const start = Math.max(0, ende - BLOCK)
      const fund = protokollAuswerten(await $.fs.read(pfad, { offset: start, length: ende - start }))
      funde.unshift(fund)
      gelesen += ende - start
      hatTitel ||= !!fund.titel
      for (const a of fund.aufrufe) {
        if (a.tool === KAPITEL) hatKapitel = true
        if (a.tool === PLAN && Array.isArray(a.a.items)) hatPlan = true
      }
      if (start === 0 || (hatTitel && hatKapitel && hatPlan)) break
      ende = start + UEBERLAPPUNG
    }
    gesehen.clear()
    spur = {}
    titel = undefined
    for (const f of funde) anwenden(f)
  } else {
    let pos = Math.max(0, protokoll.bis - UEBERLAPPUNG, groesse - SUCHE_MAX)
    while (pos < groesse) {
      const laenge = Math.min(BLOCK, groesse - pos)
      anwenden(protokollAuswerten(await $.fs.read(pfad, { offset: pos, length: laenge })))
      if (pos + laenge >= groesse) break
      pos += laenge - UEBERLAPPUNG
    }
  }
  protokoll = { pfad, bis: groesse }
}

/** Nie zwei Blicke gleichzeitig; danach den Herzschlag schreiben, wenn sich etwas geändert hat. */
function protokollLesen($: Api) {
  if (protokollLaeuft) return protokollLaeuft
  const vorher = JSON.stringify([titel, spur.abschnitt, spur.stand, schrittVon(spur.plan)])
  protokollLaeuft = protokollLesenJetzt($)
    .catch(() => {})
    .then(async () => {
      if (JSON.stringify([titel, spur.abschnitt, spur.stand, schrittVon(spur.plan)]) !== vorher) await schreiben($)
    })
    .finally(() => {
      protokollLaeuft = undefined
    })
  return protokollLaeuft
}

/** Öffnet die Sitzung in der Desktop-App; klappt das nicht, steht der Link im Hinweis. */
async function springen($: Api, hostId?: string) {
  if (!hostId || !HOST_ID.test(hostId)) return
  const url = linkVon(hostId)
  try {
    const windows = (await $.session.info().catch(() => undefined))?.platform === 'windows'
    const befehl = windows ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['open', url]
    const r = await $.process.run(befehl, { timeoutMs: 5_000 })
    if (r.exitCode === 0) return
  } catch {
    // weiter zum Hinweis
  }
  try {
    $.ui.toast(`Sitzung lässt sich nicht öffnen. Link: ${url}`)
  } catch {
    // kein Hinweis möglich
  }
}

async function ordnerHolen($: Api) {
  if (ordnerPfad) return ordnerPfad
  const home = await $.env.get('HOME')
  if (cfg.ordner) ordnerPfad = home ? cfg.ordner.replace(/^~(?=\/|$)/, home) : cfg.ordner
  else if (home) ordnerPfad = `${home}/.claude/sitzungsradar`
  return ordnerPfad
}

const dateiVon = (ordner: string, id: string) =>
  `${ordner}/${id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`

/** Marke „ruhig gestellt“ neben dem Herzschlag; ältere Fassungen lesen nur `.json` und übergehen sie. */
const RUHIG_ENDUNG = '.ruhig'
const stummVon = (ordner: string, id: string) =>
  `${ordner}/${id.replace(/[^A-Za-z0-9._-]/g, '_')}${RUHIG_ENDUNG}`

/**
 * Stellt eine Sitzung ruhig, bis sich ihr Status ändert (`seit` = ihr statusSeit beim Klick).
 * `seit` 0 hebt das auf. Danach gleich neu lesen, damit das Panel den Klick zeigt.
 */
async function stellen($: Api, id: string, seit: number) {
  const ordner = await ordnerHolen($)
  if (!ordner) return
  await $.fs.write(stummVon(ordner, id), JSON.stringify({ v: 1, id, statusSeit: seit }))
  await lesen($)
}

/** Das jüngste laufende Werkzeug und wie viele gerade laufen. */
const werkzeugJetzt = () => {
  let neu: { name: string; seit: number } | undefined
  for (const w of laufend.values()) if (!neu || w.seit >= neu.seit) neu = w
  return neu && { name: neu.name, seit: neu.seit, anzahl: laufend.size }
}

/** Das Werkzeug, das am längsten auf eine Freigabe wartet. */
const freigabeJetzt = () => {
  let alt: { name: string; seit: number } | undefined
  for (const w of laufend.values())
    if (w.freigabeSeit !== undefined && (!alt || w.freigabeSeit < alt.seit)) alt = { name: w.name, seit: w.freigabeSeit }
  return alt
}

/** Merkt, ob ein laufendes Werkzeug auf eine Freigabe wartet, und schreibt nur bei einem Wechsel. */
async function freigabeMerken($: Api, id: string | undefined, wartet: boolean) {
  const w = id === undefined ? undefined : laufend.get(id)
  if (!w || (w.freigabeSeit !== undefined) === wartet) return
  w.freigabeSeit = wartet ? await $.clock.now() : undefined
  void schreiben($)
}

/**
 * Zeit der letzten Antwort in einem Stück Protokoll: die jüngste Antwortzeile des Hauptgesprächs
 * (keine Subagenten) mit Zeitstempel. Eine abgeschnittene erste Zeile wird übergangen.
 */
export const letzteAntwortAus = (text: string): number | undefined => {
  const zeilen = text.split('\n')
  for (let i = zeilen.length - 1; i >= 0; i--) {
    const z = zeilen[i] ?? ''
    if (!z.includes('"type":"assistant"')) continue
    try {
      const o = JSON.parse(z) as { type?: unknown; isSidechain?: unknown; timestamp?: unknown }
      if (o.type !== 'assistant' || o.isSidechain === true || typeof o.timestamp !== 'string') continue
      const t = Date.parse(o.timestamp)
      if (Number.isFinite(t)) return t
    } catch {
      // abgeschnitten oder keine Protokollzeile
    }
  }
  return undefined
}

/** Die letzte Antwort im eigenen Protokoll, nur wenn das Protokoll zu dieser Kennung gehört. */
async function letzteAntwort($: Api, id: string) {
  const pfad = (await $.session.info()).transcriptPath
  if (!pfad || !pfad.endsWith(`/${id}.jsonl`)) return undefined
  const st = await $.fs.stat(pfad)
  if (st.kind !== 'file') return undefined
  const start = Math.max(0, st.size - ANTWORT_SUCHE)
  return letzteAntwortAus(await $.fs.read(pfad, { offset: start, length: st.size - start }))
}

const zeitpunkt = (t: unknown): t is number => typeof t === 'number' && Number.isFinite(t)

/**
 * Seit wann eine Sitzung beim Start ruht. Ein bloßes Öffnen ist kein Zug: Die alte Herzschlag-Datei
 * oder die letzte Antwort im Protokoll gibt die Zeit vor. Nur eine neue Sitzung beginnt jetzt.
 */
type Ruht = Pick<Herzschlag, 'auftrag' | 'zuordnung' | 'claudeProjekt'> & { seit: number }

async function ruhtSeit($: Api, id: string, jetzt: number): Promise<Ruht> {
  let alt: Herzschlag | undefined
  try {
    const ordner = await ordnerHolen($)
    if (ordner) {
      const pfad = dateiVon(ordner, id)
      const s = JSON.parse(await $.fs.read(pfad)) as Herzschlag
      if (eigenerHerzschlag(ordner, pfad, s) && s.id === id) alt = s
    }
  } catch {
    // keine alte Datei
  }
  const auftrag = cfg.zeigeAuftrag && typeof alt?.auftrag === 'string' ? alt.auftrag : undefined
  // Projekt-Zuordnung und Claude-Projekt überstehen ein Neuladen und das Wiederöffnen.
  const zuordnung = kurzText(alt?.zuordnung, NAME_LAENGE) || undefined
  const claudeProjekt = claudeProjektVon(alt?.claudeProjekt)
  const fertig = (t: number): Ruht => ({ seit: Math.min(t, jetzt), auftrag, zuordnung, claudeProjekt })
  if (alt?.status === 'wartet' && zeitpunkt(alt.statusSeit)) return fertig(alt.statusSeit)
  if (alt?.status === 'arbeitet' && zeitpunkt(alt.zuletzt)) return fertig(alt.zuletzt)
  const antwort = await letzteAntwort($, id).catch(() => undefined)
  if (zeitpunkt(antwort)) return fertig(antwort)
  if (alt?.status === 'beendet' && zeitpunkt(alt.statusSeit)) return fertig(alt.statusSeit)
  return fertig(jetzt)
}

async function anfangen($: Api, id: string, jetzt: number): Promise<Herzschlag> {
  const [ordner, repo, modell, oberflaeche, host, projektId, ruht] = await Promise.all([
    $.session.cwd(),
    $.session.repo().catch(() => null),
    $.session.model().catch(() => undefined),
    $.session.surface().catch(() => null),
    $.env.get('CLAUDE_CODE_HOST_SESSION_ID').catch(() => undefined),
    $.env.get('CLAUDE_PROJECT_UUID').catch(() => undefined),
    ruhtSeit($, id, jetzt).catch((): Ruht => ({ seit: jetzt })),
  ])
  // Die Kennung kommt aus der Umgebung, der Name aus dem Systemprompt (auch aus der alten Datei).
  const pid = projektId && PROJEKT_ID.test(projektId) ? projektId.toLowerCase() : undefined
  const alt = ruht.claudeProjekt
  const claudeProjekt = pid
    ? { id: pid, ...(alt?.name && (!alt.id || alt.id === pid) ? { name: alt.name } : {}) }
    : alt
  return {
    v: 1,
    id,
    ...projektVon(ordner, repo?.root),
    ordner,
    modell,
    status: 'wartet',
    statusSeit: ruht.seit,
    zuletzt: jetzt,
    auftrag: ruht.auftrag,
    oberflaeche: oberflaeche ?? undefined,
    hostId: host && HOST_ID.test(host) ? host : undefined,
    zuordnung: ruht.zuordnung,
    claudeProjekt,
  }
}

async function schreibenJetzt($: Api, aenderung: Partial<Herzschlag>) {
  const ordner = await ordnerHolen($)
  if (!ordner) return
  const jetzt = await $.clock.now()
  const id = await $.session.id()
  if (!eigene || eigene.id !== id) {
    // Neue Sitzungs-Id (etwa nach /clear): die alte Datei abschließen.
    if (eigene && eigene.status !== 'beendet')
      await $.fs.write(
        dateiVon(ordner, eigene.id),
        JSON.stringify({ ...eigene, status: 'beendet', zuletzt: jetzt }),
      )
    eigene = await anfangen($, id, jetzt)
  }
  const vorher = eigene.status
  eigene = {
    ...eigene,
    ...aenderung,
    titel,
    abschnitt: spur.abschnitt,
    schritt: schrittVon(spur.plan),
    stand: spur.stand,
    werkzeug: werkzeugJetzt(),
    freigabe: freigabeJetzt(),
    hintergrund,
    zuletzt: jetzt,
  }
  if (aenderung.status && aenderung.status !== vorher) eigene.statusSeit = jetzt
  if (projektName && eigene.claudeProjekt?.name !== projektName)
    eigene.claudeProjekt = { ...eigene.claudeProjekt, name: projektName }
  await $.fs.write(dateiVon(ordner, id), JSON.stringify(eigene))
}

/** Schreibt der Reihe nach, damit sich zwei Ereignisse nicht überholen. */
function schreiben($: Api, aenderung: Partial<Herzschlag> = {}) {
  kette = kette.then(() => schreibenJetzt($, aenderung)).catch(() => {})
  return kette
}

async function abschliessen($: Api) {
  const ordner = await ordnerHolen($)
  if (!ordner || !eigene) return
  const jetzt = await $.clock.now()
  eigene = { ...eigene, status: 'beendet', werkzeug: undefined, hintergrund: undefined, zuletzt: jetzt }
  await $.fs.write(dateiVon(ordner, eigene.id), JSON.stringify(eigene))
}

/**
 * Nur eigene Herzschläge: Fassung 1, Kennung und Projekt als Text, und der
 * Dateiname ist genau der, den das Radar für diese Kennung schreibt. Alles
 * andere im Ordner gehört jemand anderem und wird nie gelöscht.
 */
function eigenerHerzschlag(ordner: string, pfad: string, s: Herzschlag | undefined): s is Herzschlag {
  return (
    s?.v === 1 &&
    typeof s.id === 'string' &&
    typeof s.projekt === 'string' &&
    dateiVon(ordner, s.id) === pfad
  )
}

/** Löscht eigene Herzschläge beendeter und lange stiller Sitzungen; läuft höchstens einmal je Minute. */
async function aufraeumen($: Api, pfade: string[], jetzt: number) {
  zuletztAufgeraeumt = jetzt
  if (pfade.length === 0) return
  await $.process.run(['rm', '--', ...pfade]).catch(() => undefined)
}

function statuszeileSetzen($: Api, zeilen: readonly { lage: Lage }[]) {
  const dran = zeilen.filter(z => z.lage === 'frage' || z.lage === 'freigabe').length
  const wartet = zeilen.filter(z => z.lage === 'wartet').length
  const text =
    zeilen.length === 0
      ? undefined
      : `Radar ${zeilen.length}${dran ? ` · ${dran} braucht dich` : ''}${wartet ? ` · ${wartet} wartet` : ''}`
  if (text === statuszeile) return
  statuszeile = text
  void Promise.resolve($.ui.status(text)).catch(() => {})
}

/** Liest projekte.json; ist der Text gleich geblieben, gilt das letzte Ergebnis. */
async function projekteLesen($: Api, pfad: string, d: FsEntry): Promise<ReturnType<typeof projekteAus>> {
  const zuGross = { projekte: [], fehler: `${PROJEKTE_DATEI} ist größer als ${PROJEKTE_MAX_BYTES / 1024} KB.` }
  if (!d.isLink && d.size > PROJEKTE_MAX_BYTES) return zuGross
  let roh: string
  try {
    roh = await $.fs.read(pfad)
  } catch {
    return { projekte: [] } // gerade weg oder nicht lesbar: beim nächsten Takt
  }
  if (roh.length > PROJEKTE_MAX_BYTES) return zuGross
  if (roh !== projekteRoh) {
    projekteRoh = roh
    projekteGelesen = projekteAus(roh)
  }
  return projekteGelesen
}

async function lesen($: Api) {
  const ordner = await ordnerHolen($)
  const jetzt = await $.clock.now()
  const eigeneId = await $.session.id().catch(() => undefined)
  const basis = { gelesen: jetzt, eigeneId, ruhigAbMs: cfg.ruhigAbMs, zeigeAuftrag: cfg.zeigeAuftrag }
  if (!ordner) {
    stand = { liste: [], ...basis, fehler: 'HOME ist nicht gesetzt, kein Ordner für die Herzschläge.' }
    await update($, radar, () => stand)
    return
  }
  let eintraege: readonly FsEntry[] = []
  try {
    eintraege = await $.fs.list(ordner)
  } catch {
    eintraege = [] // Ordner gibt es noch nicht
  }
  const raeumen = jetzt - zuletztAufgeraeumt >= AUFRAEUMEN_TAKT_MS
  const liste: Herzschlag[] = []
  const weg: string[] = []
  const marken: { pfad: string; id: string; seit: number; alt: boolean }[] = []
  let projekteDatei: FsEntry | undefined
  for (const d of eintraege) {
    // Die Projektdatei darf ein Verweis sein (etwa auf eine Datei, die eine andere Sitzung pflegt).
    if (d.name === PROJEKTE_DATEI) {
      if (d.kind === 'file' || d.isLink) projekteDatei = d
      continue
    }
    if (d.kind !== 'file' || d.isLink || d.size > EIGEN_MAX_BYTES) continue
    const pfad = `${ordner}/${d.name}`
    const alt = jetzt - d.mtimeMs > AUFRAEUMEN_NACH_MS
    if (d.name.endsWith(RUHIG_ENDUNG)) {
      if (alt && !raeumen) continue
      try {
        const m = JSON.parse(await $.fs.read(pfad)) as { v?: unknown; id?: unknown; statusSeit?: unknown }
        if (m?.v === 1 && typeof m.id === 'string' && zeitpunkt(m.statusSeit) && stummVon(ordner, m.id) === pfad)
          marken.push({ pfad, id: m.id, seit: m.statusSeit, alt })
      } catch {
        // halb geschrieben oder fremd
      }
      continue
    }
    if (!d.name.endsWith('.json')) continue
    // Seit 3 min still: zeigt nichts. Älter als 24 h: nur lesen, wenn aufgeräumt wird.
    if (alt ? !raeumen : jetzt - d.mtimeMs > WEG_NACH_MS) continue
    let schlag: Herzschlag | undefined
    try {
      schlag = JSON.parse(await $.fs.read(pfad)) as Herzschlag
    } catch {
      continue // halb geschrieben oder fremd: beim nächsten Takt
    }
    if (!eigenerHerzschlag(ordner, pfad, schlag)) continue
    if (alt || schlag.status === 'beendet') {
      weg.push(pfad)
      continue
    }
    if (jetzt - schlag.zuletzt > WEG_NACH_MS) continue
    liste.push(schlag)
  }
  // Eine Marke gilt, bis sich der Status ihrer Sitzung ändert; danach und nach 24 h ohne Sitzung räumt sie weg.
  const stumm: Record<string, number> = {}
  for (const m of marken) {
    const s = liste.find(h => h.id === m.id)
    if (s && s.statusSeit > m.seit) weg.push(m.pfad)
    else if (m.alt && !s) weg.push(m.pfad)
    else if (m.seit > 0) stumm[m.id] = m.seit
  }
  const projekte = projekteDatei ? await projekteLesen($, `${ordner}/${PROJEKTE_DATEI}`, projekteDatei) : { projekte: [] }
  stand = {
    liste,
    ...basis,
    ...(Object.keys(stumm).length ? { stumm } : {}),
    ...(projekte.projekte.length ? { projekte: projekte.projekte } : {}),
    ...(projekte.fehler ? { projekteFehler: projekte.fehler } : {}),
  }
  await update($, radar, () => stand)
  statuszeileSetzen($, ordnen(liste, jetzt, cfg.ruhigAbMs, stumm))
  if (raeumen) await aufraeumen($, weg, jetzt)
}

/**
 * `/sitzungsradar projekt NAME` ordnet diese Sitzung von Hand einem Projekt zu, `projekt -` keinem;
 * `projekt` ohne Namen hebt das auf, dann gelten wieder Claude-Projekt und Merkmale.
 */
async function zuordnen($: Api, eingabe: string): Promise<string> {
  await lesen($).catch(() => {})
  const defs = stand.projekte ?? []
  const wunsch = kurzText(eingabe, NAME_LAENGE)
  const bekannt = defs.length
    ? `Bekannt: ${defs.map(p => p.name).join(', ')}.`
    : `${PROJEKTE_DATEI} kennt noch kein Projekt.`
  if (wunsch && wunsch !== KEIN_PROJEKT && !norm(wunsch)) return `„${wunsch}“ ist kein Projektname. ${bekannt}`
  const zuordnung = !wunsch ? undefined : wunsch === KEIN_PROJEKT ? KEIN_PROJEKT : (nachName(defs, wunsch)?.name ?? wunsch)
  await schreiben($, { zuordnung })
  await lesen($).catch(() => {})
  if (zuordnung === KEIN_PROJEKT)
    return 'Diese Sitzung zählt jetzt zu keinem Projekt. „/sitzungsradar projekt“ ohne Namen hebt das auf.'
  if (!zuordnung) {
    const p = eigene ? projektVonSitzung(eigene, defs) : undefined
    return p
      ? `Diese Sitzung zählt wieder automatisch, gerade zu ▸ ${p.name}.`
      : `Diese Sitzung zählt wieder automatisch, gerade zu keinem Projekt. ${bekannt}`
  }
  if (nachName(defs, zuordnung)) return `Diese Sitzung zählt jetzt zu ▸ ${zuordnung}.`
  const ordner = await ordnerHolen($)
  return `Diese Sitzung zählt jetzt zu ▸ ${zuordnung}. ${PROJEKTE_DATEI} kennt das Projekt noch nicht; Status, Frist und Stand trägst du dort ein${ordner ? ` (${ordner}/${PROJEKTE_DATEI})` : ''}. ${bekannt}`
}

function oeffnen($: Api) {
  return $.ui
    .open({ id: PANE, title: TITEL })
    .catch(() => ({ isPlaced: false as const, reason: 'belegt' }))
}

export const register: Register = (on, options) => {
  cfg = einstellungen(options)
  laufend.clear()
  ordnerPfad = undefined
  eigene = undefined
  kette = Promise.resolve()
  statuszeile = undefined
  stand = { liste: [], gelesen: 0 }
  zuletztAufgeraeumt = 0
  zaehler = 0
  hintergrund = undefined
  abschlussImZug = false
  projektName = undefined
  projekteRoh = undefined
  projekteGelesen = { projekte: [] }
  spurZuruecksetzen()

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sitzungsradar',
      description:
        'Zeigt laufende Claude-Code-Sitzungen und Projekte; „projekt NAME“ ordnet diese Sitzung einem Projekt zu',
    })
    schreibTakt?.cancel()
    leseTakt?.cancel()
    schreibTakt = $.clock.every(TAKT_SCHREIBEN_MS, () => {
      void schreiben($)
      void protokollLesen($)
    })
    leseTakt = $.clock.every(TAKT_LESEN_MS, () => void lesen($).catch(() => {}))
    await schreiben($)
    await lesen($).catch(() => {})
    if (cfg.beimStartOeffnen) void oeffnen($)
    // Titel und Abschnitt im Hintergrund nachholen; der Start wartet nicht darauf.
    void protokollLesen($)

    return next(e)
  })

  on('command.run', { command: 'sitzungsradar' }, async ($, e) => {
    const befehl = einzeilig(typeof e.args === 'string' ? e.args : '').match(/^projekt(?:\s+(.*))?$/i)
    if (befehl) return { text: await zuordnen($, befehl[1] ?? '') }
    await lesen($).catch(() => {})
    const platz = await oeffnen($)
    const zeilen = ordnen(stand.liste, stand.gelesen, cfg.ruhigAbMs, stand.stumm)
    const { projekte, vonSitzung } = projekteOrdnen(stand.projekte ?? [], zeilen)
    const marke = (h: Herzschlag) => (vonSitzung.has(h.id) ? ` · ▸ ${vonSitzung.get(h.id)}` : '')
    const text = [
      `${TITEL}: ${zeilen.length ? kopfVon(zeilen) : 'keine Sitzung gemeldet'}`,
      ...(stand.projekteFehler ? [`! ${stand.projekteFehler}`] : []),
      ...(projekte.length
        ? [
            '',
            'Projekte:',
            ...projekte.flatMap(p => [
              `${projektKopfVon(p)} · ${projektLageVon(p, stand.gelesen).text}`,
              ...(p.def?.stand ? [`   Stand: ${p.def.stand}`] : []),
            ]),
            '',
            'Sitzungen:',
          ]
        : []),
      ...zeilen.flatMap(({ h, lage, gestellt }) => [
        `${ZEICHEN[lage]} ${anzeigeVon(h)}${h.id === stand.eigeneId ? ' (diese Sitzung)' : ''}: ${zustandVon(h, lage, stand.gelesen, gestellt)}${marke(h)}`,
        ...(h.titel ? [`   ${herkunftVon(h)}`] : []),
        ...abschnittVon(h, 200).map(z => ` ${z}`),
        ...(hatSprung(h, stand.eigeneId) && h.hostId ? [`   Öffnen: ${linkVon(h.hostId)}`] : []),
      ]),
      ...(platz.isPlaced ? [] : ['', 'Das Panel hat gerade keinen Platz, die Liste steht deshalb hier.']),
    ].join('\n')

    return { text }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const t = einzeilig(e.text ?? '')
      const aenderung: Partial<Herzschlag> = {
        status: 'arbeitet',
        modell: await $.session.model().catch(() => eigene?.modell),
      }
      // Vom System gestartete Züge (Benachrichtigungen) behalten den letzten Auftrag.
      if (cfg.zeigeAuftrag && t && !t.startsWith('<')) aenderung.auftrag = kuerzen(t, AUFTRAG_LAENGE)
      // Ein neuer Zug: was im Hintergrund lief, meldet das nächste Stop-Signal neu.
      hintergrund = undefined
      abschlussImZug = false
      await schreiben($, aenderung)
      void protokollLesen($)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const ergebnis = await next(e)
    if (e.agentId === undefined) {
      laufend.clear()
      await schreiben($, { status: 'wartet' })
      void protokollLesen($)
    }
    return ergebnis
  })

  // Das Stop-Signal sagt, was nach dem Zug weiterläuft (Befehle, Subagenten, Workflows) und welche
  // Weckrufe die Sitzung hat. Ohne Abschluss im Zug wartet die Sitzung darauf, nicht auf dich: ◐ statt ○.
  // Die Reihenfolge zu turn.complete ist offen; beide Wege enden im selben Herzschlag.
  on('classic.Stop', async ($, e, next) => {
    if (!e.agent_id) {
      hintergrund = abschlussImZug ? undefined : hintergrundVon(e.background_tasks, e.session_crons)
      await schreiben($)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Hängt die Sitzung an einem Claude-Projekt, nennt der Systemprompt seinen Namen.
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    const name = projektAusPrompt(r?.sections)
    if (name && name !== projektName) {
      projektName = name
      void schreiben($)
    }
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    // Kapitel und Aufgabenliste sofort übernehmen, ohne aufs Protokoll zu warten.
    if (e.agentId === undefined && SPUR_WERKZEUGE.has(e.tool) && (!e.tool_use_id || merken(e.tool_use_id)))
      spur = spurWeiter(spur, e.tool, e as unknown as Record<string, unknown>)
    if (e.agentId === undefined && e.tool === ABSCHLUSS) abschlussImZug = true
    const schluessel = e.tool_use_id || `w${++zaehler}`
    laufend.set(schluessel, { name: werkzeugName(e.tool), seit: await $.clock.now() })
    await schreiben($)
    try {
      return await next(e)
    } finally {
      laufend.delete(schluessel)
      await schreiben($)
    }
  })

  // Freigabe: Das Radar beobachtet nur, es entscheidet nichts. `tool.check` sagt, dass der Aufruf
  // gefragt werden muss; im Auto-Modus entscheidet danach erst der Klassifikator (`tool.judge`),
  // und `tool.run` heißt: freigegeben. Abfragen ohne tool_use_id betreffen keinen Aufruf.
  on('tool.check', async ($, e, next) => {
    const r = await next(e)
    if (e.tool_use_id && r.decision === 'ask') await freigabeMerken($, e.tool_use_id, true).catch(() => {})
    return r
  }).catch(($, e, next) => next(e))

  on('tool.judge', async ($, e, next) => {
    await freigabeMerken($, e.tool_use_id, false).catch(() => {})
    const r = await next(e)
    if (r.decision === 'ask') await freigabeMerken($, e.tool_use_id, true).catch(() => {})
    return r
  }).catch(($, e, next) => next(e))

  on('tool.run', async ($, e, next) => {
    if (e.tool_use_id) await freigabeMerken($, e.tool_use_id, false).catch(() => {})
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    kette = kette.then(() => abschliessen($)).catch(() => {})
    await kette
    if (e.reason === 'clear') {
      eigene = undefined
      hintergrund = undefined
      abschlussImZug = false
      spurZuruecksetzen()
    } else {
      schreibTakt?.cancel()
      leseTakt?.cancel()
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const r = await read($, radar)
    const breite = Math.max(20, e.props.bodyColumns ?? 40)
    const ruhigAb = r.ruhigAbMs ?? 15 * 60_000
    const zeilen = ordnen(r.liste, r.gelesen, ruhigAb, r.stumm)
    const { projekte, vonSitzung } = projekteOrdnen(r.projekte ?? [], zeilen)
    const kurz = breite < 50
    const kopf = (s: Herzschlag, lage: Lage, platz: number) => (
      <Text color={FARBE[lage]} dimColor={lage === 'ruhig'}>
        {kuerzen(
          `${ZEICHEN[lage]} ${anzeigeVon(s)}${s.id === r.eigeneId ? '  (diese Sitzung)' : ''}`,
          platz,
        )}
      </Text>
    )

    return (
      <Box flexDirection="column">
        <Text dimColor>{kuerzen(zeilen.length ? kopfVon(zeilen) : 'Läuft gerade', breite)}</Text>
        {r.fehler && <Text color="error">{r.fehler}</Text>}
        {r.projekteFehler && <Text color="error">{r.projekteFehler}</Text>}
        {projekte.length > 0 && (
          <Box flexDirection="column">
            <Text> </Text>
            <Text bold>PROJEKTE</Text>
            {projekte.map(p => {
              const l = projektLageVon(p, r.gelesen)
              return (
                <Box flexDirection="column">
                  <Text color={p.lage && FARBE[p.lage]} dimColor={!p.lage || p.lage === 'ruhig'}>
                    {kuerzen(projektKopfVon(p), breite)}
                  </Text>
                  <Text color={l.farbe} dimColor={!l.farbe}>
                    {kuerzen(`  ${l.text}`, breite)}
                  </Text>
                  {p.def?.stand &&
                    umbrechen(p.def.stand, breite, 2).map(z => <Text dimColor>{z}</Text>)}
                </Box>
              )
            })}
            <Text> </Text>
            <Text bold>SITZUNGEN</Text>
          </Box>
        )}
        {zeilen.length === 0 && !r.fehler && (
          <Text dimColor>
            Noch keine Sitzung gemeldet. Jede Sitzung mit diesem Mod erscheint hier, sobald sie startet.
          </Text>
        )}
        {zeilen.map(({ h: s, lage, gestellt }) => {
          // Ruhig stellen geht, solange die Sitzung auf dich wartet; Zeigen hebt das wieder auf.
          const ruhigLabel = lage === 'wartet' || lage === 'hintergrund' ? (kurz ? 'Ruhig' : 'Ruhig stellen') : undefined
          const zeigenLabel = gestellt ? 'Zeigen' : undefined
          const sprung = hatSprung(s, r.eigeneId)
          const knoepfe = [ruhigLabel, zeigenLabel, sprung ? 'Öffnen' : undefined]
            .filter((l): l is string => !!l)
            .reduce((summe, l) => summe + l.length + 5, 0)
          return (
            <Box flexDirection="column">
              <Text> </Text>
              {knoepfe ? (
                <Box flexDirection="row" justifyContent="space-between" columnGap={1}>
                  <Box flexShrink={1}>{kopf(s, lage, breite - knoepfe)}</Box>
                  <Box flexDirection="row" columnGap={1}>
                    {ruhigLabel && (
                      <Button
                        key={`ruhig-${s.id}`}
                        label={ruhigLabel}
                        variant="secondary"
                        onPress={() => void stellen($, s.id, s.statusSeit).catch(() => {})}
                      />
                    )}
                    {zeigenLabel && (
                      <Button
                        key={`zeigen-${s.id}`}
                        label={zeigenLabel}
                        variant="secondary"
                        onPress={() => void stellen($, s.id, 0).catch(() => {})}
                      />
                    )}
                    {sprung && (
                      <Button
                        key={`oeffnen-${s.id}`}
                        label="Öffnen"
                        variant={lage === 'frage' || lage === 'freigabe' ? 'primary' : 'secondary'}
                        onPress={() => void springen($, s.hostId)}
                      />
                    )}
                  </Box>
                </Box>
              ) : (
                kopf(s, lage, breite)
              )}
              <Text dimColor>
                {kuerzen(
                  `  ${zustandVon(s, lage, r.gelesen, gestellt)}${vonSitzung.has(s.id) ? ` · ▸ ${vonSitzung.get(s.id)}` : ''}${s.titel ? ` · ${herkunftVon(s)}` : ''}${s.modell ? ` · ${modellKurz(s.modell)}` : ''}`,
                  breite,
                )}
              </Text>
              {abschnittVon(s, breite).map(z => (
                <Text dimColor>{z}</Text>
              ))}
              {r.zeigeAuftrag !== false && s.auftrag && (
                <Text dimColor>{kuerzen(`  „${s.auftrag}“`, breite)}</Text>
              )}
            </Box>
          )
        })}
      </Box>
    )
  })
}
