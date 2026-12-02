/** Was eine Sitzung über sich in ihre Herzschlag-Datei schreibt. */
export type Herzschlag = {
  v: 1
  id: string
  /** Projektname: Ordnername des Repos (bei einem Worktree das Haupt-Repo). */
  projekt: string
  /** Name des Worktrees, wenn die Sitzung in einem läuft. */
  zweig?: string
  /** Arbeitsordner der Sitzung. */
  ordner: string
  modell?: string
  status: 'arbeitet' | 'wartet' | 'beendet'
  /** Seit wann der Status gilt (ms seit 1970). */
  statusSeit: number
  /** Letzter Herzschlag (ms seit 1970). */
  zuletzt: number
  /** Das älteste gerade laufende Werkzeug, und wie viele laufen. */
  werkzeug?: { name: string; seit: number; anzahl: number }
  /** Das Werkzeug, das am längsten auf deine Freigabe wartet (seit 0.2.4). */
  freigabe?: { name: string; seit: number }
  /**
   * Der Zug ist ohne Abschluss zu Ende, und die Sitzung wartet auf eigene Arbeit im Hintergrund
   * (Befehl, Subagent, Workflow, Weckruf), die sie wieder weckt (seit 0.2.5).
   */
  hintergrund?: { text: string; anzahl: number }
  /** Anfang der letzten Eingabe. */
  auftrag?: string
  oberflaeche?: string
  /** Name der Sitzung wie in der Seitenleiste der App (oder per /rename). */
  titel?: string
  /** Aktuelles Kapitel der Sitzung. */
  abschnitt?: string
  /** Laufender Schritt der Aufgabenliste; `fertig`, wenn alle erledigt sind. */
  schritt?: { text: string; nr: number; von: number; fertig?: boolean }
  /** Erster Satz der letzten Abschluss-Zusammenfassung: der Status in der Seitenleiste der App. */
  stand?: string
  /** Kennung der Sitzung in der Desktop-App, für den Sprung hinein. */
  hostId?: string
}

/** Was das Panel zeichnet. */
export type Radar = {
  liste: Herzschlag[]
  /** Wann der Ordner zuletzt gelesen wurde; Bezugspunkt für „seit“. */
  gelesen: number
  eigeneId?: string
  ruhigAbMs?: number
  zeigeAuftrag?: boolean
  fehler?: string
  /** Von Hand ruhig gestellte Sitzungen: Kennung → ihr statusSeit beim Klick (seit 0.2.6). */
  stumm?: Record<string, number>
}

declare module 'claude-code' {
  interface PluginState {
    sitzungsradar: { radar: Shaped<Radar> }
  }
}
