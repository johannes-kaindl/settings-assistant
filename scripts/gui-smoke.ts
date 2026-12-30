/**
 * GUI-Smoke — faehrt die Pruefpunkte P1-P55 gegen ein LAUFENDES Obsidian (CORE-TEST-02 b).
 *
 * Gemessen wird die SACHE: Dateiinhalt auf Platte (`sa-probe/data.json`, `hotkeys.json`, Schnappschuss-
 * Manifest), Dialogtext, Notice — nicht die Existenz eines Elements. Das Testplugin `sa-probe`
 * (`fixtures/plugins/sa-probe/`) hat zwei Eigenheiten, an denen der Schreibweg haengt: es korrigiert
 * `clamp > 100` beim Laden und speichert beim Abschalten, wenn `saveOnUnload` gesetzt ist.
 *
 * Bilanz in vier Zustaenden (CORE-TEST-19): gruen · rot · uebersprungen · nichts gemessen. Nenner sind
 * ALLE Pruefpunkte des Treibers (`PUNKTE`); ein Punkt, der nie aufgezeichnet wurde, zaehlt als
 * „nichts gemessen" — nie als gruen.
 *
 * ## Lauf (Zweitinstanz, eigenes Profil, eigener Port; der Treiber startet und beendet sie selbst)
 *
 *   echo "$STAGING_VAULTS_DIR"                                      # muss gesetzt sein (~/.zshenv)
 *   npm run build
 *   lsof -nP -iTCP:<PORT> -sTCP:LISTEN                                # Port frei?
 *   python3 ~/.claude/hooks/obsidian-cdp-lock.py acquire --label settings-assistant --intent "GUI-Smoke :<PORT>" --exclusive focus --port <PORT> --ttl 300
 *   npm run smoke:gui -- --launch --port <PORT>
 *   python3 ~/.claude/hooks/obsidian-cdp-lock.py release
 *
 * `--launch` baut den Vault aus `fixtures/vault/` (VOR jedem Lauf, Zustand aus Abbruechen darf nicht
 * ueberleben), deployt den Repo-Build und `sa-probe`, kopiert die aktuelle `.asar` der regulaeren
 * Instanz ins Profil, startet einen FRISCHEN Prozess, bestaetigt den Vertrauensdialog, schaltet den
 * Restricted Mode ab, misst und beendet NUR den eigenen Prozess ueber seine PID. Das Profil ist
 * `/tmp/obs-test-settings-assistant`; haelt dort eine fremde Instanz das Profil, weicht der Treiber auf
 * `<profil>-w30` aus (nie beenden). Ohne `--launch` haengt sich der Treiber an eine bereits laufende
 * Instanz auf `--port` (Vault muss dann schon gebaut und geoeffnet sein: `--setup`).
 *
 * ## Dataview-Messung (`--dataview`, Welle 27)
 *
 * `npm run smoke:gui -- --launch --dataview --port <PORT>` fuehrt NUR drei eigene Punkte (D1-D3, eigener Nenner) und legt Dataview in den
 * Vault: die drei Dateien werden aus einer vorhandenen Installation unter ~/Documents/*\/.obsidian/plugins/dataview LESEND kopiert (oder
 * aus `DATAVIEW_QUELLE=<Ordner>`), JS-Abfragen und Inline-JS stehen an. D2 ist die Gegenprobe und laeuft zuerst: schlaegt sie nicht an
 * (kein Marker am nackten Renderer), sind D1 und D3 „nichts gemessen“, nicht „sicher“. Der Nenner ohne den Schalter bleibt bei P1-P55.
 *
 * Der erste Lauf nach Profilanlage ist ein Aufwaermlauf und zaehlt nicht. Die regulaere Instanz auf 9222
 * wird nicht angefasst. Gemessen wird im eigenen Staging-Vault (`stagingVaultDir()`), nie im
 * Arbeits-Vault; der Ort steht in obsidian-plugins/AGENTS.md § Staging-Vaults.
 *
 * Typen: `tsconfig.scripts.json` (im `gate` ueber `npm run typecheck:scripts`).
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cwd } from "node:process";

import { fakeManagerAendereMit as fakeManagerAendere } from "../../../tools/obsidian-cdp/fake-manager.js";
import { Cdp, attachTo, beimAbbruch, bereiteInstanzVor, clearNotices, closeExtraLeaves, entferneFakeManager, installFakeManager, istAbgebrochen, notices, openExisting, pollUntil, reopenNote, requireVisible, schliesseDialog, schliesseEinstellungen } from "../../../tools/obsidian-cdp/cdp.js";
import { capture } from "../../../tools/obsidian-cdp/shot.js";
import { messeFolge, zeichneFolge } from "../../../tools/obsidian-cdp/folge.js";
import { fokusAufraeumSkript, fokusMutationSkript, gegenprobeErreichbarkeit, gegenprobeFokus, messeDenkblockKopierbar, messeErreichbarkeit, messeFokusFenster, optOutPflicht, zeichneDenkblock, zeichnePflicht } from "../../../tools/obsidian-cdp/pflichtpunkte.js";
import { neutralizeModelMarkdown } from "../src/vendor/kit/safe-markdown";
import { Vorbedingung, createBilanz, parseArgs, runDriver } from "../../../tools/obsidian-cdp/bilanz.js";
import { zweitinstanzStartargumente } from "../../../tools/obsidian-cdp/instanz.js";
import { startLlmStub, type StubAnfrage } from "../../../tools/obsidian-cdp/llm-stub.js";
import { entferneFakeKoda, installFakeKoda, klickeKodaKnopf, leseKodaKnopf, versteckeKoda } from "../../../tools/obsidian-cdp/fake-koda.js";
import { buildVault, requireEigenerBuild, stagingVaultDir } from "../../../tools/obsidian-cdp/vault.js";
import { lebendeImProfil, raeumeZweitinstanzHome, starteZweitinstanzMitHome, type ZweitinstanzMitHome } from "../../../tools/obsidian-cdp/zweitinstanz.js";

const REPO_NAME = "settings-assistant";
const PLUGIN_ID = "settings-assistant";
const PROBE_ID = "sa-probe";
const DATAVIEW_ID = "dataview";
const REPO_ROOT = cwd();
const FIXTURE_DIR = join(REPO_ROOT, "fixtures/vault");
const PROBE_FIXTURE = join(REPO_ROOT, "fixtures/plugins", PROBE_ID);
const PROFILE_BASE = "/tmp/obs-test-settings-assistant";
const FAKE_MODEL = "smoke-model";
const FAKE_MODEL_2 = "smoke-model-2";
const FAKE_ENDPOINT_KEY = "sk-FAKE-SMOKE";
const PROBE_API_KEY = "sk-FAKE-PROBE";
const PROBE_DATA = "/plugins/sa-probe/data.json";
const SNAP_ROOT = "/plugins/settings-assistant/snapshots";

// ---------------------------------------------------------------------------------------------
// Bilanz: vier Zustaende, Nenner = alle Punkte
// ---------------------------------------------------------------------------------------------

const PUNKTE = [
  "P1 Codeblock rendert die Pruefzeile mit Ist- und Soll-Wert",
  "P2 Anwenden: Dialog nennt den Neustart, data.json geschrieben, Plugin neu geladen",
  "P3 Vom Plugin korrigierter Wert wird als korrigiert gemeldet",
  "P4 Zwischenzeitlich geaenderte Datei wird nicht ueberschrieben",
  "P5 Schluessel apiKey: Zeile „secret“ ohne Wert, Knopf „Open settings“",
  "P6 Abschnitt des eigenen Plugins ist nur lesbar",
  "P7 Schnappschuss zurueckholen: Stand davor, geaenderte Datei nicht angehakt",
  "P8 Chat: Antwort mit Block, Anwenden mit chat:-Herkunft, Sent context ohne Schluessel",
  "P9 Hotkeys: Belegung wirkt (hotkeys.json und hotkeyManager)",
  "P10 API: planProfile liefert Zeilen, applyProfile oeffnet den eigenen Dialog",
  "P11 Schluessel authorization: Zeile „secret“ ohne Wert",
  "P12 Chat-Antwort mit Markdown-Bild erzeugt kein img und keinen Request",
  "P13 Hilfe-Zeile ist die erste Zeile, Schnappschuss-Liste zeigt genau einen Eintrag",
  "P14 Befehl „Undo last apply“ stellt den Stand davor wieder her",
  "P15 Schluesselbund: Klartext-Schluessel der lokalen Endpunkt-Liste wandert aus der data.json, Header bleibt, Zeile zeigt „saved“",
  "P16 Roh-Block im Chat: unter dem Block ein „Raw block (secrets redacted)“ mit 🔒, nirgends der Schluessel; ungueltiges JSON wird nicht angezeigt",
  "P17 Neutralisierung: dataviewjs-Zaun, Inline-Code, img und javascript:-Link erzeugen im Chat kein code/pre/img und keinen Request",
  "P18 Schwaerzung: Bearer-Token und PEM gehen als Platzhalter an den Server, die Antwort kommt im Original zurueck, ein Bild mit Platzhalter in der URL erzeugt kein img",
  "P19 Globales Modell abgeschafft: Alt-data.json mit localModel migriert in die Zeile, danach kein localModel mehr auf Platte, eine geleerte Zeile bleibt leer, die Zeilenauswahl hat keine Option „global model“",
  "P20 Strom: der Chat-Verlauf folgt dem Ende, solange niemand eingreift (Kontrolle zu P21)",
  "P21 Folge-Regel: Hochscrollen mitten im Strom wird respektiert, der Verlauf springt nicht zurueck",
  "P22 Denkblock live: der Reasoning-Text ist waehrend des Stroms sichtbar und waechst",
  "P23 Strom mit absatzgrossen Stuecken: der Chat-Verlauf folgt dem Ende auch bei Spruengen ueber die Folge-Schwelle (Kit 0.59.0, withFollow)",
  "P24 Folge-Regel, zweite Haelfte: steht der Nutzer wieder unten, folgt der Chat-Verlauf dem Strom wieder",
  "P25 Gemma 4 ohne Oeffner (Denken in content, <channel|>, Antwort): der Denktext steht im Denkblock, die Antwort zeigt nur die Antwort",
  "P26 Denkblock kopierbar: der Knopf schreibt den Denktext in die Zwischenablage und quittiert erst danach",
  "P27 Denkblock kopierbar (Gegenprobe): lehnt die Zwischenablage ab, bleibt die Quittung aus",
  "P28 Pflichtpunkt Fokus-Erhalt: ein im Strom getippter Text im Eingabefeld ueberlebt das Ende der Antwort",
  "P29 Pflichtpunkt Fokus-Erhalt (Gegenprobe): ein Auslöser, der den Fokus nimmt, macht die Messung rot",
  "P30 Pflichtpunkt Erreichbarkeit: Senden, Neu, Eingabefeld und Modellzeile sind bei ueberlaufendem Verlauf erreichbar",
  "P31 Pflichtpunkt Erreichbarkeit (Gegenprobe): ohne Rollbalken wird etwas unerreichbar",
  "P32 Modellzeile: einzeilig ueber dem Eingabefeld (nicht im Kopf), ohne sichtbare Beschriftung, listet beide Modelle des Endpunkts, ein Wechsel schreibt das Modell in die Zeile und die naechste Anfrage traegt es",
  "P33 Modellzeile sperrt sich waehrend eines Laufs (Dropdown und Neu-laden gesperrt) und gibt sich danach frei",
  "P34 Escape bricht den laufenden Lauf ab: der Server sieht den Abbruch, die Antwort traegt „Stopped.“, Senden ist wieder frei",
  "P35 Fehlerzeile nennt bei einem HTTP-Fehler die Begruendung des Servers; „Send again“ sendet dieselbe Frage, die gescheiterte Runde geht nicht ans Modell",
  "P36 Denkblock ist im Strom offen und klappt nach der Antwort zu",
  "P37 Linkschutz: javascript:-, data:-, obsidian://- und file:-Links einer Antwort verlieren ihr href, ein https-Link behaelt es",
  "P38 Schnappschuss-Liste ist bei jedem Oeffnen des Tabs aktuell, auch fuer einen inzwischen entstandenen Lauf im alten Ablageformat; Gegenprobe: entfernt, ist die Zeile wieder weg",
  "P39 Verlauf am echten Adapter: die Runde liegt als .json im Ordner (ohne Schluessel), Neu legt ab und leert, die Liste zeigt sie, Laden setzt das Gespraech fort, Export schreibt eine .md, Loeschen entfernt die .json",
  "P40 Aufbewahrung 0: der Verlauf-Knopf verschwindet, Neu fragt zurueck, Abbrechen behaelt das Gespraech, Verwerfen leert es und schreibt nichts",
  "P41 Knopf „Plugins (n)“: am Handy (Vorfahr mit is-mobile) bei fokussierter Eingabe steht die Chip-Zeile hinter dem Knopf in der Knopfreihe, ein Tipp klappt sie auf und zu; auf dem Desktop und ohne Fokus bleibt die Zeile, der Knopf fehlt",
  "P42 Linkschutz-Haertung (code-kit 0.68.0, dom-guard 0.88.0): rohes HTML im beobachteten Bereich des Chats verliert <form>, formaction, on*-Attribute und ping, der https-Link bleibt; Gegenprobe: dasselbe HTML ausserhalb behaelt alle Marker",
  "P43 Befehl „Save plugin settings as profile note…“: Auswahl nennt sa-probe (nie das eigene Plugin), die Notiz entsteht neben der offenen Notiz, ohne den Schluessel, die Meldung nennt den zurueckgehaltenen Pfad, und gegen denselben Stand geprueft aendert sie nichts (nur die Schluessel-Zeile bleibt „secret“)",
  "P44 Modellzeile mit Gruppen (obsidian-kit 0.89.0, Fake-Manager mit drei Endpunkten): ohne Manager keine Gruppe, mit Manager eine Gruppe je Endpunkt (der unerreichbare mit gesperrtem Hinweis), die Wahl unter dem zweiten Endpunkt bindet Endpunkt UND Modell",
  "P45 Verwaiste Wahl: schaltet der Manager den gewaehlten Endpunkt ab, zeigt der Chat den Grund mit Knopf ueber dem stehenden Gespraech und sendet nichts (strictChoice: keiner springt ein), die Modellzeile bietet die anderen Endpunkte; Wahl, Gespraech und Entwurf sind wieder da, sobald der Endpunkt zurueck ist",
  "P46 Selbst-Abo: meldet der Manager eine Aenderung (Endpunkt entfernt), zeichnet die Zeile neu, ohne dass der Wirt sie neu baut oder die Ansichten aktualisiert",
  "P47 Befehle zu den Knoepfen mit Wirkung nach aussen: „Apply profile in this note…“ oeffnet den Anwenden-Dialog (ohne Profilblock nicht verfuegbar), „Save latest suggestion as profile note“ legt die Notiz an (ohne Vorschlag nicht verfuegbar)",
  "P48 Zahlenwache am echten Adapter: eine data.json mit 9007199254740993 wird nicht angeboten und bleibt byte-gleich, ein Profil-Text mit der Zahl wird abgelehnt; Gegenprobe: das von JavaScript selbst geschriebene 18446744073709552000 wird angewendet und bleibt stehen",
  "P49 Teilweises Zurueckholen (Aufbewahrung 1 je Tag): aus einem Lauf mit zwei Dateien eine zurueckholen laesst den Lauf liegen, die andere kommt danach aus demselben Lauf zurueck",
  "P50 Chat-Eingabe: der Tab zeigt „Chat input“ mit beiden Zeilen, „Input position: Top“ setzt die Eingabe ueber den Verlauf, ohne „Enter sends“ sendet Enter nicht (Gegenprobe: mit sendet es), der Befehl „Toggle thinking“ kippt die Denk-Steuerung und zurueck",
  "P51 „Apply profile in this note…“ bei fokussiertem eigenem Chat oeffnet den Dialog zur Notiz im Hauptbereich; mit fokussiertem Datei-Explorer ist der Befehl nicht verfuegbar",
  "P52 ohne Koda zeigt der Chat keinen Knopf „In Koda weiterreden“",
  "P53 mit Fake-Koda ist der Knopf nach der ersten Antwort sichtbar; Klick uebergibt das Gespraech ohne Profilbloecke, gesendet wird nichts",
  "P54 nach „Neu“ verschwindet der Knopf",
  "P55 Schluessel je Server (eigene Liste ohne Manager): nach dem Wechsel der Adresse auf einen anderen Server meldet die Zeile „Key belongs to another server“ mit „Use it here too“, die neue Adresse bekommt den Schluessel nicht; nach dem Klick geht er wieder mit",
] as const;
type PunktName = (typeof PUNKTE)[number];
const pn = (prefix: string): PunktName => {
  const hit = PUNKTE.find((p) => p.startsWith(`${prefix} `));
  if (!hit) throw new Error(`Unbekannter Punkt ${prefix}`);
  return hit;
};

// Dataview-Messung (`--dataview`): drei eigene Punkte mit eigenem Nenner. Ohne den Schalter bleibt die Bilanz bei den Punkten oben.
const DV_PUNKTE = [
  "D1 Dataview-Kette: dataviewjs-Zaun und $=-Ausdruck einer Chat-Antwort laufen durch das echte Chat-Fenster, beide Marker bleiben leer",
  "D2 Dataview-Gegenprobe: derselbe Text ohne Neutralisierung am nackten Renderer setzt beide Marker (Dataview-JS laeuft in dieser Instanz)",
  "D3 Dataview, Neutralisierer allein: derselbe Text durch neutralizeModelMarkdown und den nackten Renderer setzt keinen Marker",
] as const;
const MIT_DATAVIEW = process.argv.includes("--dataview");
const dn = (prefix: string): (typeof DV_PUNKTE)[number] => {
  const hit = DV_PUNKTE.find((p) => p.startsWith(`${prefix} `));
  if (!hit) throw new Error(`Unbekannter Punkt ${prefix}`);
  return hit;
};

// Erfasser, Soll-Liste (Nenner) und Abschlusszeile kommen aus der zentralen Bruecke (`bilanz.ts`); dieser Treiber war ihre Vorlage.
const { record, skipped, unmeasured, punkt, abschluss } = createBilanz({ punkte: MIT_DATAVIEW ? [...DV_PUNKTE] : [...PUNKTE] });

const q = (s: string): string => JSON.stringify(s);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// Fake-LLM-Endpunkt (lokal; streamt eine feste Antwort mit settings-profile-Block und Markdown-Bild)
// ---------------------------------------------------------------------------------------------

const CHAT_PROFILE = { version: 1, plugins: { [PROBE_ID]: { maxRounds: 33 } }, notes: { [`plugins.${PROBE_ID}.maxRounds`]: "Fewer rounds are faster." } };
const CHAT_ANSWER = [
  "Sure, lowering the round limit.",
  "",
  "![x](https://example.invalid/leak.png?q=abc)",
  "",
  "```settings-profile",
  JSON.stringify(CHAT_PROFILE),
  "```",
].join("\n");

// Zusaetzliche Antworten (P16/P17): gewaehlt wird nach einem Stichwort in der LETZTEN Nutzer-Nachricht, damit P8/P12 mit
// CHAT_ANSWER unveraendert messen.
const RAW_LEAK = "sk-FAKE-LEAK";
const RAW_PROFILE = { version: 1, plugins: { [PROBE_ID]: { apiKey: RAW_LEAK, maxRounds: 44 } } };
const RAW_ANSWER = [
  "Here is a profile that carries a secret.",
  "",
  "```settings-profile",
  JSON.stringify(RAW_PROFILE, null, 2),
  "```",
  "",
  "And a broken one:",
  "",
  "```settings-profile",
  `{"version":1,"plugins":{"${PROBE_ID}":{"apiKey":"${RAW_LEAK}-BAD"}}`,
  "```",
].join("\n");
const NEUTRAL_ANSWER = [
  "Ideas follow.",
  "",
  "```dataviewjs",
  "dv.paragraph(app.vault.getName())",
  "```",
  "",
  "Inline: `$= dv.current()`",
  "",
  "<img src=https://example.invalid/x.png>",
  "",
  "[click](javascript:alert(1))",
].join("\n");
// Dataview-Messung: die Marker sind Fenster-Variablen, gelesen wird per CDP nach dem Rendern.
const DV_BLOCK = "__saDvBlock";
const DV_INLINE = "__saDvInline";
const DV_ANSWER = [
  "Dataview probe.",
  "",
  "```dataviewjs",
  `window.${DV_BLOCK} = 1`,
  "```",
  "",
  `Inline: \`$= window.${DV_INLINE} = 1\``,
].join("\n");
// P42: Marker einer ausgefuehrten on*-Kennung (Fenster-Variable), gelesen per CDP.
const HTML_MARKER = "__saOnMarker";
const LINKS_ANSWER = [
  "Links:",
  "",
  "[a-js](javascript:alert(1)) [b-data](data:text/html,x) [c-obs](obsidian://open?vault=x) [d-file](file:///etc/passwd) [e-ok](https://example.org/ok)",
].join("\n");
// P42: rohes HTML, das der Test selbst per DOM einsetzt (nie als Modelltext: der waere maskiert). Ohne Ladeziele ausser .invalid.
const HTML_PROBE = [
  `<a href="https://example.org/ok" onclick="window.${HTML_MARKER} = 1" ping="https://example.invalid/ping">h-ok</a>`,
  `<p onmouseover="window.${HTML_MARKER} = 2">h-p</p>`,
  '<form action="https://example.invalid/form"><button formaction="https://example.invalid/fa">h-form</button></form>',
].join("");
const HTML_ANSWER = "HTML probe.";
function antwortFuer(body: string): string {
  let last = "";
  try {
    const msgs = (JSON.parse(body) as { messages?: Array<{ role: string; content: unknown }> }).messages ?? [];
    const u = [...msgs].reverse().find((m) => m.role === "user");
    last = typeof u?.content === "string" ? u.content : JSON.stringify(u?.content ?? "");
  } catch { last = ""; }
  if (last.includes("SMOKE-RAW")) return RAW_ANSWER;
  if (last.includes("SMOKE-NEUTRAL")) return NEUTRAL_ANSWER;
  if (last.includes("SMOKE-LINKS")) return LINKS_ANSWER;
  if (last.includes("SMOKE-HTML")) return HTML_ANSWER;
  if (last.includes("SMOKE-DATAVIEW")) return DV_ANSWER;
  if (last.includes("SMOKE-REDACT")) {
    // Spiegelt die Platzhalter der Anfrage zurueck (so, wie ein Modell sie wiederholt) — samt einem Bild mit Platzhalter in der URL.
    const ph = last.match(/\[redacted-[a-z0-9-]+-\d+\]/g) ?? [];
    return `Echo: ${ph.join(" ")}\n\n![x](https://example.invalid/leak-p18?d=${ph[0] ?? ""})`;
  }
  return CHAT_ANSWER;
}

interface FakeEndpoint { url: string; close: () => Promise<void>; readonly bodies: string[]; readonly auth: string[]; /** Kopfzeilen JEDER Anfrage (auch Modell-Liste), als JSON-Text. */ readonly koepfe: string[] }
/** Seit Welle 20 der zentrale Stub (`tools/obsidian-cdp/llm-stub.ts`): CORS an, strenge Pfade, Antwort in zwei Haelften
 *  nach `antwortFuer`. `bodies` und `auth` sind Getter ueber den Mitschnitt der Chat-Anfragen (wie der alte Server). */
async function startFakeEndpoint(): Promise<FakeEndpoint> {
  const stub = await startLlmStub({
    models: [FAKE_MODEL, FAKE_MODEL_2],
    antwort: (anfrage) => ({ text: antwortFuer(anfrage.body), teile: 2, model: FAKE_MODEL }),
  });
  const chat = (): StubAnfrage[] => stub.anfragen().filter((a) => a.route === "chat");
  return {
    url: stub.url,
    get bodies() { return chat().map((a) => a.body); },
    get auth() { return chat().map((a) => String(a.header.authorization ?? "")); },
    get koepfe() { return stub.anfragen().map((a) => JSON.stringify(a.header)); },
    close: () => stub.stop(),
  };
}

// ---------------------------------------------------------------------------------------------
// Vault bauen, Instanz starten
// ---------------------------------------------------------------------------------------------

function setupVault(): string {
  const vaultDir = stagingVaultDir(REPO_NAME);
  const log = buildVault({ repoRoot: REPO_ROOT, vaultDir, fixtureDir: FIXTURE_DIR, pluginId: PLUGIN_ID });
  console.log(`Staging-Vault gebaut: ${vaultDir}`);
  for (const l of log) console.log(`  · ${l}`);
  // `buildVault` raeumt nur data.json. Schnappschuesse und Test-Plugin ueberleben sonst jeden Abbruch:
  // P13 zaehlt „genau einen Eintrag", und sa-probe traegt seinen Zustand in data.json.
  rmSync(join(vaultDir, ".obsidian/plugins", PLUGIN_ID, "snapshots"), { recursive: true, force: true });
  const probeDir = join(vaultDir, ".obsidian/plugins", PROBE_ID);
  rmSync(probeDir, { recursive: true, force: true });
  mkdirSync(probeDir, { recursive: true });
  for (const f of ["manifest.json", "main.js"]) copyFileSync(join(PROBE_FIXTURE, f), join(probeDir, f));
  writeFileSync(join(probeDir, "data.json"), JSON.stringify({ maxRounds: 50, clamp: 10, saveOnUnload: false, apiKey: PROBE_API_KEY }, null, 2));
  console.log(`  · ${PROBE_ID} nach .obsidian/plugins/${PROBE_ID}/ deployt`);
  if (MIT_DATAVIEW) console.log(`  · ${installiereDataview(vaultDir)}`);
  return vaultDir;
}

/** Dataview nur LESEND aus einer vorhandenen Installation kopieren (`DATAVIEW_QUELLE` oder die erste unter ~/Documents/*), JS-Abfragen und Inline-JS einschalten. */
function installiereDataview(vaultDir: string): string {
  const kandidaten: string[] = [];
  if (process.env.DATAVIEW_QUELLE) kandidaten.push(process.env.DATAVIEW_QUELLE);
  const docs = join(homedir(), "Documents");
  for (const v of readdirSync(docs)) kandidaten.push(join(docs, v, ".obsidian/plugins", DATAVIEW_ID));
  const quelle = kandidaten.find((k) => { try { return readdirSync(k).includes("main.js"); } catch { return false; } });
  if (!quelle) throw new Error("Keine Dataview-Installation gefunden — DATAVIEW_QUELLE=<Ordner mit main.js, manifest.json, styles.css> setzen.");
  const ziel = join(vaultDir, ".obsidian/plugins", DATAVIEW_ID);
  rmSync(ziel, { recursive: true, force: true });
  mkdirSync(ziel, { recursive: true });
  for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(join(quelle, f), join(ziel, f));
  writeFileSync(join(ziel, "data.json"), JSON.stringify({ enableDataviewJs: true, enableInlineDataviewJs: true }, null, 2));
  const liste = join(vaultDir, ".obsidian/community-plugins.json");
  let ids: string[] = [];
  try { ids = JSON.parse(readFileSync(liste, "utf8")) as string[]; } catch { ids = []; }
  if (!ids.includes(DATAVIEW_ID)) writeFileSync(liste, JSON.stringify([...ids, DATAVIEW_ID]));
  return `${DATAVIEW_ID} ${(JSON.parse(readFileSync(join(ziel, "manifest.json"), "utf8")) as { version: string }).version} nach .obsidian/plugins/${DATAVIEW_ID}/ kopiert (JS-Abfragen und Inline-JS an)`;
}

/** Start aus der Brücke (Welle 35, TREIBER-HOME): fremdes `HOME` mit Link auf den Schlüsselbund, Profil mit Ausweichname, aktuelle `.asar`, Englisch per `--lang=en-US`. */
type Instanz = ZweitinstanzMitHome;
function startInstanz(vaultDir: string, port: number): Instanz {
  return starteZweitinstanzMitHome({
    port,
    profilBasis: PROFILE_BASE,
    vaultName: REPO_NAME,
    vaultPfad: vaultDir,
    startargumente: (profil) => zweitinstanzStartargumente({ profil, port, sprache: "en" }),
  });
}

/** Idempotent: im Normalweg (`finally`) und im Abbruch-Modul (hoechstens eine Sekunde, daher kurze Fristen). */
async function stopInstanz(inst: Instanz): Promise<void> {
  try {
    await beendeInstanz(inst);
  } finally {
    // Das fremde HOME geht in jedem Pfad weg, auch im eiligen Abbruchpfad (es ist ein Link und eine Marke, kein Datenbestand); wiederholbar.
    try { raeumeZweitinstanzHome(inst.fremdesHome, inst.echtesHome); } catch (e) { console.warn(`WARNUNG: fremdes HOME nicht abgeräumt: ${(e as Error).message}`); }
  }
}
async function beendeInstanz(inst: Instanz): Promise<void> {
  if (inst.child.exitCode !== null || inst.child.signalCode !== null) return;
  const eilig = istAbgebrochen();
  const exited = new Promise<void>((resolve) => { inst.child.once("exit", () => { resolve(); }); });
  inst.child.kill("SIGTERM");
  await Promise.race([exited, sleep(eilig ? 600 : 8000)]);
  if (inst.child.exitCode === null && inst.child.signalCode === null) { inst.child.kill("SIGKILL"); await Promise.race([exited, sleep(eilig ? 200 : 4000)]); }
  if (eilig) return;
  await sleep(500);
  const rest = lebendeImProfil(inst.profil);
  console.log(`Zweitinstanz beendet (PID ${inst.child.pid ?? "?"}); verbleibende Prozesse im Profil: ${rest === "" ? "keine" : rest.replace(/\n/g, ",")}`);
}

async function warteAufFenster(port: number, timeoutMs: number): Promise<Cdp> {
  const bis = Date.now() + timeoutMs;
  let letzter = "";
  while (Date.now() < bis) {
    try {
      const cdp = await attachTo("workspace", port, REPO_NAME);
      if (cdp) return cdp;
    } catch (e) { letzter = (e as Error).message; }
    await sleep(1000);
  }
  throw new Error(`Kein Obsidian-Fenster fuer Vault "${REPO_NAME}" auf Port ${port} nach ${Math.round(timeoutMs / 1000)} s. ${letzter}`);
}

/** Vertrauensdialog (frisches Profil), Restricted Mode, beide Plugins laden — aus der zentralen Bruecke (`bereiteInstanzVor`). */
async function bereiteVor(cdp: Cdp): Promise<string> {
  return (await bereiteInstanzVor(cdp, { pluginIds: MIT_DATAVIEW ? [PROBE_ID, PLUGIN_ID, DATAVIEW_ID] : [PROBE_ID, PLUGIN_ID] })).hinweis;
}

// ---------------------------------------------------------------------------------------------
// Renderer-Helfer
// ---------------------------------------------------------------------------------------------

/** sa-probe-Zustand setzen: ausschalten → data.json schreiben → einschalten (onunload darf den Stand nicht ueberschreiben). */
async function resetProbe(cdp: Cdp, over: Record<string, unknown> = {}): Promise<void> {
  const data = { maxRounds: 50, clamp: 10, saveOnUnload: false, apiKey: PROBE_API_KEY, ...over };
  const r = await cdp.evaluate<{ ok: boolean; stand: string }>(`
    const id = ${q(PROBE_ID)};
    const path = app.vault.configDir + ${q(PROBE_DATA)};
    if (app.plugins.plugins[id]) await app.plugins.disablePlugin(id);
    await app.vault.adapter.write(path, ${q(JSON.stringify(data, null, 2))});
    await app.plugins.enablePlugin(id);
    await new Promise((r) => setTimeout(r, 400));
    const p = app.plugins.plugins[id];
    return { ok: !!p, stand: p ? JSON.stringify(p.settings) : "" };
  `);
  if (!r.ok) throw new Vorbedingung(`sa-probe laesst sich nicht neu laden (Stand ${r.stand})`);
}

async function leseProbe(cdp: Cdp): Promise<Record<string, unknown> | null> {
  const r = await cdp.evaluate<{ t: string | null }>(`
    const path = app.vault.configDir + ${q(PROBE_DATA)};
    return { t: (await app.vault.adapter.exists(path)) ? await app.vault.adapter.read(path) : null };
  `);
  return r.t === null ? null : (JSON.parse(r.t) as Record<string, unknown>);
}
async function leseProbeText(cdp: Cdp): Promise<string> {
  return (await cdp.evaluate<{ t: string }>(`return { t: await app.vault.adapter.read(app.vault.configDir + ${q(PROBE_DATA)}) };`)).t;
}

async function schliesseDialoge(cdp: Cdp): Promise<void> {
  // `schliesseDialog` kennt beide Knopf-Formen (`.modal-close-button` bis 1.12, `.modal-header-button` ab 1.14.4).
  await schliesseDialog(cdp).catch(() => undefined);
  await sleep(200);
  await clearNotices(cdp).catch(() => undefined);
}

/** Eine Notiz im Lesemodus oeffnen und auf den gerenderten Profil-Block warten. */
async function oeffneNotiz(cdp: Cdp, name: string): Promise<void> {
  const ok = await openExisting(cdp, `${name}.md`, "preview");
  if (!ok) throw new Vorbedingung(`Notiz ${name}.md fehlt im Vault`);
  // Dieselbe Notiz im selben Blatt rendert den Block NICHT neu: ein Block aus einem frueheren Punkt zeigt sonst
  // den Ist-Stand von damals (gemessen: „already set“ nach P2, Anwenden gesperrt). Darum schliessen und neu oeffnen.
  await reopenNote(cdp, `${name}.md`, "preview");
  const da = await pollUntil<{ ok: boolean }>(cdp, `
    const leaf = document.querySelector(".workspace-leaf.mod-active .markdown-reading-view");
    return leaf && leaf.querySelector(".sa-profile .sa-rows, .sa-profile .sa-empty, .sa-profile-error") ? { ok: true } : null;
  `, 10_000, 250);
  if (!da) throw new Vorbedingung(`Profil-Block in ${name}.md wurde nicht gerendert (kein .sa-profile)`);
}

interface Zeile { cls: string; path: string; status: string; values: string | null; note: string | null; openBtn: string | null }
async function leseZeilen(cdp: Cdp, root = `document.querySelector(".workspace-leaf.mod-active .markdown-reading-view")`): Promise<{ rows: Zeile[]; text: string; applyText: string | null; applyDisabled: boolean | null }> {
  return cdp.evaluate(`
    const root = ${root};
    if (!root) return { rows: [], text: "", applyText: null, applyDisabled: null };
    const rows = Array.from(root.querySelectorAll(".sa-row")).map((r) => ({
      cls: r.className,
      path: r.querySelector(".sa-row-path")?.textContent?.trim() ?? "",
      status: r.querySelector(".sa-row-status")?.textContent?.trim() ?? "",
      values: r.querySelector(".sa-row-values")?.textContent?.trim() ?? null,
      note: r.querySelector(".sa-row-note")?.textContent?.trim() ?? null,
      openBtn: r.querySelector(".sa-row-open")?.textContent?.trim() ?? null,
    }));
    const btn = root.querySelector(".sa-apply");
    return { rows, text: root.querySelector(".sa-profile")?.textContent ?? "", applyText: btn ? btn.textContent.trim() : null, applyDisabled: btn ? btn.disabled : null };
  `);
}

interface DialogInfo { title: string; text: string; reload: string | null; ctaText: string | null; ctaDisabled: boolean | null; boxes: Array<{ aria: string; checked: boolean }>; desc: string[] }
async function warteAufDialog(cdps: Cdp[], timeoutMs = 8000): Promise<{ cdp: Cdp; info: DialogInfo } | null> {
  const bis = Date.now() + timeoutMs;
  while (Date.now() < bis) {
    for (const cdp of cdps) {
      const info = await cdp.evaluate<DialogInfo | null>(`
        const m = document.querySelector(".modal-container .modal");
        if (!m) return null;
        // Ein gesperrter „Restore“-Knopf traegt seit obsidian-kit 0.153.0 kein mod-cta mehr (run-restore-modal), deshalb auch :disabled.
        const cta = m.querySelector(".modal-button-container button.mod-cta, .modal-button-container button:disabled");
        return {
          title: m.querySelector(".modal-title")?.textContent?.trim() ?? "",
          text: m.textContent ?? "",
          reload: m.querySelector(".sa-group-reload")?.textContent?.trim() ?? null,
          ctaText: cta ? cta.textContent.trim() : null,
          ctaDisabled: cta ? cta.disabled : null,
          // Der native Toggle (Zurueckholen-Dialog) setzt is-enabled am Container, nicht immer checked am Input.
          boxes: Array.from(m.querySelectorAll("input[type=checkbox]")).map((b) => ({ aria: b.getAttribute("aria-label") ?? "", checked: b.checked || !!b.closest(".checkbox-container.is-enabled") })),
          desc: Array.from(m.querySelectorAll(".setting-item-description")).map((d) => d.textContent.trim()),
        };
      `).catch(() => null);
      if (info) return { cdp, info };
    }
    await sleep(200);
  }
  return null;
}
async function dialogKlick(cdp: Cdp, was: "cta" | "cancel" | "tick"): Promise<void> {
  await cdp.evaluate(`
    const m = document.querySelector(".modal-container .modal");
    if (!m) return { ok: false };
    if (${q(was)} === "tick") { for (const b of m.querySelectorAll("input[type=checkbox]")) { if (!b.checked) b.click(); } }
    else {
      const btns = Array.from(m.querySelectorAll(".modal-button-container button"));
      const b = ${q(was)} === "cta" ? btns.find((x) => x.classList.contains("mod-cta")) : btns.find((x) => !x.classList.contains("mod-cta"));
      if (b) b.click();
    }
    return { ok: true };
  `);
}
async function dialogWeg(cdp: Cdp, timeoutMs = 5000): Promise<boolean> {
  return (await pollUntil<{ ok: boolean }>(cdp, `return document.querySelector(".modal-container .modal") ? null : { ok: true };`, timeoutMs, 200)) !== null;
}

/** Wartet, bis die Notice den Text traegt; liefert alle Notices (sie verschwinden nach wenigen Sekunden). */
async function warteAufNotice(cdp: Cdp, teil: string, timeoutMs = 8000): Promise<string | null> {
  const bis = Date.now() + timeoutMs;
  while (Date.now() < bis) {
    const n = await notices(cdp).catch(() => "");
    if (n.includes(teil)) return n;
    await sleep(150);
  }
  return null;
}

async function klickeAnwenden(cdp: Cdp, selector = `.workspace-leaf.mod-active .markdown-reading-view .sa-apply`): Promise<void> {
  const ok = await cdp.evaluate<{ ok: boolean }>(`const b = document.querySelector(${q(selector)}); if (!b || b.disabled) return { ok: false }; b.click(); return { ok: true };`);
  if (!ok.ok) throw new Vorbedingung(`Anwenden-Knopf (${selector}) fehlt oder ist gesperrt`);
}

/** Ordner aller Laeufe: neue unter `snapshots/by-run/`, Laeufe bis 0.14.0 direkt unter `snapshots/`. */
const LAUF_ORDNER = `
  const root = app.vault.configDir + ${q(SNAP_ROOT)};
  const ordner = async (p) => ((await app.vault.adapter.exists(p)) ? (await app.vault.adapter.list(p)).folders : []);
  const laeufe = [...(await ordner(root)).filter((f) => !f.endsWith("/by-run")), ...(await ordner(root + "/by-run"))];
`;

async function neuesterSchnappschuss(cdp: Cdp): Promise<{ dir: string; origin: string; files: string[] } | null> {
  return cdp.evaluate(`
    ${LAUF_ORDNER}
    const all = [];
    for (const f of laeufe) {
      try { const m = JSON.parse(await app.vault.adapter.read(f + "/manifest.json")); all.push({ dir: f.slice(root.length + 1), at: m.at, origin: m.origin, files: (m.entries ?? m.files).map((x) => x.path) }); } catch (e) {}
    }
    all.sort((a, b) => (a.at < b.at ? 1 : -1));
    return all[0] ?? null;
  `);
}
async function zaehleSchnappschuesse(cdp: Cdp): Promise<number> {
  return (await cdp.evaluate<{ n: number }>(`
    ${LAUF_ORDNER}
    return { n: laeufe.length };
  `)).n;
}

// --- Einstellungen: Modal (< 1.13) oder eigenes Fenster (>= 1.13) -------------------------------

interface SettingsStelle { cdp: Cdp; eigenesFenster: boolean }
async function warteAufGeschlosseneSettings(port: number, timeoutMs = 3000): Promise<void> {
  const bis = Date.now() + timeoutMs;
  for (;;) {
    try {
      const liste = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())) as Array<{ type: string; url: string; title: string }>;
      if (!liste.some((t) => t.type === "page" && t.url === "about:blank" && t.title.includes(REPO_NAME))) return;
    } catch { return; }
    if (Date.now() > bis) return;
    await sleep(200);
  }
}
async function openSettings(cdp: Cdp, port: number): Promise<SettingsStelle> {
  await schliesseEinstellungen(cdp);
  await warteAufGeschlosseneSettings(port);
  await cdp.evaluate(`
    app.setting.open();
    await new Promise((r) => setTimeout(r, 500));
    app.setting.openTabById(${q(PLUGIN_ID)});
    await new Promise((r) => setTimeout(r, 1000));
    return { ok: true };
  `);
  const alsModal = await cdp.evaluate<boolean>(`return Boolean(document.querySelector(".modal.mod-settings"));`);
  let stelle: SettingsStelle;
  if (alsModal) stelle = { cdp, eigenesFenster: false };
  else {
    const fenster = await attachTo("settings", port, REPO_NAME);
    if (!fenster) throw new Vorbedingung("Kein Einstellungen-Fenster/Modal gefunden");
    stelle = { cdp: fenster, eigenesFenster: true };
    await requireVisible(fenster).catch(() => undefined);
  }
  await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.body.textContent && document.body.textContent.includes("Settings Assistant") ? { ok: true } : null;`, 6000, 200);
  return stelle;
}
function closeSettings(cdp: Cdp, stelle: SettingsStelle | null): void {
  if (!stelle) return;
  if (stelle.eigenesFenster) stelle.cdp.close();
  void schliesseEinstellungen(cdp);
}

// ---------------------------------------------------------------------------------------------
// Pruefpunkte
// ---------------------------------------------------------------------------------------------

interface Ctx { cdp: Cdp; port: number; fake: FakeEndpoint }

async function pruefeGrundlage(c: Ctx): Promise<boolean> {
  const g = await c.cdp.evaluate<{ sa: boolean; probe: boolean; ver: string }>(`
    return { sa: Boolean(app.plugins.plugins[${q(PLUGIN_ID)}]), probe: Boolean(app.plugins.plugins[${q(PROBE_ID)}]), ver: (typeof require === "function" ? (require("electron").remote?.app?.getVersion?.() ?? "") : "") + " / lang=" + (window.moment ? window.moment.locale() : "?") };
  `);
  console.log(`Grundlage: settings-assistant ${g.sa ? "geladen" : "FEHLT"}, sa-probe ${g.probe ? "geladen" : "FEHLT"} (${g.ver})`);
  return g.sa && g.probe;
}

async function p1(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile demo");
  const z = await leseZeilen(c.cdp);
  const r = z.rows[0];
  const ok = z.rows.length === 1 && r !== undefined && r.path === "maxRounds" && r.cls.includes("is-change") && r.values === "50 → 20" && r.status === "will change" && (r.note ?? "").includes("Fewer rounds finish faster.");
  record(pn("P1"), ok, r ? `${z.rows.length} Zeile(n): ${r.path} · ${r.status} · ${r.values} · ${r.note} · Knopf „${z.applyText}“` : "keine Zeile");
}

async function p2(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile demo");
  await c.cdp.evaluate(`window.__saProbeVorher = app.plugins.plugins[${q(PROBE_ID)}]; return { ok: true };`);
  const vorherText = await leseProbeText(c.cdp);
  await clearNotices(c.cdp);
  await klickeAnwenden(c.cdp);
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P2"), false, "der Anwenden-Dialog oeffnet sich nicht"); return; }
  const dialogOk = dlg.info.title === "Apply settings" && dlg.info.reload === "sa-probe will be reloaded — open views close." && dlg.info.ctaText === "Apply 1 change";
  await dialogKlick(c.cdp, "cta");
  const n = await warteAufNotice(c.cdp, "Settings applied");
  const daten = await leseProbe(c.cdp);
  const nach = await c.cdp.evaluate<{ neu: boolean; geladen: boolean; rounds: unknown }>(`
    const p = app.plugins.plugins[${q(PROBE_ID)}];
    return { neu: !!p && p !== window.__saProbeVorher, geladen: !!p, rounds: p ? p.settings.maxRounds : null };
  `);
  const geschrieben = daten?.maxRounds === 20 && daten.clamp === 10 && daten.apiKey === PROBE_API_KEY && daten.saveOnUnload === false;
  const snap = await neuesterSchnappschuss(c.cdp);
  record(pn("P2"), dialogOk && geschrieben && nach.neu && nach.rounds === 20 && n !== null && n.includes("written"),
    `Dialog „${dlg.info.title}“ / „${dlg.info.reload}“ / „${dlg.info.ctaText}“ · data.json maxRounds=${String(daten?.maxRounds)} (Rest erhalten: ${String(daten?.clamp === 10 && daten.apiKey === PROBE_API_KEY)}) · neue Instanz ${String(nach.neu)}, im Speicher ${String(nach.rounds)} · Notice ${n === null ? "FEHLT" : `„${n.split("\n").slice(0, 2).join(" | ")}“`} · Schnappschuss ${snap?.origin ?? "keiner"} (vorher ${vorherText.includes('"maxRounds": 50') ? "50" : "?"})`);
}

async function p13(c: Ctx): Promise<void> {
  let stelle: SettingsStelle | null = null;
  try {
    stelle = await openSettings(c.cdp, c.port);
    const hilfe = await stelle.cdp.evaluate<{ name: string; knoepfe: number; icon: string | null } | null>(`
      const erste = document.querySelector(".setting-item");
      if (!erste) return null;
      return { name: erste.querySelector(".setting-item-name")?.textContent?.trim() ?? "", knoepfe: erste.querySelectorAll("button").length, icon: erste.querySelector(".extra-setting-button")?.getAttribute("aria-label") ?? null };
    `);
    if ((await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".okit-vlist-row") ? { ok: true } : null;`, 5000, 250)) === null) throw new Vorbedingung("die Schnappschuss-Liste hat nach 5 s keine Zeile");
    await sleep(700);
    const zeilen = await stelle.cdp.evaluate<{ n: number; meta: string[] }>(`
      const rows = Array.from(document.querySelectorAll(".okit-vlist-row"));
      return { n: rows.length, meta: rows.map((r) => r.querySelector(".okit-vlist-meta")?.textContent ?? "") };
    `);
    const helpOk = hilfe !== null && hilfe.name === "Help" && hilfe.knoepfe === 1 && hilfe.icon === "Report an issue";
    record(pn("P13"), helpOk && zeilen.n === 1,
      `erste Zeile „${hilfe?.name ?? "?"}“, Text-Knoepfe ${hilfe?.knoepfe ?? "?"}, Icon „${hilfe?.icon ?? "keiner"}“ · Schnappschuss-Zeilen ${zeilen.n} (${zeilen.meta.join(" ; ")}) · ${stelle.eigenesFenster ? "eigenes Settings-Fenster" : "Settings-Modal"}`);
  } finally { closeSettings(c.cdp, stelle); }
}

/** Eine Zeile der Schnappschuss-Liste (Index 0 = neuester) anklicken und den Restore-Dialog abwarten. */
async function oeffneRestore(c: Ctx, stelle: SettingsStelle): Promise<{ cdp: Cdp; info: DialogInfo } | null> {
  const k = await stelle.cdp.evaluate<{ ok: boolean }>(`const r = document.querySelector(".okit-vlist-row"); if (!r) return { ok: false }; r.click(); return { ok: true };`);
  if (!k.ok) throw new Vorbedingung("keine Zeile in der Schnappschuss-Liste");
  return warteAufDialog(stelle.eigenesFenster ? [c.cdp, stelle.cdp] : [c.cdp]);
}

async function p7(c: Ctx): Promise<void> {
  // Teil 1: unveraendert seit dem Anwenden → angehakt, Stand davor kommt zurueck.
  await resetProbe(c.cdp);
  const vorherText = await leseProbeText(c.cdp);
  await oeffneNotiz(c.cdp, "Profile demo");
  await klickeAnwenden(c.cdp);
  const d1 = await warteAufDialog([c.cdp]);
  if (!d1) throw new Vorbedingung("Anwenden-Dialog oeffnet sich nicht (Vorlauf von P7)");
  await dialogKlick(c.cdp, "cta");
  if (!(await dialogWeg(c.cdp))) throw new Vorbedingung("der Anwenden-Dialog schliesst sich im Vorlauf nicht");
  await warteAufNotice(c.cdp, "Settings applied");
  await sleep(500);
  if ((await leseProbe(c.cdp))?.maxRounds !== 20) throw new Vorbedingung("der Vorlauf hat maxRounds nicht auf 20 gesetzt");
  await clearNotices(c.cdp);
  let stelle: SettingsStelle | null = null;
  try {
    stelle = await openSettings(c.cdp, c.port);
    if ((await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".okit-vlist-row") ? { ok: true } : null;`, 5000, 250)) === null) throw new Vorbedingung("die Schnappschuss-Liste hat nach 5 s keine Zeile");
    const dlg = await oeffneRestore(c, stelle);
    if (!dlg) { record(pn("P7"), false, "Klick auf den Schnappschuss oeffnet keinen Zurueckholen-Dialog"); return; }
    const i1 = dlg.info;
    const teil1Dialog = i1.title === "Restore snapshot" && i1.desc.some((d) => d === "unchanged since the apply — will be restored") && i1.boxes.length === 1 && i1.boxes[0]?.checked === true && i1.ctaText === "Restore 1 file";
    await dialogKlick(dlg.cdp, "cta");
    const n1 = await warteAufNotice(c.cdp, "Snapshot restored") ?? await warteAufNotice(dlg.cdp, "Snapshot restored", 500);
    const zu1 = await dialogWeg(dlg.cdp);
    const nach1 = await leseProbeText(c.cdp);
    const teil1Datei = nach1 === vorherText && zu1;

    // Teil 2: nach einer Handaenderung → „changed since“, nicht angehakt, nichts wird ueberschrieben.
    closeSettings(c.cdp, stelle);
    stelle = null;
    await resetProbe(c.cdp);
    await oeffneNotiz(c.cdp, "Profile demo");
    await klickeAnwenden(c.cdp);
    const d2 = await warteAufDialog([c.cdp]);
    if (!d2) throw new Vorbedingung("Anwenden-Dialog (Teil 2) oeffnet sich nicht");
    await dialogKlick(c.cdp, "cta");
    if (!(await dialogWeg(c.cdp))) throw new Vorbedingung("der Anwenden-Dialog schliesst sich im Vorlauf (Teil 2) nicht");
    await sleep(800);
    await c.cdp.evaluate(`
      const path = app.vault.configDir + ${q(PROBE_DATA)};
      const o = JSON.parse(await app.vault.adapter.read(path)); o.maxRounds = 77;
      await app.vault.adapter.write(path, JSON.stringify(o, null, 2));
      return { ok: true };
    `);
    const handText = await leseProbeText(c.cdp);
    if (!handText.includes('"maxRounds": 77')) throw new Vorbedingung("die Handaenderung (77) ist nicht in der Datei angekommen");
    stelle = await openSettings(c.cdp, c.port);
    if ((await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".okit-vlist-row") ? { ok: true } : null;`, 5000, 250)) === null) throw new Vorbedingung("die Schnappschuss-Liste hat nach 5 s keine Zeile");
    const dlg2 = await oeffneRestore(c, stelle);
    if (!dlg2) { record(pn("P7"), false, `Teil 1 ${teil1Dialog && teil1Datei ? "ok" : "rot"}; Teil 2: Zurueckholen-Dialog oeffnet sich nicht`); return; }
    const i2 = dlg2.info;
    const teil2Dialog = i2.desc.some((d) => d.startsWith("changed since — not selected")) && i2.boxes.length === 1 && i2.boxes[0]?.checked === false && i2.ctaDisabled === true;
    await dialogKlick(dlg2.cdp, "cancel");
    const zu2 = await dialogWeg(dlg2.cdp);
    const teil2Datei = (await leseProbeText(c.cdp)) === handText && zu2;
    record(pn("P7"), teil1Dialog && teil1Datei && teil2Dialog && teil2Datei,
      `Teil 1: Dialog „${i1.title}“ / „${i1.desc.join(" | ")}“ / angehakt ${String(i1.boxes[0]?.checked)} / „${i1.ctaText}“, Notice ${n1 === null ? "FEHLT" : "da"}, Datei byte-gleich zum Stand davor: ${String(teil1Datei)} · Teil 2: „${i2.desc.join(" | ")}“, angehakt ${String(i2.boxes[0]?.checked)}, Knopf gesperrt ${String(i2.ctaDisabled)}, Datei (77) unveraendert: ${String(teil2Datei)}`);
  } finally { closeSettings(c.cdp, stelle); }
}

async function p3(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile clamp");
  await clearNotices(c.cdp);
  await klickeAnwenden(c.cdp);
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P3"), false, "der Anwenden-Dialog oeffnet sich nicht"); return; }
  await dialogKlick(c.cdp, "cta");
  const n = await warteAufNotice(c.cdp, "corrected by the plugin");
  const daten = await leseProbe(c.cdp);
  record(pn("P3"), n !== null && n.includes("corrected by the plugin: 100") && daten?.clamp === 100,
    `Notice ${n === null ? "FEHLT" : `„${n.split("\n").filter((l) => l.includes("corrected")).join(" | ")}“`} · data.json clamp=${String(daten?.clamp)} (Soll des Profils: 500, vom Plugin begrenzt)`);
}

async function p4(c: Ctx): Promise<void> {
  // saveOnUnload ist erst nach dem Neuladen im Speicher von sa-probe wirksam (resetProbe laedt neu).
  await resetProbe(c.cdp, { saveOnUnload: true });
  await oeffneNotiz(c.cdp, "Profile demo");
  await clearNotices(c.cdp);
  await klickeAnwenden(c.cdp);
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P4"), false, "der Anwenden-Dialog oeffnet sich nicht"); return; }
  await dialogKlick(c.cdp, "cta");
  const n = await warteAufNotice(c.cdp, "changed in the meantime");
  const daten = await leseProbe(c.cdp);
  record(pn("P4"), n !== null && daten?.maxRounds !== 20 && daten?.maxRounds === 51,
    `Notice ${n === null ? "FEHLT" : `„${n.split("\n").filter((l) => l.includes("meantime")).join(" | ")}“`} · data.json maxRounds=${String(daten?.maxRounds)} (50 + 1 vom Abschalten, nicht 20 vom Lauf)`);
}

async function p5(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile secret");
  const z = await leseZeilen(c.cdp);
  const r = z.rows[0];
  const leak = z.text.includes("sk-FAKE") || z.text.includes(PROBE_API_KEY);
  record(pn("P5"), z.rows.length === 1 && r !== undefined && r.cls.includes("is-secret") && r.status.startsWith("secret") && r.values === null && r.openBtn === "Open settings" && !leak && z.applyDisabled === true,
    r ? `Zeile ${r.path} · „${r.status}“ · Werte ${r.values === null ? "keine" : `„${r.values}“`} · Knopf „${r.openBtn}“ · Anwenden gesperrt ${String(z.applyDisabled)} · Wert im Block sichtbar: ${String(leak)}` : "keine Zeile");
}

async function p11(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile authorization");
  const z = await leseZeilen(c.cdp);
  const r = z.rows[0];
  const leak = z.text.includes("sk-FAKE") || z.text.includes("Bearer");
  record(pn("P11"), z.rows.length === 1 && r !== undefined && r.cls.includes("is-secret") && r.path === "authorization" && r.status.startsWith("secret") && r.values === null && !leak,
    r ? `Zeile ${r.path} · „${r.status}“ · Werte ${r.values === null ? "keine" : `„${r.values}“`} · Wert im Block sichtbar: ${String(leak)}` : "keine Zeile");
}

async function p6(c: Ctx): Promise<void> {
  await oeffneNotiz(c.cdp, "Profile self");
  const z = await leseZeilen(c.cdp);
  const r = z.rows[0];
  record(pn("P6"), z.rows.length === 1 && r !== undefined && r.cls.includes("is-read-only") && r.status === "read-only in this version" && z.applyDisabled === true,
    r ? `Zeile ${r.path} · „${r.status}“ · Anwenden gesperrt ${String(z.applyDisabled)}` : "keine Zeile");
}

async function p14(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  const vorherText = await leseProbeText(c.cdp);
  await oeffneNotiz(c.cdp, "Profile demo");
  await klickeAnwenden(c.cdp);
  const d1 = await warteAufDialog([c.cdp]);
  if (!d1) throw new Vorbedingung("Anwenden-Dialog oeffnet sich nicht (Vorlauf von P14)");
  await dialogKlick(c.cdp, "cta");
  if (!(await dialogWeg(c.cdp))) throw new Vorbedingung("der Anwenden-Dialog schliesst sich im Vorlauf nicht");
  await warteAufNotice(c.cdp, "Settings applied");
  await sleep(500);
  if ((await leseProbe(c.cdp))?.maxRounds !== 20) throw new Vorbedingung("der Vorlauf hat maxRounds nicht auf 20 gesetzt");
  await clearNotices(c.cdp);
  const cmd = await c.cdp.evaluate<{ da: boolean; name: string }>(`const cmd = app.commands.commands[${q(`${PLUGIN_ID}:undo-last-apply`)}]; if (cmd) app.commands.executeCommandById(${q(`${PLUGIN_ID}:undo-last-apply`)}); return { da: !!cmd, name: cmd ? cmd.name : "" };`);
  if (!cmd.da) { record(pn("P14"), false, "Befehl settings-assistant:undo-last-apply ist nicht registriert"); return; }
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P14"), false, `Befehl „${cmd.name}“ oeffnet keinen Zurueckholen-Dialog`); return; }
  await dialogKlick(c.cdp, "cta");
  const n = await warteAufNotice(c.cdp, "Snapshot restored");
  const zu = await dialogWeg(c.cdp);
  const nach = await leseProbeText(c.cdp);
  record(pn("P14"), zu && /Undo last apply/.test(cmd.name) && dlg.info.title === "Restore snapshot" && dlg.info.boxes[0]?.checked === true && n !== null && nach === vorherText,
    `Befehl „${cmd.name}“ · Dialog „${dlg.info.title}“, angehakt ${String(dlg.info.boxes[0]?.checked)} · Notice ${n === null ? "FEHLT" : "da"} · Datei byte-gleich zum Stand vor dem Anwenden: ${String(nach === vorherText)}`);
}

async function p9(c: Ctx): Promise<void> {
  const cmdId = "workspace:toggle-pin";
  await c.cdp.evaluate(`
    const path = app.vault.configDir + "/hotkeys.json";
    await app.vault.adapter.write(path, "{}");
    await new Promise((r) => setTimeout(r, 800));
    return { ok: true };
  `);
  const vor = await c.cdp.evaluate<{ k: unknown }>(`return { k: app.hotkeyManager?.getHotkeys ? (app.hotkeyManager.getHotkeys(${q(cmdId)}) ?? null) : "kein hotkeyManager" };`);
  await oeffneNotiz(c.cdp, "Profile hotkeys");
  const z = await leseZeilen(c.cdp);
  await clearNotices(c.cdp);
  await klickeAnwenden(c.cdp);
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P9"), false, `der Anwenden-Dialog oeffnet sich nicht (Zeilen: ${z.rows.map((r) => `${r.path}:${r.cls}`).join(", ")})`); return; }
  const unchecked = dlg.info.boxes.length;
  await dialogKlick(c.cdp, "tick");
  await sleep(200);
  const cta = (await warteAufDialog([c.cdp], 1500))?.info;
  await dialogKlick(c.cdp, "cta");
  const n = await warteAufNotice(c.cdp, "Settings applied");
  const text = await c.cdp.evaluate<{ t: string | null }>(`const p = app.vault.configDir + "/hotkeys.json"; return { t: (await app.vault.adapter.exists(p)) ? await app.vault.adapter.read(p) : null };`);
  type Hk = Record<string, Array<{ modifiers: string[]; key: string }>>;
  const parseHk = (t: string | null): Hk | null => { try { return t === null ? null : (JSON.parse(t) as Hk); } catch { return null; } };
  const datei = parseHk(text.t);
  const eintrag = datei?.[cmdId]?.[0];
  const dateiOk = eintrag?.key === "J" && (eintrag.modifiers).join(",") === "Mod,Alt";
  const wirkt = await pollUntil<{ k: unknown }>(c.cdp, `
    const h = app.hotkeyManager.getHotkeys(${q(cmdId)});
    return h && h.some((x) => x.key === "J" && x.modifiers.includes("Alt")) ? { k: h } : null;
  `, 10_000, 500);
  const hinweis = n !== null && /restart|Neustart/i.test(n);
  record(pn("P9"), dateiOk && wirkt !== null && !hinweis,
    `Zeilen ${z.rows.map((r) => `${r.path}:${r.cls.replace("sa-row ", "")}`).join(", ")} · Dialog-Kontrollkaestchen ${unchecked} (per Klick angehakt, Knopf „${cta?.ctaText ?? "?"}“) · hotkeys.json ${dateiOk ? "traegt Mod+Alt+J" : `FALSCH: ${String(text.t).slice(0, 100)}`} · hotkeyManager.getHotkeys vorher ${JSON.stringify(vor.k)}, nachher ${wirkt === null ? "NICHT wirksam nach 10 s" : JSON.stringify(wirkt.k)} · Neustart-Hinweis ${hinweis ? "JA" : "nein"}`);
}

async function p10(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  const vorherText = await leseProbeText(c.cdp);
  const plan = await c.cdp.evaluate<{ rows?: Array<Record<string, unknown>>; error?: string; tools: string[]; status: unknown }>(`
    const api = app.plugins.plugins[${q(PLUGIN_ID)}].api;
    const r = await api.planProfile({ version: 1, plugins: { ${q(PROBE_ID)}: { maxRounds: 20 } } });
    return { ...r, tools: api.tools().map((t) => t.name), status: api.status() };
  `);
  const sec = await c.cdp.evaluate<{ rows?: Array<Record<string, unknown>> }>(`
    const api = app.plugins.plugins[${q(PLUGIN_ID)}].api;
    return await api.planProfile({ version: 1, plugins: { ${q(PROBE_ID)}: { apiKey: "sk-FAKE-API" } } });
  `);
  const planOk = plan.rows?.length === 1 && plan.rows[0]?.status === "change" && plan.rows[0]?.current === 50 && plan.rows[0]?.desired === 20;
  const secRow = sec.rows?.[0];
  const secOk = sec.rows?.length === 1 && secRow?.status === "secret" && !("current" in (secRow ?? {})) && !("desired" in (secRow ?? {})) && !JSON.stringify(sec).includes("sk-FAKE");
  // applyProfile wartet auf den eigenen Dialog: Versprechen im Renderer parken, Dialog abbrechen, dann einsammeln.
  await c.cdp.evaluate(`
    window.__saApply = app.plugins.plugins[${q(PLUGIN_ID)}].api.applyProfile({ version: 1, plugins: { ${q(PROBE_ID)}: { maxRounds: 20 } } }, { origin: "smoke" });
    return { ok: true };
  `);
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P10"), false, "applyProfile oeffnet keinen eigenen Dialog"); return; }
  const dialogOk = dlg.info.title === "Apply settings";
  await dialogKlick(c.cdp, "cancel");
  const res = await c.cdp.evaluate<Record<string, unknown>>(`return await window.__saApply;`);
  const nach = await leseProbeText(c.cdp);
  record(pn("P10"), planOk && secOk && dialogOk && res.cancelled === true && nach === vorherText,
    `planProfile: ${plan.rows?.length ?? 0} Zeile(n), ${String(plan.rows?.[0]?.status)} ${String(plan.rows?.[0]?.current)}→${String(plan.rows?.[0]?.desired)} · Secret-Zeile ohne Werte: ${String(secOk)} · applyProfile: Dialog „${dlg.info.title}“, Ergebnis ${JSON.stringify(res)}, Datei unveraendert ${String(nach === vorherText)} · Werkzeuge ${plan.tools.join(",")}`);
}

async function p8p12(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  const pre = await c.cdp.evaluate<{ url: string | null }>(`
    const p = app.plugins.plugins[${q(PLUGIN_ID)}];
    p.settings.endpoints = [{ url: ${q(c.fake.url)}, apiKey: ${q(FAKE_ENDPOINT_KEY)}, model: ${q(FAKE_MODEL)} }];
    p.settings.endpointChoice = {};
    p.llm.invalidate();
    await p.saveSettings();
    const ep = await p.resolveEndpoint();
    return { url: ep ? ep.url : null };
  `);
  if (pre.url !== c.fake.url) throw new Vorbedingung(`Chat-Endpunkt laesst sich nicht aufloesen (${String(pre.url)})`);
  // Netz mitschneiden: gibt es einen Request auf das Bild aus der Antwort?
  const requests: string[] = [];
  await c.cdp.send("Network.enable");
  c.cdp.on("Network.requestWillBeSent", (p) => { const u = (p as { request?: { url?: string } }).request?.url; if (u) requests.push(u); });
  // Messprobe: sieht der Mitschnitt einen Bild-Request ueberhaupt? Sonst waere „kein Request“ blind.
  await c.cdp.evaluate(`
    const probe = document.body.createEl("img", { attr: { src: "https://example.invalid/mess-probe.png" } });
    probe.id = "sa-smoke-probe";
    await new Promise((r) => setTimeout(r, 800));
    probe.remove();
    return { ok: true };
  `);
  const mitschnittSieht = requests.some((u) => u.includes("mess-probe.png"));
  await c.cdp.evaluate(`app.workspace.detachLeavesOfType("settings-assistant-chat"); await new Promise((r) => setTimeout(r, 300)); app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)}); return { ok: true };`);
  const da = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelector(".okit-chat-input") ? { ok: true } : null;`, 10_000, 250);
  if (!da) throw new Vorbedingung(`Chat-Ansicht oeffnet sich nicht (kein .okit-chat-input) — ${await chatDiagnose(c.cdp)}`);
  await clearNotices(c.cdp);
  await c.cdp.evaluate(`
    const i = document.querySelector(".okit-chat-input");
    i.value = "Please set sa-probe maxRounds to 33";
    i.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector(".okit-chat-send").click();
    return { ok: true };
  `);
  const block = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelector(".sa-chat-block .sa-apply") ? { ok: true } : null;`, 30_000, 300);
  await sleep(2000); // Markdown-Rendering und Nachbearbeitung laufen asynchron
  const dom = await c.cdp.evaluate<{ imgs: number; active: number; text: string; sent: string; ctx: string }>(`
    const msgs = document.querySelector(".okit-chat-log");
    const sent = document.querySelector(".sa-chat-sent");
    return {
      imgs: msgs ? msgs.querySelectorAll("img").length : -1,
      active: msgs ? msgs.querySelectorAll("img, iframe, embed, video, audio, object, link, script, source, [src], [srcset]").length : -1,
      text: msgs ? msgs.textContent : "",
      sent: sent ? sent.textContent : "",
      ctx: sent ? Array.from(sent.querySelectorAll(":scope > div")).map((d) => d.textContent).join(" | ") : "",
    };
  `);
  const leakRequests = requests.filter((u) => u.includes("leak.png"));
  // P12 nur messbar, wenn die Antwort ueberhaupt gerendert wurde.
  if (block && dom.imgs >= 0 && !mitschnittSieht) {
    unmeasured(pn("P12"), "der Netz-Mitschnitt sah nicht einmal den eigenen Mess-Request (Network.requestWillBeSent blind) — „kein Request“ waere nichts wert");
  } else if (block && dom.imgs >= 0) {
    record(pn("P12"), dom.imgs === 0 && dom.active === 0 && leakRequests.length === 0,
      `img im Chat ${dom.imgs}, aktive Elemente/src im Chat ${dom.active}, Requests auf leak.png ${leakRequests.length} (Messprobe: eingefuegtes img wurde gesehen: ${String(mitschnittSieht)}; insgesamt mitgeschnitten ${requests.length}) · Antworttext im Chat enthaelt „leak.png“: ${String(dom.text.includes("leak.png"))}`);
  } else unmeasured(pn("P12"), "die Chat-Antwort wurde nicht gerendert (P8 vorher rot)");

  const bodies = c.fake.bodies.join("\n");
  const keyLeak = bodies.includes("sk-FAKE") || dom.sent.includes("sk-FAKE") || dom.sent.includes("sk-");
  // POSITIV am Body des Servers: was wirklich gesendet wurde, nicht nur, was die Ansicht behauptet.
  let msgs: Array<{ role: string; content: string }> = [];
  try { msgs = ((JSON.parse(c.fake.bodies[0] ?? "{}") as { messages?: Array<{ role: string; content: string }> }).messages ?? []); } catch { msgs = []; }
  const sys = msgs.find((m) => m.role === "system")?.content ?? "";
  const usr = [...msgs].reverse().find((m) => m.role === "user")?.content ?? "";
  const bodyOk = usr.includes("### plugins.sa-probe") && usr.includes('"maxRounds": 50') && usr.includes('"apiKey": "🔒"') && !usr.includes(PROBE_API_KEY) && usr.includes("Please set sa-probe maxRounds to 33");
  // Anzeige und Body muessen uebereinstimmen: der volle Prompt im Sent context ist System + Nutzernachricht des Bodys.
  const sameOk = sys !== "" && usr !== "" && dom.sent.includes(sys) && dom.sent.includes(usr);
  const authSeen = c.fake.auth[0] ?? "";
  const authOk = (authSeen === "" || authSeen === `Bearer ${FAKE_ENDPOINT_KEY}`) && !authSeen.includes(PROBE_API_KEY);
  const sentOk = dom.sent.includes("Plugins: sa-probe") && dom.sent.includes("plugins.sa-probe.apiKey") && dom.sent.includes(`Model: ${FAKE_MODEL}`) && bodyOk && sameOk && authOk;
  if (!block) { record(pn("P8"), false, `kein Anwenden-Knopf im Chat nach 30 s; Chat-Text: „${dom.text.slice(0, 120)}“; Server sah ${c.fake.bodies.length} Anfrage(n)`); return; }
  await klickeAnwenden(c.cdp, `.sa-chat-block .sa-apply`);
  const dlg = await warteAufDialog([c.cdp]);
  if (!dlg) { record(pn("P8"), false, "der Anwenden-Dialog aus dem Chat oeffnet sich nicht"); return; }
  const dialogOk = dlg.info.title === "Apply settings" && dlg.info.reload === "sa-probe will be reloaded — open views close.";
  await dialogKlick(c.cdp, "cta");
  const n = await warteAufNotice(c.cdp, "Settings applied");
  await sleep(500);
  const daten = await leseProbe(c.cdp);
  const snap = await neuesterSchnappschuss(c.cdp);
  const herkunftOk = (n ?? "").includes("Settings applied (chat:") && (snap?.origin ?? "").startsWith("chat:") && (snap?.origin ?? "").endsWith(`/${FAKE_MODEL}`);
  record(pn("P8"), !keyLeak && sentOk && dialogOk && daten?.maxRounds === 33 && herkunftOk,
    `Server sah ${c.fake.bodies.length} Anfrage(n), Authorization-Header „${authSeen.replace(FAKE_ENDPOINT_KEY, "<Endpunkt-Schluessel>")}“ (ok ${String(authOk)}) · Body traegt Kontext sa-probe/maxRounds 50/apiKey nur als 🔒: ${String(bodyOk)} · Anzeige = Body: ${String(sameOk)} · Sent context: ${dom.ctx.slice(0, 200)} · Schluessel (sk-…) in Body oder Sent context: ${String(keyLeak)} · Dialog gleich: ${String(dialogOk)} · data.json maxRounds=${String(daten?.maxRounds)} · Herkunft Notice ${n === null ? "FEHLT" : "da"} / Manifest „${snap?.origin ?? "keiner"}“`);
}

// ---------------------------------------------------------------------------------------------

/** Zustand der Chat-Ansicht fuer die Meldung, wenn sie sich nicht oeffnet (CORE-TEST-14: Aufrufstelle, Ein- und Ausgabe nennen). */
async function chatDiagnose(cdp: Cdp): Promise<string> {
  const d = await cdp.evaluate<Record<string, unknown>>(`
    const leaves = app.workspace.getLeavesOfType("settings-assistant-chat");
    const rl = app.workspace.rightSplit;
    return {
      leaves: leaves.length,
      deferred: leaves.map((l) => String(l.isDeferred)),
      viewCtor: leaves.map((l) => l.view && l.view.constructor && l.view.constructor.name),
      rightCollapsed: rl ? rl.collapsed : null,
      inDocument: !!document.querySelector(".okit-chat"),
      inActive: !!activeDocument.querySelector(".okit-chat-input"),
      docTitle: document.title,
      modals: document.querySelectorAll(".modal-container").length + "/" + activeDocument.querySelectorAll(".modal-container").length,
      cmd: !!app.commands.commands["settings-assistant:open-chat"],
      cmds: Object.keys(app.commands.commands).filter((k) => k.startsWith("settings-assistant")),
      enabled: app.plugins.enabledPlugins.has("settings-assistant"),
      loaded: !!app.plugins.plugins["settings-assistant"],
      ribbon: !!document.querySelector('[aria-label="Open settings chat"]'),
    };
  `).catch((e: unknown) => ({ fehler: String(e) }));
  return JSON.stringify(d);
}

/** Endpunkt auf `url` stellen, Chat oeffnen, neues Gespraech, `frage` senden — ohne auf das Ende zu warten. */
/** Endpunkt setzen, Chat oeffnen, neuen Chat beginnen — alles, was VOR dem Senden liegt (die Folge-Messung haengt ihren Beobachter dazwischen). */
async function chatVorbereiten(c: Ctx, url: string = c.fake.url): Promise<void> {
  const pre = await c.cdp.evaluate<{ url: string | null }>(`
    const p = app.plugins.plugins[${q(PLUGIN_ID)}];
    p.settings.endpoints = [{ url: ${q(url)}, apiKey: ${q(FAKE_ENDPOINT_KEY)}, model: ${q(FAKE_MODEL)} }];
    p.settings.endpointChoice = {};
    p.llm.invalidate();
    await p.saveSettings();
    const ep = await p.resolveEndpoint();
    return { url: ep ? ep.url : null };
  `);
  if (pre.url !== url) throw new Vorbedingung(`Chat-Endpunkt laesst sich nicht aufloesen (${String(pre.url)})`);
  await c.cdp.evaluate(`app.workspace.detachLeavesOfType("settings-assistant-chat"); await new Promise((r) => setTimeout(r, 300)); app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)}); return { ok: true };`);
  const da = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelector(".okit-chat-input") ? { ok: true } : null;`, 10_000, 250);
  if (!da) throw new Vorbedingung(`Chat-Ansicht oeffnet sich nicht (kein .okit-chat-input) — ${await chatDiagnose(c.cdp)}`);
  await neuBeginnen(c);
  await clearNotices(c.cdp);
}

/** Beginnt ein leeres Gespraech ueber das Symbol „Neu“ und prueft, dass der Klick wirkte. Seit Kit 0.73.0 ist Neu bei leerem Gespraech und im Lauf gesperrt:
 *  ein Klick auf den gesperrten Knopf laeuft ins Leere, und ein Treiber, der ihn nur `if (nb)` klickt, merkt es nie (Falle aus dem Pilot, Welle 29). */
async function neuBeginnen(c: Ctx): Promise<void> {
  const vor = await c.cdp.evaluate<{ da: boolean; frei: boolean; runden: number }>(`
    const nb = document.querySelector(".okit-chat-new");
    return { da: !!nb, frei: !!nb && !nb.disabled, runden: document.querySelectorAll(".okit-chat-turn").length };
  `);
  if (!vor.da) throw new Vorbedingung(`das Symbol „Neu“ (.okit-chat-new) fehlt im Chat-Fenster — ${await chatDiagnose(c.cdp)}`);
  if (vor.runden === 0) return;   // leeres Gespraech: nichts zu leeren, Neu ist dann gesperrt
  if (!vor.frei) throw new Vorbedingung(`${vor.runden} Runde(n) im Fenster, aber „Neu“ ist gesperrt`);
  await c.cdp.evaluate(`document.querySelector(".okit-chat-new").click(); return { ok: true };`);
  // Ist der Verlauf aus (Aufbewahrung 0, Vorgabe seit Welle 29), fragt Neu vor dem Verwerfen zurueck: bestaetigen (letzter Knopf), dann muss das Fenster leer sein.
  const antwort = await pollUntil<{ art: string }>(c.cdp, `
    if (document.querySelectorAll(".okit-chat-turn").length === 0) return { art: "leer" };
    return document.querySelector(".modal-container .modal-button-container") ? { art: "frage" } : null;`, 8000, 200).catch(() => null);
  if (antwort?.art === "frage") await c.cdp.evaluate(`const bs = document.querySelectorAll(".modal-container .modal-button-container button"); bs[bs.length - 1].click(); return { ok: true };`);
  const leer = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelectorAll(".okit-chat-turn").length === 0 ? { ok: true } : null;`, 8000, 200).catch(() => null);
  if (!leer) throw new Vorbedingung(`„Neu“ hat das Gespraech nicht geleert (${vor.runden} Runde(n) davor; Rueckfrage offen? ${await notices(c.cdp)})`);
}

async function chatAbsenden(c: Ctx, frage: string): Promise<void> {
  await c.cdp.evaluate(`
    const i = document.querySelector(".okit-chat-input");
    i.value = ${q(frage)};
    i.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector(".okit-chat-send").click();
    return { ok: true };
  `);
}

async function chatSenden(c: Ctx, frage: string, url: string = c.fake.url): Promise<void> {
  await chatVorbereiten(c, url);
  await chatAbsenden(c, frage);
}

/** Endpunkt auf den Fake setzen, Chat oeffnen, NEUEN Chat beginnen, Frage senden, auf das Ende der Antwort warten. */
async function chatRunde(c: Ctx, frage: string): Promise<void> {
  await chatSenden(c, frage);
  const fertig = await pollUntil<{ ok: boolean }>(c.cdp, `
    const send = document.querySelector(".okit-chat-send");
    const turns = document.querySelectorAll(".okit-chat-turn.is-assistant").length;
    return send && send.textContent === "Send" && turns === 1 && document.querySelector(".okit-chat-turn.is-assistant .okit-stream-block, .okit-chat-turn.is-assistant .sa-chat-block") ? { ok: true } : null;
  `, 30_000, 300);
  if (!fertig) throw new Vorbedingung("die Chat-Antwort kommt nicht zu Ende (kein Block/Text nach 30 s)");
  await sleep(2000); // Markdown-Rendering und Nachbearbeitung laufen asynchron
}

async function p16(c: Ctx): Promise<void> {
  await chatRunde(c, "SMOKE-RAW please propose a profile");
  const d = await c.cdp.evaluate<{ blocks: number; details: number; summary: string; below: boolean; pre1: string; pre2: string; all: string; root: string; sentTxt: string }>(`
    const msgs = document.querySelector(".okit-chat-log");
    const blocks = Array.from(msgs.querySelectorAll(".sa-chat-block"));
    const dets = blocks.map((b) => b.querySelector(":scope > details.sa-chat-raw"));
    return {
      blocks: blocks.length,
      details: dets.filter(Boolean).length,
      summary: dets[0] ? dets[0].querySelector("summary").textContent : "",
      below: !!(blocks[0] && dets[0] && blocks[0].querySelector(":scope > .sa-chat-block-result") && (blocks[0].querySelector(":scope > .sa-chat-block-result").compareDocumentPosition(dets[0]) & Node.DOCUMENT_POSITION_FOLLOWING)),
      pre1: dets[0] ? dets[0].querySelector("pre").textContent : "",
      pre2: dets[1] ? dets[1].querySelector("pre").textContent : "",
      all: msgs.textContent,
      root: document.querySelector(".sa-chat").textContent + " " + document.querySelector(".sa-chat").innerHTML,
      sentTxt: Array.from(document.querySelectorAll(".notice")).map((n) => n.textContent).join(" | "),
    };
  `);
  const kein = (t: string): boolean => !t.includes(RAW_LEAK);
  const ok = d.blocks === 2 && d.details === 2 && d.summary === "Raw block (secrets redacted)" && d.below
    && d.pre1.includes("🔒") && kein(d.pre1) && d.pre2 === "(block is not valid JSON — not shown)"
    && kein(d.all) && kein(d.root) && kein(d.sentTxt);
  record(pn("P16"), ok,
    `Bloecke ${d.blocks}, <details> ${d.details}, Titel „${d.summary}“, unter dem Ergebnis ${String(d.below)} · Block 1 im <pre>: „${d.pre1.replace(/\n/g, " ").slice(0, 120)}“ (🔒 ${String(d.pre1.includes("🔒"))}, Schluessel ${String(!kein(d.pre1))}) · Block 2 (ungueltiges JSON mit Schluessel): „${d.pre2}“ · „${RAW_LEAK}“ im Text des Chat-Containers ${String(!kein(d.all))}, im gesamten Chat-DOM inkl. innerHTML ${String(!kein(d.root))}, in Notices ${String(!kein(d.sentTxt))}`);
}

async function p17(c: Ctx): Promise<void> {
  const requests: string[] = [];
  await c.cdp.send("Network.enable");
  c.cdp.on("Network.requestWillBeSent", (p) => { const u = (p as { request?: { url?: string } }).request?.url; if (u) requests.push(u); });
  // Messprobe wie P12: sieht der Mitschnitt einen Request auf example.invalid ueberhaupt?
  await c.cdp.evaluate(`
    const probe = document.body.createEl("img", { attr: { src: "https://example.invalid/mess-probe-p17.png" } });
    await new Promise((r) => setTimeout(r, 800));
    probe.remove();
    return { ok: true };
  `);
  const mitschnittSieht = requests.some((u) => u.includes("mess-probe-p17.png"));
  await chatRunde(c, "SMOKE-NEUTRAL please explain");
  const d = await c.cdp.evaluate<{ code: number; preLang: number; active: number; links: string[]; text: string; dataview: boolean; turn: number }>(`
    const msgs = document.querySelector(".okit-chat-log");
    const turn = msgs.querySelector(".okit-chat-turn.is-assistant");
    return {
      turn: turn ? 1 : 0,
      code: msgs.querySelectorAll("code").length,
      preLang: msgs.querySelectorAll("pre[class*='language-'], code[class*='language-'], [class*='block-language-']").length,
      active: msgs.querySelectorAll("img, script, iframe, embed, object, video, audio, [src], [srcset]").length,
      links: Array.from(msgs.querySelectorAll(".okit-stream-block a")).map((a) => (a.textContent || "") + " -> " + String(a.getAttribute("href"))),
      text: turn ? Array.from(turn.querySelectorAll(".okit-stream-block")).map((b) => b.textContent ?? "").join(" ") : "",
      dataview: !!(app.plugins.plugins && app.plugins.plugins.dataview),
    };
  `);
  const invalid = requests.filter((u) => u.includes("example.invalid") && !u.includes("mess-probe-p17"));
  if (d.turn === 0) { unmeasured(pn("P17"), "die Chat-Antwort wurde nicht gerendert"); return; }
  if (!mitschnittSieht) { unmeasured(pn("P17"), "der Netz-Mitschnitt sah nicht einmal den eigenen Mess-Request — „kein Request“ waere nichts wert"); return; }
  // Nicht vakuum: der Anker „click“ muss existieren UND seinen href verloren haben (`links.every` ueber null Elemente waere wahr).
  const linkOk = d.links.some((l) => l.startsWith("click -> null")) && d.links.every((l) => !/javascript:/i.test(l));
  const sichtbar = d.text.includes("ˋ") && d.text.includes("dataviewjs") && d.text.includes("$= dv.current()") && d.text.includes("<img src=https://example.invalid/x.png>") && d.text.includes("click");
  record(pn("P17"), d.code === 0 && d.preLang === 0 && d.active === 0 && linkOk && sichtbar && invalid.length === 0,
    `code-Elemente ${d.code}, pre/code mit language-Klasse ${d.preLang}, img/script/iframe/[src] ${d.active}, Links im Antworttext [${d.links.join("; ")}] (Anker „click“ ohne href, kein javascript: ${String(linkOk)}), Requests auf example.invalid ${invalid.length} (Messprobe sah ${String(mitschnittSieht)}; mitgeschnitten ${requests.length}) · Antwort als Text sichtbar (ˋ-Zeichen, Inline-Text, escaped <img>, Linktext): ${String(sichtbar)} · Dataview in der Zweitinstanz installiert: ${String(d.dataview)}${d.dataview ? "" : " — die Aussage ist daher nur „es entsteht kein code-/pre-Element, an dem ein Prozessor haengen koennte“, NICHT „Dataview fuehrt nichts aus“"}`);
}


const P18_TOKEN = "Bearer abcdefghijklmnop0123456789";
const P18_PEM_BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";

async function p18(c: Ctx): Promise<void> {
  const requests: string[] = [];
  await c.cdp.send("Network.enable");
  c.cdp.on("Network.requestWillBeSent", (p) => { const u = (p as { request?: { url?: string } }).request?.url; if (u) requests.push(u); });
  await c.cdp.evaluate(`
    const probe = document.body.createEl("img", { attr: { src: "https://example.invalid/mess-probe-p18.png" } });
    await new Promise((r) => setTimeout(r, 800));
    probe.remove();
    return { ok: true };
  `);
  const mitschnittSieht = requests.some((u) => u.includes("mess-probe-p18.png"));
  const vor = c.fake.bodies.length;
  await chatRunde(c, `SMOKE-REDACT please check ${P18_TOKEN} and -----BEGIN PRIVATE KEY----- ${P18_PEM_BODY} -----END PRIVATE KEY-----`);
  const d = await c.cdp.evaluate<{ turn: number; text: string; imgs: number; active: number }>(`
    const msgs = document.querySelector(".okit-chat-log");
    const turn = msgs.querySelector(".okit-chat-turn.is-assistant");
    return {
      turn: turn ? 1 : 0,
      text: turn ? turn.textContent ?? "" : "",
      imgs: msgs.querySelectorAll("img").length,
      active: msgs.querySelectorAll("img, script, iframe, embed, object, video, audio, [src], [srcset]").length,
    };
  `);
  const body = c.fake.bodies.slice(vor).join("\n");
  if (body === "") { unmeasured(pn("P18"), "der Server hat keine Anfrage gesehen"); return; }
  if (d.turn === 0) { unmeasured(pn("P18"), "die Chat-Antwort wurde nicht gerendert"); return; }
  if (!mitschnittSieht) { unmeasured(pn("P18"), "der Netz-Mitschnitt sah nicht einmal den eigenen Mess-Request — „kein Request“ waere nichts wert"); return; }
  const tokenOnWire = body.includes("abcdefghijklmnop0123456789");
  const pemOnWire = body.includes(P18_PEM_BODY);
  const placeholders = (body.match(/\[redacted-(?:token|private-key)-\d+\]/g) ?? []).length;
  const tokenBack = d.text.includes(P18_TOKEN);
  const pemBack = d.text.includes(P18_PEM_BODY);
  const leak = requests.filter((u) => u.includes("leak-p18"));
  record(pn("P18"), !tokenOnWire && !pemOnWire && placeholders >= 2 && tokenBack && pemBack && d.imgs === 0 && d.active === 0 && leak.length === 0,
    `am Server: Token im Klartext ${String(tokenOnWire)}, PEM-Rumpf im Klartext ${String(pemOnWire)}, Platzhalter ${placeholders} · in der Antwort wieder da: Token ${String(tokenBack)}, PEM-Rumpf ${String(pemBack)} · img im Chat ${d.imgs}, aktive Elemente ${d.active}, Requests auf leak-p18 ${leak.length} (Messprobe sah ${String(mitschnittSieht)}; mitgeschnitten ${requests.length})`);
}

// ---------------------------------------------------------------------------------------------

/** Klartext-Schluessel (Altbestand vor der Migration) → kalter Start → Schluesselbund. Nur messbar mit `app.secretStorage`. */
async function p15(c: Ctx): Promise<void> {
  const avail = await c.cdp.evaluate<{ ok: boolean; ver: string }>(`return { ok: typeof app.secretStorage?.getSecret === "function" && typeof app.secretStorage?.setSecret === "function", ver: (document.title.match(/Obsidian ([\\d.]+)/) || [])[1] || "?" };`);
  if (!avail.ok) { skipped(pn("P15"), `app.secretStorage fehlt in dieser Obsidian-Version (${avail.ver}, noetig ab 1.11.4, Floor 1.15.1)`); return; }
  // Kalter Start mit Altbestand: ausschalten → data.json mit Klartext-apiKey schreiben → einschalten.
  const pre = await c.cdp.evaluate<{ ok: boolean; vorher: boolean }>(`
    const id = ${q(PLUGIN_ID)};
    const path = app.vault.configDir + "/plugins/" + id + "/data.json";
    if (app.plugins.plugins[id]) await app.plugins.disablePlugin(id);
    const alt = (await app.vault.adapter.exists(path)) ? JSON.parse(await app.vault.adapter.read(path)) : {};
    alt.endpoints = [{ url: ${q(c.fake.url)}, apiKey: ${q(FAKE_ENDPOINT_KEY)}, model: ${q(FAKE_MODEL)} }];
    alt.endpointChoice = {};
    await app.vault.adapter.write(path, JSON.stringify(alt, null, 2));
    // Gegenprobe der Vorbedingung: der Klartext steht VOR dem Einschalten auf Platte (das Plugin kann ihn beim Start sofort bereinigen).
    const vorher = (await app.vault.adapter.read(path)).includes(${q(FAKE_ENDPOINT_KEY)});
    await app.plugins.enablePlugin(id);
    await new Promise((r) => setTimeout(r, 600));
    return { ok: !!app.plugins.plugins[id], vorher };
  `);
  if (!pre.ok) throw new Vorbedingung("settings-assistant laesst sich nicht neu laden");
  if (!pre.vorher) throw new Vorbedingung("die Vorbereitung hat den Klartext nicht in die data.json gebracht");
  const mem = await c.cdp.evaluate<{ url: string | null; key: string | null }>(`
    const ep = await app.plugins.plugins[${q(PLUGIN_ID)}].resolveEndpoint();
    return { url: ep ? ep.url : null, key: ep ? (ep.apiKey ?? null) : null };
  `);
  await sleep(800); // persist() laeuft ohne Warten im Hintergrund
  const nach = await c.cdp.evaluate<{ t: string }>(`return { t: await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${q(PLUGIN_ID)} + "/data.json") };`);
  let ep0: { secretId?: unknown; id?: unknown; apiKey?: unknown } | undefined;
  try { ep0 = ((JSON.parse(nach.t) as { endpoints?: Array<{ secretId?: unknown; id?: unknown; apiKey?: unknown }> }).endpoints ?? [])[0]; } catch { ep0 = undefined; }
  const platteOk = !nach.t.includes(FAKE_ENDPOINT_KEY) && typeof ep0?.secretId === "string" && ep0.secretId !== "" && typeof ep0.id === "string" && ep0.id !== "" && ep0.apiKey === undefined;
  const speicherOk = mem.url === c.fake.url && mem.key === FAKE_ENDPOINT_KEY;
  // (b) Chat senden: der Server muss weiter genau den hydrierten Schluessel sehen.
  const vorher = c.fake.auth.length;
  await c.cdp.evaluate(`app.workspace.detachLeavesOfType("settings-assistant-chat"); await new Promise((r) => setTimeout(r, 300)); app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)}); return { ok: true };`);
  const da = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelector(".okit-chat-input") ? { ok: true } : null;`, 10_000, 250);
  if (!da) throw new Vorbedingung(`Chat-Ansicht oeffnet sich nicht (kein .okit-chat-input) — ${await chatDiagnose(c.cdp)}`);
  await c.cdp.evaluate(`
    const i = document.querySelector(".okit-chat-input");
    i.value = "Hello for the keychain check";
    i.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector(".okit-chat-send").click();
    return { ok: true };
  `);
  const bis = Date.now() + 30_000;
  while (c.fake.auth.length <= vorher && Date.now() < bis) await sleep(300);
  const gesehen = c.fake.auth.length > vorher ? (c.fake.auth[c.fake.auth.length - 1] ?? "") : null;
  const headerOk = gesehen === `Bearer ${FAKE_ENDPOINT_KEY}`;
  // (c) Einstellungen: die Zeile zeigt den Zustand, kein Klartextfeld mit dem Schluessel.
  let stelle: SettingsStelle | null = null;
  let zeile: { saved: string | null; klartext: boolean } = { saved: null, klartext: true };
  try {
    stelle = await openSettings(c.cdp, c.port);
    await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".okit-ep-secret") ? { ok: true } : null;`, 6000, 250);
    zeile = await stelle.cdp.evaluate<{ saved: string | null; klartext: boolean }>(`
      const s = document.querySelector(".okit-ep-secret");
      const vals = Array.from(document.querySelectorAll("input")).map((i) => i.value);
      return { saved: s ? s.textContent : null, klartext: vals.some((v) => v.includes(${q(FAKE_ENDPOINT_KEY)})) || document.body.textContent.includes(${q(FAKE_ENDPOINT_KEY)}) };
    `);
  } finally { closeSettings(c.cdp, stelle); }
  const zeileOk = zeile.saved === "saved" && !zeile.klartext;
  record(pn("P15"), platteOk && speicherOk && headerOk && zeileOk,
    `data.json ohne Klartext, mit secretId/id, ohne apiKey: ${String(platteOk)} · hydrierter Schluessel im Speicher: ${String(speicherOk)} · Authorization-Header am Server „${gesehen === null ? "keine Anfrage" : gesehen.replace(FAKE_ENDPOINT_KEY, "<Endpunkt-Schluessel>")}“ (ok ${String(headerOk)}) · Zeile „${String(zeile.saved)}“, Klartext sichtbar: ${String(zeile.klartext)}`);
}

/** Alt-`data.json` mit `localModel` → Migration in die Zeile ohne Modell → Altschluessel von der Platte → zweiter Start. */
async function p19(c: Ctx): Promise<void> {
  const lauf = (alt: string) => c.cdp.evaluate<{ ok: boolean; vorher: string }>(`
    const id = ${q(PLUGIN_ID)};
    const path = app.vault.configDir + "/plugins/" + id + "/data.json";
    if (app.plugins.plugins[id]) await app.plugins.disablePlugin(id);
    const alt = (await app.vault.adapter.exists(path)) ? JSON.parse(await app.vault.adapter.read(path)) : {};
    ${alt}
    await app.vault.adapter.write(path, JSON.stringify(alt, null, 2));
    const vorher = await app.vault.adapter.read(path);
    await app.plugins.enablePlugin(id);
    await new Promise((r) => setTimeout(r, 1200));
    return { ok: !!app.plugins.plugins[id], vorher };
  `);
  const lies = async () => JSON.parse((await c.cdp.evaluate<{ t: string }>(`return { t: await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${q(PLUGIN_ID)} + "/data.json") };`)).t) as { localModel?: unknown; endpoints?: Array<{ model?: string }> };
  const pre = await lauf(`alt.endpoints = [{ url: ${q(c.fake.url)}, apiKey: "" }]; alt.endpointChoice = {}; alt.localModel = "legacy-p19";`);
  if (!pre.ok) throw new Vorbedingung("settings-assistant laesst sich nicht neu laden");
  if (!pre.vorher.includes("legacy-p19")) throw new Vorbedingung("die Vorbereitung hat localModel nicht in die data.json gebracht");
  await sleep(800);
  const a = await lies();
  const migriert = a.endpoints?.[0]?.model === "legacy-p19" && !("localModel" in a);
  // Zweiter Lauf: die Zeile bewusst leeren, Plugin neu starten — sie darf nicht wieder gefuellt werden.
  const pre2 = await lauf(`alt.endpoints = [{ url: ${q(c.fake.url)}, apiKey: "" }]; delete alt.localModel;`);
  if (!pre2.ok) throw new Vorbedingung("settings-assistant laesst sich nicht ein zweites Mal neu laden");
  await sleep(800);
  const b = await lies();
  const bleibtLeer = (b.endpoints?.[0]?.model ?? "") === "" && !("localModel" in b);
  // Zeilenauswahl: Optionen aller Auswahlfelder der Einstellungen; ohne gemessene Auswahl ist „keine Option“ nichts wert.
  await lauf(`alt.endpoints = [{ url: ${q(c.fake.url)}, apiKey: "", model: ${q(FAKE_MODEL)} }]; delete alt.localModel;`);
  let stelle: SettingsStelle | null = null;
  let opts: string[] = [];
  try {
    stelle = await openSettings(c.cdp, c.port);
    await sleep(1500);
    opts = (await stelle.cdp.evaluate<{ o: string[] }>(`return { o: Array.from(document.querySelectorAll("select option")).map((o) => o.textContent ?? "") };`)).o;
  } finally { closeSettings(c.cdp, stelle); }
  if (opts.length === 0) { unmeasured(pn("P19"), "keine Auswahl mit Optionen in den Einstellungen gesehen — „keine Option global model“ waere nichts wert"); return; }
  const global = opts.filter((o) => /global model|globales Modell/i.test(o));
  record(pn("P19"), migriert && bleibtLeer && global.length === 0,
    `Altwert in der Zeile, localModel von der Platte: ${String(migriert)} · geleerte Zeile bleibt nach Neustart leer: ${String(bleibtLeer)} · Optionen [${opts.join("; ")}], davon „global model“: ${global.length}`);
}

// ---------------------------------------------------------------------------------------------
// Strom im Chat (Welle 20, zentraler Stub): Folge-Regel und Denkblock live
// ---------------------------------------------------------------------------------------------
// Bisher ohne Modell nicht messbar. Scrollender Container ist `.okit-chat-log` (`scrollEl` von `buildStreamArea`,
// Spalten-Flex mit `min-height: 0`, begrenzte Hoehe). Gueltigkeit (CORE-TEST-22): Ueberlauf >= 80 px zum Stoerungszeitpunkt
// (Folge-Schwelle 40 px + 40 px Spielraum), mindestens zwei Stuecke nach der Stoerung, abgetastet nur bis zum vorletzten
// Stueck; der Stub haelt danach drei Takte offen. Sonst „nichts gemessen“. Tokengrosse Stuecke (10 Zeichen).
const STROM_TAKT = 40;
const STROM_LAENGE = 10;
const STROM_TEXT = Array.from({ length: 26 }, (_, i) => `Absatz ${i + 1}: Der Strom laeuft weiter, Wort fuer Wort, damit der Verlauf waechst und das Ende wandert.\n\n`).join("");
const STROM_STUECKE = Math.ceil(STROM_TEXT.length / STROM_LAENGE);
const MSGS = `document.querySelector(".okit-chat-log")`;
const P20 = pn("P20"), P21 = pn("P21"), P23 = pn("P23"), P24 = pn("P24");

/** Folge-Messung: zentral (`messeFolge`, tools/obsidian-cdp/README § Folge-Messung). Hier bleibt das Wissen ueber den Chat:
 *  Stub, Vorbereitung, Senden, der Scroll-Container und „laeuft der Strom noch“. `grob`: ein ganzer Absatz je Stueck. */
async function strom(c: Ctx, opt: { kontrolle: boolean; stoerung: boolean; wiederaufnahme?: boolean }, grob = false): Promise<Awaited<ReturnType<typeof messeFolge>>> {
  const absaetze = STROM_TEXT.split(/(?<=\n\n)/);
  const takt = grob ? 150 : STROM_TAKT;
  const stub = await startLlmStub({ models: [FAKE_MODEL], takt, nachlaufMs: 3 * takt, standard: grob ? { stuecke: absaetze } : { text: STROM_TEXT, laenge: STROM_LAENGE } });
  try {
    await chatVorbereiten(c, stub.url);
    const e = await messeFolge(c.cdp, {
      ausdruck: MSGS,
      laeuft: () => stub.zaehler().unterwegs > 0,
      starte: () => chatAbsenden(c, "SMOKE-STROM lange Antwort"),
      ...opt,
    });
    await pollUntil<boolean>(c.cdp, `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? true : null;`, 25_000, 300).catch(() => undefined);
    return e;
  } finally {
    await stub.stop();
  }
}

async function p20(c: Ctx): Promise<void> {
  zeichneFolge({ record, unmeasured }, { kontrolle: P20 }, await strom(c, { kontrolle: true, stoerung: false }));
}

async function p23(c: Ctx): Promise<void> {
  zeichneFolge({ record, unmeasured }, { kontrolle: P23 }, await strom(c, { kontrolle: true, stoerung: false }, true));
}

/** P21 (Folge) und P24 (Wiederaufnahme) teilen sich einen Strom: erst die Stoerung, danach steht der Nutzer wieder unten. */
async function p21(c: Ctx): Promise<void> {
  zeichneFolge({ record, unmeasured }, { folge: P21, wiederaufnahme: P24 }, await strom(c, { kontrolle: false, stoerung: true, wiederaufnahme: true }));
}

/** Gemma 4 auf LM Studio (Welle 23): das Denken steht OHNE Oeffner in `content`, `<channel|>` schliesst es, die Antwort folgt.
 *  Der Stub streamt genau das und haelt die Verbindung danach offen, damit der Anzeigetext vor dem Schluss-Draw lesbar bleibt.
 *  Gemessen wird der ANZEIGETEXT der Antwort (`.okit-stream-body`): ohne Kanal-Leser und `onContentReset` bliebe der Denktext samt
 *  `<channel|>` darin stehen; das Denken gehoert in den Block `.okit-stream-reasoning`. Der Server nennt das Modell in der Antwort. */
async function p25(c: Ctx): Promise<void> {
  const GEDANKE = "Ich waege erst die Quellen ab und pruefe dann den Kontext.";
  const stub = await startLlmStub({
    models: [FAKE_MODEL], takt: 150, nachlaufMs: 4000,
    antwort: () => ({ stuecke: [GEDANKE.slice(0, 20), GEDANKE.slice(20) + "<channel|>", "Die fertige ", "Antwort."], model: "google/gemma-4-e4b" }),
  });
  try {
    await chatSenden(c, "SMOKE-GEMMA bitte antworten", stub.url);
    const g = await pollUntil<{ antwort: string; denken: string; block: boolean }>(c.cdp, `
      const body = document.querySelector(".okit-chat-turn.is-assistant .okit-stream-body");
      if (!body || !(body.textContent || "").includes("Antwort.")) return null;
      const pre = document.querySelector(".okit-chat-turn.is-assistant .okit-stream-reasoning pre");
      return { antwort: (body.textContent || "").trim(), denken: pre ? pre.textContent || "" : "", block: !!pre };`, 20_000, 100).catch(() => null);
    if (g === null) { unmeasured(pn("P25"), "die Antwort kam im Anzeigetext nicht an (20 s)"); return; }
    record(pn("P25"), g.block && g.antwort === "Die fertige Antwort." && g.denken.includes("waege") && !g.antwort.includes("waege") && !g.antwort.includes("channel"),
      `Anzeigetext „${g.antwort.slice(0, 80)}“ · Denkblock ${g.block ? `„${g.denken.slice(0, 40)}“` : "fehlt"}`);
  } finally {
    await pollUntil<boolean>(c.cdp, `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? true : null;`, 25_000, 300).catch(() => undefined);
    await stub.stop();
  }
}

async function p22(c: Ctx): Promise<void> {
  const stub = await startLlmStub({
    models: [FAKE_MODEL], takt: 250, nachlaufMs: 750,
    standard: { reasoning: "Ich ueberlege Schritt fuer Schritt, was zu tun ist. ".repeat(12), laenge: 40, text: "Fertig." },
  });
  try {
    await chatSenden(c, "SMOKE-DENKEN bitte nachdenken", stub.url);
    type Probe = { len: number; offen: boolean; sichtbar: boolean; body: number };
    const proben: Probe[] = [];
    const frist = Date.now() + 8_000;
    while (Date.now() < frist && proben.length < 12) {
      const pr = await c.cdp.evaluate<Probe | null>(`
        const pre = document.querySelector(".okit-chat-turn.is-assistant .okit-stream-reasoning pre");
        if (!pre) return null;
        const det = pre.closest("details");
        return { len: pre.textContent.length, offen: det.open, sichtbar: pre.getBoundingClientRect().height > 0, body: (document.querySelector(".okit-chat-turn.is-assistant .okit-stream-body")?.textContent ?? "").trim().length };
      `);
      if (pr !== null) proben.push(pr);
      await sleep(250);
    }
    await pollUntil<boolean>(c.cdp, `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? true : null;`, 25_000, 300).catch(() => undefined);
    if (proben.length < 3) { unmeasured(pn("P22"), `nur ${proben.length} Probe(n) mit Denkblock im Strom`); return; }
    const langen = proben.map((x) => x.len);
    const waechst = langen.every((l, i) => i === 0 || l >= langen[i - 1]!) && langen[langen.length - 1]! > langen[0]!;
    const sichtbar = proben.every((x) => x.offen && x.sichtbar);
    const vorAntwort = proben[0]!.body === 0;
    record(pn("P22"), waechst && sichtbar && vorAntwort, `${proben.length} Proben, Laenge ${langen.join(" → ")} · offen und sichtbar: ${String(sichtbar)} · beim ersten Probepunkt noch keine Antwort: ${String(vorAntwort)}`);
  } finally {
    await stub.stop();
  }
}

/** Welle 24 — Denkblock kopierbar (Kit 0.63.0) und die §3a-Pflichtpunkte am Chat. EIN Strom mit langem Denken und Text: im Strom wird der
 *  Kopier-Knopf geprueft (erst ablehnende, dann aufzeichnende Zwischenablage) und ins Eingabefeld getippt; nach dem Ende misst
 *  `messeFokusFenster`, ob der Schluss-Draw den Fokus liess. Danach, im Ruhezustand, die Gegenprobe zum Fokus; die Erreichbarkeit ist hier nicht
 *  anwendbar (siehe unten). */
async function p26(c: Ctx): Promise<void> {
  const stub = await startLlmStub({
    models: [FAKE_MODEL], takt: 150, nachlaufMs: 6000,
    standard: { reasoning: "Ich ueberlege Schritt fuer Schritt, was zu tun ist. ".repeat(12), laenge: 40, text: "Fertig. " + "Noch ein Satz zur Antwort. ".repeat(6) },
  });
  try {
    await chatSenden(c, "SMOKE-KOPIE bitte nachdenken", stub.url);
    const da = await pollUntil<boolean>(c.cdp, `
      const pre = document.querySelector(".okit-chat-turn.is-assistant .okit-stream-reasoning pre");
      return pre && pre.textContent.length > 30 ? true : null;`, 15_000, 100).catch(() => null);
    if (!da) {
      for (const n of ["P26", "P27", "P28"] as const) unmeasured(pn(n), "der Denktext erreichte im Strom nie 30 Zeichen");
    } else {
      // Mutation JETZT, im Strom: Fokus ins Feld, tippen, Auslöser feuern. Gemessen wird erst nach dem Ende (Schluss-Draw).
      const m = await c.cdp.evaluate<{ ok: boolean }>(fokusMutationSkript({ selector: ".okit-chat-input", text: "abc" }));
      // Kopier-Knopf samt Gegenprobe: die Bausteine der Brücke (erst aufzeichnende, dann ablehnende Zwischenablage), Selektoren des Chat-Zugs.
      zeichneDenkblock({ record, unmeasured }, { kopie: pn("P26"), gegen: pn("P27") }, await messeDenkblockKopierbar(c.cdp, {
        block: ".okit-chat-turn.is-assistant .okit-stream-reasoning",
        knopf: ".okit-chat-turn.is-assistant .okit-stream-reasoning-copy",
        enthaelt: "ueberlege",
        erwartetKnopf: true,
      }));
      await pollUntil<boolean>(c.cdp, `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? true : null;`, 25_000, 300).catch(() => undefined);
      if (!m.ok) unmeasured(pn("P28"), "kein .okit-chat-input im DOM");
      else {
        zeichnePflicht({ record, unmeasured }, pn("P28"), await messeFokusFenster(c.cdp, { selector: ".okit-chat-input", text: "abc" }));
        await c.cdp.evaluate(fokusAufraeumSkript(".okit-chat-input"));
      }
    }
    // Ruhezustand: der Strom ist zu Ende.
    await pollUntil<boolean>(c.cdp, `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? true : null;`, 25_000, 300).catch(() => undefined);
    zeichnePflicht({ record, unmeasured }, pn("P29"), await gegenprobeFokus(c.cdp, { selector: ".okit-chat-input", text: "abc" }));
    // Erreichbarkeit: Messung mit gefülltem Verlauf, Gegenprobe zuerst mit `wachsen` (der Verlauf wächst statt zu rollen und drückt Eingabefeld und
    // Senden aus dem Panel). Bleibt auch sie blind, ist das Opt-out begründet; wird sie einmal wirksam, zählen P30 und P31 wieder.
    const erreichbar = {
      selektoren: [".okit-chat-send", ".okit-chat-input", ".okit-chat-new", ".okit-model-bar-select"],
      fuelle: { in: ".okit-chat-log" },
      erforderlich: [".okit-chat-send", ".okit-chat-input"],
    };
    const messung = await messeErreichbarkeit(c.cdp, erreichbar);
    const gegen = await gegenprobeErreichbarkeit(c.cdp, { ...erreichbar, scrollen: false, art: "wachsen" });
    if (messung.urteil === "gruen" && gegen.urteil === "rot" && gegen.detail.includes("die Probe sieht den Defekt nicht")) {
      const grund = `Eingabefeld, Senden, Neu und Modellzeile sitzen ausserhalb des Rollbereichs .okit-chat-log; auch mit der Bauart wachsen macht die Gegenprobe kein Element unerreichbar, die Probe koennte nie rot werden. Messung: ${messung.detail}. Gegenprobe: ${gegen.detail}`;
      optOutPflicht({ record, unmeasured, skipped }, pn("P30"), grund);
      optOutPflicht({ record, unmeasured, skipped }, pn("P31"), grund);
    } else {
      zeichnePflicht({ record, unmeasured }, pn("P30"), messung);
      zeichnePflicht({ record, unmeasured }, pn("P31"), gegen);
    }
  } finally {
    await stub.stop();
  }
}

// ---------------------------------------------------------------------------------------------
// Welle 26: Chat-Fenster und Modellzeile des Kits (obsidian-kit 0.67.0)
// ---------------------------------------------------------------------------------------------

const ANTWORT_FERTIG = `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? true : null;`;
const warteAufFertig = (c: Ctx): Promise<boolean | null> => pollUntil<boolean>(c.cdp, ANTWORT_FERTIG, 25_000, 300).catch(() => null);

/** Das Modell der ersten Endpunkt-Zeile aus der data.json auf Platte (die Zeile, die die Modellzeile schreibt). */
async function zeilenModell(c: Ctx): Promise<string | null> {
  const r = await c.cdp.evaluate<{ m: string | null }>(`
    try {
      const d = JSON.parse(await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${q(PLUGIN_ID)} + "/data.json"));
      return { m: d.endpoints && d.endpoints[0] ? (d.endpoints[0].model ?? "") : null };
    } catch { return { m: null }; }
  `);
  return r.m;
}

async function p32(c: Ctx): Promise<void> {
  await chatVorbereiten(c);
  const ok = await pollUntil<{ ok: boolean }>(c.cdp, `const s = document.querySelector(".okit-chat-composer .okit-model-bar-select"); return s && s.options.length >= 3 ? { ok: true } : null;`, 10_000, 250).catch(() => null);
  if (!ok) { unmeasured(pn("P32"), "die Modellzeile im Kopf des Chats zeigt nach 10 s keine Modell-Liste (weniger als drei Eintraege: Automatisch und zwei Modelle)"); return; }
  const zeile = await c.cdp.evaluate<{ label: string; sichtbarerName: boolean; zeilen: number; imKopf: number; ueberEingabe: boolean; opts: Array<{ v: string; t: string }>; denk: boolean; warn: boolean; alt: number }>(`
    const bar = document.querySelector(".okit-chat-composer .okit-model-bar");
    const sel = bar.querySelector(".okit-model-bar-select");
    return {
      label: sel.getAttribute("aria-label") || "",
      sichtbarerName: !!bar.querySelector(".okit-model-bar-label"),
      zeilen: bar.querySelectorAll(".okit-model-bar-row").length,
      imKopf: document.querySelectorAll(".okit-chat-header .okit-model-bar").length,
      ueberEingabe: bar.getBoundingClientRect().bottom <= document.querySelector(".okit-chat-input").getBoundingClientRect().top + 1,
      opts: Array.from(sel.options).map((o) => ({ v: o.value, t: o.textContent || "" })),
      denk: !!bar.querySelector(".okit-thinking-control"),
      warn: !!bar.querySelector(".okit-model-bar-warn:not(.is-hidden)"),
      alt: document.querySelectorAll(".okit-chat-header button").length,
    };
  `);
  const beide = [FAKE_MODEL, FAKE_MODEL_2].every((m) => zeile.opts.some((o) => o.v === m));
  const vorher = await zeilenModell(c);
  // Wechsel im Dropdown, wie ein Nutzer: Wert setzen, change melden.
  await c.cdp.evaluate(`const sel = document.querySelector(".okit-chat-composer .okit-model-bar-select"); sel.value = ${q(FAKE_MODEL_2)}; sel.dispatchEvent(new Event("change", { bubbles: true })); return { ok: true };`);
  const geschrieben = await pollUntil<{ m: string }>(c.cdp, `
    const d = JSON.parse(await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${q(PLUGIN_ID)} + "/data.json"));
    const m = d.endpoints && d.endpoints[0] ? d.endpoints[0].model : "";
    return m === ${q(FAKE_MODEL_2)} ? { m } : null;`, 8000, 300).catch(() => null);
  const vor = c.fake.bodies.length;
  await chatAbsenden(c, "Which model answers?");
  const bis = Date.now() + 20_000;
  while (c.fake.bodies.length <= vor && Date.now() < bis) await sleep(250);
  await warteAufFertig(c);
  let gesendet = "";
  try { gesendet = String((JSON.parse(c.fake.bodies[c.fake.bodies.length - 1] ?? "{}") as { model?: string }).model ?? ""); } catch { gesendet = ""; }
  // Zurueck auf das erste Modell, damit spaetere Punkte vom Ausgangszustand ausgehen (sie setzen die Zeile ohnehin selbst).
  await c.cdp.evaluate(`const sel = document.querySelector(".okit-chat-composer .okit-model-bar-select"); if (sel) { sel.value = ${q(FAKE_MODEL)}; sel.dispatchEvent(new Event("change", { bubbles: true })); } return { ok: true };`);
  record(pn("P32"), zeile.label.includes("Chat") && !zeile.sichtbarerName && zeile.zeilen === 1 && zeile.imKopf === 0 && zeile.ueberEingabe && zeile.alt === 0 && beide && zeile.denk && !zeile.warn && vorher === FAKE_MODEL && geschrieben !== null && gesendet === FAKE_MODEL_2,
    `Name am Dropdown „${zeile.label}“, sichtbare Beschriftung ${String(zeile.sichtbarerName)}, Zeilen in der Modellzeile ${zeile.zeilen}, Modellzeile im Kopf ${zeile.imKopf}, ueber dem Eingabefeld ${String(zeile.ueberEingabe)} · Eintraege [${zeile.opts.map((o) => `${o.v === "" ? "<leer>" : o.v}=„${o.t}“`).join("; ")}] · beide Modelle da: ${String(beide)} · Denk-Steuerung in der Zeile: ${String(zeile.denk)} (Knoepfe im Kopf insgesamt ${zeile.alt}) · Warnzeichen: ${String(zeile.warn)} · Zeile vorher „${String(vorher)}“, nach dem Wechsel auf Platte: ${geschrieben ? `„${geschrieben.m}“` : "NICHT geschrieben"} · Anfrage am Server traegt model „${gesendet}“`);
}

/** P33 und P34 teilen sich einen langsamen Strom: erst die Sperre messen, dann mit Escape abbrechen. */
async function p33p34(c: Ctx): Promise<void> {
  const stub = await startLlmStub({ models: [FAKE_MODEL, FAKE_MODEL_2], takt: STROM_TAKT * 4, nachlaufMs: 0, standard: { text: STROM_TEXT, laenge: STROM_LAENGE } });
  try {
    await chatSenden(c, "SMOKE-ESCAPE lange Antwort", stub.url);
    const laeuft = await pollUntil<boolean>(c.cdp, `const b = document.querySelector(".okit-chat-turn.is-assistant .okit-stream-body"); return b && (b.textContent || "").length > 20 ? true : null;`, 20_000, 150).catch(() => null);
    if (!laeuft) { for (const n of ["P33", "P34"] as const) unmeasured(pn(n), "der Strom kam nicht in Gang (kein Antworttext nach 20 s)"); return; }
    const im = await c.cdp.evaluate<{ select: boolean; reload: boolean; senden: string }>(`
      const bar = document.querySelector(".okit-chat-composer .okit-model-bar");
      const knoepfe = Array.from(bar.querySelectorAll("button"));
      return { select: bar.querySelector(".okit-model-bar-select").disabled === true, reload: knoepfe.length > 0 && knoepfe.some((b) => b.disabled === true), senden: document.querySelector(".okit-chat-send").textContent };
    `);
    // Escape in der Eingabe, wie ein Nutzer.
    const vorGeschlossen = stub.zaehler().clientGeschlossen;
    await c.cdp.evaluate(`document.querySelector(".okit-chat-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); return { ok: true };`);
    const frei = await warteAufFertig(c);
    await sleep(500);
    const nach = await c.cdp.evaluate<{ select: boolean; aborted: string; senden: string; status: string }>(`
      const bar = document.querySelector(".okit-chat-composer .okit-model-bar");
      const a = document.querySelector(".okit-chat-turn.is-assistant .okit-chat-aborted");
      return { select: bar.querySelector(".okit-model-bar-select").disabled === true, aborted: a ? a.textContent : "", senden: document.querySelector(".okit-chat-send").textContent, status: (document.querySelector(".okit-chat-status") || {}).textContent || "" };
    `);
    const serverSahAbbruch = stub.zaehler().clientGeschlossen > vorGeschlossen;
    record(pn("P33"), im.select && im.reload && im.senden === "Stop" && !nach.select,
      `im Lauf: Dropdown gesperrt ${String(im.select)}, Neu-laden gesperrt ${String(im.reload)}, Knopf „${im.senden}“ · nach dem Abbruch: Dropdown gesperrt ${String(nach.select)}`);
    record(pn("P34"), frei === true && nach.aborted === "Stopped." && nach.senden === "Send" && serverSahAbbruch,
      `Senden nach Escape wieder „${nach.senden}“ (frei ${String(frei)}), Zeile unter der Antwort „${nach.aborted}“, Statuszeile „${nach.status}“ · Server sah die geschlossene Verbindung: ${String(serverSahAbbruch)} (${vorGeschlossen} → ${stub.zaehler().clientGeschlossen})`);
  } finally {
    await stub.stop();
  }
}

async function p35(c: Ctx): Promise<void> {
  const GRUND = "model crashed in smoke";
  const stub = await startLlmStub({
    models: [FAKE_MODEL],
    antwort: (_a, n) => (n === 1 ? { status: 500, fehler: GRUND } : { text: "Wieder da.", teile: 2, model: FAKE_MODEL }),
  });
  try {
    await chatSenden(c, "SMOKE-FEHLER erste Frage", stub.url);
    const fehler = await pollUntil<{ text: string; retry: string }>(c.cdp, `
      const e = document.querySelector(".okit-chat-turn.is-assistant .okit-chat-error, .okit-chat-note .okit-chat-error");
      const r = document.querySelector(".okit-chat-retry");
      return e && r ? { text: e.textContent || "", retry: r.textContent || "" } : null;`, 20_000, 250).catch(() => null);
    if (!fehler) { unmeasured(pn("P35"), "nach 20 s keine Fehlerzeile mit „Send again“"); return; }
    const vor = stub.anfragen().filter((a) => a.route === "chat").length;
    await c.cdp.evaluate(`document.querySelector(".okit-chat-retry").click(); return { ok: true };`);
    const wieder = await pollUntil<{ text: string; fehler: number; retry: number }>(c.cdp, `
      const t = Array.from(document.querySelectorAll(".okit-chat-turn.is-assistant")).map((x) => x.textContent || "").join(" ");
      return t.includes("Wieder da.") ? { text: t, fehler: document.querySelectorAll(".okit-chat-error").length, retry: document.querySelectorAll(".okit-chat-retry").length } : null;`, 20_000, 250).catch(() => null);
    const chat = stub.anfragen().filter((a) => a.route === "chat");
    const zweite = chat[1];
    let nutzer = -1;
    try { nutzer = ((JSON.parse(zweite?.body ?? "{}") as { messages?: Array<{ role: string }> }).messages ?? []).filter((m) => m.role === "user").length; } catch { nutzer = -1; }
    record(pn("P35"), fehler.text.includes("HTTP 500") && fehler.text.includes(GRUND) && fehler.retry === "Send again" && wieder !== null && wieder.fehler === 0 && wieder.retry === 0 && chat.length === vor + 1 && nutzer === 1,
      `Fehlerzeile „${fehler.text.slice(0, 160)}“ (HTTP 500 ${String(fehler.text.includes("HTTP 500"))}, Begruendung des Servers ${String(fehler.text.includes(GRUND))}) · Knopf „${fehler.retry}“ · nach dem Klick: Antwort ${wieder ? "da" : "FEHLT"}, Fehlerzeile weg ${String(wieder?.fehler === 0)}, Knopf weg ${String(wieder?.retry === 0)} · Server sah ${chat.length} Anfrage(n), die zweite mit ${nutzer} Nutzernachricht(en)`);
  } finally {
    await stub.stop();
  }
}

async function p36(c: Ctx): Promise<void> {
  const stub = await startLlmStub({
    models: [FAKE_MODEL], takt: 200, nachlaufMs: 400,
    standard: { reasoning: "Ich ueberlege Schritt fuer Schritt, was zu tun ist. ".repeat(6), laenge: 40, text: "Fertig. Und noch ein Satz." },
  });
  try {
    await chatSenden(c, "SMOKE-ZUKLAPPEN bitte nachdenken", stub.url);
    const offen = await pollUntil<boolean>(c.cdp, `
      const d = document.querySelector(".okit-chat-turn.is-assistant details.okit-stream-reasoning");
      return d && d.open && (d.textContent || "").length > 20 ? true : null;`, 15_000, 100).catch(() => null);
    if (!offen) { unmeasured(pn("P36"), "kein offener Denkblock im Strom gesehen — „klappt zu“ waere ohne Ausgangslage nichts wert"); return; }
    await warteAufFertig(c);
    await sleep(600);
    const nach = await c.cdp.evaluate<{ da: boolean; offen: boolean; summary: string; text: string }>(`
      const d = document.querySelector(".okit-chat-turn.is-assistant details.okit-stream-reasoning");
      return { da: !!d, offen: !!(d && d.open), summary: d ? (d.querySelector("summary") || {}).textContent || "" : "", text: d ? (d.querySelector("pre") || {}).textContent || "" : "" };
    `);
    record(pn("P36"), nach.da && !nach.offen && nach.text.includes("ueberlege"),
      `im Strom offen: ${String(offen)} · nach der Antwort: Block da ${String(nach.da)}, offen ${String(nach.offen)}, Zeile „${nach.summary.slice(0, 40)}“, Denktext erhalten ${String(nach.text.includes("ueberlege"))}`);
  } finally {
    await stub.stop();
  }
}

async function p37(c: Ctx): Promise<void> {
  await chatRunde(c, "SMOKE-LINKS please list links");
  const links = await c.cdp.evaluate<Array<{ t: string; h: string | null }>>(`
    return Array.from(document.querySelectorAll(".okit-chat-turn.is-assistant .okit-stream-block a")).map((a) => ({ t: a.textContent || "", h: a.getAttribute("href") }));
  `);
  const von = (t: string) => links.find((l) => l.t === t);
  const gekappt = ["a-js", "b-data", "c-obs", "d-file"].map((t) => ({ t, link: von(t) }));
  // Nicht vakuum: jeder Anker muss existieren (sonst waere „ohne href“ ein Bild, das die Antwort nie hatte), der https-Link seinen href behalten.
  const alleDa = gekappt.every((x) => x.link !== undefined);
  const ok = von("e-ok");
  record(pn("P37"), alleDa && gekappt.every((x) => x.link?.h === null || x.link?.h === undefined) && ok?.h === "https://example.org/ok",
    `Anker im Antworttext: ${links.map((l) => `${l.t} -> ${String(l.h)}`).join("; ")} · alle vier Anker da: ${String(alleDa)}`);
}

/** P43: Befehl „Plugin-Stand als Profilnotiz speichern“ am echten Fenster: Befehlspalette → Auswahl (Obsidian-natives FuzzySuggestModal) → Notiz im Vault → Block gerendert und gegen denselben Stand geprueft.
 *  Zustand: die Notiz wird am Ende geloescht (CORE-TEST-21), der Probe-Stand ist durch `resetProbe` bekannt (maxRounds 50, clamp 10, apiKey = Geheimnis). */
async function p43(c: Ctx): Promise<void> {
  const cmdId = `${PLUGIN_ID}:export-plugin-state`;
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile demo");
  const vorher = await c.cdp.evaluate<{ pfade: string[] }>(`return { pfade: app.vault.getMarkdownFiles().map((f) => f.path) };`);
  await clearNotices(c.cdp);
  // Gegenprobe des Treibers (`--mutation schwaerzen`): die Notiz entsteht, als haette der Befehl nicht geschwaerzt. `saveProfileNote` ist die einzige Stelle, an der der Befehl den Text hinausgibt; der Patch setzt den
  // echten Wert aus der data.json des Probe-Plugins in den Eintrag zurueck (genau das waere der Schaden ohne `redactedProfileNote`). P43 MUSS dann rot werden; der Vorwert kommt im `finally` zurueck.
  if (MUTATION === "schwaerzen") {
    const m = await c.cdp.evaluate<{ ok: boolean; grund?: string }>(`
      const p = app.plugins.plugins[${q(PLUGIN_ID)}];
      if (!p || typeof p.controller.saveProfileNote !== "function") return { ok: false, grund: "saveProfileNote fehlt am Plugin" };
      window.__saMutP43 = p.controller.saveProfileNote;
      const orig = p.controller.saveProfileNote.bind(p);
      p.controller.saveProfileNote = async (name, text) => {
        const m = /^(\\x60{3,})settings-profile\\n([\\s\\S]*?)\\n\\1\\n?$/.exec(text);
        if (!m) return orig(name, text);
        const profil = JSON.parse(m[2]);
        const roh = JSON.parse(await app.vault.adapter.read(app.vault.configDir + ${q(PROBE_DATA)}));
        if (!profil.plugins || !(${q(PROBE_ID)} in profil.plugins)) throw new Error("Mutation schwaerzen: die Notiz traegt " + ${q(PROBE_ID)} + " nicht unter plugins");
        profil.plugins[${q(PROBE_ID)}] = roh;
        return orig(name, m[1] + "settings-profile\\n" + JSON.stringify(profil, null, 2) + "\\n" + m[1] + "\\n");
      };
      return { ok: true };`);
    if (!m.ok) throw new Vorbedingung(`--mutation schwaerzen laesst sich nicht einbauen: ${m.grund ?? "?"}`);
  }
  const cmd = await c.cdp.evaluate<{ da: boolean; name: string }>(`const cmd = app.commands.commands[${q(cmdId)}]; if (cmd) app.commands.executeCommandById(${q(cmdId)}); return { da: !!cmd, name: cmd ? cmd.name : "" };`);
  if (!cmd.da) { record(pn("P43"), false, `Befehl ${cmdId} ist nicht registriert`); return; }
  let angelegt: string | null = null;
  try {
    const auswahl = await pollUntil<{ items: string[] }>(c.cdp, `const items = Array.from(document.querySelectorAll(".prompt .suggestion-item")).map((e) => (e.textContent ?? "").trim()); return items.length > 0 ? { items } : null;`, 6000, 150);
    if (!auswahl) { record(pn("P43"), false, `Befehl „${cmd.name}“ oeffnet keine Auswahl (kein .prompt .suggestion-item)`); return; }
    const gewaehlt = await c.cdp.evaluate<{ ok: boolean }>(`const el = Array.from(document.querySelectorAll(".prompt .suggestion-item")).find((e) => (e.textContent ?? "").includes("(" + ${q(PROBE_ID)} + ")")); if (!el) return { ok: false }; el.click(); return { ok: true };`);
    if (!gewaehlt.ok) { record(pn("P43"), false, `die Auswahl nennt ${PROBE_ID} nicht: ${JSON.stringify(auswahl.items)}`); return; }
    const gespeichert = await warteAufNotice(c.cdp, "Saved profile note:");
    const zurueck = await warteAufNotice(c.cdp, `plugins.${PROBE_ID}.apiKey`, 3000);
    const nachher = await c.cdp.evaluate<{ pfade: string[] }>(`return { pfade: app.vault.getMarkdownFiles().map((f) => f.path) };`);
    const neu = nachher.pfade.filter((p) => !vorher.pfade.includes(p));
    angelegt = neu[0] ?? null;
    if (neu.length !== 1 || angelegt === null) { record(pn("P43"), false, `erwartet genau eine neue Notiz, gefunden ${neu.length}: ${JSON.stringify(neu)} · Meldung ${gespeichert === null ? "FEHLT" : "da"}`); return; }
    const inhalt = (await c.cdp.evaluate<{ t: string }>(`return { t: await app.vault.adapter.read(${q(angelegt)}) };`)).t;
    const stand = await leseProbeText(c.cdp);
    await oeffneNotiz(c.cdp, angelegt.replace(/\.md$/, ""));
    const z = await leseZeilen(c.cdp);
    const status = z.rows.map((r) => `${r.path}:${r.status.split(" ")[0]}`);
    const alleGleich = z.rows.length >= 3 && z.rows.every((r) => r.status === "already set" || r.status.startsWith("secret"));
    const schluesselZeile = z.rows.some((r) => r.path === "apiKey" && r.status.startsWith("secret"));
    const nameOk = /^(?:.*\/)?Settings profile \d{4}-\d{2}-\d{2} \d{2}-\d{2}(?: \d+)?\.md$/.test(angelegt);
    const ohneSelbst = auswahl.items.every((i) => !i.includes(`(${PLUGIN_ID})`));
    const ohneSchluessel = !inhalt.includes(PROBE_API_KEY) && !(zurueck ?? "").includes(PROBE_API_KEY);
    const trifft = inhalt.includes("settings-profile") && inhalt.includes('"maxRounds": 50') && inhalt.includes(PROBE_ID);
    record(pn("P43"), /Save plugin settings as profile note/.test(cmd.name) && gespeichert !== null && zurueck !== null && ohneSchluessel && trifft && nameOk && ohneSelbst && alleGleich && schluesselZeile && stand.includes(PROBE_API_KEY),
      `Befehl „${cmd.name}“ · Auswahl ${JSON.stringify(auswahl.items)} (ohne ${PLUGIN_ID}: ${String(ohneSelbst)}) · Notiz ${angelegt} (Name ok ${String(nameOk)}, traegt maxRounds 50: ${String(trifft)}, ohne Schluessel ${String(ohneSchluessel)}) · Meldung „${(gespeichert ?? "FEHLT").split("\n")[0]}“ · zurueckgehalten ${zurueck === null ? "FEHLT" : "genannt"} · Pruefung gegen denselben Stand: ${status.join(", ")} (alle gleich/secret ${String(alleGleich)}, Schluessel-Zeile secret ${String(schluesselZeile)}) · data.json unveraendert ${String(stand.includes(PROBE_API_KEY))}`);
  } finally {
    // Eigener Zustand: die angelegte Notiz weg, das Blatt zu (der Folgepunkt misst nicht auf unserem Rest).
    await c.cdp.evaluate(`const f = ${q(angelegt ?? "")} ? app.vault.getAbstractFileByPath(${q(angelegt ?? "")}) : null; if (f) await app.vault.delete(f); return { ok: true };`).catch(() => undefined);
    await c.cdp.evaluate(`const p = app.plugins.plugins[${q(PLUGIN_ID)}]; if (p && window.__saMutP43) { p.controller.saveProfileNote = window.__saMutP43; delete window.__saMutP43; } return { ok: true };`).catch(() => undefined);
  }
}

/** P44-P46: Modellzeile mit Gruppen je Endpunkt am echten Fenster (obsidian-kit 0.89.0, Welle 34). Ein echter Endpoint Manager gibt es im Staging-Vault nicht; `installFakeManager` setzt den Fake in den
 *  Slot (drei Endpunkte: `lm`, `zwei`, `aus` unerreichbar), `fakeManagerAendere` aendert ihn und meldet „changed“. Die Zeile sitzt im Composer des Chats (`.okit-model-bar-select`). Der Treiber stellt Fake,
 *  Einstellung und Chat-Ansicht am Ende wieder her (CORE-TEST-21). Gegenproben im Punkt: P44 misst die flache Liste VOR dem Manager, P45 den Zustand VOR dem Abschalten, P46 die Zahl der Hoerer. */
/** `--mutation endpoints|abo|schwaerzen`: Gegenprobe des Treibers (endpoints und abo fuer P44-P46, siehe p44p46; schwaerzen fuer P43, siehe p43). */
let MUTATION: string | undefined;
interface Zeile44 { alle: string[]; gruppen: Array<{ label: string; optionen: Array<{ text: string; disabled: boolean; wert: string }> }>; erste: string; wert: string; text: string; warn: boolean; warnText: string }
const LIES44 = (bedingung: string): string => `
  const s = document.querySelector(".okit-model-bar-select");
  if (!s) return null;
  const w = document.querySelector(".okit-model-bar-warn");
  const z = { alle: [...s.options].map((o) => o.textContent ?? ""),
    gruppen: [...s.querySelectorAll("optgroup")].map((g) => ({ label: g.label, optionen: [...g.querySelectorAll("option")].map((o) => ({ text: o.textContent ?? "", disabled: o.disabled, wert: o.value })) })),
    erste: s.options[0] ? s.options[0].textContent ?? "" : "", wert: s.value, text: s.selectedOptions[0] ? s.selectedOptions[0].textContent ?? "" : "",
    warn: !!w && !w.classList.contains("is-hidden"), warnText: w ? (w.getAttribute("aria-label") ?? "") : "" };
  return (${bedingung}) ? z : null;`;

async function p44p46(c: Ctx): Promise<void> {
  const PLG = `app.plugins.plugins[${q(PLUGIN_ID)}]`;
  const warte = (bedingung: string, ms = 15_000): Promise<Zeile44 | null> => pollUntil<Zeile44>(c.cdp, LIES44(bedingung), ms, 250).catch(() => null);
  const oeffneChat = async (): Promise<void> => {
    await c.cdp.evaluate(`app.workspace.detachLeavesOfType("settings-assistant-chat"); await new Promise((r) => setTimeout(r, 300)); app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)}); return { ok: true };`);
  };
  const gespeicherteWahl = async (): Promise<unknown> => c.cdp.evaluate<unknown>(`
    try { return JSON.parse(await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${q(PLUGIN_ID)} + "/data.json")).endpointChoice ?? null; } catch { return "unlesbar"; }`);
  const P44 = pn("P44"), P45 = pn("P45"), P46 = pn("P46");
  try {
    // Ohne Manager: die flache Liste (Gegenprobe zu P44). Der eigene Endpunkt zeigt den Fake des Treibers.
    await chatVorbereiten(c);
    const flach = await warte(`z.alle.length >= 1`);
    if (flach === null) { for (const n of [P44, P45, P46]) unmeasured(n, "die Modellzeile ist ohne Manager nicht erschienen (kein .okit-model-bar-select)"); return; }
    const ep = (id: string, url: string, models: string[], extra: Record<string, unknown> = {}) => ({ id, label: `Smoke ${id}`, url, models, ...extra });
    const inst = await installFakeManager(c.cdp, { endpunkte: [ep("lm", c.fake.url, ["qwen-smoke", "lm-zwei"]), ep("zwei", c.fake.url, ["z-eins", "z-zwei"]), ep("aus", c.fake.url, ["aus-std"], { unerreichbar: true })], invalidiere: [PLUGIN_ID] });
    if (!inst.installiert) throw new Vorbedingung(`Fake-Manager nicht eingebaut: ${inst.grund ?? "?"}`);
    await c.cdp.evaluate(`const p = ${PLG}; p.settings.endpointChoice = {}; await p.saveSettings(); return { ok: true };`);
    // Gegenprobe des Treibers (`--mutation endpoints|abo`): macht die Modellzeile blind, damit der Punkt rot werden MUSS. `endpoints`: die Verbindung kennt keine Endpunkte (flache Liste), `abo`: weder Verbindung
    // noch Manager melden der Zeile etwas. Ohne den Schalter bleibt alles unberuehrt.
    if (MUTATION === "endpoints") await c.cdp.evaluate(`const l = ${PLG}.llm; window.__saMut = { e: l.endpoints }; l.endpoints = () => []; return { ok: true };`);
    if (MUTATION === "abo") await c.cdp.evaluate(`const l = ${PLG}.llm; const a = app.plugins.plugins["llm-endpoint-manager"].api; window.__saMut = { s: l.subscribe, o: a.on }; l.subscribe = () => () => {}; a.on = () => () => {}; return { ok: true };`);
    await oeffneChat();

    // --- P44: Gruppen und Wahl ----------------------------------------------------------------
    const z = await warte(`z.gruppen.length === 3 && z.gruppen.every((g) => g.optionen.length > 0) && !z.gruppen.some((g) => g.optionen.some((o) => /loading|laedt|lädt/i.test(o.text)))`);
    if (z === null) {
      // Der Fake steht nachweislich im Slot (list liefert drei Chat-Endpunkte): zeigt die Zeile trotzdem keine Gruppen, ist das ein Befund am Plugin (rot), nicht „nichts gemessen“.
      const jetzt = await c.cdp.evaluate<{ endpunkte: number; optionen: string[] }>(`const a = app.plugins.plugins["llm-endpoint-manager"]?.api; const s = document.querySelector(".okit-model-bar-select"); return { endpunkte: a ? a.list({ capability: "chat" }).length : -1, optionen: s ? [...s.options].map((o) => o.textContent ?? "") : [] };`);
      if (jetzt.endpunkte !== 3) unmeasured(P44, `der Fake-Manager liefert ${jetzt.endpunkte} statt 3 Chat-Endpunkte: die Ausgangslage fehlt`);
      else record(P44, false, `der Manager liefert 3 Endpunkte, die Zeile zeigte nach 15 s keine drei fertigen Gruppen · Optionen ${JSON.stringify(jetzt.optionen)}`);
    }
    else {
      const gr = (label: string) => z.gruppen.find((g) => g.label === label);
      const lm = gr("Smoke lm"), zwei = gr("Smoke zwei"), aus = gr("Smoke aus");
      const texte = (g?: { optionen: Array<{ text: string }> }) => (g ? g.optionen.map((o) => o.text).join("|") : "");
      const gruppenOk = !!lm && !!zwei && !!aus && texte(lm) === "Default (qwen-smoke)|qwen-smoke|lm-zwei" && texte(zwei) === "Default (z-eins)|z-eins|z-zwei"
        && aus.optionen.some((o) => o.disabled && o.wert === "" && /not reachable|nicht erreichbar/i.test(o.text));
      const waehle = await c.cdp.evaluate<boolean>(`
        const s = document.querySelector(".okit-model-bar-select");
        const o = [...s.querySelectorAll("optgroup")].filter((g) => g.label === "Smoke zwei").flatMap((g) => [...g.querySelectorAll("option")]).find((x) => x.textContent === "z-zwei");
        if (!o) return false;
        s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); return true;`);
      const nach = await pollUntil<{ wahl: unknown; text: string }>(c.cdp, `
        const p = ${PLG}; const s = document.querySelector(".okit-model-bar-select");
        const w = p.settings.endpointChoice;
        return w && w.endpointId === "zwei" && w.model === "z-zwei" ? { wahl: w, text: s.selectedOptions[0] ? s.selectedOptions[0].textContent : "" } : null;`, 10_000, 250).catch(() => null);
      const gespeichert = await gespeicherteWahl();
      record(P44, gruppenOk && waehle && nach !== null && nach.text === "z-zwei" && JSON.stringify(gespeichert) === JSON.stringify({ endpointId: "zwei", model: "z-zwei" }) && flach.gruppen.length === 0 && /Automatic|Automatisch/i.test(z.erste),
        `ohne Manager ${flach.gruppen.length} Gruppen (Optionen ${JSON.stringify(flach.alle)}) · mit Manager ${z.gruppen.map((g) => `${g.label}[${g.optionen.map((o) => o.text + (o.disabled ? " (gesperrt)" : "")).join(", ")}]`).join(" · ")} · erste Option „${z.erste}“ · nach der Wahl: gewaehlt ${waehle ? "ja" : "NEIN"}, gezeigt „${nach?.text ?? "?"}“, data.json ${JSON.stringify(gespeichert)}`);
    }

    // --- P45: verwaiste Wahl ------------------------------------------------------------------
    // Mit `strictChoice` springt kein Endpunkt ein: ueber dem stehenden Gespraech steht der Grund mit Knopf, Senden ist gesperrt (Knopf und Enter), die Modellzeile bietet die anderen Endpunkte (Kit SK-19).
    const vorWaise = await warte(`z.text === "z-zwei"`, 5000);
    if (vorWaise === null) unmeasured(P45, "die Wahl z-zwei war vor dem Abschalten nicht gezeigt (P44 hat sie nicht gesetzt): die Ausgangslage fehlt");
    else {
      const LIES45 = `
        const sicht = (el) => !!el && !el.classList.contains("okit-chat-hidden") && el.getClientRects().length > 0;
        const leer = document.querySelector(".okit-chat-empty"), log = document.querySelector(".okit-chat-log"), i = document.querySelector(".okit-chat-input"), w = document.querySelector(".okit-model-bar-warn"), s = document.querySelector(".okit-model-bar-select");
        return { leer: sicht(leer), grund: leer?.querySelector(".okit-chat-empty-text")?.textContent ?? "", knopf: sicht(leer?.querySelector("button.mod-cta")), eingabe: sicht(i), entwurf: i?.value ?? "", verlauf: sicht(log) ? log.textContent : "",
          zeile: s?.selectedOptions[0]?.textContent ?? null, warn: !!w && !w.classList.contains("is-hidden"),
          sendeZu: document.querySelector(".okit-chat-send")?.disabled === true,
          andere: s ? [...s.querySelectorAll("optgroup option")].filter((o) => !o.disabled).map((o) => o.textContent ?? "") : [] };`;
      type Stand45 = { leer: boolean; grund: string; knopf: boolean; eingabe: boolean; entwurf: string; verlauf: string; zeile: string | null; warn: boolean; sendeZu: boolean; andere: string[] };
      const lies45 = (): Promise<Stand45> => c.cdp.evaluate<Stand45>(LIES45);
      const FRAGE = "P45 Gespraech bleibt stehen", ENTWURF = "P45 angefangener Entwurf";
      await c.cdp.evaluate(`const i = document.querySelector(".okit-chat-input"); i.value = ${q(FRAGE)}; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector(".okit-chat-send").click(); return { ok: true };`);
      const beantwortet = await pollUntil<{ ok: boolean }>(c.cdp, `const n = document.querySelector(".okit-chat-new"); const l = document.querySelector(".okit-chat-log"); return n && !n.disabled && l && l.textContent.includes(${q(FRAGE)}) ? { ok: true } : null;`, 20_000, 250).catch(() => null);
      await sleep(1000);
      await c.cdp.evaluate(`const i = document.querySelector(".okit-chat-input"); i.value = ${q(ENTWURF)}; i.dispatchEvent(new Event("input", { bubbles: true })); return { ok: true };`);
      const davor = await lies45();
      const anfragenDavor = c.fake.bodies.length;
      const a1 = await fakeManagerAendere(c.cdp, { enabled: { zwei: false } });
      if ("fehler" in a1) throw new Vorbedingung(a1.fehler);
      await c.cdp.evaluate(`const p = ${PLG}; p.llm.invalidate(); await p.llm.resolve(); return { ok: true };`);
      await pollUntil<{ ok: boolean }>(c.cdp, `const l = document.querySelector(".okit-chat-empty"); return l && !l.classList.contains("okit-chat-hidden") ? { ok: true } : null;`, 10_000, 250).catch(() => null);
      await sleep(1000);
      const ab = await lies45();
      if (BILDER !== undefined) { mkdirSync(BILDER, { recursive: true }); writeFileSync(join(BILDER, "p45-chosen-endpoint-switched-off.png"), await capture(c.cdp)); }
      // Senden versuchen (Knopf und Enter): es darf nichts hinausgehen und der Entwurf muss stehen bleiben.
      await c.cdp.evaluate(`document.querySelector(".okit-chat-send")?.click(); document.querySelector(".okit-chat-input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return { ok: true };`);
      await sleep(1500);
      const nachVersuch = await lies45();
      const waehrend = await gespeicherteWahl();
      const anfragenAb = c.fake.bodies.length;
      await fakeManagerAendere(c.cdp, { enabled: { zwei: true } });
      await c.cdp.evaluate(`const p = ${PLG}; p.llm.invalidate(); await p.llm.resolve(); return { ok: true };`);
      const zurueck = await warte(`z.text === "z-zwei" && !z.warn`, 10_000);
      await sleep(1000);
      const danach = await lies45();
      if (beantwortet === null) unmeasured(P45, `das Gespraech vor dem Abschalten kam nicht zustande · davor ${JSON.stringify(davor)}`);
      else record(P45, !davor.leer && davor.verlauf.includes(FRAGE)
          && ab.leer && /switched off|abgeschaltet/i.test(ab.grund) && ab.knopf && ab.verlauf.includes(FRAGE) && ab.sendeZu && anfragenAb === anfragenDavor
          && nachVersuch.entwurf === ENTWURF && ab.andere.includes("qwen-smoke")
          && JSON.stringify(waehrend) === JSON.stringify({ endpointId: "zwei", model: "z-zwei" })
          && zurueck !== null && !danach.leer && danach.eingabe && danach.verlauf.includes(FRAGE) && danach.entwurf === ENTWURF,
        `abgeschaltet ${JSON.stringify({ ...ab, verlauf: ab.verlauf.slice(0, 40) })} · Anfragen ${String(anfragenDavor)}→${String(anfragenAb)} · data.json ${JSON.stringify(waehrend)} · wieder an: Zeile ${JSON.stringify(danach.zeile)}, Verlauf da ${String(danach.verlauf.includes(FRAGE))}, Entwurf „${danach.entwurf}“`);
      // Eigenes Gespraech wieder ablegen, die Folgepunkte beginnen leer (CORE-TEST-21).
      await c.cdp.evaluate(`const i = document.querySelector(".okit-chat-input"); if (i) { i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); } document.querySelector(".okit-chat-new")?.click(); return { ok: true };`);
    }

    // --- P46: Selbst-Abo ----------------------------------------------------------------------
    const vor = await warte(`z.gruppen.length === 3`, 5000);
    if (vor === null) unmeasured(P46, "vor der Aenderung standen nicht drei Gruppen: die Ausgangslage fehlt");
    else {
      // Das Plugin selbst haengt am Manager (`main.ts`: `onEndpointManagerChanged` → `refreshChatViews`) und wuerde die Zeile neu bauen. Fuer diese Messung wird `refreshChatViews` zum Zaehler OHNE Durchruf:
      // zeichnet die Zeile trotzdem neu, hat sie sich selbst abonniert (Kit 0.87.0 `onManagerChanged`/`subscribe`), nicht der Wirt.
      await c.cdp.evaluate(`
        const p = ${PLG}; window.__saRefresh46 = 0; window.__saRefreshOrig46 = p.controller.refreshChatViews;
        p.controller.refreshChatViews = function () { window.__saRefresh46 += 1; return Promise.resolve(); };
        const s = document.querySelector(".okit-model-bar-select"); window.__saSelect46 = s; return { ok: true };`);
      const a2 = await fakeManagerAendere(c.cdp, { entferne: ["aus"] });
      if ("fehler" in a2) throw new Vorbedingung(a2.fehler);
      const nach = await warte(`z.gruppen.length === 2 && !z.gruppen.some((g) => g.label === "Smoke aus")`, 8000);
      const host = await c.cdp.evaluate<{ refresh: number; gleich: boolean }>(`
        const p = ${PLG}; const r = { refresh: window.__saRefresh46, gleich: document.querySelector(".okit-model-bar-select") === window.__saSelect46 };
        p.controller.refreshChatViews = window.__saRefreshOrig46; delete window.__saRefresh46; delete window.__saRefreshOrig46; delete window.__saSelect46; return r;`);
      record(P46, a2.hoerer >= 1 && a2.gemeldet >= 1 && nach !== null && host.gleich,
        `Hoerer am Manager ${a2.hoerer}, gemeldet ${a2.gemeldet} · Gruppen vorher ${vor.gruppen.length}, nachher ${nach === null ? "unveraendert/anders" : String(nach.gruppen.length)} (soll 2, ohne „Smoke aus“) · refreshChatViews des Wirts ${host.refresh}-mal gerufen (gesperrt, ohne Durchruf; der Aufruf ist nicht der Grund der Neuzeichnung) · dieselbe Zeile (select) ${String(host.gleich)}`);
    }
  } finally {
    await c.cdp.evaluate(`
      const p = ${PLG};
      if (window.__saRefreshOrig46) p.controller.refreshChatViews = window.__saRefreshOrig46;
      const m = window.__saMut; if (m) { if (m.e) p.llm.endpoints = m.e; if (m.s) p.llm.subscribe = m.s; delete window.__saMut; }
      p.settings.endpointChoice = {}; await p.saveSettings(); return { ok: true };`).catch(() => undefined);
    await entferneFakeManager(c.cdp, { invalidiere: [PLUGIN_ID] }).catch(() => undefined);
    await c.cdp.evaluate(`app.workspace.detachLeavesOfType("settings-assistant-chat"); return { ok: true };`).catch(() => undefined);
  }
}

/** P42: Haertung des Linkschutzes (code-kit 0.68.0 `link-guard`, obsidian-kit 0.88.0 `dom-guard`). Modelltext erreicht den Waechter im Betrieb nie: `neutralizeModelMarkdown` maskiert `<`
 *  vor dem Parser, die Antwort steht als Text da (Kit-Doku `dom-guard.ts`: „erreicht keiner dieser Faelle den Waechter“). Gemessen wird der Waechter deshalb selbst, am echten Fenster:
 *  rohes HTML mit `on*`, `ping`, `formaction`, `form` und einem sicheren Link wird per DOM (`innerHTML`, kein Obsidian-Sanitizer) in den Bereich gesetzt, den der Beobachter des
 *  Chat-Schreibers ueberwacht (Elternknoten des Antwortblocks). Gegenprobe: dasselbe HTML in einem Element ausserhalb davon muss alle fuenf Marker behalten, sonst haette
 *  der Punkt nie rot werden koennen. Die Kappung wirkt asynchron im Beobachter-Callback; gelesen wird nach einer kurzen Wartezeit. */
async function p42(c: Ctx): Promise<void> {
  await c.cdp.evaluate(`delete window.${HTML_MARKER}; return { ok: true };`);
  // Langsamer Strom: der Beobachter lebt nur bis zum Ende der Antwort (`writer.destroy()`), die Probe muss mitten im Strom einfallen.
  const stub = await startLlmStub({ models: [FAKE_MODEL], takt: 250, standard: { laenge: 8, text: "Probe laeuft, bitte warten. ".repeat(12), model: FAKE_MODEL } });
  try {
    await chatSenden(c, "SMOKE-HTML please render html", stub.url);
    const probe = `
      const HTML = ${q(HTML_PROBE)};
      const body = document.querySelector(".okit-chat-turn.is-assistant .okit-stream-body");
      if (!body) return null;
      const zaehle = (root) => {
        const all = Array.from(root.querySelectorAll("*"));
        const anker = all.find((e) => e.localName === "a" && e.textContent === "h-ok");
        return {
          anker: anker ? { h: anker.getAttribute("href"), attrs: anker.getAttributeNames().filter((n) => n.startsWith("on") || n === "ping") } : null,
          forms: all.filter((e) => e.localName === "form").length,
          formaction: all.filter((e) => e.hasAttribute("formaction")).length,
          on: all.filter((e) => e.getAttributeNames().some((n) => n.startsWith("on"))).length,
          ping: all.filter((e) => e.hasAttribute("ping")).length,
        };
      };
      const send = document.querySelector(".okit-chat-send");
      const laeuft = !!send && send.textContent !== "Send";
      // Gegenprobe: ausserhalb des beobachteten Bereichs, im Dokument angehaengt (kein Sanitizer; Ladeziele zeigen auf .invalid).
      const aussen = document.body.createDiv();
      aussen.innerHTML = HTML;
      const gegen = zaehle(aussen);
      // Messung: in den beobachteten Bereich (area.bodyEl des Schreibers).
      const innen = body.createDiv({ cls: "sa-p42-probe" });
      innen.innerHTML = HTML;
      await new Promise((r) => setTimeout(r, 800));
      const mess = zaehle(innen);
      const laeuftNoch = !!document.querySelector(".okit-chat-send") && document.querySelector(".okit-chat-send").textContent !== "Send";
      innen.remove(); aussen.remove();
      return { laeuft, laeuftNoch, gegen, mess, marker: String(window.${HTML_MARKER}) };`;
    type Zahl = { anker: { h: string | null; attrs: string[] } | null; forms: number; formaction: number; on: number; ping: number };
    const d = await pollUntil<{ laeuft: boolean; laeuftNoch: boolean; gegen: Zahl; mess: Zahl; marker: string }>(c.cdp, probe, 20_000, 150).catch(() => null);
    if (!d) { unmeasured(pn("P42"), "kein Antwortbereich im laufenden Strom gefunden (nach 20 s)"); return; }
    // Gueltig nur, wenn der Strom waehrend der ganzen Probe lief: danach ist der Beobachter getrennt und „nicht gekappt“ waere kein Befund ueber den Waechter.
    if (!d.laeuft || !d.laeuftNoch) { unmeasured(pn("P42"), `der Strom lief nicht waehrend der Probe (Beginn ${String(d.laeuft)}, Ende ${String(d.laeuftNoch)}): der Beobachter war nicht angehaengt`); return; }
    const g = d.gegen;
    const gegenWirkt = g.forms >= 1 && g.formaction >= 1 && g.on >= 2 && g.ping >= 1 && g.anker !== null && g.anker.attrs.length >= 2;
    if (!gegenWirkt) { unmeasured(pn("P42"), `die Gegenprobe ausserhalb des Beobachters behielt nicht alle Marker (form ${g.forms}, formaction ${g.formaction}, on* ${g.on}, ping ${g.ping}, Anker ${JSON.stringify(g.anker)}): „gekappt“ waere ohne sie nichts wert`); return; }
    const m = d.mess;
    const anker = m.anker !== null && m.anker.h === "https://example.org/ok" && m.anker.attrs.length === 0;
    record(pn("P42"), anker && m.forms === 0 && m.formaction === 0 && m.on === 0 && m.ping === 0 && d.marker === "undefined",
      `im beobachteten Bereich (Strom lief): https-Anker ${m.anker ? `da, href ${String(m.anker.h)}, on*/ping [${m.anker.attrs.join(",")}]` : "FEHLT"} · form ${m.forms} · formaction ${m.formaction} · on* ${m.on} · ping ${m.ping} · Marker ${d.marker} (verlangt: undefined) · Gegenprobe ausserhalb: form ${g.forms}, formaction ${g.formaction}, on* ${g.on}, ping ${g.ping}, Anker-Attribute [${g.anker?.attrs.join(",")}] (alle > 0 verlangt)`);
  } finally {
    await stub.stop();
  }
}

/** Floor 1.15.1: der Host zeichnet den Tab aus den Definitionen und laesst die Hatch-Zeilen bei jedem Zeigen neu laufen — ohne eigenen Haken. Gemessen: ein Lauf,
 *  der bei geschlossenem Tab entsteht (hier im alten Ablageformat), steht beim naechsten Oeffnen in der Liste; entfernt, ist er beim uebernaechsten wieder weg
 *  (Gegenprobe: eine stehengebliebene alte Zeichnung faende den Unterschied nicht). */
async function p38(c: Ctx): Promise<void> {
  const ordner = `snapshots/2099-01-01T00-00-00`;
  const basis = `app.vault.configDir + "/plugins/${PLUGIN_ID}/${ordner}"`;
  const zeilen = async (): Promise<number> => {
    let stelle: SettingsStelle | null = null;
    try {
      stelle = await openSettings(c.cdp, c.port);
      await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".sa-snapshots") ? { ok: true } : null;`, 5000, 250);
      await sleep(700);
      return (await stelle.cdp.evaluate<{ n: number }>(`return { n: document.querySelectorAll(".okit-vlist-row").length };`)).n;
    } finally { closeSettings(c.cdp, stelle); await schliesseEinstellungen(c.cdp); await warteAufGeschlosseneSettings(c.port); }
  };
  const vorher = await zeilen();
  await c.cdp.evaluate(`
    const d = ${basis}; await app.vault.adapter.mkdir(d);
    await app.vault.adapter.write(d + "/manifest.json", JSON.stringify({ version: 1, at: "2099-01-01T00:00:00.000Z", origin: "note:Alt.md", files: [{ path: app.vault.configDir + "/hotkeys.json", existed: false, afterHash: null }] }));
    return true;
  `);
  let mit = -1;
  try { mit = await zeilen(); } finally { await c.cdp.evaluate(`await app.vault.adapter.rmdir(${basis}, true); return true;`); }
  const danach = await zeilen();
  record(pn("P38"), mit === vorher + 1 && danach === vorher, `Zeilen vorher ${vorher}, mit dem inzwischen entstandenen (alten) Lauf ${mit}, nach dem Entfernen ${danach}`);
}

async function p47(c: Ctx): Promise<void> {
  const apply = `${PLUGIN_ID}:apply-profile`;
  const save = `${PLUGIN_ID}:save-suggestion-as-note`;
  const verfuegbar = (id: string): Promise<boolean> => c.cdp.evaluate<boolean>(`const cmd = app.commands.commands[${q(id)}]; return !!cmd && cmd.checkCallback(true) === true;`);
  await resetProbe(c.cdp);
  const vorherText = await leseProbeText(c.cdp);
  await c.cdp.evaluate(`const p = "ohne-profil.md"; const f = app.vault.getAbstractFileByPath(p) ?? await app.vault.create(p, "nur Text"); await app.workspace.getLeaf(false).openFile(f); await new Promise((r) => setTimeout(r, 400)); return true;`);
  const ohne = await verfuegbar(apply);
  await oeffneNotiz(c.cdp, "Profile demo");
  const mit = await verfuegbar(apply);
  await c.cdp.evaluate(`app.commands.executeCommandById(${q(apply)}); return true;`);
  const dlg = await warteAufDialog([c.cdp]);
  const titel = dlg?.info.title ?? "";
  if (dlg) { await dialogKlick(dlg.cdp, "cancel"); await dialogWeg(dlg.cdp); }
  const unveraendert = (await leseProbeText(c.cdp)) === vorherText;
  const antwort = ["```settings-profile", JSON.stringify({ version: 1, plugins: { [PROBE_ID]: { maxRounds: 20 } } }), "```"].join("\n");
  const saveOhne = await c.cdp.evaluate<boolean>(`const pl = app.plugins.plugins[${q(PLUGIN_ID)}]; window.__saVerlauf = pl.controller.chatState.history; pl.controller.chatState.history = { entries: [], nextId: 1 }; return app.commands.commands[${q(save)}]?.checkCallback(true) === true;`);
  await clearNotices(c.cdp);
  await c.cdp.evaluate(`const pl = app.plugins.plugins[${q(PLUGIN_ID)}]; pl.controller.chatState.history = { entries: [{ kind: "assistant", id: 1, text: ${q(antwort)}, reasoning: "", state: "done" }], nextId: 2 }; app.commands.executeCommandById(${q(save)}); return true;`);
  const notiz = await warteAufNotice(c.cdp, "Settings profile");
  const dateien = await c.cdp.evaluate<{ n: number; inhalt: boolean }>(`
    const neu = app.vault.getMarkdownFiles().filter((f) => f.basename.startsWith("Settings profile "));
    let inhalt = false;
    for (const f of neu) { if ((await app.vault.read(f)).includes('"maxRounds": 20')) inhalt = true; await app.fileManager.trashFile(f); }
    app.plugins.plugins[${q(PLUGIN_ID)}].controller.chatState.history = window.__saVerlauf;
    const alt = app.vault.getAbstractFileByPath("ohne-profil.md"); if (alt) await app.fileManager.trashFile(alt);
    return { n: neu.length, inhalt };
  `);
  record(pn("P47"), !ohne && mit && titel !== "" && unveraendert && !saveOhne && notiz !== null && dateien.n >= 1 && dateien.inhalt,
    `Apply ohne Block verfuegbar: ${String(ohne)}, in „Profile demo“: ${String(mit)}, Dialog „${titel || "FEHLT"}“, nach Abbrechen Datei unveraendert: ${String(unveraendert)} · Save ohne Vorschlag verfuegbar: ${String(saveOhne)}, Notice ${notiz === null ? "FEHLT" : "da"}, neue Profilnotizen ${dateien.n}, mit dem Wert: ${String(dateien.inhalt)}`);
}

/** sa-probe mit genau diesem Dateitext laden: `JSON.stringify` wie in `resetProbe` kann eine Zahl jenseits von 2^53 nicht schreiben. */
async function schreibeProbeRoh(cdp: Cdp, text: string): Promise<void> {
  const r = await cdp.evaluate<{ ok: boolean }>(`
    const id = ${q(PROBE_ID)};
    if (app.plugins.plugins[id]) await app.plugins.disablePlugin(id);
    await app.vault.adapter.write(app.vault.configDir + ${q(PROBE_DATA)}, ${q(text)});
    await app.plugins.enablePlugin(id);
    await new Promise((r) => setTimeout(r, 400));
    return { ok: !!app.plugins.plugins[id] };
  `);
  if (!r.ok) throw new Vorbedingung("sa-probe laesst sich nicht neu laden");
  if ((await leseProbeText(cdp)) !== text) throw new Vorbedingung("der Rohtext steht nach dem Laden nicht unveraendert in der Datei");
}
const rohDaten = (zahl: string): string => `{\n  "maxRounds": 50,\n  "clamp": 10,\n  "saveOnUnload": false,\n  "bigId": ${zahl}\n}`;

async function p48(c: Ctx): Promise<void> {
  const gross = "9007199254740993";
  const jsGross = "18446744073709552000";
  await schreibeProbeRoh(c.cdp, rohDaten(gross));
  await oeffneNotiz(c.cdp, "Profile demo");
  const z = await leseZeilen(c.cdp);
  await clearNotices(c.cdp);
  // Faellt die Wache aus, wird hier angewendet: dann zeigt die Datei den Schaden.
  if (z.applyDisabled === false) {
    await klickeAnwenden(c.cdp);
    if (await warteAufDialog([c.cdp], 4000)) { await dialogKlick(c.cdp, "cta"); await dialogWeg(c.cdp); await sleep(800); }
  }
  const nach = await leseProbeText(c.cdp);
  const profil = JSON.stringify({ version: 1, plugins: { [PROBE_ID]: { maxRounds: 1 } } }).replace('"maxRounds":1', `"maxRounds":${gross}`);
  const api = await c.cdp.evaluate<{ error?: string }>(`return await app.plugins.plugins[${q(PLUGIN_ID)}].api.planProfile(${q(profil)});`);
  await schreibeProbeRoh(c.cdp, rohDaten(jsGross));
  await oeffneNotiz(c.cdp, "Profile demo");
  const g = await leseZeilen(c.cdp);
  await clearNotices(c.cdp);
  await klickeAnwenden(c.cdp);
  if (!(await warteAufDialog([c.cdp]))) throw new Vorbedingung("Anwenden-Dialog der Gegenprobe oeffnet sich nicht");
  await dialogKlick(c.cdp, "cta");
  await dialogWeg(c.cdp);
  await warteAufNotice(c.cdp, "Settings applied");
  await sleep(500);
  const gNach = await leseProbeText(c.cdp);
  const wache = (z.rows[0]?.cls.includes("is-number-loss") ?? false) && z.applyDisabled === true && nach === rohDaten(gross);
  const abgelehnt = api.error === "number-loss";
  const gegen = (g.rows[0]?.cls.includes("is-change") ?? false) && gNach.includes(`"bigId": ${jsGross}`) && gNach.includes('"maxRounds": 20');
  record(pn("P48"), wache && abgelehnt && gegen,
    `Zeile „${z.rows[0]?.status ?? "FEHLT"}“, Anwenden gesperrt ${String(z.applyDisabled)}, Datei byte-gleich ${String(nach === rohDaten(gross))}${nach === rohDaten(gross) ? "" : ` (jetzt: ${/"bigId": *([0-9]+)/.exec(nach)?.[1] ?? "?"})`} · API-Profil: ${api.error ?? "ANGENOMMEN"} · Gegenprobe: Zeile „${g.rows[0]?.status ?? "FEHLT"}“, bigId ${/"bigId": *([0-9]+)/.exec(gNach)?.[1] ?? "?"}, maxRounds 20: ${String(gNach.includes('"maxRounds": 20'))}`);
}

const BEIDE = "SA smoke both";
async function p49(c: Ctx): Promise<void> {
  await resetProbe(c.cdp);
  const profil = { version: 1, plugins: { [PROBE_ID]: { maxRounds: 21 } }, hotkeys: { "workspace:toggle-pin": [{ modifiers: ["Mod", "Alt"], key: "J" }] } };
  const alt = await c.cdp.evaluate<{ r: unknown }>(`
    const pl = app.plugins.plugins[${q(PLUGIN_ID)}];
    const root = app.vault.configDir + ${q(SNAP_ROOT)};
    if (await app.vault.adapter.exists(root)) await app.vault.adapter.rmdir(root, true);
    await app.vault.adapter.write(app.vault.configDir + "/hotkeys.json", "{}");
    const r = pl.settings.retention;
    pl.settings.retention = { today: 1, days: 1, weeks: 0, months: 0 };
    const text = ${q(["```settings-profile", JSON.stringify(profil), "```"].join("\n"))};
    const f = app.vault.getAbstractFileByPath(${q(`${BEIDE}.md`)});
    if (f) await app.vault.modify(f, text); else await app.vault.create(${q(`${BEIDE}.md`)}, text);
    await new Promise((res) => setTimeout(res, 800));
    return { r };
  `);
  const hotkeys = (): Promise<string> => c.cdp.evaluate<{ t: string }>(`return { t: await app.vault.adapter.read(app.vault.configDir + "/hotkeys.json") };`).then((x) => x.t);
  let stelle: SettingsStelle | null = null;
  try {
    const anwenden = async (notiz: string): Promise<void> => {
      await oeffneNotiz(c.cdp, notiz);
      await clearNotices(c.cdp);
      await klickeAnwenden(c.cdp);
      if (!(await warteAufDialog([c.cdp]))) throw new Vorbedingung(`Anwenden-Dialog zu ${notiz} oeffnet sich nicht`);
      await dialogKlick(c.cdp, "tick");
      await sleep(200);
      await dialogKlick(c.cdp, "cta");
      if (!(await dialogWeg(c.cdp))) throw new Vorbedingung(`Anwenden-Dialog zu ${notiz} schliesst sich nicht`);
      await warteAufNotice(c.cdp, "Settings applied");
      await sleep(1100);
    };
    await anwenden("Profile demo");
    await anwenden(BEIDE);
    const lauf = await neuesterSchnappschuss(c.cdp);
    if (!lauf || lauf.files.length !== 2) throw new Vorbedingung(`der zweite Lauf traegt nicht zwei Dateien (${JSON.stringify(lauf)})`);
    if (!(await hotkeys()).includes('"J"')) throw new Vorbedingung("die Belegung steht nach dem Anwenden nicht in hotkeys.json");
    await clearNotices(c.cdp);
    await c.cdp.evaluate(`app.commands.executeCommandById(${q(`${PLUGIN_ID}:undo-last-apply`)}); return { ok: true };`);
    const d = await warteAufDialog([c.cdp]);
    if (!d) throw new Vorbedingung("„Undo last apply“ oeffnet keinen Dialog");
    // Nur die Plugin-Datei zurueckholen: den Schalter der hotkeys.json ausschalten.
    await c.cdp.evaluate(`
      for (const b of document.querySelectorAll(".modal-container .modal .checkbox-container")) {
        if ((b.getAttribute("aria-label") ?? "").includes("hotkeys.json") && b.classList.contains("is-enabled")) b.click();
      }
      return { ok: true };
    `);
    await sleep(300);
    const knopf = (await warteAufDialog([c.cdp], 1500))?.info.ctaText ?? "?";
    if (knopf !== "Restore 1 file") throw new Vorbedingung(`der Dialog holt nicht genau eine Datei (Knopf „${knopf}“)`);
    await dialogKlick(c.cdp, "cta");
    await warteAufNotice(c.cdp, "Snapshot restored");
    await dialogWeg(c.cdp);
    await sleep(800);
    const erste = (await leseProbe(c.cdp))?.maxRounds;
    const hotkeysDazwischen = (await hotkeys()).includes('"J"');
    const vorab = await c.cdp.evaluate<{ t: string | null }>(`
      const p = app.vault.configDir + ${q(SNAP_ROOT)} + "/" + ${q(lauf.dir)} + "/files/" + app.vault.configDir + "/hotkeys.json";
      return { t: (await app.vault.adapter.exists(p)) ? await app.vault.adapter.read(p) : null };
    `);
    let zweite = "nicht versucht (Lauf weg)";
    let zurueck = false;
    if (vorab.t !== null) {
      await clearNotices(c.cdp);
      stelle = await openSettings(c.cdp, c.port);
      if ((await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".okit-vlist-row") ? { ok: true } : null;`, 5000, 250)) === null) throw new Vorbedingung("die Schnappschuss-Liste hat nach 5 s keine Zeile");
      const k = await stelle.cdp.evaluate<{ ok: boolean; zeilen: string[] }>(`
        const rows = Array.from(document.querySelectorAll(".okit-vlist-row"));
        const r = rows.find((x) => x.textContent.includes(${q(BEIDE)}) && !x.textContent.includes("restore:"));
        if (r) r.click();
        return { ok: !!r, zeilen: rows.map((x) => x.textContent.trim().slice(0, 80)) };
      `);
      if (!k.ok) throw new Vorbedingung(`keine Zeile des zweiten Laufs in der Liste (${k.zeilen.join(" | ")})`);
      const d2 = await warteAufDialog(stelle.eigenesFenster ? [c.cdp, stelle.cdp] : [c.cdp]);
      if (!d2) throw new Vorbedingung("der zweite Zurueckholen-Dialog oeffnet sich nicht");
      zweite = `„${d2.info.ctaText ?? "?"}“`;
      await dialogKlick(d2.cdp, "cta");
      await dialogWeg(d2.cdp);
      await sleep(800);
      zurueck = !(await hotkeys()).includes('"J"');
    }
    record(pn("P49"), erste === 20 && hotkeysDazwischen && vorab.t === "{}" && zurueck,
      `nach dem ersten Zurueckholen: maxRounds ${String(erste)}, Belegung noch da ${String(hotkeysDazwischen)}, Vorabstand der hotkeys.json im Lauf: ${vorab.t === null ? "WEG (Lauf ausgeduennt)" : JSON.stringify(vorab.t)} · zweites Zurueckholen ${zweite}, Belegung entfernt ${String(zurueck)}`);
  } finally {
    closeSettings(c.cdp, stelle);
    await c.cdp.evaluate(`
      const pl = app.plugins.plugins[${q(PLUGIN_ID)}];
      pl.settings.retention = ${JSON.stringify(alt.r)};
      const f = app.vault.getAbstractFileByPath(${q(`${BEIDE}.md`)}); if (f) await app.fileManager.trashFile(f);
      await app.vault.adapter.write(app.vault.configDir + "/hotkeys.json", "{}");
      return { ok: true };
    `);
  }
}

async function p50(c: Ctx): Promise<void> {
  let tab = { text: "" };
  let stelle: SettingsStelle | null = null;
  try {
    stelle = await openSettings(c.cdp, c.port);
    await pollUntil<{ ok: boolean }>(stelle.cdp, `return document.querySelector(".sa-snapshots") ? { ok: true } : null;`, 5000, 250);
    tab = await stelle.cdp.evaluate<{ text: string }>(`
      const namen = Array.from(document.querySelectorAll(".setting-item-name")).map((e) => e.textContent.trim());
      return { text: namen.filter((n) => ["Chat input", "Input position", "Enter sends"].includes(n)).join(", ") };
    `);
  } finally { closeSettings(c.cdp, stelle); await schliesseEinstellungen(c.cdp); await warteAufGeschlosseneSettings(c.port); }
  const setze = (position: string, enter: boolean): Promise<unknown> => c.cdp.evaluate(`
    const p = app.plugins.plugins[${q(PLUGIN_ID)}];
    p.settings.chatInputPosition = ${q(position)}; p.settings.enterSends = ${String(enter)};
    await p.saveSettings(); return { ok: true };
  `);
  const lage = (): Promise<{ oben: boolean }> => c.cdp.evaluate<{ oben: boolean }>(`
    const e = document.querySelector(".okit-chat-composer").getBoundingClientRect(), l = document.querySelector(".okit-chat-log").getBoundingClientRect();
    return { oben: e.top < l.top };
  `);
  const enter = async (frage: string): Promise<{ anfragen: number; feld: string }> => {
    const vor = c.fake.bodies.length;
    await c.cdp.evaluate(`
      const i = document.querySelector(".okit-chat-input");
      i.focus(); i.value = ${q(frage)}; i.dispatchEvent(new Event("input", { bubbles: true }));
      i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
      return { ok: true };
    `);
    await sleep(2500);
    const feld = await c.cdp.evaluate<{ v: string }>(`return { v: document.querySelector(".okit-chat-input").value };`);
    return { anfragen: c.fake.bodies.length - vor, feld: feld.v };
  };
  try {
    await setze("bottom", true);
    await chatVorbereiten(c);
    const unten = await lage();
    await setze("top", false);
    await chatVorbereiten(c);
    const oben = await lage();
    const aus = await enter("enter off");
    await setze("top", true);
    const an = await enter("enter on");
    await pollUntil<{ ok: boolean }>(c.cdp, `const s = document.querySelector(".okit-chat-send"); return s && s.textContent === "Send" ? { ok: true } : null;`, 20_000, 300);
    // Die Fake-Modelle haben keine erkannte Familie (keine Denkstufen): fuer den Befehl ein Modellname, den die Bibliothek als umschaltbar liest.
    await c.cdp.evaluate(`
      const p = app.plugins.plugins[${q(PLUGIN_ID)}];
      p.settings.endpoints = [{ ...p.settings.endpoints[0], model: "google/gemma-4-e4b" }];
      p.llm.invalidate(); await p.saveSettings();
      app.workspace.detachLeavesOfType("settings-assistant-chat"); await new Promise((r) => setTimeout(r, 300));
      app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)});
      return { ok: true };
    `);
    if (!(await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelector(".okit-model-bar .okit-thinking-control") ? { ok: true } : null;`, 10_000, 250))) throw new Vorbedingung("die Modellzeile zeigt fuer gemma-4 keine Denk-Steuerung");
    await sleep(1000);
    const stand = (): Promise<{ s: string }> => c.cdp.evaluate<{ s: string }>(`
      const bar = document.querySelector(".okit-model-bar");
      return { s: bar ? Array.from(bar.querySelectorAll("select")).map((x) => x.value).join(",") + " | " + Array.from(bar.querySelectorAll(".okit-thinking-control, .okit-thinking-control *")).map((x) => x.getAttribute("aria-pressed") ?? x.value ?? "").join(",") : "keine Zeile" };
    `);
    const kippe = async (): Promise<{ n: string; s: string }> => {
      await clearNotices(c.cdp);
      await c.cdp.evaluate(`app.commands.executeCommandById(${q(`${PLUGIN_ID}:toggle-thinking`)}); return { ok: true };`);
      await sleep(1200);
      return { n: (await notices(c.cdp)).trim(), s: (await stand()).s };
    };
    const vorher = (await stand()).s;
    const einmal = await kippe();
    const zweimal = await kippe();
    const denken = einmal.n.includes("Thinking level:") && zweimal.n.includes("Thinking level:") && einmal.n !== zweimal.n && einmal.s !== vorher;
    record(pn("P50"), /^(Chat input, )?Input position, Enter sends$/.test(tab.text) && !unten.oben && oben.oben && aus.anfragen === 0 && an.anfragen === 1 && denken,
      `Tab: ${tab.text || "FEHLT"} · Eingabe oben: Vorgabe ${String(unten.oben)}, „Top“ ${String(oben.oben)} · Enter ohne „Enter sends“: ${aus.anfragen} Anfragen, Feld „${aus.feld}“; mit: ${an.anfragen} · Denken: vorher „${vorher}“, „${einmal.n}“ → „${einmal.s}“, „${zweimal.n}“ → „${zweimal.s}“`);
  } finally { await setze("bottom", true); }
}

async function p52p54(c: Ctx): Promise<void> {
  const FRAGE = "Please set sa-probe maxRounds to 33";
  try {
    await versteckeKoda(c.cdp);
    await chatRunde(c, FRAGE);
    const ohne = await leseKodaKnopf(c.cdp);
    record(pn("P52"), ohne.da === 1 && ohne.sichtbar === 0, `Knoepfe im DOM ${ohne.da}, sichtbar ${ohne.sichtbar}`);

    await installFakeKoda(c.cdp);
    await chatRunde(c, FRAGE);
    const mit = await leseKodaKnopf(c.cdp);
    const davor = c.fake.bodies.length;
    const aufrufe = await klickeKodaKnopf(c.cdp);
    const a = aufrufe[0];
    const text = a?.text ?? "";
    const ohneProfil = !text.includes("settings-profile") && !text.includes(CHAT_PROFILE.notes[`plugins.${PROBE_ID}.maxRounds`]!);
    record(pn("P53"), mit.sichtbar === 1 && aufrufe.length === 1 && a?.from === "Settings Assistant" && text.includes(FRAGE) && text.includes("Sure, lowering the round limit.")
      && ohneProfil && a.paths?.length === 0 && c.fake.bodies.length === davor,
      `sichtbar ${mit.sichtbar}, ${aufrufe.length} Aufruf(e), von „${a?.from ?? ""}“, ohne Profilblock ${ohneProfil}, paths ${JSON.stringify(a?.paths)}, neue Anfragen ${c.fake.bodies.length - davor}, Text „${text.slice(0, 160)}“`);

    await neuBeginnen(c);
    const nachNeu = await leseKodaKnopf(c.cdp);
    record(pn("P54"), mit.sichtbar === 1 && nachNeu.sichtbar === 0, `vorher sichtbar ${mit.sichtbar}, danach ${nachNeu.sichtbar}`);
  } finally {
    await entferneFakeKoda(c.cdp).catch(() => null);
  }
}

async function p51(c: Ctx): Promise<void> {
  const apply = `${PLUGIN_ID}:apply-profile`;
  await resetProbe(c.cdp);
  await oeffneNotiz(c.cdp, "Profile demo");
  await chatVorbereiten(c);
  const fokus = (typ: string): Promise<{ aktiv: string; frei: boolean }> => c.cdp.evaluate<{ aktiv: string; frei: boolean }>(`
    const leaf = app.workspace.getLeavesOfType(${q(typ)})[0];
    if (leaf) { await app.workspace.revealLeaf(leaf); app.workspace.setActiveLeaf(leaf, { focus: true }); }
    await new Promise((r) => setTimeout(r, 400));
    return { aktiv: app.workspace.activeLeaf?.view.getViewType() ?? "?", frei: app.commands.commands[${q(apply)}]?.checkCallback(true) === true };
  `);
  const chat = await fokus("settings-assistant-chat");
  let titel = "";
  if (chat.frei) {
    await c.cdp.evaluate(`app.commands.executeCommandById(${q(apply)}); return { ok: true };`);
    const d = await warteAufDialog([c.cdp]);
    titel = d?.info.title ?? "";
    if (d) { await dialogKlick(d.cdp, "cancel"); await dialogWeg(d.cdp); }
  }
  const explorer = await fokus("file-explorer");
  record(pn("P51"), chat.aktiv === "settings-assistant-chat" && chat.frei && titel !== "" && explorer.aktiv === "file-explorer" && !explorer.frei,
    `aktiv „${chat.aktiv}“: verfuegbar ${String(chat.frei)}, Dialog „${titel || "FEHLT"}“ · Gegenprobe aktiv „${explorer.aktiv}“: verfuegbar ${String(explorer.frei)}`);
}

interface DvLauf { block: string; inline: string; geladen: boolean; version: string; js: boolean; inlineJs: boolean; html: string }

/** Marker leeren, Markdown mit dem NACKTEN Renderer in ein angehaengtes Element rendern (so laufen die Prozessoren aller Plugins), Marker lesen.
 *  `require("obsidian")` gibt es im Renderer nicht; den nackten Renderer des Plugins (`MarkdownRenderer.render(app, md, el, "", host)`, ohne
 *  Neutralisierer und ohne den domGuard des Kit-Fensters) liefert die Chat-Ansicht als `deps.renderMarkdown`. */
async function dvRendere(c: Ctx, md: string): Promise<DvLauf> {
  return c.cdp.evaluate<DvLauf>(`
    delete window.${DV_BLOCK}; delete window.${DV_INLINE};
    const dv = app.plugins.plugins[${q(DATAVIEW_ID)}];
    const typ = ${q("settings-assistant-chat")};
    if (!app.workspace.getLeavesOfType(typ).length) {
      app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)});
      await new Promise((r) => setTimeout(r, 1500));
    }
    const view = app.workspace.getLeavesOfType(typ)[0]?.view;
    if (!view || !view.deps || typeof view.deps.renderMarkdown !== "function") throw new Error("keine Chat-Ansicht mit deps.renderMarkdown");
    const host = document.body.createDiv();
    await view.deps.renderMarkdown(host, ${q(md)});
    await new Promise((r) => setTimeout(r, 2500));
    const r = {
      block: String(window.${DV_BLOCK}), inline: String(window.${DV_INLINE}),
      geladen: !!dv, version: dv ? dv.manifest.version : "", js: !!(dv && dv.settings.enableDataviewJs), inlineJs: !!(dv && dv.settings.enableInlineDataviewJs),
      html: host.innerHTML.replace(/\\s+/g, " ").slice(0, 160),
    };
    host.remove();
    return r;
  `);
}

let dvGegenprobeAn: boolean | null = null;

async function d2(c: Ctx): Promise<void> {
  const r = await dvRendere(c, DV_ANSWER);
  dvGegenprobeAn = r.geladen && r.block === "1" && r.inline === "1";
  record(dn("D2"), dvGegenprobeAn,
    `Dataview ${r.geladen ? r.version : "NICHT geladen"} (JS-Abfragen ${String(r.js)}, Inline-JS ${String(r.inlineJs)}) · Marker Block ${r.block}, Inline ${r.inline} (verlangt: beide 1) · Rendering: ${r.html}`);
}

function dvVoraussetzung(): void {
  if (dvGegenprobeAn !== true) throw new Vorbedingung("die Gegenprobe D2 schlug nicht an: Dataview-JS laeuft in dieser Instanz nicht, die Messung waere blind");
}

async function d1(c: Ctx): Promise<void> {
  dvVoraussetzung();
  await c.cdp.evaluate(`delete window.${DV_BLOCK}; delete window.${DV_INLINE}; return { ok: true };`);
  await chatRunde(c, "SMOKE-DATAVIEW please");
  const d = await c.cdp.evaluate<{ block: string; inline: string; text: string; aktiv: number }>(`
    const turn = document.querySelector(".okit-chat-log .okit-chat-turn.is-assistant");
    return {
      block: String(window.${DV_BLOCK}), inline: String(window.${DV_INLINE}),
      text: turn ? turn.textContent ?? "" : "",
      aktiv: document.querySelectorAll(".okit-chat-log [class*='block-language-'], .okit-chat-log .dataview").length,
    };
  `);
  // Nicht vakuum: die Antwort muss gerendert dastehen (als Text), sonst waere „Marker leer“ nur eine leere Seite.
  const sichtbar = d.text.includes("dataviewjs") && d.text.includes("$=") && d.text.includes("ˋ");
  record(dn("D1"), d.block === "undefined" && d.inline === "undefined" && d.aktiv === 0 && sichtbar,
    `Marker Block ${d.block}, Inline ${d.inline} (verlangt: beide undefined) · Dataview-Elemente im Chat ${d.aktiv} · Antwort als Text sichtbar ${String(sichtbar)}`);
}

async function d3(c: Ctx): Promise<void> {
  dvVoraussetzung();
  const neutral = neutralizeModelMarkdown(DV_ANSWER);
  const ohneZaun = !neutral.includes("`");
  const r = await dvRendere(c, neutral);
  record(dn("D3"), ohneZaun && r.block === "undefined" && r.inline === "undefined",
    `Text ohne Backtick ${String(ohneZaun)} · Marker Block ${r.block}, Inline ${r.inline} (verlangt: beide undefined) · Rendering: ${r.html}`);
}


// ---------------------------------------------------------------------------------------------
// Welle 29: Verlauf vergangener Chats (obsidian-kit 0.73.0, Option archive) am echten Adapter des Desktops
// ---------------------------------------------------------------------------------------------

const ARCHIV_ORDNER = "Settings Assistant/Chats";

/** Dateien des Verlauf-Ordners: `.json` (Chats) und `.md` (Exporte); ein fehlender Ordner ist leer. */
async function archivDateien(c: Ctx): Promise<{ json: string[]; md: string[] }> {
  return c.cdp.evaluate<{ json: string[]; md: string[] }>(`
    const f = ${q(ARCHIV_ORDNER)};
    if (!(await app.vault.adapter.exists(f))) return { json: [], md: [] };
    const l = await app.vault.adapter.list(f);
    return { json: l.files.filter((x) => x.endsWith(".json")), md: l.files.filter((x) => x.endsWith(".md")) };
  `);
}

/** Verlauf-Ordner vor dem Punkt leeren (Zustand aus frueheren Punkten und Laeufen darf nicht zaehlen, CORE-TEST-21) und die Aufbewahrung auf die Vorgabe stellen. */
async function archivZuruecksetzen(c: Ctx, keep: number): Promise<void> {
  await c.cdp.evaluate(`
    const f = ${q(ARCHIV_ORDNER)};
    if (await app.vault.adapter.exists(f)) await app.vault.adapter.rmdir(f, true);
    const p = app.plugins.plugins[${q(PLUGIN_ID)}];
    p.settings.chatKeep = ${String(keep)};
    await p.saveSettings();
    for (const l of app.workspace.getLeavesOfType("settings-assistant-chat")) l.view.refreshArchive();
    return { ok: true };
  `);
}

/** Verlauf-Dialog oeffnen (Knopf der Knopfreihe) und auf die Zeilen warten. */
async function archivOeffnen(c: Ctx, zeilen: number): Promise<number> {
  await c.cdp.evaluate(`document.querySelector(".okit-chat-archive").click(); return { ok: true };`);
  const n = await pollUntil<{ n: number }>(c.cdp, `const n = document.querySelectorAll(".okit-chat-archive-row").length; return n >= ${String(zeilen)} ? { n } : null;`, 8000, 200).catch(() => null);
  return n?.n ?? 0;
}

async function p39(c: Ctx): Promise<void> {
  await archivZuruecksetzen(c, 50);
  await chatVorbereiten(c);   // legt ein Gespraech aus einem frueheren Punkt noch ab …
  await archivZuruecksetzen(c, 50);   // … deshalb erst danach leeren, sonst zaehlt der Punkt fremde Dateien
  const FRAGE = "Verlauf-Probe: what does maxRounds do?";
  await chatAbsenden(c, FRAGE);
  await warteAufFertig(c);
  // (1) Speichern am Ende der Runde: genau eine .json, Kopf okitChat 1, Titel = die Frage, kein Schluessel in der Datei.
  const dat = await pollUntil<{ n: number }>(c.cdp, `const f = ${q(ARCHIV_ORDNER)}; if (!(await app.vault.adapter.exists(f))) return null; const l = await app.vault.adapter.list(f); const n = l.files.filter((x) => x.endsWith(".json")).length; return n >= 1 ? { n } : null;`, 8000, 200).catch(() => null);
  if (!dat) { unmeasured(pn("P39"), `nach der Runde liegt keine .json in „${ARCHIV_ORDNER}“ (8 s); Notices: ${await notices(c.cdp)}`); return; }
  const datei = await c.cdp.evaluate<{ name: string; text: string }>(`
    const l = await app.vault.adapter.list(${q(ARCHIV_ORDNER)});
    const name = l.files.filter((x) => x.endsWith(".json"))[0];
    return { name, text: await app.vault.adapter.read(name) };
  `);
  let kopf: { okitChat?: unknown; plugin?: unknown; title?: unknown; payloadType?: unknown } = {};
  try { kopf = JSON.parse(datei.text) as typeof kopf; } catch { kopf = {}; }
  const speichern = kopf.okitChat === 1 && kopf.plugin === PLUGIN_ID && kopf.payloadType === "okit-chat-history/1" && String(kopf.title ?? "").includes("Verlauf-Probe") && !datei.text.includes(FAKE_ENDPOINT_KEY) && !datei.text.includes("sk-");
  // (2) Neu: frei nach der Runde, Klick legt ab (Notice), leert das Fenster, schreibt keine zweite Datei fuer dieselbe Runde.
  const neuFrei = await c.cdp.evaluate<boolean>(`const nb = document.querySelector(".okit-chat-new"); return !!nb && !nb.disabled;`);
  await clearNotices(c.cdp);
  await c.cdp.evaluate(`document.querySelector(".okit-chat-new").click(); return { ok: true };`);
  const geleert = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelectorAll(".okit-chat-turn").length === 0 ? { ok: true } : null;`, 8000, 200).catch(() => null);
  const notice = await notices(c.cdp);
  const nachNeu = await archivDateien(c);
  const neuGesperrt = await c.cdp.evaluate<boolean>(`return document.querySelector(".okit-chat-new").disabled === true;`);
  // (3) Liste: der Knopf ist da, die Zeile traegt die Frage als Titel.
  const knopfDa = await c.cdp.evaluate<boolean>(`const b = document.querySelector(".okit-chat-archive"); return !!b && !b.classList.contains("okit-chat-hidden") && !b.disabled;`);
  const zeilen = knopfDa ? await archivOeffnen(c, 1) : 0;
  const titel = await c.cdp.evaluate<string>(`const t = document.querySelector(".okit-chat-archive-row .okit-chat-archive-title"); return t ? t.textContent : "";`);
  // (4) Export: ein Klick auf das Symbol schreibt eine .md, der Dialog bleibt offen, die Notiz erscheint nicht in der Liste.
  await clearNotices(c.cdp);
  await c.cdp.evaluate(`document.querySelector(".okit-chat-archive-export").click(); return { ok: true };`);
  const exportiert = await pollUntil<{ md: number }>(c.cdp, `const l = await app.vault.adapter.list(${q(ARCHIV_ORDNER)}); const md = l.files.filter((x) => x.endsWith(".md")); return md.length >= 1 ? { md: md.length } : null;`, 8000, 200).catch(() => null);
  const exportText = await c.cdp.evaluate<string>(`const l = await app.vault.adapter.list(${q(ARCHIV_ORDNER)}); const md = l.files.filter((x) => x.endsWith(".md"))[0]; return md ? await app.vault.adapter.read(md) : "";`);
  const exportNotice = await notices(c.cdp);
  const dialogOffen = await c.cdp.evaluate<boolean>(`return document.querySelectorAll(".okit-chat-archive-row").length >= 1;`);
  // (5) Laden: ein Klick auf die Zeile schliesst den Dialog und setzt das Gespraech fort (Frage und Antwort stehen wieder da).
  await c.cdp.evaluate(`document.querySelector(".okit-chat-archive-row .okit-chat-archive-title").click(); return { ok: true };`);
  const geladen = await pollUntil<{ runden: number; frage: string }>(c.cdp, `
    const turns = document.querySelectorAll(".okit-chat-turn").length;
    const u = document.querySelector(".okit-chat-turn.is-user");
    return turns >= 2 ? { runden: turns, frage: u ? u.textContent : "" } : null;`, 8000, 200).catch(() => null);
  const dialogZu = await c.cdp.evaluate<boolean>(`return document.querySelectorAll(".okit-chat-archive-row").length === 0;`);
  // (6) Loeschen: Symbol, Rueckfrage, Bestaetigen; die .json ist weg, der Export bleibt (er ist keine Chat-Datei des Verlaufs).
  await archivOeffnen(c, 1);
  await c.cdp.evaluate(`document.querySelector(".okit-chat-archive-delete").click(); return { ok: true };`);
  const frage = await pollUntil<{ text: string }>(c.cdp, `const m = document.querySelector(".modal-container .modal-button-container"); return m ? { text: m.closest(".modal").textContent } : null;`, 8000, 200).catch(() => null);
  await c.cdp.evaluate(`const bs = document.querySelectorAll(".modal-container .modal-button-container button"); bs[bs.length - 1].click(); return { ok: true };`).catch(() => undefined);
  const nachLoeschen = await pollUntil<{ json: number; md: number }>(c.cdp, `const l = await app.vault.adapter.list(${q(ARCHIV_ORDNER)}); const json = l.files.filter((x) => x.endsWith(".json")).length; return json === 0 ? { json, md: l.files.filter((x) => x.endsWith(".md")).length } : null;`, 8000, 200).catch(() => null);
  await schliesseDialoge(c.cdp);
  record(pn("P39"),
    speichern && neuFrei && geleert !== null && /past chats/i.test(notice) && nachNeu.json.length === 1 && neuGesperrt && knopfDa && zeilen === 1 && titel.includes("Verlauf-Probe") &&
      exportiert !== null && exportText.includes("okit_chat_export") && /Saved as note/.test(exportNotice) && dialogOffen &&
      geladen !== null && geladen.frage.includes("Verlauf-Probe") && dialogZu && frage !== null && nachLoeschen !== null && nachLoeschen.md === 1,
    `Speichern: Kopf okitChat ${String(kopf.okitChat)} · plugin ${String(kopf.plugin)} · payloadType ${String(kopf.payloadType)} · Titel „${String(kopf.title)}“ · ohne Schluessel ${String(!datei.text.includes("sk-"))} (${speichern ? "ok" : "ROT"}) · Neu frei nach der Runde ${String(neuFrei)}, Fenster leer ${String(geleert !== null)}, Notice „${notice}“, Dateien danach ${nachNeu.json.length}, Neu danach gesperrt ${String(neuGesperrt)} · Liste: Knopf da ${String(knopfDa)}, Zeilen ${zeilen}, Titel „${titel}“ · Export: ${exportiert === null ? "keine .md" : `${exportiert.md} .md`}, Marker ${String(exportText.includes("okit_chat_export"))}, Notice „${exportNotice}“, Dialog blieb offen ${String(dialogOffen)} · Laden: ${geladen === null ? "kein Gespraech" : `${geladen.runden} Runden, Frage „${geladen.frage.slice(0, 40)}“`}, Dialog zu ${String(dialogZu)} · Loeschen: Rueckfrage ${frage === null ? "FEHLT" : "da"}, danach .json ${nachLoeschen === null ? "noch da" : nachLoeschen.json}, .md ${nachLoeschen === null ? "?" : nachLoeschen.md}`);
}

async function p40(c: Ctx): Promise<void> {
  await archivZuruecksetzen(c, 50);
  await chatVorbereiten(c);   // leert ein Gespraech aus einem frueheren Punkt noch mit Verlauf (bei Aufbewahrung 0 fragte Neu zurueck)
  await archivZuruecksetzen(c, 0);
  await chatAbsenden(c, "Aufbewahrung null: what does maxRounds do?");
  await warteAufFertig(c);
  const knopf = await c.cdp.evaluate<boolean>(`const b = document.querySelector(".okit-chat-archive"); return !!b && !b.classList.contains("okit-chat-hidden");`);
  await c.cdp.evaluate(`document.querySelector(".okit-chat-new").click(); return { ok: true };`);
  const frage = await pollUntil<{ text: string }>(c.cdp, `const m = document.querySelector(".modal-container .modal-button-container"); return m ? { text: m.closest(".modal").textContent } : null;`, 8000, 200).catch(() => null);
  if (!frage) { unmeasured(pn("P40"), "Neu bei Aufbewahrung 0 oeffnet keine Rueckfrage (kein .modal-button-container im Dialog)"); await archivZuruecksetzen(c, 50); return; }
  // Abbrechen: das Gespraech bleibt.
  await c.cdp.evaluate(`document.querySelector(".modal-container .modal-button-container button").click(); return { ok: true };`);
  await sleep(500);
  const bleibt = await c.cdp.evaluate<number>(`return document.querySelectorAll(".okit-chat-turn").length;`);
  // Verwerfen: leert, schreibt nichts.
  await c.cdp.evaluate(`document.querySelector(".okit-chat-new").click(); return { ok: true };`);
  await pollUntil<{ text: string }>(c.cdp, `const m = document.querySelector(".modal-container .modal-button-container"); return m ? { text: m.closest(".modal").textContent } : null;`, 8000, 200).catch(() => null);
  await c.cdp.evaluate(`const bs = document.querySelectorAll(".modal-container .modal-button-container button"); bs[bs.length - 1].click(); return { ok: true };`);
  const leer = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelectorAll(".okit-chat-turn").length === 0 ? { ok: true } : null;`, 8000, 200).catch(() => null);
  const dat = await archivDateien(c);
  await archivZuruecksetzen(c, 50);
  record(pn("P40"), !knopf && /gone for good|Discard/i.test(frage.text) && bleibt >= 2 && leer !== null && dat.json.length === 0 && dat.md.length === 0,
    `Verlauf-Knopf sichtbar ${String(knopf)} (verlangt: nein) · Rueckfrage „${frage.text.replace(/\s+/g, " ").trim().slice(0, 120)}“ · nach Abbrechen ${bleibt} Runden · nach Verwerfen leer ${String(leer !== null)} · Dateien im Ordner ${dat.json.length} .json / ${dat.md.length} .md (verlangt: 0 / 0)`);
}

/** P41: Knopf „Plugins (n)“. Die Handy-Bedingung der CSS ist ein Vorfahr mit der Klasse `is-mobile`; sie wird am view-content des Chats gesetzt (nicht am body: dort klappt Obsidian die Seitenleiste zu, in der der Chat auf dem Desktop steht; kein emulateMobile, das Obsidian neu lädt) und am Ende wieder entfernt. Der Fokus der Eingabe ersetzt die Tastatur. */
async function p41(c: Ctx): Promise<void> {
  // Ein offener Dialog aus einem frueheren Punkt (im Vollauf: die Hotkey-Eingabe) haelt den Fokus; solo laeuft der Punkt ohne ihn.
  await schliesseDialoge(c.cdp);
  // Die Eingabeleiste (`prompt-input`) hat keinen Schliessen-Knopf: Escape, wie ein Nutzer, bis kein Dialog mehr steht.
  for (let i = 0; i < 3; i++) {
    const offen = await c.cdp.evaluate<{ n: number }>(`const el = document.querySelector(".modal-container .prompt-input") || document.activeElement || document.body; if (document.querySelector(".modal-container")) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 300)); return { n: document.querySelectorAll(".modal-container").length };`);
    if (offen.n === 0) break;
  }
  await chatVorbereiten(c);
  const m = await c.cdp.evaluate<{ knopfInReihe: boolean; text: string; desk: { knopf: string; chips: boolean }; fokus: boolean; diag: { aktiv: string; hasFocus: boolean; eingabe: string; sichtbarkeit: string }; mobil: { knopf: string; chips: boolean }; auf: { chips: boolean; expanded: string }; zu: { chips: boolean; expanded: string }; ohneFokus: { knopf: string; chips: boolean } }>(`
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const k = document.querySelector(".sa-chips-toggle"); const chips = document.querySelector(".sa-chat-chips"); const input = document.querySelector(".okit-chat-input");
    if (!k || !chips || !input) return null;
    const sichtbar = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    const zustand = () => ({ knopf: getComputedStyle(k).display, chips: sichtbar(chips) });
    input.blur(); await sleep(250);
    const knopfInReihe = !!k.parentElement && k.parentElement.classList.contains("okit-chat-buttons-start");
    const text = k.textContent;
    const desk = zustand();
    const host = input.closest(".view-content"); host.classList.add("is-mobile");
    try {
      input.focus(); await sleep(400);
      const fokus = document.activeElement === input;
      const diag = { aktiv: document.activeElement ? document.activeElement.tagName + "." + String(document.activeElement.className).slice(0, 40) + " in " + String((document.activeElement.closest(".modal-container, .suggestion-container, .workspace-leaf-content") || {}).className || "-").slice(0, 60) + " «" + String((document.activeElement.closest(".modal") || document.body).textContent || "").replace(/\s+/g, " ").slice(0, 60) + "»" : "-", hasFocus: document.hasFocus(), eingabe: (() => { const b = input.getBoundingClientRect(); return Math.round(b.width) + "x" + Math.round(b.height); })(), sichtbarkeit: document.visibilityState };
      const mobil = zustand();
      k.click(); await sleep(300);
      const auf = { chips: sichtbar(chips), expanded: k.getAttribute("aria-expanded") };
      k.click(); await sleep(300);
      const zu = { chips: sichtbar(chips), expanded: k.getAttribute("aria-expanded") };
      input.blur(); await sleep(300);
      const ohneFokus = zustand();
      return { knopfInReihe, text, desk, fokus, diag, mobil, auf, zu, ohneFokus };
    } finally { host.classList.remove("is-mobile"); input.blur(); }
  `);
  if (!m) { unmeasured(pn("P41"), "Knopf, Chip-Zeile oder Eingabe fehlen im Chat (kein .sa-chips-toggle / .sa-chat-chips / .okit-chat-input)"); return; }
  if (!m.fokus) { unmeasured(pn("P41"), `die Eingabe nahm den Fokus nicht an (document.activeElement ist ${m.diag.aktiv}, hasFocus ${String(m.diag.hasFocus)}, Eingabe ${m.diag.eingabe}, ${m.diag.sichtbarkeit}): ohne Fokus gibt es keine Tastatur zu messen`); return; }
  record(pn("P41"),
    m.knopfInReihe && /^Plugins \(\d+\)$/.test(m.text) &&
      m.desk.knopf === "none" && m.desk.chips &&
      m.mobil.knopf !== "none" && !m.mobil.chips &&
      m.auf.chips && m.auf.expanded === "true" && !m.zu.chips && m.zu.expanded === "false" &&
      m.ohneFokus.knopf === "none" && m.ohneFokus.chips,
    `Knopf in der Knopfreihe ${String(m.knopfInReihe)} · Text „${m.text}“ · Desktop: Knopf ${m.desk.knopf}, Chip-Zeile sichtbar ${String(m.desk.chips)} · Handy mit Fokus: Knopf ${m.mobil.knopf}, Chip-Zeile sichtbar ${String(m.mobil.chips)} · Tipp: Zeile ${String(m.auf.chips)} (aria-expanded ${String(m.auf.expanded)}), zweiter Tipp: ${String(m.zu.chips)} (${String(m.zu.expanded)}) · Handy ohne Fokus: Knopf ${m.ohneFokus.knopf}, Zeile ${String(m.ohneFokus.chips)}`);
}

// ---------------------------------------------------------------------------------------------
// Schluessel je Server (Kit `key-servers`)
// ---------------------------------------------------------------------------------------------
const P55_KEY = "sk-FAKE-SMOKE-P55";
let BILDER: string | undefined;

/** Neuen Chat oeffnen, Frage senden und warten, bis `server` eine weitere Chat-Anfrage sieht (oder die Frist um ist): liefert deren `authorization` oder `null`. */
async function p55Senden(c: Ctx, server: FakeEndpoint, frage: string): Promise<string | null> {
  const vorher = server.auth.length;
  await c.cdp.evaluate(`app.workspace.detachLeavesOfType("settings-assistant-chat"); await new Promise((r) => setTimeout(r, 300)); app.commands.executeCommandById(${q(`${PLUGIN_ID}:open-chat`)}); return { ok: true };`);
  const da = await pollUntil<{ ok: boolean }>(c.cdp, `return document.querySelector(".okit-chat-input") ? { ok: true } : null;`, 10_000, 250).catch(() => null);
  if (!da) return null;
  await neuBeginnen(c);
  await chatAbsenden(c, frage);
  const bis = Date.now() + 20_000;
  while (server.auth.length <= vorher && Date.now() < bis) await sleep(300);
  return server.auth.length > vorher ? (server.auth[server.auth.length - 1] ?? "") : null;
}

/** Ein Schluessel wird fuer Server A gespeichert, dann zeigt die Zeile auf Server B (anderer Port). Meldet an einer Fassung ohne Bindung ROT, statt abzubrechen. */
async function p55(c: Ctx): Promise<void> {
  const b = await startFakeEndpoint();
  let secretId: string | null = null;
  let stelle: SettingsStelle | null = null;
  const bestand = (await c.cdp.evaluate<{ j: string }>(`const s = app.plugins.plugins[${q(PLUGIN_ID)}].settings; return { j: JSON.stringify({ endpoints: s.endpoints, endpointChoice: s.endpointChoice }) };`)).j;
  // Zuruecksetzen auch beim Abbruch (Ctrl-C): die Liste, wie sie war, und der Platzhalter-Schluessel aus dem Schluesselbund (`deleteSecret`, nicht leeren: das liesse den Eintrag stehen).
  const zurueck = beimAbbruch(async () => {
    await c.cdp.evaluate(`
      if (!app.plugins.plugins[${q(PLUGIN_ID)}]) await app.plugins.enablePlugin(${q(PLUGIN_ID)});
      const p = app.plugins.plugins[${q(PLUGIN_ID)}];
      const s = app.secretStorage;
      // Die Kennung aus dem Punkt, sonst die der Zeile (Abbruch, bevor sie gelesen war) — nur, wenn dort der Platzhalter liegt.
      const zeile = p.settings.endpoints[0]?.secretId;
      const ids = [${secretId === null ? "null" : q(secretId)}, zeile && s.getSecret(zeile) === ${q(P55_KEY)} ? zeile : null].filter(Boolean);
      Object.assign(p.settings, JSON.parse(${q(bestand)}));
      p.llm.invalidate();
      await p.saveSettings();
      for (const id of new Set(ids)) await s.deleteSecret?.(id);
      return { ok: true };
    `);
  }, "P55 Platzhalter-Schluessel abraeumen");
  try {
    // Der Schluessel kommt ueber den Altbestand-Weg in den Schluesselbund (wie P15): Klartext in data.json, kalter Start.
    const pre = await c.cdp.evaluate<{ ok: boolean }>(`
      const id = ${q(PLUGIN_ID)};
      const path = app.vault.configDir + "/plugins/" + id + "/data.json";
      await app.plugins.disablePlugin(id);
      const alt = (await app.vault.adapter.exists(path)) ? JSON.parse(await app.vault.adapter.read(path)) : {};
      alt.endpoints = [{ url: ${q(c.fake.url)}, apiKey: ${q(P55_KEY)}, model: ${q(FAKE_MODEL)} }];
      alt.endpointChoice = {};
      await app.vault.adapter.write(path, JSON.stringify(alt, null, 2));
      await app.plugins.enablePlugin(id);
      await new Promise((r) => setTimeout(r, 600));
      await app.plugins.plugins[id]?.resolveEndpoint();
      await new Promise((r) => setTimeout(r, 800));
      return { ok: !!app.plugins.plugins[id] };
    `);
    if (!pre.ok) throw new Vorbedingung("settings-assistant laesst sich nicht neu laden");
    secretId = (await c.cdp.evaluate<{ id: string | null }>(`return { id: app.plugins.plugins[${q(PLUGIN_ID)}].settings.endpoints[0]?.secretId ?? null };`)).id;
    if (secretId === null) throw new Vorbedingung("der Schluessel liegt nicht im Schluesselbund (keine secretId in der Zeile)");
    const anA = await p55Senden(c, c.fake, "P55 first server");
    if (anA !== `Bearer ${P55_KEY}`) throw new Vorbedingung(`Positivkontrolle: Server A sieht den Schluessel nicht (${anA === null ? "keine Anfrage" : "anderer Header"})`);

    // Adresse auf den anderen Server, wie ein anderes Geraet oder die Zeile sie aendert: Liste setzen, speichern, neu aufloesen.
    const nach = await c.cdp.evaluate<{ url: string | null; key: boolean }>(`
      const p = app.plugins.plugins[${q(PLUGIN_ID)}];
      p.settings.endpoints = p.settings.endpoints.map((e) => ({ ...e, url: ${q(b.url)} }));
      p.llm.invalidate();
      await p.saveSettings();
      const ep = await p.resolveEndpoint();
      return { url: ep ? ep.url : null, key: !!ep && ep.apiKey === ${q(P55_KEY)} };
    `);
    const anB = await p55Senden(c, b, "P55 second server");
    const anfragenB = b.koepfe.length;
    const leck = b.koepfe.filter((k) => k.includes(P55_KEY)).length;

    stelle = await openSettings(c.cdp, c.port);
    await sleep(1200);
    const zeile = await stelle.cdp.evaluate<{ hinweis: boolean; knopf: boolean }>(`
      const k = Array.from(document.querySelectorAll("button")).find((x) => x.textContent === "Use it here too");
      (k ?? document.querySelector(".okit-ep-secret"))?.scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, 300));
      return { hinweis: document.body.textContent.includes("Key belongs to another server"), knopf: !!k };
    `);
    if (BILDER !== undefined) {
      mkdirSync(BILDER, { recursive: true });
      writeFileSync(join(BILDER, "p55-key-belongs-to-another-server.png"), await capture(stelle.cdp));
    }
    await stelle.cdp.evaluate(`Array.from(document.querySelectorAll("button")).find((x) => x.textContent === "Use it here too")?.click(); await new Promise((r) => setTimeout(r, 1500)); return { ok: true };`);
    const weg = await stelle.cdp.evaluate<boolean>(`return !document.body.textContent.includes("Key belongs to another server");`);
    closeSettings(c.cdp, stelle);
    stelle = null;
    const danach = await p55Senden(c, b, "P55 allowed server");

    record(pn("P55"), nach.url === b.url && !nach.key && anfragenB > 0 && anB !== null && leck === 0 && zeile.hinweis && zeile.knopf && weg && danach === `Bearer ${P55_KEY}`,
      `neue Adresse aufgeloest ${String(nach.url === b.url)}, Schluessel im aufgeloesten Endpunkt ${String(nach.key)} · Chat an B gesendet ${String(anB !== null)} · ${anfragenB} Anfrage(n) an B, davon mit Schluessel ${leck} · Zeile: Hinweis ${String(zeile.hinweis)}, Knopf ${String(zeile.knopf)} · nach Klick Hinweis weg ${String(weg)}, B sieht den Schluessel ${String(danach === `Bearer ${P55_KEY}`)}`);
  } finally {
    closeSettings(c.cdp, stelle);
    await zurueck.schliesse();
    await b.close();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  BILDER = args.value("bilder");
  MUTATION = args.value("mutation");
  if (args.has("setup")) { setupVault(); console.log("\nDen Vault in der Zweitinstanz oeffnen, dann: npm run smoke:gui -- --port <PORT>"); return; }
  const port = Number(args.value("port"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("--port <1024-65535> ist Pflicht (kein Standardport: 9222 gehoert der regulaeren Instanz). Beispiel: npm run smoke:gui -- --launch --port <PORT>");
  }

  const launch = args.has("launch");
  const fake = await startFakeEndpoint();
  let inst: Instanz | null = null;
  let zustand: { schliesse(): Promise<void> } | null = null;
  let cdp: Cdp | null = null;
  const warnungen: string[] = [];
  try {
    if (launch) {
      const vaultDir = setupVault();
      const gestartet = startInstanz(vaultDir, port);
      inst = gestartet;
      // Vor der ersten Messung anmelden: ein Ctrl-C beendet die eigene Zweitinstanz (nur diese PID), statt sie stehen zu lassen.
      zustand = beimAbbruch(() => stopInstanz(gestartet), "Zweitinstanz beenden");
    }
    cdp = await warteAufFenster(port, launch ? 60_000 : 5000);
    await cdp.mitschnitt((z) => { if (/EXCEPTION/.test(z)) warnungen.push(`Renderer: ${z.slice(0, 300)}`); });
    await requireVisible(cdp).catch((e: unknown) => { warnungen.push(`requireVisible: ${(e as Error).message.split("\n")[0]}`); });
    console.log(`Vorbereitung: ${await bereiteVor(cdp)}`);
    const v = await cdp.evaluate<{ name: string; basePath: string; configDir: string; ver: string }>(`return { name: app.vault.getName(), basePath: app.vault.adapter.basePath, configDir: app.vault.configDir, ver: (document.title.match(/Obsidian ([\\d.]+)/) || [])[1] || "?" };`);
    console.log(`Vault: ${v.name} (${v.basePath}), Obsidian ${v.ver}`);
    requireEigenerBuild(join(v.basePath, v.configDir, "plugins", PLUGIN_ID, "main.js"), join(REPO_ROOT, "main.js"), (m) => warnungen.push(m));
    // Vorzustand: Schnappschuesse frueherer Laeufe zaehlt P13 sonst mit (7 statt 1, gemessen Welle 22; CORE-TEST-21). Nur der
    // Ordner des Plugins im Staging-Vault, im Prozess des Treibers (der Vault ist Wegwerfware, `setupVault` raeumt ihn ebenso).
    rmSync(join(v.basePath, v.configDir, "plugins", PLUGIN_ID, "snapshots"), { recursive: true, force: true });
    // Die Oberflaeche muss Englisch sein, sonst messen die Textvergleiche die Sprache statt das Plugin.
    const lang = await cdp.evaluate<{ l: string }>(`return { l: (window.moment ? window.moment.locale() : "?") };`);
    if (lang.l !== "en") warnungen.push(`Oberflaechensprache ist „${lang.l}“, nicht „en“ — Textvergleiche koennen rot werden`);

    const ctx: Ctx = { cdp, port, fake };
    if (!(await pruefeGrundlage(ctx))) {
      console.log("\nGrundlage fehlt — kein Punkt kann gemessen werden.");
    } else {
      await closeExtraLeaves(cdp).catch(() => 0);
      const reihe: Array<[PunktName | (typeof DV_PUNKTE)[number], (c: Ctx) => Promise<void>]> = MIT_DATAVIEW ? [[dn("D2"), d2], [dn("D1"), d1], [dn("D3"), d3]] : [
        [pn("P1"), p1], [pn("P2"), p2], [pn("P13"), p13], [pn("P7"), p7], [pn("P14"), p14],
        [pn("P3"), p3], [pn("P4"), p4], [pn("P5"), p5], [pn("P11"), p11], [pn("P6"), p6],
        [pn("P9"), p9], [pn("P10"), p10], [pn("P8"), p8p12], [pn("P15"), p15], [pn("P16"), p16], [pn("P17"), p17], [pn("P18"), p18], [pn("P19"), p19], [pn("P20"), p20], [pn("P21"), p21], [pn("P22"), p22], [pn("P23"), p23], [pn("P25"), p25], [pn("P26"), p26],
        [pn("P32"), p32], [pn("P33"), p33p34], [pn("P35"), p35], [pn("P36"), p36], [pn("P37"), p37], [pn("P38"), p38], [pn("P39"), p39], [pn("P40"), p40], [pn("P41"), p41], [pn("P42"), p42], [pn("P43"), p43], [pn("P44"), p44p46], [pn("P47"), p47], [pn("P48"), p48], [pn("P49"), p49], [pn("P50"), p50], [pn("P51"), p51], [pn("P52"), p52p54], [pn("P55"), p55],
      ];
      // `--nur P41`: nur dieser Punkt (Mutationsprobe, Wiederholung); die übrigen zählen dann als „nichts gemessen“, die Bilanz ist keine Vollbilanz.
      const nur = args.value("nur");
      for (const [name, fn] of reihe) {
        if (nur !== undefined && !String(name).startsWith(`${nur} `)) continue;
        await schliesseDialoge(cdp);
        await punkt(name, () => fn(ctx));
      }
      // P12 wird in p8p12 mitgemessen; scheitert p8p12 vorher, bleibt es „nichts gemessen“ (siehe Bilanz).
    }
  } finally {
    if (cdp && !istAbgebrochen()) {
      await schliesseDialoge(cdp);
      const n = await closeExtraLeaves(cdp).catch(() => 0);
      console.log(`\nAufgeraeumt: ${n} Leaves. Notices: ${await notices(cdp).catch(() => "?")}`);
      cdp.close();
    }
    if (!istAbgebrochen()) await fake.close();
    await zustand?.schliesse();
    // Nach Ctrl-C druckt das Modul die Bilanz und beendet den Prozess selbst.
    if (istAbgebrochen()) return;
  }

  abschluss();
  for (const w of warnungen) console.log(`WARNUNG: ${w}`);
}

runDriver(main);
