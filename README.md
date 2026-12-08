<img src=".claude-plugin/icon.png" alt="" width="96" height="96" align="right">

# Sitzungsradar

[![Version](https://img.shields.io/github/v/release/sdaum1909/sitzungsradar?label=Version)](https://github.com/sdaum1909/sitzungsradar/releases/latest)
[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-blue)](LICENSE)
![Claude Code Plugin](https://img.shields.io/badge/Claude%20Code-Plugin-d97757)

Ein Panel für Claude Code, das dir alle gerade laufenden Sitzungen zeigt, über alle Projekte hinweg.
Wer mit Claude anfängt, hat schnell drei, vier Sitzungen offen und verliert den Überblick: Welche
arbeitet noch? Welche wartet seit zehn Minuten auf mich? Wo hängt eine Freigabe? Das Sitzungsradar
beantwortet das auf einen Blick, im Terminal und in der Desktop-App. Jede Sitzung steht mit ihrem
Namen da, mit dem Abschnitt, in dem sie gerade arbeitet, und mit einem Knopf, der dich direkt hineinbringt.

Ohne Kosten, ohne Konto, Quelltext offen unter MIT-Lizenz. Ein Werkzeug von
[BuildMySoftware](https://buildmysoftware.de).

*English summary [below](#in-english).*

## Was du siehst

```
Sitzungsradar
5 Sitzungen · 1 braucht dich · 1 wartet · 1 arbeitet · 1 im Hintergrund

PROJEKTE
▸ Kundenportal · Pilot
  noch 10 Tage (bis 25.01.) · 2 Sitzungen · 1 braucht dich · 1 wartet
  Anmeldung steht, Zahlung fehlt
▸ Rechnungslauf · läuft
  1 Sitzung · 1 arbeitet
▸ Lagerapp · ruht
  keine Sitzung auf diesem Mac

SITZUNGEN
◆ Anmeldeseite bauen                              [ Öffnen ]
  fragt dich (AskUserQuestion) · ▸ Kundenportal · shop-relaunch › login · opus-5-5
  Abschnitt: Formular · Schritt 2/5: Tests schreiben

● Rechnungsmaske                                  [ Öffnen ]
  arbeitet seit 3 min · Bash · ▸ Rechnungslauf · rechnungs-app › neue-maske · sonnet-5-5
  Abschnitt: Umsetzung · Schritt 3/4: Eingabefelder prüfen
  „Bau mir die Eingabemaske für Rechnungen“

○ Blog-Layout  (diese Sitzung)                    [ Ruhig stellen ]
  wartet auf dich seit 2 min · ▸ Kundenportal · website › blog · opus-5-5
  Abschnitt: Feinschliff · Stand: Das neue Layout ist online.

◐ Datenimport                         [ Ruhig stellen ] [ Öffnen ]
  läuft im Hintergrund seit 4 min · Testlauf Import · kundendaten › import · sonnet-5-5

· notizen
  ruhig seit 40 min · haiku-5-5
```

*Beispiel mit erfundenen Projekten.*

Jeder Eintrag zeigt:

- **den Namen der Sitzung**, so wie er in der Seitenleiste der Desktop-App steht (oder wie du ihn mit
  `/rename` gesetzt hast); dahinter Projekt › Zweig, damit du auch gleich benannte Sitzungen auseinanderhältst.
  Hat eine Sitzung noch keinen Namen, steht dort Projekt › Zweig.
- **den Abschnitt**: das Kapitel, in dem Claude gerade arbeitet, und den laufenden Schritt der Aufgabenliste
  („Schritt 2/5: Tests schreiben“). Läuft kein Schritt, steht dort der Stand der Sitzung: der Satz, den
  die App als Status in ihrer Seitenleiste zeigt.
- **den Knopf „Öffnen“**: ein Druck, und die Desktop-App springt in diese Sitzung, damit du dort
  weitermachst. Braucht die Sitzung dich, ist der Knopf hervorgehoben.
- **den Knopf „Ruhig stellen“** bei Sitzungen, die auf dich warten (○ oder ◐): ein Druck, und die Sitzung
  wird blass („ruhig gestellt“), bis sie wieder arbeitet. Mit „Zeigen“ holst du sie sofort zurück.
  In einem schmalen Panel heißt der Knopf kurz „Ruhig“.

| Zeichen | Bedeutung |
|---|---|
| ◆ | Die Sitzung braucht dich: eine Frage an dich, eine offene Freigabe, oder ein Werkzeug läuft seit über einer Minute |
| ● | Claude arbeitet, mit dem Werkzeug, das gerade läuft |
| ◐ | Läuft im Hintergrund weiter: Der Zug ist zu Ende, aber ein Befehl, ein Subagent oder ein geplanter Weckruf der Sitzung läuft noch, und sie meldet sich danach selbst. Du bist noch nicht dran |
| ○ | Fertig, wartet auf deine nächste Eingabe |
| · | Wartet schon lange (blass) |

Eine Sitzung nur zu öffnen oder in der Desktop-App anzuklicken ist kein neuer Zug: Sie behält die Zeit
ihrer letzten Antwort und bleibt blass, wenn sie es vorher war. ○ zeigt sie erst wieder, wenn Claude darin
gearbeitet hat.

Oben steht die Zusammenfassung, dazu kommt eine kurze Zeile in der Statusleiste („Radar 4 · 1 braucht dich“).
Wer dich braucht, steht immer oben. `/sitzungsradar` schreibt dieselbe Übersicht in den Chat, mit dem Link
zum Öffnen unter jeder Sitzung.

## Projekte (seit 0.3.0)

Über den Sitzungen steht der Bereich **PROJEKTE**: jedes Projekt mit seinem Status, der Frist in Worten
(„noch 10 Tage“, gelb ab drei Tagen vorher, rot wenn vorbei), dem Stand und den Sitzungen, die gerade daran
arbeiten. Der Name des Projekts leuchtet in der Farbe seiner dringendsten Sitzung. Jede Sitzung trägt
hinter ihrem Zustand das Projekt, zu dem sie zählt (`▸ Kundenportal`).

Die Projekte stehen in einer kleinen Datei, `~/.claude/sitzungsradar/projekte.json` (im eigenen Ordner,
wenn du einen eingestellt hast). Das Radar liest sie nur und schreibt nie hinein. Gibt es weder die Datei
noch eine zugeordnete Sitzung, fehlt der Bereich, und das Panel sieht aus wie bisher.

```json
{
  "v": 1,
  "projekte": [
    {
      "name": "Kundenportal",
      "status": "Pilot",
      "bis": "2027-01-25",
      "stand": "Anmeldung steht, Zahlung fehlt",
      "merkmale": ["portal-web", "shop-relaunch"]
    },
    { "name": "Rechnungslauf", "status": "läuft", "merkmale": ["rechnungs-app"] },
    { "name": "Lagerapp", "status": "ruht" }
  ]
}
```

*Beispiel mit erfundenen Projekten.* Nur `name` ist Pflicht. `status` und `stand` sind freier Text,
`bis` ist ein Datum (JJJJ-MM-TT). `id` (nicht im Beispiel) ist die Kennung eines Claude-Projekts, falls
du eines hast; dann ordnet das Radar dessen Sitzungen sicher zu, auch wenn der Name abweicht. Ist die Datei kaputt, sagt das Panel, was nicht stimmt, und zeigt die
Sitzungen trotzdem.

Zu welchem Projekt eine Sitzung zählt, entscheidet das Radar in dieser Reihenfolge:

1. **Von Hand:** `/sitzungsradar projekt Kundenportal` in der Sitzung. Das gilt, bis du es änderst, auch
   nach einem Neustart. `/sitzungsradar projekt -` heißt „zu keinem Projekt“, `/sitzungsradar projekt`
   ohne Namen gibt die Sitzung wieder der Automatik.
2. **Claude-Projekt:** Läuft die Sitzung in einem Projekt von Claude Code, nimmt das Radar dessen Kennung
   und Namen. Passt die Kennung (`id`) oder der Name zu einem Eintrag in `projekte.json`, gilt dieser.
3. **Merkmale:** Kommt der Name des Projekts oder eines seiner `merkmale` im Namen der Sitzung, im Repo oder
   im Zweig vor, zählt die Sitzung dazu. Groß- und Kleinschreibung, Leer- und Satzzeichen zählen dabei nicht.

## Voraussetzungen

- Claude Code im Terminal oder in der Claude-Desktop-App. Getestet mit Claude Code 2.1.335 auf macOS.
- Sonst nichts: keine Abhängigkeiten, kein Netzzugang, kein Konto.

## Installieren

### Weg 1: direkt aus GitHub (empfohlen, mit Updates)

In einer Terminal-Sitzung von Claude Code, an der Eingabe:

```
/plugin install sitzungsradar --marketplace sdaum1909/sitzungsradar
```

Aus einer Shell:

```bash
claude plugin install sitzungsradar --marketplace sdaum1909/sitzungsradar
```

In der Claude-Desktop-App: neben dem Eingabefeld auf **+** → **Plugins** → **Marketplace hinzufügen**
mit `sdaum1909/sitzungsradar` → **Plugin hinzufügen**.

### Weg 2: als Download

Für Rechner ohne GitHub-Zugang, zum Prüfen vor dem Einsatz oder zum Weitergeben im Team.

1. Lade [`sitzungsradar.zip`](https://github.com/sdaum1909/sitzungsradar/releases/latest/download/sitzungsradar.zip)
   und [`SHA256SUMS.txt`](https://github.com/sdaum1909/sitzungsradar/releases/latest/download/SHA256SUMS.txt)
   aus dem [neuesten Release](https://github.com/sdaum1909/sitzungsradar/releases/latest) in denselben Ordner.
2. Prüfe die Datei. Die Ausgabe muss `sitzungsradar.zip: OK` lauten:

   ```bash
   shasum -a 256 -c SHA256SUMS.txt
   ```

   Unter Windows (PowerShell) vergleichst du den Wert von
   `Get-FileHash sitzungsradar.zip -Algorithm SHA256` mit der Zeile in `SHA256SUMS.txt`.
3. Entpacke das Archiv an einen festen Platz, zum Beispiel nach `~/claude-plugins`, und installiere
   von dort. Das Archiv enthält einen Ordner `sitzungsradar`:

   ```bash
   unzip sitzungsradar.zip -d ~/claude-plugins
   claude plugin install sitzungsradar --marketplace ~/claude-plugins/sitzungsradar
   ```

   Unter Windows (PowerShell, noch nicht getestet):

   ```powershell
   Expand-Archive sitzungsradar.zip -DestinationPath $HOME\claude-plugins
   claude plugin install sitzungsradar --marketplace $HOME\claude-plugins\sitzungsradar
   ```

**Lass den Ordner stehen.** Claude Code liest das Plugin bei jedem Start aus diesem Ordner. Fehlt er,
meldet `claude plugin list` „failed to load“. Hast du ihn verschoben oder gelöscht, entfernst du den
alten Eintrag mit `claude plugin marketplace remove sitzungsradar` und wiederholst Schritt 3.

Updates kommen auf diesem Weg nicht von selbst. Für eine neue Version lädst und prüfst du das neue
Archiv, entpackst es an denselben Platz (`unzip -o sitzungsradar.zip -d ~/claude-plugins`, unter
Windows `Expand-Archive … -Force`) und führst die beiden Befehle unter
[Aktualisieren](#aktualisieren-und-entfernen) aus.

### Nach der Installation

Starte eine neue Sitzung. Das Panel öffnet sich dann von selbst, wenn Platz ist. Sonst holst du es
mit `/sitzungsradar`.

Das Radar sieht nur Sitzungen, in denen es selbst läuft. Beide Wege installieren es für deinen
Benutzer, damit ist es in jeder Sitzung dabei.

Meldet die Installation „4 userConfig options not yet set“, kannst du das übergehen:
jede Einstellung hat einen Standardwert.

## Einstellungen

| Schlüssel | Einstellung | Standard | Wirkung |
|---|---|---|---|
| `zeige_auftrag` | Letzten Auftrag zeigen | an | Zeigt unter jeder Sitzung den Anfang deiner letzten Eingabe |
| `ruhig_ab_minuten` | Ruhig ab (Minuten) | 15 | Ab wann eine wartende Sitzung blass gezeigt wird |
| `beim_start_oeffnen` | Panel beim Start öffnen | an | Öffnet das Panel in jeder neuen Sitzung |
| `ordner` | Ordner für die Herzschläge | leer | Leer heißt `~/.claude/sitzungsradar`. Nimm sonst einen eigenen, leeren Ordner. Alle Sitzungen müssen denselben nutzen |

Ändern kannst du sie jederzeit in Claude Code mit `/plugin configure sitzungsradar@sitzungsradar`,
oder aus einer Shell:

```bash
echo '{"ruhig_ab_minuten": "30"}' | claude plugin configure sitzungsradar@sitzungsradar --values-stdin
```

Die Änderung gilt ab der nächsten Sitzung.

## Aktualisieren und entfernen

```bash
claude plugin marketplace update sitzungsradar
claude plugin update sitzungsradar@sitzungsradar
```

Das Update gilt ab der nächsten Sitzung. Was sich je Version geändert hat, steht im [CHANGELOG](CHANGELOG.md).

Entfernen:

```bash
claude plugin uninstall sitzungsradar@sitzungsradar
claude plugin marketplace remove sitzungsradar
```

Der Ordner `~/.claude/sitzungsradar/` mit den Herzschlag-Dateien bleibt dabei stehen, beim Download-Weg
auch `~/claude-plugins/sitzungsradar/`. Beide kannst du danach von Hand löschen.

## So funktioniert es

Jede Sitzung, in der das Sitzungsradar läuft, schreibt alle 20 Sekunden und bei jedem Wechsel
(Auftrag gestartet, Werkzeug läuft, fertig) eine kleine Datei nach `~/.claude/sitzungsradar/`.
Jedes Panel liest diesen Ordner alle 5 Sekunden. Beendete Sitzungen verschwinden sofort,
abgestürzte nach drei Minuten Stille. Alte Dateien räumt das Radar selbst weg, aber nur seine eigenen:
Andere Dateien im Ordner fasst es nie an.

Name, Kapitel, Schritt und Stand liest jede Sitzung aus ihrem eigenen Protokoll, beim Start einmal von hinten
und danach nur die neuen Zeilen. Wechselt sie das Kapitel oder hakt einen Schritt ab, steht das sofort
in ihrer Datei.

Ob nach einem Zug noch etwas im Hintergrund läuft, sagt Claude Code selbst: Am Ende jedes Zugs nennt es
die laufenden Hintergrundaufgaben und geplanten Weckrufe der Sitzung. Das Radar übernimmt davon nur
die Beschreibung der ersten Aufgabe und die Anzahl.

Startet eine Sitzung neu, etwa weil du sie in der Desktop-App anklickst, übernimmt sie die Zeit aus ihrer
alten Datei. Fehlt die, nimmt sie die Zeit der letzten Antwort in ihrem Protokoll. „Ruhig stellen“ legt
neben die Datei der Sitzung eine zweite, `<Kennung>.ruhig`, mit dem Zeitpunkt ihres letzten Wechsels.
Alle Panels auf deinem Rechner sehen diese Marke. Sie gilt, bis die Sitzung einen neuen Zustand meldet;
danach räumt das Radar sie weg.

`projekte.json` liest jedes Panel zusammen mit den Herzschlägen, also auch alle 5 Sekunden; eine Änderung
siehst du darum sofort. Die Datei darf ein Verweis (Symlink) auf eine Datei an anderer Stelle sein, etwa
auf eine Liste, die du woanders pflegst. Die Zuordnung von Hand und das Claude-Projekt schreibt jede
Sitzung in ihre eigene Datei, so sehen alle Panels dasselbe.

## Datenschutz

Alles bleibt auf deinem Rechner. Das Sitzungsradar sendet nichts ins Netz und ruft kein Modell auf;
das Manifest gibt ihm keinen einzigen Netzwerk-Host frei (`"network": { "hosts": [] }`).
In den Dateien stehen Projektname, Ordner, Name des Worktrees, Modell, Oberfläche (etwa Terminal oder Desktop-App),
Zustand, das laufende Werkzeug und ob es auf deine Freigabe wartet, die Beschreibung der Arbeit, die im
Hintergrund weiterläuft, der Name der Sitzung,
ihr Kapitel, Schritt und Stand (je höchstens 80 Zeichen), die Kennung für den Sprung und, wenn du es
nicht abschaltest, die ersten 140 Zeichen deiner letzten Eingabe. Schalte „Letzten Auftrag zeigen“
aus, wenn du das nicht willst; dann schreibt das Radar die Eingabe auch nicht mehr in die Datei.
Für Name, Kapitel, Schritt, Stand und die Zeit ihrer letzten Antwort liest jede Sitzung ihr eigenes Protokoll
auf deinem Rechner und übernimmt daraus nur diese Angaben. Eine Ruhig-Marke enthält nur die Kennung der
Sitzung und einen Zeitpunkt. Seit 0.3.0 kommen zwei Angaben dazu: das Projekt, dem du die Sitzung von Hand
zugeordnet hast, und Kennung und Name des Claude-Projekts, in dem sie läuft. Den Namen liest das Radar aus
dem Systemprompt der eigenen Sitzung, und nur diese eine Zeile; den Prompt selbst ändert es nicht.

Das Radar startet genau zwei Programme: `rm -- <Datei>` für die eigenen Dateien beendeter oder seit
24 Stunden stiller Sitzungen sowie für überholte Ruhig-Marken und, wenn du „Öffnen“ drückst, `open <Link>` (macOS) bzw.
`rundll32 url.dll,FileProtocolHandler <Link>` (Windows). Aus der Umgebung liest es nur `HOME` (für den
Standardordner), `CLAUDE_CODE_HOST_SESSION_ID` (die Kennung der Desktop-Sitzung für den Sprung) und
`CLAUDE_PROJECT_UUID` (die Kennung des Claude-Projekts, wenn die Sitzung in einem läuft).

Lies den Quelltext, bevor du ein Plugin installierst. Das gilt für jedes Plugin, auch für dieses.
Das ganze Verhalten steht in [`hooks/register.tsx`](hooks/register.tsx).

## Grenzen

- Eine offene Freigabe zeigt das Radar drei Sekunden, nachdem Claude Code sie dir vorgelegt hat. Fragt
  ein Werkzeug selbst nach, ohne Freigabe von Claude Code, schließt das Radar darauf erst, wenn es länger
  als eine Minute läuft. Ein langer Testlauf zeigt darum ebenfalls ◆.
- ◐ zeigt das Radar nur, wenn der Zug ohne Abschluss-Zusammenfassung endet. Endet er mit einer, gilt der
  Prozess als fertig, und du siehst ○, auch wenn noch etwas läuft.
- Stoppst du eine Hintergrundaufgabe von Hand und die Sitzung meldet sich danach nicht, bleibt ◐ stehen, bis
  die Sitzung nach der Ruhezeit blass wird. Ein dauerhaft laufender Prozess, etwa ein Entwicklungsserver,
  hält ◐ ebenso. Wartet die Hintergrundaufgabe selbst auf dich (etwa auf Touch ID), sieht das Radar das nicht.
- Sitzungen ohne Sitzungsradar sieht das Panel nicht.
- „Ruhig stellen“ gilt für alle Panels auf diesem Rechner, nicht nur für das, in dem du drückst.
- Öffnest du eine Sitzung, die über 24 Stunden still war, ist ihre alte Datei schon weggeräumt. Dann nimmt
  das Radar die Zeit der letzten Antwort aus dem Protokoll. Findet es dort keine, gilt die Sitzung ab jetzt
  als wartend und wird nach der Ruhezeit blass.
- Der Knopf „Öffnen“ springt nur in Sitzungen der Claude-Desktop-App. Geprüft auf macOS; unter Windows
  ist der Weg eingebaut, aber noch nicht getestet.
- Kapitel, Aufgabenliste und Stand führt die Desktop-App. In einer Terminal-Sitzung siehst du Projekt und
  Zustand, einen Namen erst nach `/rename`. Setzt eine Sitzung weder Kapitel noch Aufgabenliste, bleibt
  ihre Abschnittszeile leer.
- Das Radar sieht nur Sitzungen auf diesem Rechner. Laufen die Unterhaltungen eines Projekts in der Cloud
  (claude.ai/code), steht das Projekt mit „keine Sitzung auf diesem Mac“ da. Status, Frist und Stand kommen
  dann nur aus `projekte.json`, und die musst du (oder ein anderes Werkzeug) aktuell halten.
- Den Namen eines Claude-Projekts kennt das Radar erst ab dem ersten Auftrag in der Sitzung. Bis dahin steht
  dort „Claude-Projekt“ mit dem Anfang der Kennung, außer `projekte.json` nennt diese Kennung als `id`.
- Ein Merkmal, das zu allgemein ist (etwa „app“), ordnet zu viele Sitzungen zu. Merkmale unter drei Zeichen
  übergeht das Radar.
- Die Oberfläche ist deutsch.

## Fehler melden und mitmachen

- Fehler und Wünsche: [Issue anlegen](https://github.com/sdaum1909/sitzungsradar/issues/new/choose).
  Nenne die Version von Claude Code (`claude --version`), dein System und ob du im Terminal oder in der
  Desktop-App arbeitest.
- Sicherheitslücken bitte nicht öffentlich, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.
- Selbst prüfen: `claude plugin validate .` und `claude plugin test .` im Ordner des Plugins.
  Die Tests stehen in [`hooks/sitzungsradar.test.tsx`](hooks/sitzungsradar.test.tsx).

## In English

**Sitzungsradar** ("session radar") is a free, open-source (MIT) plugin for Claude Code. It adds a panel
that lists every running Claude Code session across all your projects: its name, the chapter and
task-list step it is working on, and whether it is working (●), waiting on its own background work
such as a command, subagent or scheduled wake-up (◐), waiting for you (○), needs you (◆: a
question, a pending permission prompt, or a tool running for over a minute) or idle (·). An **Öffnen**
("open") button jumps straight into that session in the Claude desktop app. **Ruhig stellen** ("mute")
greys out a session that is waiting for you until it works again, and **Zeigen** ("show") brings it back.
Opening or clicking a session in the app does not count as activity: it keeps the time of its last reply.
Since 0.3.0 a **PROJEKTE** ("projects") section above the sessions lists your projects with status, deadline,
current state and the sessions working on them. Projects come from `~/.claude/sitzungsradar/projekte.json`
(read-only); a session joins a project by `/sitzungsradar projekt <name>`, by the Claude Code project it runs
in, or by keywords (`merkmale`) found in its title, repo or branch. Project conversations that run in the
cloud are not visible. Everything stays on your
machine: no network access, no model calls. The interface is in German.

```bash
claude plugin install sitzungsradar --marketplace sdaum1909/sitzungsradar
```

Or download `sitzungsradar.zip` from the [latest release](https://github.com/sdaum1909/sitzungsradar/releases/latest),
verify it with `shasum -a 256 -c SHA256SUMS.txt`, unzip it to a permanent place and install from there:
`unzip sitzungsradar.zip -d ~/claude-plugins`, then
`claude plugin install sitzungsradar --marketplace ~/claude-plugins/sitzungsradar`.
Keep that folder: Claude Code loads the plugin from it on every start.

**What it reads, writes and runs.** Each session writes one small JSON status file to
`~/.claude/sitzungsradar/`: project name, working folder, worktree name, model, surface (such as
terminal or desktop app), state, the running tool, a short description of background work, the session's title, chapter, step and status line, the desktop session
ID, and, unless you turn it off, the first 140 characters of your last prompt. Muting a session writes a
second file, `<id>.ruhig`, holding only the session ID and a timestamp. Since 0.3.0 the status file also holds the project you assigned by hand and the
ID and name of the Claude Code project the session runs in. It reads its own session
transcript for title, chapter, step and the time of its last reply, the one line of its own system prompt
that names the Claude Code project, `projekte.json`, and the environment variables `HOME`,
`CLAUDE_CODE_HOST_SESSION_ID` and `CLAUDE_PROJECT_UUID`. It runs two commands: `rm -- <file>` to delete its own status files of
sessions that ended or have been silent for 24 hours and stale mute files, and `open <link>` (macOS) or
`rundll32 url.dll,FileProtocolHandler <link>` (Windows) when you press **Öffnen**, with a link of the form
`claude://code/continue?session=<id>`. It never touches other files in that folder. It has no network
access (`network.hosts` is empty) and makes no model calls.

## Lizenz

MIT, siehe [LICENSE](LICENSE). © 2026 1000deals.de GmbH · [BuildMySoftware](https://buildmysoftware.de)
