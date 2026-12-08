#!/usr/bin/env bash
# Abnahme des Sitzungsradars: Manifeste, Version, Tests, Paket und Musterscan.
#
#   tests/abnahme.sh               alle Prüfpunkte, Tabelle nach <Arbeitsordner>/ABNAHME.md
#   tests/abnahme.sh --ablegen     dazu Bericht nach docs/intern/ABNAHME-<JJJJMMTT>-<Version>.md (überschreibt nie)
#   tests/abnahme.sh --ci          für GitHub Actions: Claude Code muss im PATH liegen
#   tests/abnahme.sh --arbeit DIR  Arbeitsordner vorgeben (Paket, Rohausgaben, ABNAHME.md)
#
# Claude Code: CLAUDE_BIN, sonst `claude` im PATH, sonst die Desktop-App unter macOS.
# Namen prüft der Musterscan nur mit MUSTERSCAN_SPERRWORTE (siehe tests/musterscan.py).
# Exit 0, wenn kein Prüfpunkt FAIL ist. Läuft mit bash 3.2 (macOS) und bash 5 (Linux), braucht git und python3.
set -u

wurzel="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$wurzel" || exit 2

ablegen=0; ci=0; arbeit=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ablegen) ablegen=1; shift ;;
    --ci) ci=1; shift ;;
    --arbeit) [ $# -ge 2 ] || { echo "--arbeit braucht einen Ordner" >&2; exit 2; }; arbeit="$2"; shift 2 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "unbekannte Option: $1" >&2; exit 2 ;;
  esac
done
[ -n "$arbeit" ] || arbeit="$(mktemp -d /tmp/sitzungsradar-abnahme-XXXXXX)"
mkdir -p "$arbeit" || exit 2

# ---------------------------------------------------------------- Werkzeug

tilde='~'
bereinigen() {  # keine persönlichen Pfade in Belegen: Repo-Wurzel wird ., das Heimatverzeichnis ~
  local t="$1"
  t="${t//"$wurzel"/.}"
  [ -n "${HOME:-}" ] && [ "$HOME" != "/" ] && t="${t//"$HOME"/$tilde}"
  printf '%s' "$t"
}

zeilen=(); fails=0; gelb=0; nr=0
eintrag() {  # Prüfpunkt, Ergebnis (PASS/GELB/FAIL), Beleg
  local beleg
  nr=$((nr+1))
  beleg="$(bereinigen "$3" | tr '\n' ' ' | sed 's/|/\\|/g; s/  */ /g; s/ $//')"
  zeilen+=("| $nr | $1 | $2 | $beleg |")
  case "$2" in FAIL*) fails=$((fails+1)) ;; GELB*) gelb=$((gelb+1)) ;; esac
  printf '%-3s %-42s %-5s %s\n' "$nr" "$1" "$2" "$beleg"
}

json() {  # Datei, Schlüsselpfad mit Punkten (Listenplatz als Zahl) -> Wert, Listen und Objekte als JSON
  python3 - "$1" "$2" <<'PY' 2>/dev/null
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    d = json.load(f)
for k in [x for x in sys.argv[2].split(".") if x]:
    if isinstance(d, list):
        d = d[int(k)] if int(k) < len(d) else None
    elif isinstance(d, dict):
        d = d.get(k)
    else:
        d = None
    if d is None:
        break
print("" if d is None else (json.dumps(d, ensure_ascii=False) if isinstance(d, (list, dict)) else d))
PY
}

changelog_version() { sed -n 's/^## \[\{0,1\}\([0-9][0-9.]*\).*/\1/p' | head -1; }

pruefsumme() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

zip_inhalt() {  # je Datei im ZIP: Name, CRC, Größe (ohne Ordnereinträge)
  python3 -c 'import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
for i in sorted(z.infolist(), key=lambda i: i.filename):
    if not i.is_dir():
        print("%s %08x %d" % (i.filename, i.CRC, i.file_size))' "$1"
}

finde_claude() {
  if [ -n "${CLAUDE_BIN:-}" ]; then
    [ -x "$CLAUDE_BIN" ] && printf '%s' "$CLAUDE_BIN"
    return 0
  fi
  if command -v claude >/dev/null 2>&1; then command -v claude; return 0; fi
  [ "$ci" -eq 1 ] && return 0
  # Desktop-App unter macOS: die neueste mitgelieferte Version
  ls -d "$HOME/Library/Application Support/Claude/claude-code/"*/*/claude.app/Contents/MacOS/claude 2>/dev/null | sort -V | tail -1
}

claude="$(finde_claude)"
cver="nicht gefunden"
[ -n "$claude" ] && cver="$("$claude" --version 2>/dev/null | head -1 | cut -d' ' -f1)"
commit="$(git rev-parse --short HEAD)"
v_plugin="$(json .claude-plugin/plugin.json version)"
p_name="$(json .claude-plugin/plugin.json name)"
geaendert=""
[ -n "$(git status --porcelain --untracked-files=normal)" ] && geaendert="; Achtung: Arbeitsbaum hat Änderungen, die nicht im Paket sind"

echo "Abnahme Sitzungsradar $v_plugin · Commit $commit · Claude Code $cver · Arbeitsordner $(bereinigen "$arbeit")"
echo

# Pakete vorab: HEAD und, falls vorhanden, der Tag zur Version
paket="$arbeit/sitzungsradar.zip"
tag="v$v_plugin"
paket_ok=1
git archive --format=zip --prefix=sitzungsradar/ -o "$paket" HEAD 2>"$arbeit/archive.txt" || paket_ok=0
tag_da=0
git rev-parse -q --verify "refs/tags/$tag^{commit}" >/dev/null 2>&1 && tag_da=1
if [ "$tag_da" -eq 1 ]; then
  git archive --format=zip --prefix=sitzungsradar/ -o "$arbeit/sitzungsradar-$tag.zip" "$tag" 2>>"$arbeit/archive.txt" || tag_da=0
fi

# ---------------------------------------------------------------- 1 Manifeste

manifeste_pruefen() {
  python3 - <<'PY'
import json, os
fehler = []
def lade(p):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        fehler.append("%s nicht lesbar (%s)" % (p, type(e).__name__))
        return {}
pj = lade(".claude-plugin/plugin.json")
mj = lade(".claude-plugin/marketplace.json")
hj = lade("hooks/hooks.json")
name = pj.get("name")
eintraege = [e for e in (mj.get("plugins") or []) if e.get("name") == name]
if not eintraege:
    fehler.append("plugin.json-Name %s fehlt in marketplace.json" % name)
for e in eintraege:
    if os.path.realpath(e.get("source", "")) != os.path.realpath("."):
        fehler.append("marketplace.json source %s zeigt nicht auf das Repo" % e.get("source"))
module = hj.get("modules") or []
if not module:
    fehler.append("hooks/hooks.json nennt kein Modul")
for m in module:
    if not os.path.isfile(os.path.join("hooks", m)):
        fehler.append("Hook-Modul %s fehlt" % m)
if fehler:
    print("FAIL " + "; ".join(fehler))
else:
    print("PASS plugin.json, marketplace.json, hooks/hooks.json lesbar; Name %s in beiden Manifesten, source ./; Hook-Modul %s vorhanden" % (name, ", ".join(module)))
PY
}
ergebnis="$(manifeste_pruefen)"
eintrag "Manifeste lesbar und stimmig" "${ergebnis%% *}" "${ergebnis#* }"

# ---------------------------------------------------------------- 2 Version

v_log="$(changelog_version < CHANGELOG.md)"
if [ -z "$v_plugin" ] || [ "$v_plugin" != "$v_log" ]; then
  eintrag "Version gleich (Manifest, CHANGELOG, Tag)" "FAIL" "plugin.json „$v_plugin“, CHANGELOG „$v_log“ (sed über die erste Überschrift ## [x.y.z])"
elif [ "$tag_da" -eq 0 ]; then
  eintrag "Version gleich (Manifest, CHANGELOG, Tag)" "GELB" "plugin.json und CHANGELOG $v_plugin; Tag $tag fehlt in diesem Klon (git rev-parse refs/tags/$tag). Taggen macht Sven."
else
  v_tag="$(git show "$tag:.claude-plugin/plugin.json" | python3 -c 'import json, sys; print(json.load(sys.stdin).get("version", ""))')"
  v_tag_log="$(git show "$tag:CHANGELOG.md" | changelog_version)"
  t_commit="$(git rev-parse --short "$tag^{commit}")"
  if [ "$v_tag" != "$v_plugin" ] || [ "$v_tag_log" != "$v_plugin" ]; then
    eintrag "Version gleich (Manifest, CHANGELOG, Tag)" "FAIL" "HEAD $v_plugin, aber Tag $tag ($t_commit) trägt plugin.json „$v_tag“ und CHANGELOG „$v_tag_log“"
  else
    if git merge-base --is-ancestor "$tag" HEAD; then vorfahr="Vorfahr von HEAD"; else vorfahr="KEIN Vorfahr von HEAD"; fi
    if [ "$paket_ok" -eq 1 ] && [ "$(zip_inhalt "$paket")" = "$(zip_inhalt "$arbeit/sitzungsradar-$tag.zip")" ]; then
      gleich="Paketinhalt seit $tag unverändert (Name, CRC, Größe je Datei)"
    else
      gleich="Paketinhalt seit $tag GEÄNDERT, Version nicht angehoben"
    fi
    beleg="plugin.json und CHANGELOG $v_plugin; Tag $tag ($t_commit) trägt in plugin.json und CHANGELOG $v_tag; Tag ist $vorfahr; $gleich"
    case "$vorfahr $gleich" in
      *KEIN*|*GEÄNDERT*) eintrag "Version gleich (Manifest, CHANGELOG, Tag)" "GELB" "$beleg" ;;
      *) eintrag "Version gleich (Manifest, CHANGELOG, Tag)" "PASS" "$beleg" ;;
    esac
  fi
fi

# ---------------------------------------------------------------- 3 und 4 Claude Code

if [ -z "$claude" ]; then
  if [ "$ci" -eq 1 ]; then stufe="FAIL"; else stufe="GELB"; fi
  eintrag "claude plugin validate --strict" "$stufe" "Claude Code nicht gefunden (CLAUDE_BIN setzen oder claude in den PATH)"
  eintrag "Tests (claude plugin test)" "$stufe" "Claude Code nicht gefunden, Tests nicht gelaufen"
else
  aus="$("$claude" plugin validate --strict . 2>&1)"; rc=$?
  printf '%s\n' "$aus" > "$arbeit/validate.txt"
  hinweise="$(printf '%s\n' "$aus" | grep -c '❯')"
  if [ "$rc" -eq 0 ] && printf '%s\n' "$aus" | grep -q 'Validation passed'; then
    eintrag "claude plugin validate --strict" "PASS" "\`claude plugin validate --strict .\` (Claude Code $cver): „Validation passed“, Exit 0, $hinweise Hinweiszeilen ❯ (validate.txt)"
  else
    eintrag "claude plugin validate --strict" "FAIL" "\`claude plugin validate --strict .\` (Claude Code $cver): Exit $rc; $(printf '%s\n' "$aus" | grep -E '✘|rror' | head -3)"
  fi

  aus="$("$claude" plugin test . 2>&1)"; rc=$?
  printf '%s\n' "$aus" > "$arbeit/test.txt"
  n_pass="$(printf '%s\n' "$aus" | sed -n 's/^ *\([0-9][0-9]*\) pass$/\1/p' | tail -1)"
  n_fail="$(printf '%s\n' "$aus" | sed -n 's/^ *\([0-9][0-9]*\) fail$/\1/p' | tail -1)"
  if [ "$rc" -eq 0 ] && [ "${n_fail:-x}" = "0" ] && [ "${n_pass:-0}" -gt 0 ]; then
    eintrag "Tests (claude plugin test)" "PASS" "\`claude plugin test .\` (Claude Code $cver): $n_pass pass, $n_fail fail, Exit 0 (test.txt)"
  else
    eintrag "Tests (claude plugin test)" "FAIL" "\`claude plugin test .\` (Claude Code $cver): ${n_pass:-?} pass, ${n_fail:-?} fail, Exit $rc; $(printf '%s\n' "$aus" | grep -E '^\(fail\)' | head -3)"
  fi
fi

# ---------------------------------------------------------------- 5 Paket ohne Interna

if [ "$paket_ok" -eq 0 ]; then
  eintrag "Paket vollständig, ohne Interna" "FAIL" "git archive fehlgeschlagen: $(head -2 "$arbeit/archive.txt")"
else
  liste="$(zip_inhalt "$paket" | cut -d' ' -f1)"
  anzahl="$(printf '%s\n' "$liste" | grep -c .)"
  groesse="$(wc -c < "$paket" | tr -d ' ')"
  summe="$(pruefsumme "$paket")"
  fehlt=""
  for f in .claude-plugin/plugin.json .claude-plugin/marketplace.json hooks/hooks.json hooks/register.tsx \
           README.md CHANGELOG.md LICENSE SECURITY.md; do
    printf '%s\n' "$liste" | grep -qxF "sitzungsradar/$f" || fehlt="$fehlt $f"
  done
  interna="$(printf '%s\n' "$liste" | grep -E '^sitzungsradar/(\.github/|\.claude/|docs/intern/|tests/|dist/|_arbeit/|\.gitattributes$|\.gitignore$)|(^|/)(\.DS_Store|[^/]*\.log)$' | sed 's|^sitzungsradar/||' | head -5 | tr '\n' ' ')"
  beleg="\`git archive --format=zip --prefix=sitzungsradar/ HEAD\` ($commit): $anzahl Dateien, $groesse Bytes, SHA-256 $summe"
  if [ -n "$fehlt" ]; then
    eintrag "Paket vollständig, ohne Interna" "FAIL" "es fehlen:$fehlt; $beleg"
  elif [ -n "$interna" ]; then
    eintrag "Paket vollständig, ohne Interna" "FAIL" "Interna im Paket: $interna; $beleg"
  else
    eintrag "Paket vollständig, ohne Interna" "PASS" "$beleg; Pflichtinhalt da; kein .github, .claude, docs/intern, tests, dist, .gitattributes, .gitignore$geaendert"
  fi
fi

# ---------------------------------------------------------------- 6 Paket ohne persönliche Pfade und Geheimnisse

if [ "$paket_ok" -eq 1 ]; then
  aus="$(python3 tests/musterscan.py --zip "$paket" --nur pfad,geheimnis,geheimnisdatei 2>&1)"; rc=$?
  printf '%s\n' "$aus" > "$arbeit/musterscan-paket.txt"
  gep="$(printf '%s\n' "$aus" | sed -n 's/^GEPRUEFT \([^;]*\);.*/\1/p')"
  treffer="$(printf '%s\n' "$aus" | grep '^TREFFER' | head -5 | sed 's/^TREFFER //' | tr '\n' ' ')"
  if command -v gitleaks >/dev/null 2>&1; then
    rm -rf "$arbeit/paket" && mkdir -p "$arbeit/paket"
    python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$paket" "$arbeit/paket"
    gl_version="$(gitleaks version 2>/dev/null)"
    if gitleaks dir "$arbeit/paket" --no-banner --redact --log-level error >"$arbeit/gitleaks.txt" 2>&1; then
      gl="gitleaks $gl_version dir: keine Funde"; gl_rc=0
    else
      gl="gitleaks $gl_version dir: Funde (gitleaks.txt)"; gl_rc=1
    fi
  else
    gl="gitleaks nicht installiert, nur Musterscan"; gl_rc=0
  fi
  beleg="\`tests/musterscan.py --zip\` (pfad, geheimnis, geheimnisdatei): $gep; $gl"
  if [ "$rc" -ne 0 ] || [ "$gl_rc" -ne 0 ]; then
    eintrag "Paket ohne Pfade und Geheimnisse" "FAIL" "$beleg; Treffer: ${treffer:-siehe gitleaks.txt}"
  else
    eintrag "Paket ohne Pfade und Geheimnisse" "PASS" "$beleg"
  fi
else
  eintrag "Paket ohne Pfade und Geheimnisse" "FAIL" "kein Paket gebaut"
fi

# ---------------------------------------------------------------- 7 Musterscan Repo und Verlauf

aus="$(python3 tests/musterscan.py --verlauf 2>&1)"; rc=$?
printf '%s\n' "$aus" > "$arbeit/musterscan-repo.txt"
gep="$(printf '%s\n' "$aus" | sed -n 's/^GEPRUEFT \([^;]*\);.*/\1/p')"
hinweis="$(printf '%s\n' "$aus" | sed -n 's/^HINWEIS //p' | tr '\n' ' ')"
treffer="$(printf '%s\n' "$aus" | grep '^TREFFER' | head -5 | sed 's/^TREFFER //' | tr '\n' ' ')"
beleg="\`tests/musterscan.py --verlauf\` (Geheimnisse, Geheimnisdateien, E-Mail, IP, Hostnamen, Pfade, Namen) über $(git ls-files -co --exclude-standard | grep -c .) Dateien und $(git rev-list --count HEAD) Commit-Nachrichten: $gep"
if [ "$rc" -ne 0 ]; then
  eintrag "Musterscan Repo und Verlauf" "FAIL" "$beleg; Treffer: $treffer"
elif printf '%s' "$hinweis" | grep -q 'nicht geprüft'; then
  eintrag "Musterscan Repo und Verlauf" "GELB" "$beleg; $hinweis"
else
  eintrag "Musterscan Repo und Verlauf" "PASS" "$beleg; $hinweis"
fi

# ---------------------------------------------------------------- 8 Pflichtdateien und Ausschlüsse

fehlt=""
for f in README.md CHANGELOG.md LICENSE SECURITY.md .claude-plugin/plugin.json .claude-plugin/marketplace.json \
         hooks/hooks.json hooks/register.tsx hooks/sitzungsradar.test.tsx types/index.d.ts \
         tests/abnahme.sh tests/musterscan.py .github/workflows/abnahme.yml; do
  [ -f "$f" ] || fehlt="$fehlt $f"
done
[ -x tests/abnahme.sh ] || fehlt="$fehlt (tests/abnahme.sh nicht ausführbar)"
ohne_ignore=""
for d in .github tests docs/intern; do
  git check-attr export-ignore -- "$d" | grep -q ': set$' || ohne_ignore="$ohne_ignore $d"
done
lizenz="$(json .claude-plugin/plugin.json license)"
if [ -n "$fehlt" ] || [ -n "$ohne_ignore" ]; then
  eintrag "Pflichtdateien und export-ignore" "FAIL" "fehlt:${fehlt:- nichts}; ohne export-ignore:${ohne_ignore:- nichts}"
else
  eintrag "Pflichtdateien und export-ignore" "PASS" "13 Pflichtdateien da, tests/abnahme.sh ausführbar; Lizenz $lizenz; \`git check-attr export-ignore\`: .github, tests, docs/intern gesetzt"
fi

# ---------------------------------------------------------------- 9 Netz

hosts="$(json .claude-plugin/plugin.json network.hosts)"
netz="$(grep -nE 'fetch\(|XMLHttpRequest|WebSocket' hooks/register.tsx | head -3 | cut -d: -f1 | tr '\n' ' ')"
if [ "$hosts" != "[]" ] || [ -n "$netz" ]; then
  eintrag "Kein Netz" "FAIL" "plugin.json network.hosts $hosts; Netzaufrufe in hooks/register.tsx Zeile $netz"
else
  eintrag "Kein Netz" "PASS" "plugin.json network.hosts []; Suche nach fetch(, XMLHttpRequest und WebSocket in hooks/register.tsx (grep -E): 0 Treffer"
fi

# ---------------------------------------------------------------- Bericht

bericht="$arbeit/ABNAHME.md"
{
  echo "# Abnahme Sitzungsradar $v_plugin"
  echo
  echo "Datum: $(date '+%Y-%m-%d %H:%M') · Plugin: \`$p_name\` · Version: $v_plugin · Commit: $commit · Claude Code: $cver · System: $(uname -s) · Arbeitsordner: \`$(bereinigen "$arbeit")\`"
  echo
  echo "| Nr | Test | Ergebnis | Beleg |"
  echo "|---|---|---|---|"
  printf '%s\n' "${zeilen[@]}"
  echo
  echo "FAIL: $fails · GELB: $gelb · Tests: ${#zeilen[@]}"
  echo
  echo "Erzeugt mit \`tests/abnahme.sh\`. Rohausgaben (validate.txt, test.txt, musterscan-*.txt) liegen im Arbeitsordner."
} > "$bericht"

echo
echo "FAIL: $fails · GELB: $gelb · Tests: ${#zeilen[@]}"
echo "Bericht: $(bereinigen "$bericht")"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat "$bericht" >> "$GITHUB_STEP_SUMMARY"

if [ "$ablegen" -eq 1 ]; then
  mkdir -p docs/intern
  ziel="docs/intern/ABNAHME-$(date +%Y%m%d)-$v_plugin.md"
  [ -e "$ziel" ] && ziel="docs/intern/ABNAHME-$(date +%Y%m%d-%H%M)-$v_plugin.md"
  if [ -e "$ziel" ]; then
    echo "liegt schon: $ziel, nichts überschrieben" >&2
  else
    cp "$bericht" "$ziel" && echo "abgelegt: $ziel"
  fi
fi

[ "$fails" -eq 0 ]
