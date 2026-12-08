#!/usr/bin/env python3
"""Musterscan des Sitzungsradars: sucht Geheimnisse, E-Mail-Adressen, IP-Adressen, lokale Hostnamen,
persönliche Pfade und Geheimnisdateien. Läuft vor jedem Push und in der Abnahme (tests/abnahme.sh).

    python3 tests/musterscan.py                  alle Dateien, die git sieht (getrackt und neu, ohne .gitignore)
    python3 tests/musterscan.py --verlauf        dazu die Commit-Nachrichten von HEAD
    python3 tests/musterscan.py --zip PAKET.zip  die Dateien in einem ZIP
    python3 tests/musterscan.py --nur pfad,geheimnis,geheimnisdatei

Namen: MUSTERSCAN_SPERRWORTE nennt eine Datei außerhalb des Repos mit einem Wort je Zeile (etwa Namen,
die nicht im Repo stehen dürfen). Ohne diese Datei prüft der Scan keine Namen und sagt das.
Der eigene Rechnername wird immer gesucht, aber nie ausgegeben.
Ausgabe: je Fund „TREFFER <kategorie> <ort>“ ohne den Fundtext, am Ende „GEPRUEFT …“. Exit 1 bei Funden.
Eine Zeile mit „musterscan: ok“ gilt als geprüfte Ausnahme.
"""
import argparse
import os
import re
import socket
import subprocess
import sys
import zipfile

MUSTER = {
    "geheimnis": [
        r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----",
        r"\bAKIA[0-9A-Z]{16}\b",
        r"\bgh[pousr]_[A-Za-z0-9]{36,}",
        r"\bgithub_pat_[A-Za-z0-9_]{40,}",
        r"\bsk-ant-[A-Za-z0-9_-]{20,}",
        r"\bsk-(?:proj-)?[A-Za-z0-9]{32,}",
        r"\bxox[abposr]-[A-Za-z0-9-]{10,}",
        r"\bAIza[0-9A-Za-z_-]{35}\b",
        r"\b(?:npm|pypi)_[A-Za-z0-9]{36,}",
    ],
    "email": [r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}"],
    "ip": [r"(?<![0-9.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![0-9.])"],
    "host": [r"\b[A-Za-z0-9-]+\.(?:local|lan|internal|intranet|fritz\.box|home\.arpa)\b"],
    "pfad": [r"/Users/[A-Za-z]", r"/home/[A-Za-z]", r"\b[A-Za-z]:\\+Users\\+[A-Za-z]"],
}
# Erlaubt: die Absender-Kennung in Co-Authored-By und die Schleifen-Adressen.
ERLAUBT = {
    "email": re.compile(r"(?:noreply@anthropic\.com|noreply@github\.com|[A-Za-z0-9._%+-]+@users\.noreply\.github\.com)", re.I),
    "ip": re.compile(r"(?:127\.0\.0\.1|0\.0\.0\.0)"),
}
GEHEIMNISDATEI = re.compile(
    r"(?:^|/)(?:\.env(?:\.[^/]+)?|[^/]+\.env|zugaenge\.json|credentials\.json|settings\.local\.json"
    r"|id_rsa[^/]*|id_ed25519[^/]*|[^/]+\.(?:pem|key|p12|pfx))$"
)
ALLE = ["geheimnis", "geheimnisdatei", "email", "ip", "host", "pfad", "name"]


def ip_echt(text):
    return all(0 <= int(teil) <= 255 for teil in text.split("."))


def regeln(kategorien):
    """Liefert [(kategorie, regex)] und einen Hinweis, was nicht geprüft wird."""
    liste, hinweise = [], []
    for kat in kategorien:
        for m in MUSTER.get(kat, []):
            liste.append((kat, re.compile(m)))
    if "host" in kategorien:
        rechner = socket.gethostname().split(".")[0]
        if len(rechner) >= 4 and rechner.lower() != "localhost":
            liste.append(("host", re.compile(r"(?<![A-Za-z0-9-])" + re.escape(rechner) + r"(?![A-Za-z0-9-])", re.I)))
    if "name" in kategorien:
        datei = os.environ.get("MUSTERSCAN_SPERRWORTE", "")
        worte = []
        if datei:
            try:
                with open(datei, encoding="utf-8") as f:
                    worte = [z.strip() for z in f if z.strip() and not z.startswith("#")]
            except OSError:
                hinweise.append("Sperrwortliste aus MUSTERSCAN_SPERRWORTE nicht lesbar, Namen nicht geprüft")
        else:
            hinweise.append("keine Sperrwortliste (MUSTERSCAN_SPERRWORTE), Namen nicht geprüft")
        if worte:
            liste.append(("name", re.compile(r"\b(?:" + "|".join(map(re.escape, worte)) + r")\b", re.I)))
            hinweise.append("Sperrwortliste mit %d Worten geprüft" % len(worte))
    return liste, hinweise


def zeilen_pruefen(ort, text, liste, funde):
    n = 0
    for nr, zeile in enumerate(text.splitlines(), 1):
        n += 1
        if "musterscan: ok" in zeile:
            continue
        for kat, rx in liste:
            for treffer in rx.finditer(zeile):
                t = treffer.group(0)
                if kat in ERLAUBT and ERLAUBT[kat].fullmatch(t):
                    continue
                if kat == "ip" and not ip_echt(t):
                    continue
                funde.append("TREFFER %s %s:%d" % (kat, ort, nr))
                break
    return n


def inhalt(daten):
    """Text oder None für Binärdateien."""
    if b"\0" in daten[:8192]:
        return None
    return daten.decode("utf-8", errors="replace")


def main():
    ap = argparse.ArgumentParser(description="Musterscan des Sitzungsradars")
    ap.add_argument("--zip", help="statt der Repo-Dateien die Dateien in diesem ZIP prüfen")
    ap.add_argument("--verlauf", action="store_true", help="auch die Commit-Nachrichten von HEAD prüfen")
    ap.add_argument("--nur", help="Kategorien mit Komma: " + ",".join(ALLE))
    ap.add_argument("wurzel", nargs="?", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    a = ap.parse_args()
    kategorien = a.nur.split(",") if a.nur else ALLE
    liste, hinweise = regeln(kategorien)
    funde, quellen, zeilen = [], 0, 0

    if a.zip:
        with zipfile.ZipFile(a.zip) as z:
            for name in z.namelist():
                if name.endswith("/"):
                    continue
                quellen += 1
                if "geheimnisdatei" in kategorien and GEHEIMNISDATEI.search(name):
                    funde.append("TREFFER geheimnisdatei %s" % name)
                text = inhalt(z.read(name))
                if text is not None:
                    zeilen += zeilen_pruefen(name, text, liste, funde)
    else:
        wurzel = os.path.realpath(a.wurzel)
        namen = subprocess.run(["git", "-C", wurzel, "ls-files", "-z", "-co", "--exclude-standard"],
                               check=True, capture_output=True).stdout.decode("utf-8").split("\0")
        for name in sorted(n for n in namen if n):
            pfad = os.path.join(wurzel, name)
            if not os.path.isfile(pfad) or os.path.islink(pfad):
                continue
            quellen += 1
            if "geheimnisdatei" in kategorien and GEHEIMNISDATEI.search(name):
                funde.append("TREFFER geheimnisdatei %s" % name)
            with open(pfad, "rb") as f:
                text = inhalt(f.read())
            if text is not None:
                zeilen += zeilen_pruefen(name, text, liste, funde)
        if a.verlauf:
            log = subprocess.run(["git", "-C", wurzel, "log", "--format=@@@%h%n%B", "HEAD"],
                                 check=True, capture_output=True).stdout.decode("utf-8", errors="replace")
            for block in log.split("@@@")[1:]:
                kopf, _, nachricht = block.partition("\n")
                quellen += 1
                zeilen += zeilen_pruefen("commit " + kopf, nachricht, liste, funde)

    for f in funde:
        print(f)
    for h in hinweise:
        print("HINWEIS " + h)
    print("GEPRUEFT %d Quellen, %d Zeilen, %d Funde; Kategorien: %s" % (quellen, zeilen, len(funde), ", ".join(kategorien)))
    return 1 if funde else 0


if __name__ == "__main__":
    sys.exit(main())
