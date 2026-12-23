/**
 * Aufnahmen für die Store-Bilder und den README-Clip (clipwerk). Die README-Bilder bleiben bei `shots.ts`. Vertrag:
 * `docs/images/README.md` § Store listing. Gemeinsame Schritte (dunkel, Fenstermaß, Herkunft, Bild samt JSON): `tools/obsidian-cdp/listing.ts`.
 *
 * Kein Stub: Der Chat spricht mit einem Modell in LM Studio. Dazwischen steht nur ein Durchreicher auf localhost, der CORS-Kopfzeilen ergänzt
 * und die Anfrage mitliest (Sampling, kein Geheimnis darin); Anfrage und Antwort gehen unverändert hindurch. Kein Text wird bearbeitet: trifft eine
 * Antwort die Prüfung nicht, fragt der Treiber neu und zählt die Anläufe (`out/listing/modell.json`).
 *
 * ```bash
 * npm run build && npm run listing -- --setup      # Vault aus docs/images/fixture/listing bauen (ohne Obsidian)
 * # Zweitinstanz, Lock und Lauf: tools/obsidian-cdp/messlauf.sh mit RUNNER=listing und OHNE_SETUP=1
 * npm run listing -- --port <port> [--only <namen>]   # --list nennt die Namen
 * ```
 *
 * `shots.ts` hat kein `--setup`: ein `npm run shots -- --setup` nimmt stattdessen die README-Bilder neu auf.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { argv, cwd, env, exit } from "node:process";

import { type Cdp, attachTo, bereiteInstanzVor, clearNotices, closeExtraLeaves, pollUntil, requireVisible } from "../../../tools/obsidian-cdp/cdp.js";
import { mobilAus, mobilEin } from "../../../tools/obsidian-cdp/chat-layout.js";
import { bereichSetzen, dunkelBereit, herkunftAus, nimmMotiv, schriftAn, sequenzSchrift, type Herkunft, type Motiv } from "../../../tools/obsidian-cdp/listing.js";
import type { Schritt } from "../../../tools/obsidian-cdp/sequenz.js";
import { aufnehmen, ergebnisSchreiben, tasteSenden } from "../../../tools/obsidian-cdp/sequenz-aufnahme.js";
import { capture, type Rect } from "../../../tools/obsidian-cdp/shot.js";
import { buildHerkunft, buildVault, stagingVaultDir } from "../../../tools/obsidian-cdp/vault.js";

const PLUGIN_ID = "settings-assistant";
const REPO_NAME = "settings-assistant";
const DEMO_ID = "reading-comfort";
const VIEW = "settings-assistant-chat";
const LISTING = "docs/images/fixture/listing";
const OUT_DIR = "out/listing";
const NOTIZ = "Trip packing.md";
const PROFIL = "Reading setup.md";
const DEMO_DATEN = { fontSizePx: 15, highlightHeadings: false, dictionaryApiKey: "demo-key-0000" };
const FRAGE = "Make Reading Comfort easier on my eyes: bigger text and clear headings. Answer in one sentence.";
const MODELL = env.SA_MODELL ?? "qwen/qwen4-35b-a3b";
const KONTEXTLAENGE = 16384;
const DICHTE = 4;
const SEQUENZ_DICHTE = 3;
const TELEFON: Rect = { x: 0, y: 0, width: 440, height: 956 };
const SEQUENZ = "aendern";
const MESSUNG = "messung";
/**
 * Fensterform des Clips: schmal, ein Blatt, Chat und Notiz als Tabs. In 317 px Höhe (Form breit) passen beide Prüfzeilen samt Knopf nicht in den Verlauf
 * (gemessen 2026-12-23: 201 px nötig, 146 frei). `versatz`: der Ausschnitt beginnt so viele Pixel über dem Blattinhalt. Der Anwenden-Dialog sitzt in der
 * Fenstermitte und wächst mit den Begründungen des Modells (gemessen 334 px bei einer, 350 px bei zwei zweizeiligen): mit 28 liegt die Kopfzeile
 * des Blatts ganz im Bild, ein Dialog darf bis 388 px hoch sein, und die Statuszeile unten bleibt ganz. Ein noch höherer wird neu gefragt.
 */
const FORM = { breite: 438, hoehe: 408, versatz: 28 };

const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
const DIALOG = `document.querySelector(".modal-container .modal")`;
const DIALOG_OK = `document.querySelector(".modal-container .modal-button-container button.mod-cta")`;
const CHAT_APPLY = `[...document.querySelectorAll(".sa-chat-block .sa-apply")].find((b) => b.getBoundingClientRect().width > 1)`;
const EINGABE = `[...document.querySelectorAll(".okit-chat-input")].find((e) => e.getBoundingClientRect().width > 1)`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const erwarte: (ok: unknown, was: string) => asserts ok = (ok, was) => { if (!ok) throw new Error(was); };
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

let endpunkt = "";
/** Die Anfragen an das Modell, wie das Plugin sie geschickt hat. */
const anfragen: string[] = [];
const protokoll: Record<string, unknown> = {};

// --- Vault ----------------------------------------------------------------------

const vaultDir = (): string => stagingVaultDir(REPO_NAME);
const pluginDir = (id: string): string => join(vaultDir(), ".obsidian", "plugins", id);

function setup(): void {
  for (const zeile of buildVault({ repoRoot: cwd(), vaultDir: vaultDir(), fixtureDir: join(cwd(), LISTING), pluginId: PLUGIN_ID })) console.log(`  ${zeile}`);
  rmSync(join(pluginDir(PLUGIN_ID), "snapshots"), { recursive: true, force: true });
  rmSync(pluginDir(DEMO_ID), { recursive: true, force: true });
  mkdirSync(pluginDir(DEMO_ID), { recursive: true });
  for (const f of ["manifest.json", "main.js", "styles.css"]) copyFileSync(join(cwd(), LISTING, "plugins", DEMO_ID, f), join(pluginDir(DEMO_ID), f));
  writeFileSync(join(pluginDir(DEMO_ID), "data.json"), `${JSON.stringify(DEMO_DATEN, null, 2)}\n`);
  console.log(`Aufnahme-Vault: ${vaultDir()}`);
}

// --- Modell und Durchreicher ----------------------------------------------------

const lms = (...a: string[]): string => execFileSync(join(homedir(), ".lmstudio", "bin", "lms"), a, { encoding: "utf-8", timeout: 300_000 });

/** Lädt das Modell, wenn keines geladen ist; liefert, was am Ende zurückzunehmen ist. Ein fremdes Modell wird nicht angefasst. */
function modellBereit(): () => void {
  const geladen = (JSON.parse(lms("ps", "--json")) as { identifier: string; type?: string }[]).filter((m) => m.type !== "embedding");
  const fremd = geladen.filter((m) => m.identifier !== MODELL);
  erwarte(fremd.length === 0, `LM Studio hat ein anderes Modell geladen (${fremd.map((m) => m.identifier).join(", ")}): nichts entladen, nichts aufgenommen`);
  if (geladen.length > 0) { console.log(`Modell ${MODELL} war schon geladen`); return () => undefined; }
  lms("load", MODELL, "--identifier", MODELL, "--context-length", String(KONTEXTLAENGE), "--ttl", "1200", "-y");
  console.log(`Modell ${MODELL} geladen`);
  return () => { lms("unload", MODELL); console.log(`Modell ${MODELL} entladen`); };
}

async function durchreicher(): Promise<{ url: string; close: () => void }> {
  const server = createServer((ein, aus) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (ein.method === "OPTIONS") { aus.writeHead(204, cors); aus.end(); return; }
    if (ein.method === "POST") {
      const teile: Buffer[] = [];
      ein.on("data", (c: Buffer) => { teile.push(c); });
      ein.on("end", () => { anfragen.push(Buffer.concat(teile).toString("utf-8")); });
    }
    const weiter = request({ host: "127.0.0.1", port: 1234, path: ein.url, method: ein.method, headers: { ...ein.headers, host: "127.0.0.1:1234" } }, (antwort) => {
      aus.writeHead(antwort.statusCode ?? 502, { ...antwort.headers, ...cors });
      antwort.pipe(aus);
    });
    weiter.on("error", () => { if (!aus.headersSent) aus.writeHead(502, cors); aus.end(); });
    aus.on("close", () => weiter.destroy());
    ein.pipe(weiter);
  });
  const horche = (port: number): Promise<boolean> => new Promise((r) => {
    const fehl = (): void => r(false);
    server.once("error", fehl);
    server.listen(port, "127.0.0.1", () => { server.off("error", fehl); r(true); });
  });
  // Fester Port, damit „Sent context“ in jedem Lauf dieselbe Adresse zeigt; belegt: ein freier.
  if (!(await horche(8766))) erwarte(await horche(0), "Durchreicher ohne Port");
  const adresse = server.address();
  erwarte(adresse && typeof adresse === "object", "Durchreicher ohne Port");
  return { url: `http://127.0.0.1:${adresse.port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

// --- Zustand --------------------------------------------------------------------

const zeigerWeg = (cdp: Cdp): Promise<unknown> => cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1, buttons: 0 });

async function dialogeZu(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    for (let i = 0; i < 4 && document.querySelector(".modal-container"); i++) {
      const b = [...document.querySelectorAll(".modal-container button")].find((x) => x.textContent.trim() === "Cancel")
        ?? document.querySelector(".modal-container .modal-header-button, .modal-container .modal-close-button");
      b?.click();
      await new Promise((r) => setTimeout(r, 400));
    }
    return true;
  `);
  erwarte(await pollUntil<boolean>(cdp, `return !document.querySelector(".modal-container");`, 5_000, 200), "Dialog schließt nicht");
}

/** Demo-Plugin mit Auslieferungswerten neu laden, also wie beim Nutzer: aus, Datei, an. */
async function demoZurueck(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const id = ${JSON.stringify(DEMO_ID)};
    await app.plugins.disablePlugin(id);
    await app.vault.adapter.write(app.vault.configDir + "/plugins/" + id + "/data.json", ${JSON.stringify(`${JSON.stringify(DEMO_DATEN, null, 2)}\n`)});
    await app.plugins.enablePlugin(id);
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);
  erwarte(await cdp.evaluate<boolean>(`return !document.body.classList.contains("reading-comfort-headings") && document.body.style.getPropertyValue("--reading-comfort-size") === "15px";`), "das Beispiel-Plugin steht nicht auf seinen Ausgangswerten");
}

/** Ausgangszustand jedes Motivs: kein Dialog, keine Meldung, kein Gespräch, kein Schnappschuss, Endpunkt auf den Durchreicher. */
async function grundzustand(cdp: Cdp): Promise<void> {
  await dialogeZu(cdp);
  await clearNotices(cdp);
  await demoZurueck(cdp);
  await cdp.evaluate(`
    app.workspace.detachLeavesOfType(${JSON.stringify(VIEW)});
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    const p = ${P};
    Object.assign(p.controller.chatState, { history: { entries: [], nextId: 1 }, selected: [] });
    p.settings.endpoints = [{ url: ${JSON.stringify(endpunkt)}, apiKey: "", model: ${JSON.stringify(MODELL)} }];
    p.settings.endpointChoice = {};
    p.settings.chatKeep = 0;
    p.llm.invalidate();
    await p.saveSettings();
    await p.resolveEndpoint();
    const snaps = app.vault.configDir + "/plugins/" + ${JSON.stringify(PLUGIN_ID)} + "/snapshots";
    if (await app.vault.adapter.exists(snaps)) await app.vault.adapter.rmdir(snaps, true);
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);
}

/** Ein lebendes Blatt im Hauptbereich: nach dem Abräumen liefert Obsidian sonst auch ein abgetrenntes. */
const BLATT_JS = `let leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit); if (!leaf || !leaf.parent) leaf = app.workspace.getLeaf(true);`;

async function oeffneNotiz(cdp: Cdp, pfad: string): Promise<void> {
  await cdp.evaluate(`
    ${BLATT_JS}
    await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(pfad)}), { state: { mode: "preview" } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 900));
    return true;
  `);
  await closeExtraLeaves(cdp);
}

async function notizBlatt(cdp: Cdp, pfad: string, mobil: boolean, breite: number, hoehe: number): Promise<Rect> {
  await oeffneNotiz(cdp, pfad);
  return mobil ? TELEFON : bereichSetzen(cdp, breite, hoehe);
}

/** Der Chat als einziges Blatt im Hauptbereich (am Desktop zieht ein Nutzer das Blatt dorthin, am Telefon öffnet er ohnehin dort). */
async function chatBlatt(cdp: Cdp, mobil: boolean, breite: number, hoehe: number): Promise<Rect> {
  await cdp.evaluate(`
    ${BLATT_JS}
    await leaf.setViewState({ type: ${JSON.stringify(VIEW)}, active: true });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `);
  await closeExtraLeaves(cdp);
  const box = mobil ? TELEFON : await bereichSetzen(cdp, breite, hoehe);
  erwarte(await pollUntil<boolean>(cdp, `return !!${EINGABE};`, 8_000, 200), "Chat-Eingabe fehlt");
  return box;
}

async function tippe(cdp: Cdp, text: string): Promise<void> {
  await cdp.evaluate(`const e = ${EINGABE}; e.focus(); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event("input", { bubbles: true })); return true;`);
}

async function sende(cdp: Cdp): Promise<void> {
  await tasteSenden(cdp, "Enter");
  erwarte(await pollUntil<boolean>(cdp, `return ${P}.controller.chatState.history.entries.some((e) => e.kind === "user") || !!document.querySelector(".okit-chat-turn.is-user");`, 8_000, 100), "Enter ohne Wirkung");
}

interface Antwort { text: string; groesse: number }

/** Auf die fertige Antwort warten und ihre Form prüfen: genau diese zwei Änderungen für genau dieses Plugin. Der Text wird nicht angefasst. */
async function antwort(cdp: Cdp): Promise<Antwort> {
  erwarte(await pollUntil<boolean>(cdp, `
    const a = [...document.querySelectorAll(".okit-chat-turn.is-assistant")].at(-1);
    const send = document.querySelector(".okit-chat-send");
    return !!a && !!send && send.textContent.trim() === "Send" && (!!a.querySelector(".sa-chat-sent") || !!a.querySelector(".okit-chat-error"));
  `, 90_000, 100), "keine fertige Antwort");
  await sleep(500);
  const text = await cdp.evaluate<string>(`return [...document.querySelectorAll(".okit-chat-turn.is-assistant")].at(-1).querySelector(".okit-chat-answer")?.innerText ?? "";`);
  const roh = await cdp.evaluate<string>(`return [...document.querySelectorAll(".sa-chat-raw-text")].at(-1)?.textContent ?? "";`);
  erwarte(roh, `ohne Vorschlag: ${JSON.stringify(text.slice(0, 160))}`);
  const profil = JSON.parse(roh) as { plugins?: Record<string, Record<string, unknown>> };
  const werte = profil.plugins?.[DEMO_ID] ?? {};
  const groesse = Number(werte.fontSizePx);
  erwarte(Object.keys(profil.plugins ?? {}).join() === DEMO_ID && Object.keys(werte).sort().join() === "fontSizePx,highlightHeadings" && groesse >= 17 && groesse <= 22 && werte.highlightHeadings === true,
    `Vorschlag passt nicht: ${JSON.stringify(profil.plugins)}`);
  erwarte(await pollUntil<boolean>(cdp, `return document.querySelectorAll(".sa-chat-block .sa-row.is-change").length === 2 && !!${CHAT_APPLY} && !${CHAT_APPLY}.disabled;`, 8_000, 200), "die zwei Prüfzeilen mit Knopf fehlen");
  return { text, groesse };
}

async function frage(cdp: Cdp): Promise<Antwort> {
  await tippe(cdp, FRAGE);
  await sende(cdp);
  return antwort(cdp);
}

/** So rollen, wie ein Nutzer rollt: bis der Anwenden-Knopf unten im Verlauf steht. */
async function zumKnopf(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const b = ${CHAT_APPLY};
    const log = b.closest(".okit-chat-log");
    log.scrollTop += b.getBoundingClientRect().bottom + 6 - log.getBoundingClientRect().bottom;
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);
}

interface Hoehe { noetig: number; vorhanden: number; zeilenBisKnopf: number; kopf: number; eingabe: number; passt: boolean }

/** Wie hoch der Ausschnitt sein müsste, damit beide Zeilen, der Knopf, Eingabe und Statuszeile zugleich zu sehen sind. */
const hoeheChat = (cdp: Cdp, box: Rect): Promise<Hoehe> => cdp.evaluate<Hoehe>(`
  const b = ${CHAT_APPLY};
  const log = b.closest(".okit-chat-log").getBoundingClientRect();
  const zeile = b.closest(".sa-chat-block").querySelector(".sa-row").getBoundingClientRect();
  const k = b.getBoundingClientRect();
  const kopf = Math.max(0, log.top - ${box.y});
  const eingabe = Math.max(0, ${box.y + box.height} - log.bottom);
  const spanne = k.bottom + 6 - zeile.top;
  const noetig = Math.ceil(kopf + spanne + eingabe);
  const oben = Math.max(log.top, ${box.y});
  return { noetig, vorhanden: ${box.height}, zeilenBisKnopf: Math.ceil(spanne), kopf: Math.round(kopf), eingabe: Math.round(eingabe),
    passt: zeile.top >= oben - 1 && k.bottom <= Math.min(log.bottom, ${box.y + box.height}) + 1 };
`);

interface DialogLage { passt: boolean; hoehe: number; oben: number; rollt: number }

/** Der Dialog liegt ganz im Ausschnitt und sein Bestätigen-Knopf ist zu sehen. Rollt sein Inhalt, wird wie von Hand bis zum Knopf gerollt. */
const dialogLage = (cdp: Cdp, box: Rect): Promise<DialogLage> => cdp.evaluate<DialogLage>(`
  const d = ${DIALOG};
  const knopf = ${DIALOG_OK};
  let rollt = 0;
  for (let e = knopf.parentElement; e && e !== d.parentElement; e = e.parentElement) {
    if (e.scrollHeight - e.clientHeight > 1 && getComputedStyle(e).overflowY !== "visible") { rollt = Math.round(e.scrollHeight - e.clientHeight); e.scrollTop = e.scrollHeight; }
  }
  await new Promise((r) => setTimeout(r, 200));
  const r = d.getBoundingClientRect();
  const k = knopf.getBoundingClientRect();
  return { hoehe: Math.round(r.height), oben: Math.round(r.top - ${box.y}), rollt,
    passt: r.top >= ${box.y} - 1 && r.bottom <= ${box.y + box.height} + 1 && r.left >= ${box.x} - 1 && r.right <= ${box.x + box.width} + 1 && k.top >= r.top && k.bottom <= r.bottom + 1 };
`);

/** Notiz und Chat als zwei Tabs im Hauptbereich, der Chat vorn; liefert den Ausschnitt des Clips. */
async function stelleForm(cdp: Cdp): Promise<Rect> {
  await oeffneNotiz(cdp, NOTIZ);
  await cdp.evaluate(`
    const leaf = app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: ${JSON.stringify(VIEW)}, active: true });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `);
  const box = await ausschnitt(cdp);
  erwarte(await pollUntil<boolean>(cdp, `return !!${EINGABE};`, 8_000, 200), "Chat-Eingabe fehlt");
  return box;
}

async function ausschnitt(cdp: Cdp): Promise<Rect> {
  const blatt = await bereichSetzen(cdp, FORM.breite, FORM.hoehe);
  return { x: blatt.x, y: blatt.y - FORM.versatz, width: FORM.breite, height: FORM.hoehe };
}

/** Prüfpunkt eines Schritts: die Stelle, auf die das Licht fällt, liegt ganz im Ausschnitt. */
async function imBild(cdp: Cdp, box: Rect, was: string, finde: string): Promise<void> {
  const r = await cdp.evaluate<Rect | null>(`const e = ${finde}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
  erwarte(r && r.width > 1 && r.height > 1, `${was}: nicht zu sehen`);
  erwarte(r.x >= box.x - 1 && r.y >= box.y - 1 && r.x + r.width <= box.x + box.width + 1 && r.y + r.height <= box.y + box.height + 1,
    `${was} ragt aus dem Ausschnitt: ${Math.round(r.x - box.x)}/${Math.round(r.y - box.y)} ${Math.round(r.width)} × ${Math.round(r.height)} in ${box.width} × ${box.height}`);
}

async function anwenden(cdp: Cdp, groesse: number): Promise<void> {
  erwarte(await pollUntil<boolean>(cdp, `return !!${DIALOG};`, 8_000, 100), "kein Anwenden-Dialog");
  await cdp.evaluate(`${DIALOG_OK}.click(); return true;`);
  await aufWirkung(cdp, groesse);
}

/** Geschrieben, neu geladen, in der Seite angekommen. */
async function aufWirkung(cdp: Cdp, groesse: number): Promise<void> {
  erwarte(await pollUntil<boolean>(cdp, `
    const d = JSON.parse(await app.vault.adapter.read(app.vault.configDir + "/plugins/" + ${JSON.stringify(DEMO_ID)} + "/data.json"));
    return !document.querySelector(".modal-container") && d.fontSizePx === ${groesse} && d.highlightHeadings === true && d.dictionaryApiKey === ${JSON.stringify(DEMO_DATEN.dictionaryApiKey)}
      && document.body.classList.contains("reading-comfort-headings") && document.body.style.getPropertyValue("--reading-comfort-size") === "${groesse}px"
      // Die Klasse allein färbt nichts: eine gerenderte Überschrift muss auch wirklich hinterlegt sein.
      && [...document.querySelectorAll(".markdown-preview-view h2")].every((h) => getComputedStyle(h).backgroundColor !== "rgba(0, 0, 0, 0)");
  `, 15_000, 250), "nach dem Anwenden fehlt die Wirkung");
  await sleep(700);
}

/** Bis zu `anlaeufe` Mal; jeder Anlauf beginnt im Grundzustand. */
async function mitAnlaeufen<T>(name: string, anlaeufe: number, lauf: (n: number) => Promise<T>): Promise<T> {
  let letzter = new Error("kein Anlauf");
  for (let n = 1; n <= anlaeufe; n++) {
    try { return await lauf(n); } catch (e) {
      letzter = e as Error;
      console.log(`      · ${name}, Anlauf ${n}: ${letzter.message}`);
    }
  }
  throw letzter;
}

// --- Motive ---------------------------------------------------------------------

interface Vorlage { name: string; hauptstelle: string; stelle(cdp: Cdp, mobil: boolean, name: string): Promise<Rect> }

const VORLAGEN: Vorlage[] = [
  {
    name: "ergebnis", hauptstelle: ".sa-chat-block .sa-row-path",
    async stelle(cdp, mobil, name) {
      return mitAnlaeufen(name, 4, async (anlauf) => {
        await grundzustand(cdp);
        const box = await chatBlatt(cdp, mobil, 320, 520);
        const a = await frage(cdp);
        await zumKnopf(cdp);
        const h = await hoeheChat(cdp, box);
        erwarte(h.passt, `Zeilen und Knopf passen nicht in den Ausschnitt: nötig ${h.noetig} px, vorhanden ${h.vorhanden}`);
        protokoll[name] = { anlauf, antwort: a.text, groesse: a.groesse };
        return box;
      });
    },
  },
  {
    name: "vorher", hauptstelle: ".workspace-leaf.mod-active .markdown-preview-view li",
    async stelle(cdp, mobil) {
      await grundzustand(cdp);
      return notizBlatt(cdp, NOTIZ, mobil, 340, 420);
    },
  },
  {
    name: "nachher", hauptstelle: ".workspace-leaf.mod-active .markdown-preview-view li",
    async stelle(cdp, mobil, name) {
      return mitAnlaeufen(name, 4, async (anlauf) => {
        await grundzustand(cdp);
        await chatBlatt(cdp, mobil, 340, 520);
        const a = await frage(cdp);
        await cdp.evaluate(`${CHAT_APPLY}.click(); return true;`);
        await anwenden(cdp, a.groesse);
        const box = await notizBlatt(cdp, NOTIZ, mobil, 340, 420);
        await clearNotices(cdp);
        protokoll[name] = { anlauf, antwort: a.text, groesse: a.groesse };
        return box;
      });
    },
  },
  {
    name: "bedienung", hauptstelle: ".modal-container .sa-row-path",
    async stelle(cdp, mobil) {
      // Ohne Modell: derselbe Dialog aus der Profil-Notiz, mit zwei Zeilen und der gesperrten.
      await grundzustand(cdp);
      const box = await notizBlatt(cdp, PROFIL, mobil, 340, 560);
      await cdp.evaluate(`document.querySelector(".workspace-leaf.mod-active .markdown-reading-view .sa-apply").click(); return true;`);
      erwarte(await pollUntil<boolean>(cdp, `return !!${DIALOG} && ${DIALOG}.querySelectorAll("input[type=checkbox]:checked").length === 2 && ${DIALOG}.innerText.includes("will be reloaded");`, 8_000, 200), "der Dialog zeigt nicht zwei angehakte Zeilen und den Hinweis");
      await sleep(600);
      if (mobil) return box;
      const l = await dialogLage(cdp, box);
      erwarte(l.rollt <= 1, `der Dialog rollt um ${l.rollt} px`);
      const d = await cdp.evaluate<Rect>(`const r = ${DIALOG}.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
      const y = Math.max(0, Math.min(box.y, Math.floor(d.y) - 8));
      return { ...box, y, height: box.y + box.height - y };
    },
  },
  {
    name: "profil", hauptstelle: ".workspace-leaf.mod-active .sa-profile .sa-row-path",
    async stelle(cdp, mobil) {
      await grundzustand(cdp);
      const box = await notizBlatt(cdp, PROFIL, mobil, 320, 520);
      erwarte(await pollUntil<boolean>(cdp, `const p = document.querySelector(".workspace-leaf.mod-active .sa-profile"); return !!p && p.querySelectorAll(".sa-row.is-change").length === 2 && p.querySelectorAll(".sa-row.is-secret").length === 1;`, 10_000, 250), "die Profil-Notiz zeigt nicht zwei Änderungen und die gesperrte Zeile");
      return box;
    },
  },
  {
    name: "restore", hauptstelle: ".modal-container .modal-title",
    async stelle(cdp, mobil) {
      await grundzustand(cdp);
      const box = await notizBlatt(cdp, PROFIL, mobil, 340, 460);
      await cdp.evaluate(`document.querySelector(".workspace-leaf.mod-active .markdown-reading-view .sa-apply").click(); return true;`);
      await anwenden(cdp, 18);
      await clearNotices(cdp);
      await cdp.evaluate(`app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:undo-last-apply`)}); return true;`);
      erwarte(await pollUntil<boolean>(cdp, `const d = ${DIALOG}; return !!d && d.innerText.includes("unchanged since the apply") && d.innerText.includes("Restore 1 file");`, 10_000, 250), "der Restore-Dialog fehlt");
      await sleep(600);
      return box;
    },
  },
  {
    name: "gesendet", hauptstelle: ".sa-chat-sent > div",
    async stelle(cdp, mobil, name) {
      return mitAnlaeufen(name, 4, async (anlauf) => {
        await grundzustand(cdp);
        const box = await chatBlatt(cdp, mobil, 320, 520);
        const a = await frage(cdp);
        await cdp.evaluate(`
          const d = [...document.querySelectorAll(".sa-chat-sent")].at(-1);
          d.open = true;
          await new Promise((r) => setTimeout(r, 300));
          d.scrollIntoView({ block: "start" });
          await new Promise((r) => setTimeout(r, 300));
          return true;
        `);
        erwarte(await cdp.evaluate<boolean>(`const t = [...document.querySelectorAll(".sa-chat-sent")].at(-1).innerText; return t.includes("Withheld keys") && t.includes("dictionaryApiKey") && !t.includes(${JSON.stringify(DEMO_DATEN.dictionaryApiKey)});`), "Sent context nennt den zurückgehaltenen Schlüssel nicht");
        protokoll[name] = { anlauf, antwort: a.text };
        return box;
      });
    },
  },
];

const MOTIVE: Motiv<Cdp>[] = VORLAGEN.flatMap((v) => [false, true].map((mobil): Motiv<Cdp> => {
  const name = mobil ? `${v.name}-mobil` : v.name;
  return {
    name, mobil, hauptstelle: v.hauptstelle,
    async run(cdp) {
      await zeigerWeg(cdp);
      const box = await v.stelle(cdp, mobil, name);
      await zeigerWeg(cdp);
      await sleep(400);
      return box;
    },
  };
}));

// --- Sequenz --------------------------------------------------------------------

async function mausKlick(cdp: Cdp, x: number, y: number): Promise<void> {
  const m = { x, y, button: "left", clickCount: 1 };
  await cdp.send("Input.dispatchMouseEvent", { ...m, type: "mouseMoved", button: "none" });
  await cdp.send("Input.dispatchMouseEvent", { ...m, type: "mousePressed" });
  await cdp.send("Input.dispatchMouseEvent", { ...m, type: "mouseReleased" });
}

const NOTIZ_INHALT = `app.workspace.getLeavesOfType("markdown")[0].view.contentEl`;

async function sequenz(cdp: Cdp, herkunft: Herkunft): Promise<string> {
  return mitAnlaeufen(SEQUENZ, 4, async (anlauf) => {
    await grundzustand(cdp);
    const box = await stelleForm(cdp);
    await tippe(cdp, FRAGE);
    await zeigerWeg(cdp);
    await cdp.evaluate(`${EINGABE}.focus(); return true;`);
    await sleep(600);
    const stellen: { key: string; stelle: number[] }[] = [];
    const klicks: { key: string; x: number; y: number }[] = [];
    const lage = async (key: string, finde: string): Promise<Rect> => {
      const r = await cdp.evaluate<Rect | null>(`const e = ${finde}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
      erwarte(r, `${key}: Stelle fehlt`);
      stellen.push({ key, stelle: [r.x - box.x, r.y - box.y, r.width, r.height].map((n) => Math.round(n * SEQUENZ_DICHTE)) });
      return r;
    };
    const klick = async (key: string, finde: string): Promise<void> => {
      const r = await lage(key, finde);
      const p = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      klicks.push({ key, x: Number(((p.x - box.x) / box.width).toFixed(4)), y: Number(((p.y - box.y) / box.height).toFixed(4)) });
      await mausKlick(cdp, p.x, p.y);
    };
    // Schritt 1: die Eingabe mit der getippten Frage.
    await imBild(cdp, box, "Eingabe", EINGABE);
    await lage("Eingabe", EINGABE);
    let schriftPx = 0;
    let gesendet = 0;
    let fertig = 0;
    let gelesen: Antwort = { text: "", groesse: 0 };
    const schritte: Schritt[] = [
      { key: "Enter", kind: "key", target: "Eingabe", halt: 0.2, aktion: async () => { gesendet = Date.now(); await sende(cdp); } },
      {
        key: "Antwort", kind: "key", target: "Chat", halt: 0.3,
        aktion: async () => {
          gelesen = await antwort(cdp);
          fertig = Date.now();
          // Schritt 2: beide Zeilen und der Knopf zugleich; dafür wird bis zum Knopf gerollt.
          await zumKnopf(cdp);
          const h = await hoeheChat(cdp, box);
          console.log(`      · Vorschlag: nötig ${h.noetig} px (Zeilen bis Knopf ${h.zeilenBisKnopf}), Ausschnitt ${h.vorhanden}`);
          erwarte(h.passt, `Zeilen und Knopf passen nicht: nötig ${h.noetig} px, vorhanden ${h.vorhanden}`);
          await imBild(cdp, box, "Knopf", CHAT_APPLY);
          schriftPx = await schriftAn(cdp, ".sa-chat-block .sa-row-path");
          await lage("Zeilen", `${CHAT_APPLY}.closest(".sa-chat-block").querySelector(".sa-rows")`);
          await lage("Knopf", CHAT_APPLY);
        },
      },
      {
        key: "Anwenden", kind: "key", target: "Knopf", halt: 0.6,
        aktion: async () => {
          await klick("Anwenden", CHAT_APPLY);
          erwarte(await pollUntil<boolean>(cdp, `return !!${DIALOG};`, 8_000, 100), "kein Anwenden-Dialog");
          await zeigerWeg(cdp);
          await sleep(400);
          // Schritt 3: der ganze Dialog samt Bestätigen-Knopf.
          const l = await dialogLage(cdp, box);
          erwarte(l.passt, `der Dialog passt nicht (${l.hoehe} px, Oberkante ${l.oben}, rollt ${l.rollt})`);
          await lage("BestaetigenKnopf", DIALOG_OK);
          await lage("Dialog", DIALOG);
        },
      },
      {
        key: "Bestaetigen", kind: "key", target: "Dialog", halt: 1.2,
        aktion: async () => {
          await klick("Bestaetigen", DIALOG_OK);
          await zeigerWeg(cdp);
          await aufWirkung(cdp, gelesen.groesse);
          // Ergebnis: die Notiz im Tab daneben. Hinweise sind wie in den Standbildern ausgeblendet: die Meldung läge in diesem schmalen Fenster über der Wirkung.
          await cdp.evaluate(`app.workspace.setActiveLeaf(app.workspace.getLeavesOfType("markdown")[0], { focus: true }); await new Promise((r) => setTimeout(r, 900)); return true;`);
          await imBild(cdp, box, "erste Überschrift", `${NOTIZ_INHALT}.querySelector(".markdown-preview-view h2")`);
          await imBild(cdp, box, "erster Listeneintrag", `${NOTIZ_INHALT}.querySelector(".markdown-preview-view li")`);
          const px = await schriftAn(cdp, ".workspace-leaf.mod-active .markdown-preview-view li");
          erwarte(px === gelesen.groesse, `die Notiz zeigt ${px} px statt ${gelesen.groesse}`);
          await lage("Notiz", NOTIZ_INHALT);
        },
      },
    ];
    const dpr = await cdp.evaluate<number>("return window.devicePixelRatio;");
    const herk: Record<string, unknown> = {
      ...herkunft, license: "AGPL-3.0-or-later", theme: "Standard dunkel (Obsidian)", zoom: 1, inhalt: LISTING, form: FORM,
      modell: MODELL, endpunkt: "LM Studio, lokal (Durchreicher nur für CORS)", prompt: FRAGE, anlauf, klicks, stellen,
    };
    const ergebnis = await aufnehmen(cdp, SEQUENZ, schritte, { outDir: join(OUT_DIR, SEQUENZ), modus: "schritt", clip: box, scale: SEQUENZ_DICHTE / dpr, anschlag: 0.1, vorhalt: 0.8, herkunft: herk });
    herk.wartezeit_ms = fertig - gesendet;
    herk.antwort = gelesen.text;
    protokoll[SEQUENZ] = { anlauf, form: FORM, antwort: gelesen.text, wartezeit_ms: herk.wartezeit_ms };
    // Der Chat liegt am Ende hinter der Notiz: seine Schrift wurde beim Vorschlag gemessen.
    const schrift = await sequenzSchrift(cdp, () => Promise.resolve(schriftPx), ergebnis.pixel_je_css);
    erwarte(Math.abs(schrift.dichte - SEQUENZ_DICHTE) < 0.05, `Sequenz: Dichte ${schrift.dichte} statt ${SEQUENZ_DICHTE}`);
    console.log(`      · Enter bis Antwort ${String(herk.wartezeit_ms)} ms`);
    return ergebnisSchreiben(join(OUT_DIR, SEQUENZ), { ...ergebnis, ...schrift });
  });
}

// --- Messung --------------------------------------------------------------------

/** Die Frage dreimal im Plugin selbst: trifft jede Antwort, was ging ans Modell, wie lange dauerte es. Kein Bild. */
async function messung(cdp: Cdp): Promise<void> {
  const ergebnisse: Record<string, unknown>[] = [];
  const ablage = env.LISTING_DIAGNOSE ?? join(cwd(), OUT_DIR);
  mkdirSync(ablage, { recursive: true });
  for (let n = 1; n <= 3; n++) {
    const e: Record<string, unknown> = { n, ok: false };
    try {
      await grundzustand(cdp);
      await chatBlatt(cdp, false, 360, 520);
      anfragen.length = 0;
      const t0 = Date.now();
      const a = await frage(cdp);
      e.sekunden = Math.round((Date.now() - t0) / 100) / 10;
      e.antwort = a.text;
      e.groesse = a.groesse;
      const roh = anfragen.at(-1) ?? "";
      erwarte(roh, "der Durchreicher sah keine Anfrage");
      erwarte(!roh.includes(DEMO_DATEN.dictionaryApiKey), "der Schlüssel des Beispiel-Plugins stand in der Anfrage");
      const { messages: _messages, ...parameter } = JSON.parse(roh) as Record<string, unknown>;
      e.parameter = parameter;
      e.ok = true;
    } catch (err) { e.grund = (err as Error).message; }
    ergebnisse.push(e);
    console.log(`  ${e.ok ? "✓" : "✗"} ${n}: ${String(e.sekunden ?? "–")} s ${e.ok ? `${String(e.groesse)} px · ${JSON.stringify(e.parameter)}` : String(e.grund)}`);
  }
  writeFileSync(join(ablage, "messung.json"), `${JSON.stringify({ modell: MODELL, prompt: FRAGE, ergebnisse }, null, 2)}\n`);
  const gut = ergebnisse.filter((e) => e.ok).length;
  console.log(`messung ${MODELL}: ${gut}/3`);
  erwarte(gut === 3, `nur ${gut} von 3 Antworten passen`);
}

// --- Lauf -----------------------------------------------------------------------

async function main(): Promise<void> {
  const aufnahmen = [SEQUENZ, ...MOTIVE.filter((m) => !m.mobil).map((m) => m.name), ...MOTIVE.filter((m) => m.mobil).map((m) => m.name)];
  const namen = [MESSUNG, ...aufnahmen];
  if (argv.includes("--list")) { console.log(namen.join("\n")); return; }
  if (argv.includes("--setup")) { setup(); return; }
  const port = Number(flag("--port"));
  erwarte(Number.isInteger(port) && port >= 1024 && port <= 65535, "--port <1024-65535> ist Pflicht (Port der eigenen Zweitinstanz), es gibt keinen Standardport.");
  const nur = flag("--only")?.split(",");
  const unbekannt = (nur ?? []).filter((n) => !namen.includes(n));
  erwarte(unbekannt.length === 0, `Unbekanntes Motiv ${unbekannt.join(", ")}; bekannt: ${namen.join(", ")}`);
  const dran = namen.filter((n) => (nur ? nur.includes(n) : aufnahmen.includes(n)));
  // Ein liegengebliebenes Bild eines früheren Laufs sähe nach Erfolg aus.
  for (const n of dran) for (const f of [`${n}.png`, `${n}.json`, ...(n === SEQUENZ ? [n] : [])]) rmSync(join(cwd(), OUT_DIR, f), { recursive: true, force: true });
  const build = buildHerkunft(join(pluginDir(PLUGIN_ID), "main.js"), join(cwd(), "main.js"));
  erwarte(build.art === "deployt", `Der Vault trägt nicht den gebauten Stand (${build.art}): npm run build && npm run listing -- --setup`);

  const haenge = async (): Promise<Cdp> => {
    const c = await attachTo("workspace", port, REPO_NAME);
    erwarte(c, `Kein Obsidian-Fenster mit dem Vault "${REPO_NAME}" auf Port ${port}.`);
    await requireVisible(c);
    console.log(`Instanz: ${(await bereiteInstanzVor(c, { pluginIds: [DEMO_ID, PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" })).hinweis}`);
    return c;
  };
  let cdp = await haenge();
  let entladen = (): void => undefined;
  let reicher: { url: string; close: () => void } | null = null;
  let fehler = 0;
  let mobil = false;
  try {
    erwarte(await cdp.evaluate<string>("return app.vault.adapter.basePath;") === vaultDir(), `Die Instanz auf Port ${port} hat nicht den Staging-Vault geöffnet`);
    // Die Messung schreibt kein Bild; sie darf auch mit unsauberem Baum laufen.
    const herkunft = dran.every((n) => n === MESSUNG) ? null : await herkunftAus(cdp, cwd(), PLUGIN_ID);
    entladen = modellBereit();
    reicher = await durchreicher();
    endpunkt = reicher.url;
    const eigene = await cdp.evaluate<string>(`return JSON.stringify(${P}.settings);`);
    const bereit = async (): Promise<void> => {
      await cdp.evaluate(`for (const [k, v] of [["showRibbon", false], ["readableLineLength", false], ["showInlineTitle", true]]) app.vault.setConfig(k, v); return true;`);
      await dunkelBereit(cdp, { zoom: 1 });
    };
    try {
      await bereit();
      for (const name of dran) {
        try {
          if (name === MESSUNG) await messung(cdp);
          else if (name === SEQUENZ) console.log(`  ✓ ${await sequenz(cdp, herkunft as Herkunft)}`);
          else {
            const motiv = MOTIVE.find((m) => m.name === name) as Motiv<Cdp>;
            if (motiv.mobil && !mobil) {
              mobil = true;
              cdp = await mobilEin(cdp, haenge, { dichte: DICHTE, breite: TELEFON.width, hoehe: TELEFON.height });
              await bereit();
            }
            console.log(`  ✓ ${await nimmMotiv(cdp, motiv, { outDir: OUT_DIR, dichte: DICHTE, herkunft: herkunft as Herkunft })}`);
          }
        } catch (e) {
          fehler++;
          console.log(`  ✗ ${name}: ${(e as Error).message}`);
          if (env.LISTING_DIAGNOSE) await capture(cdp).then((b) => writeFileSync(join(env.LISTING_DIAGNOSE as string, `${name}.png`), b)).catch(() => undefined);
        }
      }
    } finally {
      // Der Vault steht danach wieder so da wie nach `--setup`; Notizen ändert kein Motiv.
      await dialogeZu(cdp).catch(() => undefined);
      await demoZurueck(cdp).catch((e: Error) => console.log(`  Beispiel-Plugin nicht zurückgesetzt: ${e.message}`));
      await cdp.evaluate(`
        const p = ${P};
        app.workspace.detachLeavesOfType(${JSON.stringify(VIEW)});
        Object.assign(p.settings, JSON.parse(${JSON.stringify(eigene)}));
        await p.saveSettings();
        const snaps = app.vault.configDir + "/plugins/" + ${JSON.stringify(PLUGIN_ID)} + "/snapshots";
        if (await app.vault.adapter.exists(snaps)) await app.vault.adapter.rmdir(snaps, true);
        return true;
      `).catch((e: Error) => console.log(`  Vault nicht ganz zurückgesetzt: ${e.message}`));
      if (mobil) await mobilAus(cdp, { schema: "obsidian" });
      if (Object.keys(protokoll).length > 0) {
        mkdirSync(join(cwd(), OUT_DIR), { recursive: true });
        writeFileSync(join(cwd(), OUT_DIR, "modell.json"), `${JSON.stringify({ modell: MODELL, prompt: FRAGE, ...protokoll }, null, 2)}\n`);
      }
    }
  } finally {
    cdp.close();
    reicher?.close();
    entladen();
  }
  if (fehler) exit(1);
}

main().catch((err: Error) => {
  console.error(err.message);
  exit(1);
});
