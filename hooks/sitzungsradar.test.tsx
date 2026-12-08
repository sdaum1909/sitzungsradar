import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Herzschlag } from '../types'
import {
  abschnittVon,
  dauer,
  ersterSatz,
  fristVon,
  gestelltVon,
  hintergrundVon,
  kopfVon,
  lageVon,
  letzteAntwortAus,
  ordnen,
  projektAusPrompt,
  projekteAus,
  projektVon,
  projektVonSitzung,
  protokollAuswerten,
  schrittVon,
  spurWeiter,
  type Spur,
  umbrechen,
  zustandVon,
} from './register'

const JETZT = 1_800_000_000_000
const ORDNER = '/h/.claude/sitzungsradar'

const PANE = {
  plugin: 'sitzungsradar',
  component: 'Pane',
  requestId: 'sitzungsradar',
  props: {
    title: 'Sitzungsradar',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const schlag = (teil: Partial<Herzschlag> & { id: string; projekt: string }): Herzschlag => ({
  v: 1,
  ordner: `/h/${teil.projekt}`,
  status: 'wartet',
  statusSeit: JETZT - 60_000,
  zuletzt: JETZT - 5_000,
  ...teil,
})

const PROTOKOLL = '/h/.claude/projects/website/eigen.jsonl'

/** Ein Ordner im Speicher, und die Antworten, die sonst die Sitzung gibt. */
const welt = (
  on: On,
  dateien: Record<string, { text: string; mtimeMs: number }>,
  env: Record<string, string> = {},
) => {
  const geloescht: string[] = []
  const geoeffnet: string[][] = []
  mock.clock(on, { now: JETZT })
  mock.env(on, { HOME: '/h', ...env })
  on('session.info', () => ({ value: { transcriptPath: PROTOKOLL, platform: 'macos' as const } }))
  on('fs.stat', (_, e) => {
    const d = dateien[e.path]
    if (!d) throw new Error(`ENOENT ${e.path}`)
    return { value: { kind: 'file' as const, size: d.text.length, mtimeMs: d.mtimeMs, isLink: false } }
  })
  on('command.register', () => ({ value: { command: 'sitzungsradar' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'eigen' }))
  on('session.cwd', () => ({ value: '/h/code/website/.claude/worktrees/radar-test' }))
  on('session.repo', () => ({ value: null }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.surface', () => ({ value: 'desktop' }))
  on('fs.write', (_, e) => {
    dateien[e.path] = { text: e.text, mtimeMs: JETZT }
    return { value: undefined }
  })
  on('fs.read', (_, e) => {
    const d = dateien[e.path]
    if (!d) throw new Error(`ENOENT ${e.path}`)
    // Testdaten sind ASCII: Zeichen und Bytes zählen gleich.
    const ab = e.offset ?? 0
    return { value: d.text.slice(ab, e.length === undefined ? undefined : ab + e.length) }
  })
  on('fs.list', (_, e) => ({
    value: Object.entries(dateien)
      .filter(([p]) => p.startsWith(`${e.path}/`))
      .map(([p, d]) => ({
        name: p.slice(e.path.length + 1),
        kind: 'file' as const,
        size: d.text.length,
        mtimeMs: d.mtimeMs,
        isLink: false,
      })),
  }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'open') geoeffnet.push([...e.argv])
    else geloescht.push(...e.argv.slice(2))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { dateien, geloescht, geoeffnet }
}

const datei = (h: Herzschlag, mtimeMs = h.zuletzt) => ({ text: JSON.stringify(h), mtimeMs })

/** Zeilen, wie sie im Protokoll einer Sitzung stehen (JSONL). */
const aufruf = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  })
const KAPITEL = 'mcp__ccd_session__mark_chapter'
const PLAN = 'mcp__ccd_turn__update_plan'
const ABSCHLUSS = 'mcp__ccd_turn__wrap_up'
const titelZeile = (t: string) => JSON.stringify({ type: 'custom-title', customTitle: t, sessionId: 'eigen' })

// Der Testlauf hat einen Zeitgeber; die Typen des Mods kennen ihn nicht.
declare const setTimeout: (fn: () => void, ms: number) => unknown

/** Wartet, bis die Arbeit im Hintergrund fertig ist (sie startet ohne await). */
const bis = async (fertig: () => boolean) => {
  for (let i = 0; i < 200 && !fertig(); i++) await new Promise<void>(r => setTimeout(() => r(), 1))
}
const eigenVon = (dateien: Record<string, { text: string }>) =>
  JSON.parse(dateien[`${ORDNER}/eigen.json`]?.text ?? '{}') as Herzschlag

test('das Panel zeigt fremde Sitzungen und die eigene, auf jeder Oberfläche', async ($, on) => {
  const { dateien, geloescht } = welt(on, {
    [`${ORDNER}/a.json`]: datei(
      schlag({
        id: 'a',
        projekt: 'shop-relaunch',
        status: 'arbeitet',
        statusSeit: JETZT - 125_000,
        werkzeug: { name: 'Bash', seit: JETZT - 5_000, anzahl: 1 },
        auftrag: 'Baue die Anmeldeseite',
      }),
    ),
    [`${ORDNER}/b.json`]: datei(schlag({ id: 'b', projekt: 'rechnungs-app', statusSeit: JETZT - 120_000 })),
    [`${ORDNER}/c.json`]: datei(schlag({ id: 'c', projekt: 'Beendet', status: 'beendet' })),
    [`${ORDNER}/d.json`]: datei(schlag({ id: 'd', projekt: 'Still', zuletzt: JETZT - 600_000 }), JETZT - 600_000),
  })

  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const eigen = JSON.parse(dateien[`${ORDNER}/eigen.json`]?.text ?? '{}') as Herzschlag
  expect(eigen.projekt).toBe('website')
  expect(eigen.zweig).toBe('radar-test')
  expect(eigen.status).toBe('wartet')
  expect(geloescht).toEqual([`${ORDNER}/c.json`])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect((await ui.find({ type: 'Text', text: /Sitzungen/ }))?.text).toBe(
      '3 Sitzungen · 2 warten · 1 arbeitet',
    )
    expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe('● shop-relaunch')
    expect((await ui.find({ type: 'Text', text: /arbeitet seit/ }))?.text).toBe(
      '  arbeitet seit 2 min · Bash',
    )
    expect((await ui.find({ type: 'Text', text: /Anmeldeseite/ }))?.text).toBe('  „Baue die Anmeldeseite“')
    expect((await ui.find({ type: 'Text', text: /rechnungs-app/ }))?.text).toBe('○ rechnungs-app')
    expect((await ui.find({ type: 'Text', text: /radar-test/ }))?.text).toBe(
      '○ website › radar-test  (diese Sitzung)',
    )
    expect(Boolean(await ui.find({ type: 'Text', text: /Still|Beendet/ }))).toBe(false)
    await ui.unmount()
  }
})

test('ein laufendes Werkzeug steht im eigenen Herzschlag, bis es fertig ist', async ($, on) => {
  const { dateien } = welt(on, {})
  let waehrend: Herzschlag | undefined
  on('tool.call', () => {
    waehrend = JSON.parse(dateien[`${ORDNER}/eigen.json`]?.text ?? '{}') as Herzschlag
    return { result: {} }
  })

  await $.session.start({ cwd: '/h/code/website', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ls' })

  expect(waehrend?.werkzeug?.name).toBe('Bash')
  const danach = JSON.parse(dateien[`${ORDNER}/eigen.json`]?.text ?? '{}') as Herzschlag
  expect(danach.werkzeug).toBe(undefined)
})

test('eine Freigabe steht im Herzschlag, solange gefragt wird, und geht mit dem Ja', async ($, on) => {
  const { dateien } = welt(on, {})
  let gefragt: Herzschlag | undefined
  let beimLauf: Herzschlag | undefined
  // Unter dem Mod: Die Prüfung sagt „fragen“, ein Hook antwortet Ja, dann läuft das Werkzeug.
  on('tool.check', () => ({ decision: 'ask' as const }))
  on('classic.PermissionRequest', async () => {
    await bis(() => eigenVon(dateien).freigabe !== undefined)
    gefragt = eigenVon(dateien)
    return { decision: { behavior: 'allow' as const } }
  })
  on('tool.run', async () => {
    await bis(() => eigenVon(dateien).freigabe === undefined)
    beimLauf = eigenVon(dateien)
    return { result: {} }
  })

  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ls' })

  expect(gefragt?.freigabe?.name).toBe('Bash')
  expect(gefragt?.freigabe?.seit).toBe(JETZT)
  expect(beimLauf?.freigabe).toBe(undefined)
  expect(beimLauf?.werkzeug?.name).toBe('Bash')
  expect(eigenVon(dateien).freigabe).toBe(undefined)
})

test('eine Prüfung ohne Aufruf meldet keine Freigabe', async ($, on) => {
  const { dateien } = welt(on, {})
  on('tool.check', () => ({ decision: 'ask' as const }))

  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  const r = await $.tool.check({ tool: 'Bash', input: { command: 'ls' } })

  expect(r.decision).toBe('ask')
  expect(eigenVon(dateien).freigabe).toBe(undefined)
})

test('ohne Auftrag in den Einstellungen bleibt die Eingabe verborgen', { options: { zeige_auftrag: false } }, async ($, on) => {
  welt(on, {
    [`${ORDNER}/a.json`]: datei(schlag({ id: 'a', projekt: 'shop-relaunch', auftrag: 'Geheimer Auftrag' })),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe('○ shop-relaunch')
  expect(Boolean(await ui.find({ type: 'Text', text: /Geheimer/ }))).toBe(false)
  await ui.unmount()
})

test('das Aufräumen löscht nur eigene Herzschläge, nie fremde Dateien im Ordner', async ($, on) => {
  const ALT = JETZT - 25 * 60 * 60_000
  const { geloescht } = welt(on, {
    // eigener Herzschlag, seit 25 h still: weg
    [`${ORDNER}/alt.json`]: datei(schlag({ id: 'alt', projekt: 'Alt', zuletzt: ALT }), ALT),
    // eigener Herzschlag einer beendeten Sitzung: weg
    [`${ORDNER}/fertig.json`]: datei(schlag({ id: 'fertig', projekt: 'Fertig', status: 'beendet' })),
    // fremde Datei, alt: bleibt
    [`${ORDNER}/notizen.json`]: { text: '{"a":1}', mtimeMs: ALT },
    // sieht aus wie ein Herzschlag, aber der Name passt nicht zur Kennung: bleibt
    [`${ORDNER}/kopie.json`]: datei(schlag({ id: 'andere', projekt: 'Kopie', zuletzt: ALT }), ALT),
    [`${ORDNER}/sicherung.json`]: datei(schlag({ id: 'fertig', projekt: 'Fertig', status: 'beendet' })),
    // halb geschrieben: bleibt
    [`${ORDNER}/halb.json`]: { text: '{"v":1,"id":"ha', mtimeMs: ALT },
    // zu groß für einen Herzschlag: wird gar nicht erst gelesen
    [`${ORDNER}/gross.json`]: datei(schlag({ id: 'gross', projekt: 'x'.repeat(70_000), zuletzt: ALT }), ALT),
  })

  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  expect([...geloescht].sort()).toEqual([`${ORDNER}/alt.json`, `${ORDNER}/fertig.json`])
})

test('Projektname, Dauer und Lage', () => {
  expect(projektVon('/u/x/website/.claude/worktrees/abc')).toEqual({ projekt: 'website', zweig: 'abc' })
  expect(projektVon('/u/x/shop-relaunch/src', '/u/x/shop-relaunch')).toEqual({ projekt: 'shop-relaunch' })
  expect(dauer(42_000)).toBe('42 s')
  expect(dauer(3_720_000)).toBe('1 h 2 min')

  const h = schlag({ id: 'x', projekt: 'P', status: 'arbeitet', statusSeit: JETZT - 1_000 })
  expect(lageVon({ ...h, werkzeug: { name: 'AskUserQuestion', seit: JETZT, anzahl: 1 } }, JETZT, 900_000)).toBe('frage')
  expect(lageVon({ ...h, werkzeug: { name: 'Bash', seit: JETZT - 90_000, anzahl: 1 } }, JETZT, 900_000)).toBe('freigabe')
  expect(lageVon({ ...h, status: 'wartet', statusSeit: JETZT - 1_000_000 }, JETZT, 900_000)).toBe('ruhig')

  // Gemeldete Freigabe (seit 0.2.4): nach kurzer Frist ◆, lange vor der Minute.
  const bash = { werkzeug: { name: 'Bash', seit: JETZT - 6_000, anzahl: 1 } }
  expect(lageVon({ ...h, ...bash, freigabe: { name: 'Bash', seit: JETZT - 1_000 } }, JETZT, 900_000)).toBe('arbeitet')
  const offen = { ...h, ...bash, freigabe: { name: 'Bash', seit: JETZT - 5_000 } }
  expect(lageVon(offen, JETZT, 900_000)).toBe('freigabe')
  expect(zustandVon(offen, 'freigabe', JETZT)).toBe('wartet auf deine Freigabe seit 5 s · Bash')
  expect(lageVon({ ...offen, status: 'wartet' }, JETZT, 900_000)).toBe('wartet')
  // Ohne Signal bleibt die alte Regel: über eine Minute heißt vermutlich Freigabe.
  const lang = { ...h, werkzeug: { name: 'Bash', seit: JETZT - 90_000, anzahl: 1 } }
  expect(zustandVon(lang, 'freigabe', JETZT)).toBe('Bash läuft seit 1 min · Freigabe?')

  const zeilen = ordnen(
    [
      schlag({ id: '1', projekt: 'B', status: 'arbeitet' }),
      { ...h, id: '2', werkzeug: { name: 'AskUserQuestion', seit: JETZT, anzahl: 1 } },
      schlag({ id: '3', projekt: 'A' }),
    ],
    JETZT,
    900_000,
  )
  expect(zeilen.map(z => z.h.id)).toEqual(['2', '3', '1'])
  expect(kopfVon(zeilen)).toBe('3 Sitzungen · 1 braucht dich · 1 wartet · 1 arbeitet')
})

test('fremde Sitzung: Titel vorn, Herkunft dahinter, Abschnitt, und ein Knopf hinein', async ($, on) => {
  const { geoeffnet } = welt(
    on,
    {
      [`${ORDNER}/a.json`]: datei(
        schlag({
          id: 'a',
          projekt: 'shop-relaunch',
          zweig: 'login',
          titel: 'Anmeldeseite bauen',
          abschnitt: 'Formular',
          schritt: { text: 'Tests schreiben', nr: 2, von: 5 },
          hostId: 'local_abc-123',
        }),
      ),
      [`${ORDNER}/b.json`]: datei(schlag({ id: 'b', projekt: 'rechnungs-app' })),
      [`${ORDNER}/c.json`]: datei(schlag({ id: 'c', projekt: 'notizen', hostId: 'local_../../x' })),
    },
    { CLAUDE_CODE_HOST_SESSION_ID: 'local_eigen-1' },
  )
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Anmeldeseite/ }))?.text).toBe('○ Anmeldeseite bauen')
    expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe(
      '  wartet auf dich seit 1 min · shop-relaunch › login',
    )
    expect((await ui.find({ type: 'Text', text: /Abschnitt/ }))?.text).toBe(
      '  Abschnitt: Formular · Schritt 2/5: Tests schreiben',
    )
    expect(Boolean(await ui.find({ key: 'oeffnen-a' }))).toBe(true)
    // Ohne gültige Kennung und für die eigene Sitzung gibt es keinen Knopf.
    expect(Boolean(await ui.find({ key: 'oeffnen-b' }))).toBe(false)
    expect(Boolean(await ui.find({ key: 'oeffnen-c' }))).toBe(false)
    expect(Boolean(await ui.find({ key: 'oeffnen-eigen' }))).toBe(false)
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'oeffnen-a' })
  await bis(() => geoeffnet.length > 0)
  expect(geoeffnet).toEqual([['open', 'claude://code/continue?session=local_abc-123']])
  await ui.unmount()

  const r = await $.command.run({
    command: 'sitzungsradar',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 200 },
  })
  expect(r.text).toContain('Anmeldeseite bauen: wartet auf dich seit 1 min')
  expect(r.text).toContain('   Öffnen: claude://code/continue?session=local_abc-123')
})

test('die eigene Sitzung liest Titel, Kapitel und Schritt aus ihrem Protokoll, ohne doppelt zu zählen', async ($, on) => {
  const plan = {
    items: [
      { content: 'Code sichten', status: 'completed' },
      { content: 'Tests schreiben', status: 'in_progress' },
      { content: 'Veröffentlichen', status: 'pending' },
    ],
  }
  // Jeder Aufruf steht zweimal im Protokoll; der Titel ist JSON-maskiert.
  const zeilen = [
    titelZeile('alt'),
    aufruf('toolu_1', KAPITEL, { title: 'Erkundung' }),
    aufruf('toolu_1', KAPITEL, { title: 'Erkundung' }),
    aufruf('toolu_2', PLAN, plan),
    aufruf('toolu_2', PLAN, plan),
    titelZeile('Radar "Abschnitte" bauen'),
    aufruf('toolu_3', KAPITEL, { title: 'Umsetzung' }),
  ]
  const { dateien } = welt(
    on,
    { [PROTOKOLL]: { text: `${zeilen.join('\n')}\n`, mtimeMs: JETZT } },
    { CLAUDE_CODE_HOST_SESSION_ID: 'local_eigen-1' },
  )
  on('tool.call', () => ({ result: {} }))
  on('turn.complete', () => ({ text: '' }))

  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  await bis(() => eigenVon(dateien).abschnitt === 'Umsetzung')
  let eigen = eigenVon(dateien)
  expect(eigen.titel).toBe('Radar "Abschnitte" bauen')
  expect(eigen.abschnitt).toBe('Umsetzung')
  expect(eigen.schritt).toEqual({ text: 'Tests schreiben', nr: 2, von: 3 })
  expect(eigen.hostId).toBe('local_eigen-1')

  // Live aus dem Werkzeugaufruf, bevor das Protokoll ihn kennt.
  await $.tool.call({ tool: PLAN, advance: true, tool_use_id: 'toolu_4' } as never)
  expect(eigenVon(dateien).schritt).toEqual({ text: 'Veröffentlichen', nr: 3, von: 3 })

  // Danach steht derselbe Aufruf zweimal im Protokoll: er zählt nicht noch einmal.
  const neu = [aufruf('toolu_4', PLAN, { advance: true }), aufruf('toolu_4', PLAN, { advance: true })]
  const p = dateien[PROTOKOLL]
  if (p) p.text += `${neu.join('\n')}\n`
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await bis(() => false)
  eigen = eigenVon(dateien)
  expect(eigen.schritt).toEqual({ text: 'Veröffentlichen', nr: 3, von: 3 })

  await $.tool.call({
    tool: ABSCHLUSS,
    recap: 'Die Seite ist veröffentlicht. Nichts committet.',
    tool_use_id: 'toolu_5',
  } as never)
  eigen = eigenVon(dateien)
  expect(eigen.schritt).toEqual({ text: '', nr: 3, von: 3, fertig: true })
  expect(eigen.stand).toBe('Die Seite ist veröffentlicht.')
})

test('Aufgabenliste, Schritt und Abschnittszeilen', () => {
  let s: Spur = {}
  s = spurWeiter(s, PLAN, {
    items: [
      { content: 'Eins', status: 'in_progress' },
      { content: 'Zwei', status: 'pending' },
      { content: 'Drei', status: 'pending' },
    ],
  })
  expect(schrittVon(s.plan)).toEqual({ text: 'Eins', nr: 1, von: 3 })
  s = spurWeiter(s, PLAN, { advance: true })
  expect(schrittVon(s.plan)).toEqual({ text: 'Zwei', nr: 2, von: 3 })
  s = spurWeiter(s, PLAN, { done: [2], start: 3 })
  expect(schrittVon(s.plan)).toEqual({ text: 'Drei', nr: 3, von: 3 })
  s = spurWeiter(s, PLAN, { start: 1 })
  expect(s.plan?.map(p => p.status)).toEqual(['in_progress', 'completed', 'pending'])
  s = spurWeiter(s, PLAN, { done: [9], start: 0 })
  expect(schrittVon(s.plan)).toEqual({ text: 'Eins', nr: 1, von: 3 })
  s = spurWeiter(s, ABSCHLUSS, {})
  expect(schrittVon(s.plan)).toEqual({ text: '', nr: 3, von: 3, fertig: true })
  expect(s.stand).toBe(undefined)
  s = spurWeiter(s, ABSCHLUSS, { recap: 'Version 1.2 ist live!  Offen: Doku.' })
  expect(s.stand).toBe('Version 1.2 ist live!')
  expect(spurWeiter(s, ABSCHLUSS, { recap: '' }).stand).toBe('Version 1.2 ist live!')
  expect(spurWeiter({}, ABSCHLUSS, { recap: 'Nur Stand.' })).toEqual({ stand: 'Nur Stand.' })
  expect(ersterSatz('Stand 1.2.3 ist da. Rest')).toBe('Stand 1.2.3 ist da.')
  expect(ersterSatz(42)).toBe('')
  s = spurWeiter(s, KAPITEL, { title: '  Tests\n und Prüfung ' })
  expect(s.abschnitt).toBe('Tests und Prüfung')
  expect(spurWeiter(s, KAPITEL, { title: '' }).abschnitt).toBe('Tests und Prüfung')
  expect(schrittVon([])).toBe(undefined)

  const f = protokollAuswerten(
    [titelZeile('Erst'), aufruf('t1', KAPITEL, { title: 'A {b} [c]' }), titelZeile('Dann'), '{"halb":'].join('\n') +
      aufruf('t2', PLAN, { items: [] }).slice(0, -12),
  )
  expect(f.titel).toBe('Dann')
  expect(f.aufrufe.map(a => [a.id, a.a.title])).toEqual([['t1', 'A {b} [c]']])

  const h = schlag({ id: 'x', projekt: 'P', abschnitt: 'Umsetzung', schritt: { text: 'Tests', nr: 2, von: 4 } })
  expect(abschnittVon(h, 60)).toEqual(['  Abschnitt: Umsetzung · Schritt 2/4: Tests'])
  expect(abschnittVon(h, 30)).toEqual(['  Abschnitt: Umsetzung', '  Schritt 2/4: Tests'])
  expect(abschnittVon({ ...h, abschnitt: undefined, schritt: { text: '', nr: 4, von: 4, fertig: true } }, 60)).toEqual([
    '  Plan erledigt (4/4)',
  ])
  expect(abschnittVon(schlag({ id: 'y', projekt: 'P' }), 60)).toEqual([])
  // Läuft kein Schritt, steht der Statussatz da; ein laufender Schritt geht ihm vor.
  const fertig = { ...h, schritt: { text: '', nr: 4, von: 4, fertig: true }, stand: 'Seite ist live.' }
  expect(abschnittVon(fertig, 60)).toEqual(['  Abschnitt: Umsetzung · Stand: Seite ist live.'])
  expect(abschnittVon({ ...h, stand: 'Seite ist live.' }, 60)).toEqual(['  Abschnitt: Umsetzung · Schritt 2/4: Tests'])
  expect(abschnittVon(schlag({ id: 'z', projekt: 'P', stand: 'Nur Stand.' }), 60)).toEqual(['  Stand: Nur Stand.'])
})

test('Hintergrund: was nach dem Zug weiterläuft, und wie es sich zeigt (seit 0.2.5)', () => {
  expect(hintergrundVon()).toBe(undefined)
  expect(hintergrundVon([], [])).toBe(undefined)
  expect(hintergrundVon([{ type: 'shell', description: 'Tests laufen' }])).toEqual({ text: 'Tests laufen', anzahl: 1 })
  // Ohne Beschreibung der Name, dann die Art; Weckrufe zählen mit.
  expect(
    hintergrundVon([{ type: 'subagent', description: '', agent_type: 'Explore' }, { type: 'shell', description: 'x' }], [
      { recurring: false },
    ]),
  ).toEqual({ text: 'Explore', anzahl: 3 })
  expect(hintergrundVon([{ type: 'workflow', description: '' }])).toEqual({ text: 'workflow', anzahl: 1 })
  expect(hintergrundVon([], [{ recurring: false }])).toEqual({ text: 'Weckruf geplant', anzahl: 1 })
  expect(hintergrundVon([], [{ recurring: false }, { recurring: true }])).toEqual({
    text: 'wiederkehrender Weckruf',
    anzahl: 2,
  })
  // Die Kürzungsmarke der Engine fällt weg, der Text bleibt einzeilig und kurz.
  expect(hintergrundVon([{ type: 'shell', description: 'Bau\n  läuft... [+12 chars]' }])?.text).toBe('Bau läuft')
  expect(hintergrundVon([{ type: 'shell', description: 'x'.repeat(300) }])?.text).toHaveLength(80)

  const b = schlag({ id: 'b', projekt: 'P', statusSeit: JETZT - 60_000, hintergrund: { text: 'Tests laufen', anzahl: 2 } })
  expect(lageVon(b, JETZT, 900_000)).toBe('hintergrund')
  expect(zustandVon(b, 'hintergrund', JETZT)).toBe('läuft im Hintergrund seit 1 min · Tests laufen +1')
  // Nach der Ruhezeit ist es ruhig, mit dem Hinweis dahinter.
  const still = { ...b, statusSeit: JETZT - 1_200_000 }
  expect(lageVon(still, JETZT, 900_000)).toBe('ruhig')
  expect(zustandVon(still, 'ruhig', JETZT)).toBe('ruhig seit 20 min · im Hintergrund: Tests laufen +1')
  // Arbeitet die Sitzung, zählt nur das.
  expect(lageVon({ ...b, status: 'arbeitet' }, JETZT, 900_000)).toBe('arbeitet')

  const zeilen = ordnen([b, schlag({ id: 'w', projekt: 'W' }), schlag({ id: 'a', projekt: 'A', status: 'arbeitet' })], JETZT, 900_000)
  expect(zeilen.map(z => z.h.id)).toEqual(['w', 'a', 'b'])
  expect(kopfVon(zeilen)).toBe('3 Sitzungen · 1 wartet · 1 arbeitet · 1 im Hintergrund')
})

test('das Panel zeigt ◐ für eine Sitzung, die auf ihren Hintergrund wartet', async ($, on) => {
  welt(on, {
    [`${ORDNER}/a.json`]: datei(
      schlag({ id: 'a', projekt: 'shop-relaunch', hintergrund: { text: 'npm test', anzahl: 1 } }),
    ),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Sitzungen/ }))?.text).toBe('2 Sitzungen · 1 wartet · 1 im Hintergrund')
    expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe('◐ shop-relaunch')
    expect((await ui.find({ type: 'Text', text: /Hintergrund seit/ }))?.text).toBe(
      '  läuft im Hintergrund seit 1 min · npm test',
    )
    await ui.unmount()
  }
})

test('das Stop-Signal setzt den Hintergrund, in beiden Reihenfolgen, und ein Abschluss hebt ihn auf', async ($, on) => {
  const { dateien } = welt(on, {})
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('classic.Stop', () => ({}))
  on('tool.call', () => ({ result: {} }))
  on('session.end', () => ({ sessionId: 'eigen' }))
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const TESTS = [{ id: 'b1', type: 'shell', status: 'running', description: 'Tests laufen' }]
  const stop = (aufgaben = TESTS, agent_id?: string) =>
    $.classic.Stop({ stop_hook_active: false, background_tasks: aufgaben, session_crons: [], ...(agent_id ? { agent_id } : {}) })
  const ende = (turnId: string) =>
    $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId, reason: 'answer' })

  // Stop vor turn.complete.
  await $.turn.start({ text: 'Bau die Seite', turnId: 't1' })
  await stop()
  await ende('t1')
  let eigen = eigenVon(dateien)
  expect(eigen.status).toBe('wartet')
  expect(eigen.hintergrund).toEqual({ text: 'Tests laufen', anzahl: 1 })
  expect(lageVon(eigen, JETZT, 900_000)).toBe('hintergrund')

  // Die Aufgabe ist fertig und weckt die Sitzung: neuer Zug, der Hintergrund ist weg, der Auftrag bleibt.
  await $.turn.start({ text: '<task-notification>fertig</task-notification>', turnId: 't2' })
  eigen = eigenVon(dateien)
  expect(eigen.hintergrund).toBe(undefined)
  expect(eigen.status).toBe('arbeitet')
  expect(eigen.auftrag).toBe('Bau die Seite')

  // turn.complete vor Stop.
  await ende('t2')
  expect(lageVon(eigenVon(dateien), JETZT, 900_000)).toBe('wartet')
  await stop()
  expect(lageVon(eigenVon(dateien), JETZT, 900_000)).toBe('hintergrund')

  // Ein Stop ohne laufende Arbeit: die Sitzung wartet auf dich.
  await $.turn.start({ text: 'Noch etwas', turnId: 't3' })
  await stop([])
  await ende('t3')
  expect(eigenVon(dateien).hintergrund).toBe(undefined)

  // Der Stop eines Subagenten zählt nicht für die Sitzung.
  await stop(TESTS, 'agent-1')
  expect(eigenVon(dateien).hintergrund).toBe(undefined)

  // Mit Abschluss im Zug ist der Prozess fertig: ○, auch wenn noch etwas läuft.
  await $.turn.start({ text: 'Und fertig', turnId: 't4' })
  await $.tool.call({ tool: ABSCHLUSS, recap: 'Fertig. Nichts committet.', tool_use_id: 'toolu_9' } as never)
  await stop()
  await ende('t4')
  eigen = eigenVon(dateien)
  expect(eigen.hintergrund).toBe(undefined)
  expect(lageVon(eigen, JETZT, 900_000)).toBe('wartet')

  // Der nächste Zug ohne Abschluss gilt wieder für sich.
  await $.turn.start({ text: 'Starte den Build', turnId: 't5' })
  await stop()
  await ende('t5')
  expect(lageVon(eigenVon(dateien), JETZT, 900_000)).toBe('hintergrund')

  // Sitzungsende: der Herzschlag trägt keinen Hintergrund mehr.
  await $.session.end({ reason: 'other', sessionId: 'eigen', resume: { id: 'eigen' } })
  eigen = eigenVon(dateien)
  expect(eigen.status).toBe('beendet')
  expect(eigen.hintergrund).toBe(undefined)
})

/** Wartet, bis das Panel etwas zeigt (es zeichnet nach dem Lesen neu). */
const bisSichtbar = async (fertig: () => Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await fertig()); i++) await new Promise<void>(r => setTimeout(() => r(), 1))
}

/** Eine Antwortzeile im Protokoll, wie Claude Code sie schreibt (seit 0.2.6 gelesen). */
const antwort = (timestamp: string, isSidechain = false) =>
  JSON.stringify({ type: 'assistant', isSidechain, timestamp, message: { content: [{ type: 'text', text: 'Fertig.' }] } })
// JETZT ist 2027-01-15T08:00:00.000Z.
const VOR_2H = '2027-01-15T06:00:00.000Z'
const VOR_1MIN = '2027-01-15T07:59:00.000Z'

test('Öffnen ist kein Zug: die Sitzung behält die Zeit aus ihrem alten Herzschlag (seit 0.2.6)', async ($, on) => {
  const { dateien } = welt(on, {
    [`${ORDNER}/eigen.json`]: datei(
      schlag({
        id: 'eigen',
        projekt: 'website',
        statusSeit: JETZT - 3 * 3_600_000,
        zuletzt: JETZT - 3 * 3_600_000,
        auftrag: 'Bau die Seite',
      }),
    ),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const eigen = eigenVon(dateien)
  expect(eigen.status).toBe('wartet')
  expect(eigen.statusSeit).toBe(JETZT - 3 * 3_600_000)
  expect(eigen.zuletzt).toBe(JETZT)
  expect(eigen.auftrag).toBe('Bau die Seite')
  expect(lageVon(eigen, JETZT, 900_000)).toBe('ruhig')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /radar-test/ }))?.text).toBe('· website › radar-test  (diese Sitzung)')
  // Hinter der Lage steht das Modell der Sitzung.
  expect((await ui.find({ type: 'Text', text: /ruhig seit/ }))?.text?.startsWith('  ruhig seit 3 h ·')).toBe(true)
  await ui.unmount()
})

test('lief die Sitzung zuletzt, gilt ihr letzter Herzschlag', async ($, on) => {
  const { dateien } = welt(on, {
    [`${ORDNER}/eigen.json`]: datei(
      schlag({ id: 'eigen', projekt: 'website', status: 'arbeitet', statusSeit: JETZT - 900_000, zuletzt: JETZT - 600_000 }),
    ),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  expect(eigenVon(dateien).status).toBe('wartet')
  expect(eigenVon(dateien).statusSeit).toBe(JETZT - 600_000)
})

test('ohne alten Herzschlag zählt die letzte Antwort im Protokoll, nie ein Subagent', async ($, on) => {
  const { dateien } = welt(on, {
    [PROTOKOLL]: {
      text: [titelZeile('Seite bauen'), antwort(VOR_2H), antwort(VOR_1MIN, true), ''].join('\n'),
      mtimeMs: JETZT - 60_000,
    },
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  expect(eigenVon(dateien).statusSeit).toBe(JETZT - 7_200_000)
})

test('eine neue Sitzung beginnt jetzt', async ($, on) => {
  const { dateien } = welt(on, {})
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  expect(eigenVon(dateien).statusSeit).toBe(JETZT)
  expect(lageVon(eigenVon(dateien), JETZT, 900_000)).toBe('wartet')
})

test('letzte Antwort: jüngste Zeile des Hauptgesprächs, abgeschnittene Zeilen zählen nicht', () => {
  const abgeschnitten = antwort(VOR_1MIN).slice(5)
  expect(letzteAntwortAus([antwort(VOR_2H), antwort(VOR_1MIN, true), ''].join('\n'))).toBe(JETZT - 7_200_000)
  expect(letzteAntwortAus([abgeschnitten, antwort(VOR_2H)].join('\n'))).toBe(JETZT - 7_200_000)
  expect(letzteAntwortAus(abgeschnitten)).toBe(undefined)
  expect(letzteAntwortAus(JSON.stringify({ type: 'assistant', message: {} }))).toBe(undefined)
  expect(letzteAntwortAus(JSON.stringify({ type: 'user', timestamp: VOR_2H }))).toBe(undefined)
  expect(letzteAntwortAus('')).toBe(undefined)
})

test('Ruhig stellen graut eine wartende Sitzung aus, Zeigen holt sie zurück (seit 0.2.6)', async ($, on) => {
  const { dateien } = welt(on, {
    [`${ORDNER}/a.json`]: datei(schlag({ id: 'a', projekt: 'shop-relaunch' })),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Sitzungen/ }))?.text).toBe('2 Sitzungen · 2 warten')
  expect(Boolean(await ui.find({ key: 'ruhig-a' }))).toBe(true)
  // Auch die eigene Sitzung lässt sich ruhig stellen.
  expect(Boolean(await ui.find({ key: 'ruhig-eigen' }))).toBe(true)
  expect(Boolean(await ui.find({ key: 'zeigen-a' }))).toBe(false)

  await ui.press({ key: 'ruhig-a' })
  await bisSichtbar(async () => Boolean(await ui.find({ key: 'zeigen-a' })))
  expect(JSON.parse(dateien[`${ORDNER}/a.ruhig`]?.text ?? '{}')).toEqual({ v: 1, id: 'a', statusSeit: JETZT - 60_000 })
  expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe('· shop-relaunch')
  expect((await ui.find({ type: 'Text', text: /ruhig gestellt/ }))?.text).toBe('  ruhig gestellt · still seit 1 min')
  expect((await ui.find({ type: 'Text', text: /Sitzungen/ }))?.text).toBe('2 Sitzungen · 1 wartet')
  expect(Boolean(await ui.find({ key: 'ruhig-a' }))).toBe(false)

  const r = await $.command.run({
    command: 'sitzungsradar',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 200 },
  })
  expect(r.text).toContain('· shop-relaunch: ruhig gestellt · still seit 1 min')

  await ui.press({ key: 'zeigen-a' })
  await bisSichtbar(async () => Boolean(await ui.find({ key: 'ruhig-a' })))
  expect(JSON.parse(dateien[`${ORDNER}/a.ruhig`]?.text ?? '{}')).toEqual({ v: 1, id: 'a', statusSeit: 0 })
  expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe('○ shop-relaunch')
  expect((await ui.find({ type: 'Text', text: /Sitzungen/ }))?.text).toBe('2 Sitzungen · 2 warten')
  expect(Boolean(await ui.find({ key: 'zeigen-a' }))).toBe(false)
  await ui.unmount()
})

test('Marken: der nächste Zug hebt sie auf, ohne Sitzung gehen sie nach 24 h, fremde bleiben', async ($, on) => {
  const ALT = JETZT - 25 * 60 * 60_000
  const marke = (id: string, statusSeit: number) => JSON.stringify({ v: 1, id, statusSeit })
  const { geloescht } = welt(on, {
    // Die Sitzung hat seit dem Klick weitergearbeitet: die Marke ist überholt.
    [`${ORDNER}/a.json`]: datei(schlag({ id: 'a', projekt: 'Anfang', statusSeit: JETZT - 10_000 })),
    [`${ORDNER}/a.ruhig`]: { text: marke('a', JETZT - 60_000), mtimeMs: JETZT - 60_000 },
    // Seit dem Klick unverändert: bleibt ruhig.
    [`${ORDNER}/b.json`]: datei(schlag({ id: 'b', projekt: 'Bestand' })),
    [`${ORDNER}/b.ruhig`]: { text: marke('b', JETZT - 60_000), mtimeMs: JETZT - 60_000 },
    // Keine Sitzung mehr, seit 25 h: weg. Keine Sitzung, aber frisch: bleibt.
    [`${ORDNER}/weg.ruhig`]: { text: marke('weg', ALT), mtimeMs: ALT },
    [`${ORDNER}/frisch.ruhig`]: { text: marke('frisch', JETZT - 60_000), mtimeMs: JETZT },
    // Name passt nicht zur Kennung, halb geschrieben: fremd, bleibt.
    [`${ORDNER}/kopie.ruhig`]: { text: marke('andere', ALT), mtimeMs: ALT },
    [`${ORDNER}/halb.ruhig`]: { text: '{"v":1,"id":"ha', mtimeMs: ALT },
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  expect([...geloescht].sort()).toEqual([`${ORDNER}/a.ruhig`, `${ORDNER}/weg.ruhig`])
  const r = await $.command.run({
    command: 'sitzungsradar',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 200 },
  })
  expect(r.text).toContain('○ Anfang: wartet auf dich')
  expect(r.text).toContain('· Bestand: ruhig gestellt · still seit 1 min')
})

test('gestellt gilt nur, solange die Sitzung nicht arbeitet und ihr Status bleibt', () => {
  const h = schlag({ id: 'a', projekt: 'x' })
  const stumm = { a: JETZT - 60_000 }
  expect(gestelltVon(h, JETZT, 900_000, stumm)).toBe(true)
  expect(lageVon(h, JETZT, 900_000, stumm)).toBe('ruhig')
  expect(lageVon(h, JETZT, 900_000)).toBe('wartet')
  expect(gestelltVon(h, JETZT, 900_000, { b: JETZT - 60_000 })).toBe(false)
  // Ein neuer Status nach dem Klick hebt die Marke auf.
  expect(gestelltVon(h, JETZT, 900_000, { a: JETZT - 120_000 })).toBe(false)
  // Arbeit zeigt sich immer.
  const arbeitet = schlag({ id: 'a', projekt: 'x', status: 'arbeitet' })
  expect(gestelltVon(arbeitet, JETZT, 900_000, stumm)).toBe(false)
  expect(lageVon(arbeitet, JETZT, 900_000, stumm)).toBe('arbeitet')
  // Nach 15 min ist sie ohnehin ruhig, ohne Vermerk „gestellt“.
  const still = schlag({ id: 'a', projekt: 'x', statusSeit: JETZT - 1_000_000 })
  expect(gestelltVon(still, JETZT, 900_000, { a: still.statusSeit })).toBe(false)
  expect(lageVon(still, JETZT, 900_000)).toBe('ruhig')
  // Wer auf den eigenen Hintergrund wartet, lässt sich auch ruhig stellen.
  const hinten = schlag({ id: 'a', projekt: 'x', hintergrund: { text: 'Bash: npm test', anzahl: 1 } })
  expect(lageVon(hinten, JETZT, 900_000, stumm)).toBe('ruhig')
  expect(zustandVon(hinten, 'ruhig', JETZT, true)).toBe('ruhig gestellt · still seit 1 min · im Hintergrund: Bash: npm test')
  const zeilen = ordnen([h, arbeitet], JETZT, 900_000, stumm)
  expect(zeilen.map(z => z.gestellt)).toEqual([false, true])
  expect(kopfVon(zeilen)).toBe('2 Sitzungen · 1 arbeitet')
})

// ---- Projekte (seit 0.3.0) ---------------------------------------------------------------

const PROJEKTE = `${ORDNER}/projekte.json`
const projekteDatei = (projekte: unknown) => ({ text: JSON.stringify({ v: 1, projekte }), mtimeMs: JETZT - 3_600_000 })
type Testmotor = Parameters<Extract<Parameters<typeof test>[1], (...a: any) => any>>[0]
const befehl = ($: Testmotor, args: string) =>
  $.command.run({
    command: 'sitzungsradar',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 200 },
  })

test('projekte.json: Liste, Fehler und Hinweise', () => {
  expect(
    projekteAus(
      JSON.stringify({
        projekte: [
          {
            name: ' Kundenportal ',
            status: 'Pilot',
            bis: '2027-01-25',
            stand: 'Anmeldung steht,\n Zahlung fehlt',
            merkmale: ['portal-web', 'ab', 7],
            id: '0A1B2C3D-0000',
          },
        ],
      }),
    ),
  ).toEqual({
    projekte: [
      {
        name: 'Kundenportal',
        status: 'Pilot',
        stand: 'Anmeldung steht, Zahlung fehlt',
        bis: '2027-01-25',
        merkmale: ['portal-web'],
        id: '0a1b2c3d-0000',
      },
    ],
  })
  // Gleich die Liste geht auch.
  expect(projekteAus('[{"name": "Rechnungslauf"}]')).toEqual({ projekte: [{ name: 'Rechnungslauf' }] })
  expect(projekteAus('{')).toEqual({ projekte: [], fehler: 'projekte.json ist kein gültiges JSON.' })
  expect(projekteAus('{"liste": []}')).toEqual({
    projekte: [],
    fehler: 'projekte.json: erwartet {"projekte": [{"name": "…"}]}.',
  })
  expect(projekteAus('[{"name": "Kundenportal", "bis": "2027-02-30"}, {"name": "kundenportal"}, {}, 3]')).toEqual({
    projekte: [{ name: 'Kundenportal' }],
    fehler: 'projekte.json: „Kundenportal“: Frist „2027-02-30“ ist kein Datum (JJJJ-MM-TT); 3 Einträge ohne Namen oder doppelt.',
  })
})

test('Frist in Worten, nach Kalendertagen', () => {
  // JETZT ist der 15.01.2027.
  expect(fristVon('2027-01-25', JETZT)).toEqual({ text: 'noch 10 Tage (bis 25.01.)' })
  expect(fristVon('2027-01-18', JETZT)).toEqual({ text: 'noch 3 Tage (bis 18.01.)', farbe: 'warning' })
  expect(fristVon('2027-01-16', JETZT)).toEqual({ text: 'Frist morgen (16.01.)', farbe: 'warning' })
  expect(fristVon('2027-01-15', JETZT)).toEqual({ text: 'Frist heute (15.01.)', farbe: 'warning' })
  expect(fristVon('2027-01-14', JETZT)).toEqual({ text: 'Frist seit 1 Tag vorbei (14.01.)', farbe: 'error' })
  expect(fristVon('2026-12-21', JETZT)).toEqual({ text: 'Frist seit 25 Tagen vorbei (21.12.2026)', farbe: 'error' })
  expect(fristVon('2026-12-21', new Date(2026, 11, 8, 10, 0).getTime())).toEqual({ text: 'noch 13 Tage (bis 21.12.)' })
  expect(fristVon('2027-13-01', JETZT)).toBe(undefined)
  expect(fristVon(undefined, JETZT)).toBe(undefined)
})

test('Projektname aus dem Systemprompt', () => {
  expect(
    projektAusPrompt([
      { text: 'Du bist ein Helfer.' },
      { text: 'Vorher.\nThis session is attached to the Project **"Kundenportal"**. Its files are …' },
    ]),
  ).toBe('Kundenportal')
  expect(projektAusPrompt([{ text: 'This session is attached to the Project **""**.' }])).toBe(undefined)
  expect(projektAusPrompt([{ text: 7 }, { text: 'nichts' }])).toBe(undefined)
  expect(projektAusPrompt(undefined)).toBe(undefined)
})

test('Zuordnung: von Hand, dann Claude-Projekt, dann Merkmale', () => {
  const defs = [
    { name: 'Kundenportal', merkmale: ['portal-web'], id: '0a1b2c3d-0000' },
    { name: 'Rechnungslauf', merkmale: ['billing'] },
  ]
  const von = (teil: Partial<Herzschlag>) => {
    const p = projektVonSitzung(schlag({ id: 'a', projekt: 'website', ...teil }), defs)
    return p && `${p.name} (${p.wie}${p.def ? '' : ', unbekannt'})`
  }
  expect(von({ zuordnung: 'rechnungslauf', claudeProjekt: { name: 'Kundenportal' } })).toBe('Rechnungslauf (hand)')
  expect(von({ zuordnung: 'Lagerapp' })).toBe('Lagerapp (hand, unbekannt)')
  expect(von({ zuordnung: '-', projekt: 'portal-web', claudeProjekt: { name: 'Kundenportal' } })).toBe(undefined)
  expect(von({ claudeProjekt: { id: '0A1B2C3D-0000' } })).toBe('Kundenportal (claude)')
  expect(von({ claudeProjekt: { name: 'KUNDENPORTAL' }, projekt: 'billing' })).toBe('Kundenportal (claude)')
  expect(von({ claudeProjekt: { name: 'Forschung' } })).toBe('Forschung (claude, unbekannt)')
  expect(von({ claudeProjekt: { id: 'ffffffff-1111' } })).toBe('Claude-Projekt ffffffff (claude, unbekannt)')
  expect(von({ projekt: 'portal-web' })).toBe('Kundenportal (merkmal)')
  expect(von({ titel: 'Billing-Fehler beheben' })).toBe('Rechnungslauf (merkmal)')
  expect(von({ zweig: 'rechnungslauf-fix' })).toBe('Rechnungslauf (merkmal)')
  expect(von({})).toBe(undefined)
  expect(projektVonSitzung(schlag({ id: 'a', projekt: 'portal-web' }))).toBe(undefined)
})

test('Umbrechen nach Wörtern, höchstens n Zeilen', () => {
  expect(umbrechen('eins zwei drei vier fuenf', 14, 2)).toEqual(['  eins zwei', '  drei vier f…'])
  expect(umbrechen('kurz', 14, 2)).toEqual(['  kurz'])
})

test('das Panel zeigt PROJEKTE mit Status, Frist, Stand und Sitzungen', async ($, on) => {
  welt(on, {
    [PROJEKTE]: projekteDatei([
      {
        name: 'Kundenportal',
        status: 'Pilot',
        bis: '2027-01-25',
        stand: 'Anmeldung steht, Zahlung fehlt',
        merkmale: ['portal-web'],
      },
      { name: 'Rechnungslauf', status: 'ruht' },
    ]),
    [`${ORDNER}/a.json`]: datei(
      schlag({
        id: 'a',
        projekt: 'portal-web',
        status: 'arbeitet',
        statusSeit: JETZT - 125_000,
        werkzeug: { name: 'Bash', seit: JETZT - 5_000, anzahl: 1 },
      }),
    ),
    [`${ORDNER}/b.json`]: datei(schlag({ id: 'b', projekt: 'lager-app', claudeProjekt: { name: 'Forschung' } })),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Sitzungen ·/ }))?.text).toBe('3 Sitzungen · 2 warten · 1 arbeitet')
  expect(Boolean(await ui.find({ type: 'Text', text: /^PROJEKTE$/ }))).toBe(true)
  expect(Boolean(await ui.find({ type: 'Text', text: /^SITZUNGEN$/ }))).toBe(true)
  expect((await ui.find({ type: 'Text', text: /▸ Kundenportal/ }))?.text).toBe('▸ Kundenportal · Pilot')
  expect((await ui.find({ type: 'Text', text: /noch 10 Tage/ }))?.text).toBe(
    '  noch 10 Tage (bis 25.01.) · 1 Sitzung · 1 arbeitet',
  )
  expect((await ui.find({ type: 'Text', text: /Zahlung/ }))?.text).toBe('  Anmeldung steht, Zahlung fehlt')
  expect((await ui.find({ type: 'Text', text: /▸ Rechnungslauf/ }))?.text).toBe('▸ Rechnungslauf · ruht')
  expect((await ui.find({ type: 'Text', text: /keine Sitzung auf/ }))?.text).toBe('  keine Sitzung auf diesem Mac')
  // Ein Claude-Projekt, das projekte.json nicht kennt, steht trotzdem da.
  expect((await ui.find({ type: 'Text', text: /▸ Forschung$/ }))?.text).toBe('▸ Forschung')
  expect((await ui.find({ type: 'Text', text: /arbeitet seit/ }))?.text).toBe(
    '  arbeitet seit 2 min · Bash · ▸ Kundenportal',
  )
  expect((await ui.find({ type: 'Text', text: /radar-test/ }))?.text).toBe('○ website › radar-test  (diese Sitzung)')
  await ui.unmount()

  const r = await befehl($, '')
  expect(r.text).toContain(
    [
      'Projekte:',
      '▸ Kundenportal · Pilot · noch 10 Tage (bis 25.01.) · 1 Sitzung · 1 arbeitet',
      '   Stand: Anmeldung steht, Zahlung fehlt',
      '▸ Rechnungslauf · ruht · keine Sitzung auf diesem Mac',
      '▸ Forschung · 1 Sitzung · 1 wartet',
      '',
      'Sitzungen:',
    ].join('\n'),
  )
  expect(r.text).toContain('● portal-web: arbeitet seit 2 min · Bash · ▸ Kundenportal')
})

test('eine kaputte projekte.json meldet sich, die Sitzungen bleiben', async ($, on) => {
  welt(on, {
    [PROJEKTE]: { text: '{"projekte": [', mtimeMs: JETZT },
    [`${ORDNER}/a.json`]: datei(schlag({ id: 'a', projekt: 'shop-relaunch' })),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /JSON/ }))?.text).toBe('projekte.json ist kein gültiges JSON.')
  expect(Boolean(await ui.find({ type: 'Text', text: /^PROJEKTE$/ }))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /shop-relaunch/ }))?.text).toBe('○ shop-relaunch')
  await ui.unmount()
  expect((await befehl($, '')).text).toContain('! projekte.json ist kein gültiges JSON.')
})

test('/sitzungsradar projekt ordnet diese Sitzung zu, „-“ keinem, ohne Namen wieder automatisch', async ($, on) => {
  const { dateien } = welt(on, {
    [PROJEKTE]: projekteDatei([{ name: 'Kundenportal', merkmale: ['website'] }]),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  // Das Merkmal „website“ passt auf das Repo dieser Sitzung.
  expect((await befehl($, '')).text).toContain('(diese Sitzung): wartet auf dich seit 0 s · ▸ Kundenportal')

  expect((await befehl($, 'projekt -')).text).toBe(
    'Diese Sitzung zählt jetzt zu keinem Projekt. „/sitzungsradar projekt“ ohne Namen hebt das auf.',
  )
  expect(eigenVon(dateien).zuordnung).toBe('-')
  expect((await befehl($, '')).text).not.toContain('· ▸ Kundenportal')

  expect((await befehl($, 'Projekt  Lagerapp')).text).toBe(
    `Diese Sitzung zählt jetzt zu ▸ Lagerapp. projekte.json kennt das Projekt noch nicht; Status, Frist und Stand trägst du dort ein (${PROJEKTE}). Bekannt: Kundenportal.`,
  )
  expect(eigenVon(dateien).zuordnung).toBe('Lagerapp')
  expect((await befehl($, '')).text).toContain('▸ Lagerapp · 1 Sitzung · 1 wartet')

  expect((await befehl($, 'projekt kundenPORTAL')).text).toBe('Diese Sitzung zählt jetzt zu ▸ Kundenportal.')
  expect(eigenVon(dateien).zuordnung).toBe('Kundenportal')

  expect((await befehl($, 'projekt !!')).text).toBe('„!!“ ist kein Projektname. Bekannt: Kundenportal.')
  expect(eigenVon(dateien).zuordnung).toBe('Kundenportal')

  expect((await befehl($, 'projekt')).text).toBe('Diese Sitzung zählt wieder automatisch, gerade zu ▸ Kundenportal.')
  expect(eigenVon(dateien).zuordnung).toBe(undefined)
})

test('die Zuordnung übersteht das Wiederöffnen', async ($, on) => {
  const { dateien } = welt(on, {
    [`${ORDNER}/eigen.json`]: datei(
      schlag({ id: 'eigen', projekt: 'website', zuordnung: 'Kundenportal', claudeProjekt: { name: 'Forschung' } }),
    ),
  })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  expect(eigenVon(dateien).zuordnung).toBe('Kundenportal')
  expect(eigenVon(dateien).claudeProjekt).toEqual({ name: 'Forschung' })
})

test('Claude-Projekt: Kennung aus der Umgebung, Name aus dem Systemprompt', async ($, on) => {
  const { dateien } = welt(
    on,
    { [PROJEKTE]: projekteDatei([{ name: 'Kundenportal', status: 'Pilot', id: '0a1b2c3d-0000' }]) },
    { CLAUDE_PROJECT_UUID: '0A1B2C3D-0000' },
  )
  on('prompt.compose', () => ({
    sections: [
      { id: 'kern', text: 'Du bist ein Helfer.', scope: 'session' as const },
      { id: 'projekt', text: 'This session is attached to the Project **"Kundenportal (alt)"**.', scope: 'session' as const },
    ],
  }))
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  expect(eigenVon(dateien).claudeProjekt).toEqual({ id: '0a1b2c3d-0000' })

  const r = await $.prompt.compose({
    tools: [],
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    outputStyle: null,
    traits: [],
    surfaces: ['desktop'],
  })
  expect(r.sections.length).toBe(2)
  await bis(() => eigenVon(dateien).claudeProjekt?.name !== undefined)
  expect(eigenVon(dateien).claudeProjekt).toEqual({ id: '0a1b2c3d-0000', name: 'Kundenportal (alt)' })

  // Die Kennung passt zu projekte.json, der Name dort gilt.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /▸ Kundenportal/ }))?.text).toBe('▸ Kundenportal · Pilot')
  expect((await ui.find({ type: 'Text', text: /wartet auf dich/ }))?.text).toBe(
    '  wartet auf dich seit 0 s · ▸ Kundenportal · opus-5-5',
  )
  await ui.unmount()
})

test('eine Kennung, die keine ist, zählt nicht', async ($, on) => {
  const { dateien } = welt(on, {}, { CLAUDE_PROJECT_UUID: '../../etc' })
  await $.session.start({ cwd: '/h/code/website', surface: 'desktop', isInteractive: true })
  expect(eigenVon(dateien).claudeProjekt).toBe(undefined)
})
