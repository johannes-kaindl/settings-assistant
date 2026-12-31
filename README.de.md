# Settings Assistant

> [🇬🇧 English](https://github.com/johannes-kaindl/settings-assistant/blob/main/README.md) · 🇩🇪 Deutsch

**Plugin-Einstellungen und Tastenkürzel über geprüfte Profile oder einen Chat mit einem LLM ändern — erkannte Geheimnisse bleiben draußen, vor dem Anwenden steht ein Diff, Schnappschüsse erlauben das Zurückholen.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](https://github.com/johannes-kaindl/settings-assistant/blob/main/LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](https://github.com/johannes-kaindl/settings-assistant/blob/main/LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/settings-assistant?label=release)](https://github.com/johannes-kaindl/settings-assistant/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20desktop%20%26%20mobile-7c3aed)

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/hero-clip.webp" width="800" alt="Der Einstellungs-Chat (englische Oberfläche) schlägt für ein Beispiel-Plugin zwei Änderungen mit altem und neuem Wert vor; „Apply 2 changes“ wird im Chat und noch einmal im Bestätigungs-Dialog geklickt, danach zeigt eine Notiz größere Schrift und hinterlegte Überschriften"></p>

Bitte den Einstellungs-Chat um eine Änderung, prüfe alten und neuen Wert, dann bestätige. Die Wartezeit auf das Modell ist hier gekürzt: In dieser Aufnahme dauerte sie 13,8 s, während auf demselben Rechner andere Renderläufe liefen (`qwen/qwen4-35b-a3b` in LM Studio). „Reading Comfort“ ist ein Beispiel-Plugin für diese Aufnahme; im Community-Store ist es nicht zu finden.

Einstellungen liegen als JSON-Dateien im Konfigurationsordner, und sie von Hand zu ändern geht leicht schief und lässt sich schlecht zurücknehmen. Settings Assistant schaltet einen Prüfschritt dazwischen: Du beschreibst die Änderung als Profil (oder lässt den Chat eines entwerfen), das Plugin vergleicht es mit dem aktuellen Stand, zeigt jeden Unterschied und schreibt nur, was du angehakt hast — nachdem es einen Schnappschuss gesichert hat, den du später zurückholen kannst.

## Funktionen

- **Profile als Notizen.** Ein Codeblock mit der Sprache `settings-profile` enthält die gewünschten Einstellungen. In der Leseansicht zeigt er den Live-Abgleich mit dem Ist-Stand und einen Anwenden-Knopf. Dasselbe Profil in einem anderen Vault angewendet gleicht zwei Vaults an.
- **Ein Diff vor jedem Anwenden.** Jeder Schlüssel wird zu einer Prüfzeile: wird geändert, schon so gesetzt, Schlüssel nicht gefunden, Plugin nicht installiert und so weiter. Zeilen, die etwas ändern würden, sind angehakt, alle anderen nicht. Geschrieben wird erst nach deiner Bestätigung. Das Zurückholen eines Schnappschusses nennt die betroffenen Dateien und ob sie sich seither geändert haben, keine Werte.
- **Erkannte Geheimnisse bleiben draußen.** Werte unter Namen wie `apiKey`, `token`, `password` oder `authorization` sowie Text in Schlüssel- oder Token-Form (`sk-…`, `AKIA…`, `Bearer …`) in jedem Feld bleiben aus Profilen, Chat-Kontext, gespeicherten Notizen und der API heraus. Sie erscheinen als gesperrte Zeile mit einem Knopf zu den Einstellungen des Plugins. Erkannt wird an Feldname und Schlüsselform; ein Geheimnis unter harmlosem Namen ohne erkennbares Muster fällt nicht auf. Schnappschüsse kopieren eine Datei unverändert samt Geheimnissen und bleiben in deinem Konfigurationsordner; siehe [Why secrets are left out](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/explanation-secrets.md#where-the-rule-stops) (Englisch).
- **Schnappschüsse und Zurücknehmen.** Vor jedem Schreiben werden die betroffenen Dateien gesichert. Der Befehl **Letztes Anwenden zurücknehmen** und die Schnappschuss-Liste in den Einstellungen holen sie zurück, mit einer Prüfung je Datei, ob sie sich seither geändert hat.
- **Ein Einstellungs-Chat.** Ein Chat mit deinem Modell, standardmäßig lokal (in der Seitenleiste, auf dem Handy als Tab) entwirft aus einer Frage ein Profil. Unter jeder Frage stehen die Plugins, die zurückgehaltenen Schlüssel, der Endpunkt und der ganze Prompt mit den Einstellungen, deiner aktuellen Frage und den früheren Runden des Gesprächs, die mitgehen. Dazu siehst du den rohen Profilblock. Der Chat schreibt nie von selbst. Vergangene Chats legt das Plugin in deinem Vault ab, du kannst sie wieder öffnen (ab Werk an; **Gespräche aufbewahren** auf 0 schaltet das aus).
- **Chat-Eingabe nach Wahl.** In den Einstellungen unter **Chat-Eingabe** wählst du, ob die Eingabe unten oder oben sitzt und ob Enter sendet. Der Befehl **Denken umschalten** schaltet das Denken eines Modells ein und aus, soweit das Modell es zulässt.
- **Auch Hotkeys.** Neben der `data.json` jedes Plugins kann Version 1 die `hotkeys.json` schreiben. Die übrigen Obsidian-Dateien werden gelesen und erscheinen als Zeilen „nur lesbar“.
- **Für andere Plugins.** Eine kleine, versionierte API bietet geschwärztes Lesen, einen Plan und einen Schreibweg mit eigenem Bestätigungsdialog. Siehe [`docs/API.md`](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/API.md).
- **Modellagnostisch, lokal als Vorgabe.** Kein Modellname ist fest eingebaut. Endpunkte kommen vom LLM Endpoint Manager, falls installiert, sonst aus einer lokalen Liste in den Einstellungen. API-Schlüssel dieser Liste liegen im Schlüsselbund von Obsidian, nicht in der `data.json`.
- **Zweisprachige Oberfläche.** Englisch ist kanonisch; die Oberfläche folgt der Anzeigesprache von Obsidian und bringt eine vollständige deutsche Übersetzung mit.

## Voraussetzungen

- **Obsidian 1.16.2+** (Desktop oder Mobil; der Chat ist in der Mobil-Emulation von Obsidian am Desktop gemessen, noch nicht auf einem Gerät). Die Mindestversion folgt der aktuellen öffentlichen Obsidian-Version.
- **Nur für den Chat:** ein OpenAI-kompatibler Server mit geladenem Chat-Modell, meist ein lokaler, etwa [LM Studio](https://lmstudio.ai), [Ollama](https://ollama.com) oder MLX — oder das Plugin LLM Endpoint Manager, das die Endpunkte liefert. Neu bei lokalen LLMs? Der **[Setup-Guide für lokale LLMs](https://jkaindl.de/uplink/llm-setup/)** führt dich von Server über Modell bis zum Zugriff. Profile in Notizen funktionieren ohne jedes Modell.
- **In Version 1 nicht enthalten:** Erscheinungsbild und CSS sowie das Schreiben von `app.json`, `appearance.json`, `core-plugins.json` und `community-plugins.json`. Siehe [Known limits](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-known-limits.md) (Englisch).

## Installation

### Community-Plugins

Öffne **Einstellungen → Community-Plugins → Durchsuchen**, suche nach **Settings Assistant**, installiere und aktiviere es.

### Manuell

Lade `main.js`, `manifest.json` und `styles.css` aus dem [neuesten Release](https://github.com/johannes-kaindl/settings-assistant/releases) nach `<Vault>/.obsidian/plugins/settings-assistant/` (nimm deinen Konfigurationsordner, falls er nicht `.obsidian` heißt) und aktiviere **Settings Assistant** unter **Einstellungen → Community-Plugins**.

### Aus dem Quellcode

```bash
git clone https://github.com/johannes-kaindl/settings-assistant
cd settings-assistant
npm install
npm run build   # erzeugt main.js
```

## Verwendung

1. Schreibe ein Profil in eine beliebige Notiz. Die Leseansicht zeigt dann den Abgleich:

   ````markdown
   ```settings-profile
   {
     "version": 1,
     "plugins": {
       "my-plugin": { "maxRounds": 20 }
     },
     "notes": {
       "plugins.my-plugin.maxRounds": "Kürzere Läufe auf dem Arbeitsrechner."
     }
   }
   ```
   ````

2. Drücke **N Änderung(en) anwenden**. Ein Dialog listet die Zeilen nach Datei gruppiert; hake ab, was du nicht willst, und bestätige. Ein eingeschaltetes Plugin wird ausgeschaltet, beschrieben und wieder eingeschaltet, offene Ansichten davon schließen sich. Der Befehl **Profil dieser Notiz anwenden…** tut dasselbe für den Block unter dem Cursor, sonst für den ersten.
3. Fragen statt schreiben: Führe **Seitenleiste öffnen** aus (oder nimm das Ribbon-Symbol), nenne in deiner Frage ein Plugin und lies die Antwort. Ein vorgeschlagenes Profil erscheint mit denselben Zeilen und demselben Anwenden-Knopf; **Als Profilnotiz speichern** hebt es für einen anderen Vault auf (Befehl: **Letzten Vorschlag als Profilnotiz speichern**). Den Ist-Stand eines Plugins ohne Frage speicherst du mit **Plugin-Stand als Profilnotiz speichern…**: Plugin wählen, die Notiz ist dieselbe, Geheimnisse bleiben genauso draußen.
4. Zurücknehmen: Führe **Letztes Anwenden zurücknehmen** aus oder wähle in den Einstellungen unter **Schnappschüsse** einen Schnappschuss. Eine Datei, die sich seit dem Anwenden geändert hat, wird so angezeigt und ist nicht angehakt.

<img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/apply-dialog.png" width="550" alt="Der Dialog Settings anwenden: Zeilen je Plugin gruppiert mit Häkchen, Neuladen-Hinweis, gesperrte Geheimnis-Zeile und der Knopf Apply 3 changes">

<a href="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/chat.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/thumbs/chat.png" width="380" alt="Der Einstellungs-Chat in der Seitenleiste mit einem entworfenen Profil, seinen Prüfzeilen und einem Anwenden-Knopf"></a><br><sub>Auf die Vorschau klicken für den Chat in voller Größe</sub>

<img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/history.png" width="550" alt="Der Dialog Vergangene Chats: drei abgelegte Chats mit Titel und Datum, ein Suchfeld und die Symbole zum Speichern als Notiz und zum Löschen">

<img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/restore-dialog.png" width="550" alt="Der Dialog Schnappschuss zurückholen mit einer Datei, seit dem Anwenden unverändert">

Die Anleitung [First profile](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/tutorial-first-profile.md) (Englisch) geht all das einmal Schritt für Schritt durch.

## Kommandozeile

Das Plugin meldet Befehle am Kommandozeilen-Interface von Obsidian an (in den allgemeinen Einstellungen von Obsidian einschalten; es gibt das ab Obsidian 1.12.2, dieses Plugin braucht ohnehin 1.16.2). Aufruf ist `obsidian <befehl>`, die Befehle arbeiten gegen die laufende Desktop-App und antworten auf Englisch. In einem Vault, der nicht der Standard-Vault ist, gehört `vault=<Name>` **vor** den Befehl, sonst lautet die Antwort `Error: Command … not found`. Der Exit-Code der Kommandozeile ist auch bei einem Fehler 0: Ein Fehler ist eine Zeile, die mit `Error: ` beginnt, auf der Standardausgabe, mit `format=json` steht `"ok": false` in der Antwort.

**Über die Kommandozeile wird nichts angewendet und nichts zurückgeholt.** Die Zusage „ein Diff vor dem Anwenden“ gilt auch dort: Einstellungen werden in der App hinter ihren Dialogen geschrieben. Der eine schreibende Befehl, `export`, legt nur eine neue Notiz an. Den Chat gibt es dort nicht.

| Befehl | Parameter | Was er tut |
|---|---|---|
| `settings-assistant:status` | | Nennt die Befehle, die Schreibstufe, die Orte und die Aufbewahrung |
| `settings-assistant:snapshots` | `limit=` (Standard 20) | Listet die Schnappschüsse, neueste zuerst: ID, Zeit, Herkunft, Zahl der Dateien |
| `settings-assistant:read` | genau eines von `plugin=<id>` oder `config=<name>` (`hotkeys`, `app`, `appearance`, `core-plugins`, `community-plugins`) | Liest die aktuellen Einstellungen, ohne Geheimnisse |
| `settings-assistant:plan` | genau eines von `path=`, `file=`; `block=<n>` (Standard: der erste gültige Block) | Zeigt, was das Anwenden des Profils in dieser Notiz ändern würde |
| `settings-assistant:restore` | `id=<schnappschuss>`; `dry-run` | Zeigt je Datei, was das Zurückholen brächte; ein echter Lauf antwortet `needs-review` (oder `unchanged`, wenn nichts zurückzuholen ist) |
| `settings-assistant:export` | `plugin=<id>`, `folder=<ordner>`; `dry-run` | Speichert den Ist-Stand eines Plugins als neue Profilnotiz in diesem Ordner, Geheimnisse geschwärzt; überschreibt nie. `dry-run` nennt den Zielpfad, ohne zu schreiben |

Alle Befehle nehmen `format=json` für Skripte. Antworten auf das Tragende gekürzt:

```text
$ obsidian settings-assistant:read plugin=sa-proof-probe format=json
{"ok":true,"effect":"none","data":{"target":"plugins.sa-proof-probe","exists":true,"settings":{"folder":"Exports","count":3,"server":"https://[redacted]@example.invalid/api","note":"use [redacted-token] here"},"withheld":["apiKey","note","privateKey","server"]}, …}

$ obsidian settings-assistant:plan file=demo
Block 1 of 3 in profiles/demo.md: 1 setting would change, 1 key would be added, 1 already matches, 1 secret, 1 cannot be written. Nothing was written; apply it in the app.
plugins.sa-proof-probe.folder  would change: "Exports" -> "Archive"
plugins.sa-proof-probe.count  already matches
plugins.sa-proof-probe.extra  key would be added: true
plugins.sa-proof-probe.apiKey  secret, left out
plugins.sa-proof-absent.a  plugin not installed

$ obsidian settings-assistant:restore id=2026-01-02T03-04-05 dry-run
(dry run, nothing written) Restoring snapshot 2026-01-02T03-04-05 in the app would bring back 2 files; 1 file changed since or cannot be verified and would stay unless ticked there.
.obsidian/plugins/sa-proof-probe/data.json  unchanged since the apply  (would be written back)
.obsidian/hotkeys.json  changed since  (stays unless ticked in the app, then it would be written back)
.obsidian/plugins/sa-proof-new/data.json  unchanged since the apply  (would be removed)
the app saves a safety snapshot below .obsidian/plugins/settings-assistant/snapshots first
needs a review in the app: .obsidian/hotkeys.json

$ obsidian settings-assistant:restore id=2026-01-02T03-04-05 format=json
{"ok":false,"error":{"code":"needs-review","message":"the app promises a review before \"settings-assistant:restore\" writes, so the CLI only shows what it would do: …","hint":"Apply it in the app. With dry-run the preview comes as an ordinary answer."}, …}
```

**Geheimnisse.** Felder mit geheim klingendem Namen werden nicht aufgeführt, Schlüssel und Zugangsdaten in anderen Texten ausgeblendet, `data.withheld` nennt die Stellen. In `plan` zeigt eine Zeile mit so einem Wert keinen Wert und sagt auch nicht, ob sie sich ändern würde. Die Kommandozeile ist strenger als die Prüfzeilen in der App und verbirgt auch Namen wie `key`, `passphrase` oder `webhook` (nicht in `hotkeys.json`), deshalb fehlen auch manche harmlosen Felder. Erkannt wird an Namen und Textmustern: Ein Geheimnis unter harmlosem Namen ohne erkennbares Muster, etwa im Pfad einer Web-Adresse, wird gezeigt. Die Einstellungen von Settings Assistant selbst sind nicht lesbar.

Außer `export` schreibt keiner dieser Befehle eine Datei; keiner legt einen Schnappschuss an, öffnet einen Dialog oder schaltet ein Plugin aus.

## Konfiguration

**Einstellungen → Community-Plugins → Settings Assistant**, von oben nach unten:

| Einstellung | Was sie tut |
|---|---|
| Hilfe | Öffnet die Dokumentation und den Issue-Tracker. |
| Endpunkt | Mit installiertem LLM Endpoint Manager: einen Endpunkt wählen oder den ersten erreichbaren gewinnen lassen. Ohne ihn: eine geordnete Liste OpenAI-kompatibler Server, je mit optionalem API-Schlüssel und Modell, Verbindungsstatus und Knopf **Verbindung prüfen**. Ein API-Schlüssel gehört zu dem Server, für den er eingegeben wurde: Nach einem Wechsel von Host, Port oder `http`/`https` wird er erst nach **Hier auch verwenden** gesendet. |
| Request | Die tatsächlich gesendeten Sampling-Werte, Denkstufe und das Token-Budget für die aktuelle Modellfamilie (bei einem Modellprofil des LLM Endpoint Manager steht dabei, aus welchem Profil ein Wert stammt), dazu die letzte Anfrage und Abweichungen der Sitzung. |
| Aufbewahrung | Wie viele Schnappschüsse bleiben: **Behalten von heute**, **Behalten je Tag**, **Behalten je Woche**, **Behalten je Monat**. Standard 6, 7, 4 und 6; 0 behält für den Zeitraum keinen. |
| Gespeicherte Schnappschüsse | Die Liste der Schnappschüsse, neueste zuerst. Ein Klick öffnet den Zurückholen-Dialog. |

<a href="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/settings.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/thumbs/settings.png" width="380" alt="Der Abschnitt Snapshots der Einstellungen: Aufbewahrungsfelder und die Liste der gespeicherten Schnappschüsse"></a><br><sub>Auf die Vorschau klicken für den Abschnitt in voller Größe</sub>

## Funktionsweise

Alles Fachliche steckt in einem reinen Kern ohne Obsidian-Import: ein Profil parsen, es mit den Dateien abgleichen, Geheimnisse erkennen, JSON patchen und dabei unbekannte Schlüssel, Reihenfolge und Einrückung erhalten, und entscheiden, was ein Zurückholen anfassen darf. Ein Gate hält diese Grenze, deshalb wird der Kern in reinem Node getestet.

Alle drei Eingänge — Notiz, Chat und API — liefern ein Profil und eine Herkunft an einen Schreibweg: Dateien lesen, abgleichen, den Dialog zeigen, einen Schnappschuss sichern (scheitert das, wird nichts geschrieben), jede Datei schreiben, zurücklesen und melden, was das Plugin korrigiert hat. Bei einem Fehler hält er an und bietet ein Zurückholen an, statt selbst zurückzurollen. Es läuft immer nur ein Anwenden.

Geschrieben werden nur `plugins/<id>/data.json` fremder Plugins und die `hotkeys.json`. Die eigene `data.json` des Plugins wird nie über ein Profil geschrieben, und das Plugin schaltet sich nie selbst aus oder ein.

## Dokumentation

Die Doku ist auf Englisch.

- [Documentation index](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/README.md) — alle Seiten an einem Ort.
- [Getting started: First profile](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/tutorial-first-profile.md) — von der Installation bis zur ersten angewendeten Änderung.
- [Troubleshooting](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/troubleshooting.md) — die genaue Meldung, ihre Ursache und die Abhilfe.
- [Align two vaults](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/howto-align-two-vaults.md) und [Ask the chat](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/howto-ask-the-chat.md) — Anleitungen.
- [Profile format](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-profile-format.md), [Check rows](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-check-rows.md) und [Known limits](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-known-limits.md) — Nachschlagewerk.
- [Why secrets are left out](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/explanation-secrets.md) und [Snapshots and retention](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/explanation-snapshots.md) — Hintergrund.
- [Plugin API v1](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/API.md) — für Plugin-Autoren (auf Englisch).

## Mitwirken

- [`AGENTS.md`](https://github.com/johannes-kaindl/settings-assistant/blob/main/AGENTS.md) — Architektur, Konventionen und Stolpersteine für Mitwirkende und KI-Agenten.
- [`CHANGELOG.md`](https://github.com/johannes-kaindl/settings-assistant/blob/main/CHANGELOG.md) — was sich je Release geändert hat.

## Lizenz

Code AGPL-3.0-or-later ([`LICENSE`](LICENSE)), Dokumentation CC BY-SA 4.0 ([`LICENSE-DOCS`](LICENSE-DOCS)).

## Danksagung

Aus Config Sync (MIT, xooooooooox/obsidian-config-sync) haben wir für mehrere Randfälle gelernt. Es wurde kein Code kopiert.
