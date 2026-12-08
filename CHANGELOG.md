# Änderungen

Alle nennenswerten Änderungen am Sitzungsradar. Die Versionsnummern folgen
[Semantic Versioning](https://semver.org/lang/de/); die Fassung im Manifest
(`.claude-plugin/plugin.json`) und der Git-Tag stimmen immer überein.

## [0.3.0] – 2026-12-08

### Neu
- Bereich **PROJEKTE** über den Sitzungen: jedes Projekt mit Status, Frist in Worten („noch 13 Tage“,
  gelb ab drei Tagen vorher, rot wenn vorbei), Stand (höchstens zwei Zeilen) und den Sitzungen, die daran
  arbeiten. Der Projektname trägt die Farbe seiner dringendsten Sitzung; ohne Sitzung steht dort
  „keine Sitzung auf diesem Mac“. Die Sitzungen folgen unter **SITZUNGEN**, jede mit `▸ Projekt` hinter
  ihrem Zustand.
- Die Projekte stehen in `projekte.json` im Herzschlag-Ordner (auch als Symlink). Das Radar liest sie nur.
  Ist sie kaputt, nennt das Panel den Fehler und zeigt die Sitzungen weiter.
- `/sitzungsradar projekt NAME` ordnet die Sitzung einem Projekt zu, `projekt -` keinem, `projekt` ohne
  Namen gibt sie der Automatik zurück. Die Zuordnung übersteht einen Neustart der Sitzung.
- Automatische Zuordnung: Läuft die Sitzung in einem Projekt von Claude Code, gilt dieses (Kennung aus
  `CLAUDE_PROJECT_UUID`, Name aus der Projektzeile des Systemprompts). Sonst zählen die `merkmale` eines
  Projekts, gefunden im Namen der Sitzung, im Repo oder im Zweig.
- `/sitzungsradar` schreibt die Projekte über die Sitzungen in den Chat.

### Intern
- Herzschlag-Felder `zuordnung` und `claudeProjekt` (`{ id, name }`). Ältere Panels übergehen sie.
- Ein `prompt.compose`-Hook liest nur die Projektzeile und gibt die Abschnitte unverändert weiter.
- Elf neue Tests (32 insgesamt).

## [0.2.6] – 2026-12-02

### Neu
- Knopf „Ruhig stellen“ bei jeder Sitzung, die auf dich wartet (○ oder ◐), auch bei der eigenen: Die
  Sitzung wird sofort blass und trägt „ruhig gestellt · still seit …“. Der Kopf zählt sie nicht mehr als
  wartend. Sobald sie wieder arbeitet oder ihren Zustand wechselt, zeigt das Radar sie wie gewohnt.
- Knopf „Zeigen“ an einer ruhig gestellten Sitzung holt sie sofort zurück.

### Geändert
- Eine Sitzung in der Desktop-App nur zu öffnen oder anzuklicken ist kein Zug mehr. Bisher startete das
  ihren Prozess neu, und sie stand 15 Minuten lang als „wartet auf dich seit 0 min“ im Radar. Jetzt behält
  sie die Zeit aus ihrer alten Datei (bei einer laufenden Sitzung den letzten Herzschlag), sonst die der
  letzten Antwort in ihrem Protokoll. Den letzten Auftrag übernimmt sie ebenfalls.

### Intern
- Ruhig-Marke `<Kennung>.ruhig` (`{ v, id, statusSeit }`) neben dem Herzschlag. Überholte Marken räumt
  das Radar weg, Marken ohne Sitzung nach 24 Stunden. Ältere Panels lesen nur `.json` und übergehen sie.
- Acht neue Tests (21 insgesamt).

## [0.2.5] – 2026-12-01

### Neu
- ◐ in Grün: Die Sitzung hat ihren Zug beendet, aber eigene Arbeit läuft im Hintergrund weiter
  (ein Befehl, ein Subagent, ein Workflow oder ein geplanter Weckruf), und sie meldet sich danach
  von selbst. Bisher stand dort ○, als wärst du schon dran. Die Zeile sagt „läuft im Hintergrund
  seit … · <Aufgabe>“, bei mehreren Aufgaben mit „+N“. Der Kopf zählt sie als „im Hintergrund“.
- Endet der Zug mit einer Abschluss-Zusammenfassung der Desktop-App, bleibt es bei ○: Dann ist der
  Prozess fertig und der nächste Schritt deiner, auch wenn noch etwas läuft.
- Nach der Ruhezeit (Standard 15 Minuten) wird ◐ blass wie jede ruhige Sitzung, mit dem Hinweis
  „im Hintergrund: …“.

### Intern
- Herzschlag-Feld `hintergrund` (`{ text, anzahl }`) aus dem Stop-Signal von Claude Code
  (`background_tasks`, `session_crons`). Das Radar übernimmt nur Beschreibung und Anzahl, nie eine
  Befehlszeile. Ältere Panels übergehen das Feld und zeigen ○.

## [0.2.4] – 2026-12-01

### Verbessert
- ◆ erscheint, sobald Claude Code dir eine Freigabe vorlegt, nach drei Sekunden statt erst nach einer
  Minute. Bisher schloss das Radar nur aus einem Werkzeug, das länger als eine Minute lief, auf eine
  offene Freigabe. Wer schneller antwortete, sah ◆ nie. Die Zeile sagt jetzt „wartet auf deine
  Freigabe seit … · <Werkzeug>“.
- Das Radar liest dafür, was Claude Code ohnehin prüft (`tool.check`, im Auto-Modus `tool.judge`,
  danach `tool.run`). Es entscheidet nichts und ändert kein Urteil. Die drei Sekunden halten das
  Zeichen still, solange im Auto-Modus noch der Klassifikator entscheidet.
- Die Minuten-Regel bleibt als Rückfall: für Werkzeuge, die selbst nachfragen, und für Sitzungen,
  die noch eine ältere Fassung laden.

### Intern
- Herzschlag-Feld `freigabe` (`{ name, seit }`), solange ein Werkzeug auf deine Freigabe wartet.
  Ältere Panels übergehen es.

## [0.2.3] – 2026-11-28

### Behoben
- Das Aufräumen löscht nur noch eigene Herzschlag-Dateien: Der Dateiname passt zur Kennung im Inhalt,
  die Datei ist lesbar und höchstens 64 KB groß. Bisher löschte es jede `.json`-Datei im Ordner, die
  älter als 24 Stunden war. Zeigte die Einstellung `ordner` auf einen gemeinsam genutzten Ordner,
  traf das auch fremde Dateien.
- Alte Dateien liest das Radar nur noch beim Aufräumen, also höchstens einmal je Minute.

### Dokumentation
- SECURITY.md und README nennen jetzt beide Programme, die das Radar startet (`rm`, `open` bzw.
  `rundll32`), und die Umgebungsvariablen, die es liest (`HOME`, `CLAUDE_CODE_HOST_SESSION_ID`).
- Die Einstellung `ordner` rät zu einem eigenen, leeren Ordner.

## [0.2.2] – 2026-11-28

### Behoben
- Download-Weg: Die Anleitung zu 0.2.1 sagte, der entpackte Ordner dürfe nach der Installation weg.
  Claude Code lädt das Plugin aber bei jedem Start aus diesem Ordner; ohne ihn meldet es „failed to load“.
  Jetzt steht in der Anleitung: an einen festen Platz entpacken und den Ordner stehen lassen.
- Das Archiv entpackt in einen Ordner `sitzungsradar` ohne Versionsnummer. So geht ein Update an
  denselben Platz, und `claude plugin update` übernimmt es.

Am Code des Plugins hat sich nichts geändert.

## [0.2.1] – 2026-11-24

### Geändert
- Läuft kein Schritt der Aufgabenliste, zeigt das Radar den Stand der Sitzung: den ersten Satz der
  letzten Zusammenfassung, den die Desktop-App als Status in ihrer Seitenleiste führt. Bisher stand
  dort nur „Plan erledigt“. Die meisten Sitzungen setzen keine Kapitel, darum ist diese Zeile die häufigste.

### Dokumentation
- Am 28.11.2026 erstes Release zum Herunterladen: `sitzungsradar.zip` mit Prüfsumme in `SHA256SUMS.txt`.
- README mit Download-Weg, Einstellen per Befehl, Aktualisieren und Entfernen; dazu `SECURITY.md`
  und Vorlagen für Issues. Am Code des Plugins hat sich gegenüber dem 24.11. nichts geändert.

## [0.2.0] – 2026-11-24

### Neu
- Jede Sitzung steht mit ihrem Namen da, so wie er in der Seitenleiste der Desktop-App steht
  (oder per `/rename` gesetzt ist), dahinter Projekt und Zweig.
- Zeile „Abschnitt: … · Schritt n/m: …“ mit dem laufenden Kapitel und dem Schritt der Aufgabenliste.
  Die Sitzung liest beides aus ihrem eigenen Protokoll, nur neue Zeilen.
- Knopf „Öffnen“: springt in die Sitzung der Desktop-App. `/sitzungsradar` druckt den Link mit.

## [0.1.0] – 2026-11-24

### Neu
- Panel mit allen laufenden Claude-Code-Sitzungen über alle Projekte: wer arbeitet (●), wer auf dich
  wartet (○), wer dich braucht (◆) und wer ruhig ist (·).
- Jede Sitzung schreibt einen Herzschlag nach `~/.claude/sitzungsradar/`, jedes Panel liest den Ordner
  alle fünf Sekunden. Alles lokal, kein Netz, kein Modellaufruf.
- Kurzzeile in der Statusleiste und Befehl `/sitzungsradar`.
- Vier Einstellungen: letzten Auftrag zeigen, ruhig ab (Minuten), Panel beim Start öffnen, Ordner.

[0.2.4]: https://github.com/sdaum1909/sitzungsradar/releases/tag/v0.2.4
[0.2.3]: https://github.com/sdaum1909/sitzungsradar/releases/tag/v0.2.3
[0.2.2]: https://github.com/sdaum1909/sitzungsradar/releases/tag/v0.2.2
[0.2.1]: https://github.com/sdaum1909/sitzungsradar/releases/tag/v0.2.1
[0.2.0]: https://github.com/sdaum1909/sitzungsradar/commit/a7e903f
[0.1.0]: https://github.com/sdaum1909/sitzungsradar/commit/f843fe0
