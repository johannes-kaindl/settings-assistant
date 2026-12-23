# Aufnahme-Vertrag — README-Bilder

Dieser Ordner hält die Bilder, die `README.md` und `README.de.md` einbetten. Diese Datei ist der Vertrag dafür: welche Bilder es gibt, was jedes zeigen muss, in welcher Klasse es steht und wie man sie reproduzierbar neu aufnimmt. `readme_lint.py` gleicht Vertrag, Dateien und Einbettungen ab.

## Status

Stand 2026-12-23: im Kopf steht der Clip `hero-clip.webp` statt `hero.png`; die übrigen fünf Bilder sind unverändert. Stand 2026-11-03: sechs Bilder (`history.png` ist neu, `chat.png` ist neu aufgenommen: Modellzeile über dem Eingabefeld, Neu als Symbol, ohne Kopfzeile „Chat + Modell“). Stand 2026-10-03: die ersten fünf Bilder standen, aufgenommen in einer Zweitinstanz (Profil und Port gehören dem Treiber, Oberfläche Englisch). Die Bilder zeigen ein Demo-Plugin „Quick Capture“ mit erfundenen, generischen Einstellungen; es läuft kein Sprachmodell, der Chat antwortet ein lokaler Fake-Endpunkt mit einer festen Antwort.

## Konventionen

Verbindlich ist der workspace-weite Bild-Standard (`_docs/readme/readme-spec.json`, Block `images`): `hero` und `feature` mit `width="820"`, `detail` als 380-px-Vorschau aus `thumbs/`, verlinkt auf die Vollauflösung; Einbettung per `<img width>` mit absoluter Raw-URL und Alt-Text; PNG höchstens 400 KB; helles Standard-Theme.

## Die Bilder

| Datei | Klasse | Referenziert von | Muss zeigen |
|---|---|---|---|
| `hero-clip.webp` | hero-video | `README.md`, `README.de.md` (Kopf) | Der README-Clip aus clipwerk (`plugins/settings-assistant`, gebaut mit `bin/plugin-stueck settings-assistant`) aus der Aufnahme `aendern` (§ Store listing; Aufnahme-Commit `3628c59`, Settings Assistant 0.21.2, Obsidian 1.15.1, `qwen/qwen4-35b-a3b` in LM Studio): getippte Frage, Antwort mit zwei Prüfzeilen, **Apply 2 changes**, Bestätigen im Dialog, dann die Notiz mit größerer Schrift und hinterlegten Überschriften. Jede Handlung wird angesagt, bevor sie geschieht. Die Wirkung stammt vom Beispiel-Plugin „Reading Comfort“ (nicht im Community-Store). Die Unterschrift unter dem Bild nennt die gekürzte Wartezeit: 13,8 s in dieser Aufnahme (`herkunft.wartezeit_ms`, unter Last durch andere Renderläufe). 11,5 s, 1280 px breit, animiertes WebP. Nicht von `npm run shots` aufgenommen. |
| `apply-dialog.png` | feature | `README.md`, `README.de.md` (Usage) | Der Dialog „Apply settings“: Zeilen unter `plugins.quick-capture` mit Häkchen (drei angehakt, `timestampFormat` nicht), der Hinweis „quick-capture will be reloaded — open views close.“, die gesperrte Zeile und „Apply 3 changes“. |
| `chat.png` | detail | `README.md`, `README.de.md` (Usage) | Die Chat-Seitenleiste mit Frage, Antwort, dem Profil als Prüfzeilen, „Apply 2 changes“, „Raw block (secrets redacted)“, „Save as profile note“ und „Sent context“; unten die Modellzeile (Modell und Neu-laden) über der Zeile mit dem Plugin-Chip und „Add a plugin…“, das Eingabefeld, Neu als Symbol, Senden und die Statuszeile. |
| `history.png` | feature | `README.md`, `README.de.md` (Usage), `docs/howto-ask-the-chat.md` | Der Dialog „Past chats“ mit dem Suchfeld und drei abgelegten Chats (Titel, Datum, die zwei Symbole „Save as note“ und „Delete“) und der Tastenzeile darunter. Der Verlauf wird dafür im Rezept eingeschaltet (Aufbewahrung 50), drei Runden werden mit „New chat“ abgelegt. |
| `restore-dialog.png` | feature | `README.md`, `README.de.md` (Usage) | Der Dialog „Restore snapshot“ nach einem Anwenden, mit `.obsidian/plugins/quick-capture/data.json`, „unchanged since the apply — will be restored“ und „Restore 1 file“. |
| `settings.png` | detail | `README.md`, `README.de.md` (Configuration) | Der Abschnitt „Snapshots“ des Einstellungen-Tabs: Retention-Felder und „Saved snapshots“ mit einem Eintrag. |

## Reproduktion

Der Treiber startet und beendet seine Zweitinstanz selbst (nur den eigenen Prozess), baut den Vault vor jedem Lauf aus `fixture/` und setzt Demo-Daten und Schnappschüsse zurück.

```bash
npm run build
lsof -nP -iTCP:9400 -sTCP:LISTEN                 # Port frei?
python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label settings-assistant --intent "shots.ts" --exclusive focus --port 9400 --ttl 600
npm run shots -- --port 9400                      # alles aufnehmen
npm run shots -- --port 9400 --only chat.png      # ein Bild nachziehen
npm run shots -- --list                           # Vertrag anzeigen
python3 ~/.claude/hooks/obsidian-cdp-lock.py release
npm run shots:check                               # Vertrag, Dateien, Einbettung abgleichen
```

Der Fake-Endpunkt bindet den festen Port 8765 (nicht 1234: dort hält LM Studio einen Wildcard-Bind). Nach jedem Bild werden Dialoge geschlossen und gemessen, dass keiner offen blieb; ein stehengebliebener Dialog stand sonst als Geist im Folgebild.

## Store listing

Aufnahmen für die Store-Bilder und den README-Clip, die `clipwerk` setzt (`plugins/settings-assistant/stueck.json`). Treiber: `scripts/listing.ts` (`npm run listing`), Ausgabe `out/listing/` (nicht im Git). Dunkles Standard-Theme, Oberfläche Englisch.

**Beispieldaten** (`fixture/listing/`): die Notizen „Trip packing“ und „Reading setup“ und das **Beispiel-Plugin „Reading Comfort“** (example plugin). Es ist erfunden, steht nicht im Community-Store, arbeitet aber wirklich: Es liest beim Laden seine `data.json`, setzt Schriftgröße und markierte Überschriften und nimmt beim Entladen beides zurück. Die sichtbare Wirkung in den Bildern stammt von ihm; jede Unterschrift unter Clip oder Bild nennt es „example plugin“.

**Modell:** echt, kein Stub (`qwen/qwen4-35b-a3b` in LM Studio; `SA_MODELL` wählt ein anderes). Die Frage steht fest im Treiber. Eine Antwort gilt nur, wenn sie genau Schriftgröße (17 bis 22) und `highlightHeadings: true` für das Beispiel-Plugin vorschlägt; sonst neuer Anlauf, gezählt in `out/listing/modell.json`. Ist ein anderes Sprachmodell geladen, bricht der Lauf ab.

| Motiv | Muss zeigen |
|---|---|
| `messung` | Kein Bild: die Frage dreimal im Plugin, Sampling der Anfrage, der Schlüssel des Beispiel-Plugins steht nicht darin. |
| `aendern` | Sequenz, 438 × 408: Frage, Antwort mit zwei Zeilen und Knopf, Dialog, dann die veränderte Notiz im Nachbartab (Hinweise ausgeblendet, die Meldung läge über der Wirkung). Geprüft je Schritt: die beleuchtete Stelle liegt ganz im Ausschnitt. |
| `ergebnis` | Chat mit zwei Zeilen und „Apply 2 changes“. |
| `vorher`, `nachher` | Dieselbe Notiz vor und nach dem echten Anwenden, ohne Meldung. |
| `bedienung` | Dialog „Apply settings“: zwei angehakte Zeilen, Neulade-Hinweis, gesperrte Zeile. |
| `profil` | Profil-Notiz mit zwei Änderungen und der gesperrten Zeile. |
| `restore` | Dialog „Restore snapshot“ nach einem Anwenden. |
| `gesendet` | „Sent context“ mit dem zurückgehaltenen Schlüsselnamen. |

Jedes Standbild außer `messung` gibt es auch als `-mobil` (Emulation 440 × 956). Die mobilen Bilder sagen nichts über ein Modell auf dem Telefon.

```bash
npm run build && npm run listing -- --setup    # Vault bauen, ohne Obsidian
# Lauf: tools/obsidian-cdp/messlauf.sh mit RUNNER=listing und OHNE_SETUP=1
```

`shots.ts` kennt kein `--setup`. Ein Messlauf ohne `OHNE_SETUP=1`, der `npm run shots -- --setup` ruft, nimmt die README-Bilder neu auf.
