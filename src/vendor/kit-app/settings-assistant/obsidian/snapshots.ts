// vendored from obsidian-kit@0.168.0, src/apps/settings-assistant/obsidian/snapshots.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Ein Schnappschuss je Lauf: Ablage, Liste, Altläufe, Ausdünnen und Zurückholen kommen aus dem Kit (`run-snapshot`). Hier stehen die Auswahl je Datei (Dialog)
// und die Regel, dass Plugin-Konfigurationen nur bei abgeschaltetem Plugin geschrieben werden (`io` für `restoreRun`).
import type { App } from "obsidian";
import { restoreState, withCycle, type ApplyPorts, type RestoreItem, type RestoreResult, type SnapshotHandle } from "../core/apply-run";
import { isValidPluginId } from "../core/profile";
import { isSelfPluginId, isWritable, targetPath } from "../core/write-policy";
import { OBSIDIAN_FILES, type ObsidianFile, type Target } from "../core/types";
import { listRuns, restoreRun, startRunSnapshot, type CheckedRun, type RestoreRunResult, type RunLegacy, type RunSnapshotIo } from "../../../kit-obsidian/run-snapshot";
import { RUN_MANIFEST_VERSION, type RunManifest } from "../../../kit/run-manifest";
import type { GfsPolicy } from "../../../kit/rotation";
import { errorMessage } from "../../../kit/error-message";
import { escapeRegExp } from "../../../kit/regexp-escape";
import { readConfig, removeConfig, writeConfig } from "./config-io";
import { disablePlugin, enablePlugin, isPluginEnabled, isPluginInstalled, type PluginSwitchResult } from "../../../kit-obsidian/plugin-host";

const PLUGIN_ID = "settings-assistant";
/** Läufe bis 0.14.0 liegen direkt unter `snapshots/<Zeit>/`; das Kit liest, holt zurück und dünnt sie dort mit den neuen (`snapshots/by-run/`) aus. */
const LEGACY: RunLegacy = { format: "settings-assistant", dir: "snapshots" };
/** Nach außen (Meldungen, `restore:`-Herkunft, API-Feld `snapshot`) heißt ein Lauf wie bisher nach seinem Ordner unterhalb von `snapshots/`: `by-run/<Stempel>`, alte `<Zeit>`.
 *  Die Kit-Kennung ist derselbe Pfad mit diesem Vorsatz. */
const RUN_PREFIX = "snapshots/";

/** `configDir` statt hartkodiertem Ordnernamen — der Pfad ist konfigurierbar. */
export function snapshotRoot(app: App): string {
  return `${app.vault.configDir}/plugins/${PLUGIN_ID}/snapshots`;
}

function configIo(app: App): RunSnapshotIo {
  return {
    read: (path) => readConfig(app, path),
    write: (path, text) => writeConfig(app, path, text),
    remove: (path) => removeConfig(app, path),
    rename: () => Promise.reject(new Error("settings snapshots never move a file")),
  };
}

/**
 * Sichert die betroffenen Dateien und legt das Manifest an — VOR der ersten Änderung.
 * Wirft, wenn gesichert nicht werden kann; dann wird nichts geschrieben und kein Lauf bleibt liegen.
 *
 * `finish` bekommt, was der Lauf hinterlassen hat (`left`, sonst der gesicherte Stand), damit eine fremde Änderung während des Laufs oder an einer
 * übersprungenen Datei nie als Ergebnis des Laufs gilt und „Zurückholen“ nicht still darüberschreibt.
 */
export async function beginSnapshot(app: App, paths: string[], origin: string, policy: GfsPolicy, opts: { thin?: boolean } = {}): Promise<SnapshotHandle> {
  const run = await startRunSnapshot(app, { pluginId: PLUGIN_ID, legacy: LEGACY, io: configIo(app), policy, origin, thin: opts.thin });
  await run.capture(paths);
  return {
    dir: run.id.slice(RUN_PREFIX.length),
    async finish(left: ReadonlyMap<string, string | null>): Promise<void> { await run.finish(left); },
  };
}

/** Spec § 7 „Zurückholen“: ein Sicherungs-Schnappschuss, dann `restoreRun` des Kits; ein seither geänderter Stand bleibt, außer er ist in `force`. Beim ersten Fehler hält der Lauf an. */
export async function runRestore(app: App, dir: string, items: readonly RestoreItem[], force: ReadonlySet<string>, ports: ApplyPorts, opts: { origin: string }): Promise<{ snapshotDir: string | null; results: RestoreResult[] }> {
  const results: RestoreResult[] = [];
  const todo: RestoreItem[] = [];
  for (const it of items) {
    const state = restoreState(it, await ports.read(it.entry.path));
    if (state === "done") results.push({ path: it.entry.path, outcome: "restored" });
    // Eingeschaltet, aber ohne Manifest: Schreiben gelänge, das Wiedereinschalten nicht (Review W48). Die übrigen Dateien werden zurückgeholt.
    else if (state !== "restore" && !force.has(it.entry.path)) results.push({ path: it.entry.path, outcome: state === "changed" ? "changed-since" : "unverified" });
    else if (it.target.kind === "plugin" && ports.isEnabled(it.target.id) && !ports.isInstalled(it.target.id)) results.push({ path: it.entry.path, outcome: "error", error: "not-installed" });
    else todo.push(it);
  }
  if (todo.length === 0) return { snapshotDir: null, results };
  const paths = todo.map((it) => it.entry.path);
  const failAll = (error: string): RestoreResult[] => [...results, ...paths.map((path): RestoreResult => ({ path, outcome: "error", error }))];
  let handle: SnapshotHandle;
  // `thin: false`: nach einem Zurückholen einzelner Dateien braucht der Quelllauf die Vorabstände der übrigen noch; ausgedünnt wird beim nächsten Anwenden.
  try { handle = await ports.beginSnapshot(paths, opts.origin, { thin: false }); } catch (e) {
    return { snapshotDir: null, results: failAll(`snapshot: ${errorMessage(e)}`) };
  }
  const cycled = (path: string, fn: () => Promise<void>): Promise<void> => {
    const item = todo.find((it) => it.entry.path === path);
    return item ? withCycle(item.target, ports, fn) : Promise.reject(new Error(`not selected: ${path}`));
  };
  const io: RunSnapshotIo = {
    read: (path) => ports.read(path),
    write: (path, text) => cycled(path, () => ports.write(path, text)),
    // Nur anlegen: unter `configDir` hat der Adapter kein „nur anlegen“, also geprüft, dann geschrieben (wie `vaultRunIo`). Geprüft wird VOR dem Abschalten des Plugins:
    // eine Datei, die seit der Prüfung des Kits entstanden ist, bleibt; was das Plugin beim eigenen Abschalten schreibt, ersetzt der gesicherte Stand.
    create: async (path, text) => {
      if ((await ports.read(path)) !== null) throw new Error("File already exists.");
      await cycled(path, () => ports.write(path, text));
    },
    remove: (path) => cycled(path, () => ports.remove(path)),
    rename: () => Promise.reject(new Error("settings snapshots never move a file")),
  };
  const left = new Map<string, string | null>();
  let run: RestoreRunResult;
  try {
    // `force` nur für die vom Menschen angehakten Dateien: ändert sich eine andere seit dem Dialog, lehnt das Kit sie ab, statt sie zu überschreiben.
    // `checked`: geschrieben wird, was geprüft und im Dialog gezeigt wurde; Manifest und Vorabstände liest das Kit nicht neu (ein Tausch bei offenem Dialog wirkt nicht).
    run = await restoreRun(app, { pluginId: PLUGIN_ID, legacy: LEGACY, id: `${RUN_PREFIX}${dir}`, io, only: paths, force: paths.filter((p) => force.has(p)), stopOnError: true, checked: checkedRun(todo, opts.origin), allowPath: (p) => isSettingsFile(app.vault.configDir, p) });
    for (const path of run.restored) left.set(path, await ports.read(path));
  } catch (e) {
    await handle.finish(left);
    return { snapshotDir: handle.dir, results: failAll(errorMessage(e)) };
  }
  await handle.finish(left);
  for (const path of paths) {
    const failed = run.failed.find((f) => f.path === path);
    const refused = run.refused.find((f) => f.path === path);
    if (failed) results.push({ path, outcome: "error", error: failed.message });
    else if (run.skipped.includes(path)) results.push({ path, outcome: "skipped" });
    else if (refused) results.push({ path, outcome: refused.decision === "unverified" ? "unverified" : "changed-since" });
    else results.push({ path, outcome: "restored" });
  }
  return { snapshotDir: handle.dir, results };
}

/** Neueste zuerst. Unlesbare Manifeste werden übersprungen, nie gelöscht. `dir` ist der Ordner unterhalb von `snapshots/`. */
export async function listSnapshots(app: App): Promise<Array<{ dir: string; manifest: RunManifest }>> {
  const { runs } = await listRuns(app, { pluginId: PLUGIN_ID, legacy: LEGACY });
  return runs.map((r) => ({ dir: r.id.slice(RUN_PREFIX.length), manifest: r.manifest }));
}

/** Ziel für „Undo last apply“: der neueste Schnappschuss, der selbst keine Wiederherstellung ist (Liste ist neueste zuerst). */
export function pickUndoTarget<T extends { manifest: { origin: string } }>(list: readonly T[]): T | null {
  return list.find((s) => !s.manifest.origin.startsWith("restore:")) ?? null;
}

function targetFromPath(configDir: string, path: string): Target | null {
  const plugin = new RegExp(`^${escapeRegExp(configDir)}/plugins/([^/]+)/data\\.json$`).exec(path);
  if (plugin?.[1]) return isValidPluginId(plugin[1]) && !isSelfPluginId(plugin[1]) ? { kind: "plugin", id: plugin[1] } : null;
  const file = path.startsWith(`${configDir}/`) ? path.slice(configDir.length + 1).replace(/\.json$/, "") : "";
  return (OBSIDIAN_FILES as readonly string[]).includes(file) ? { kind: "obsidian", file: file as ObsidianFile } : null;
}

/** Die eine Regel für Orte, die dieses Plugin beschreibt: eine Plugin-`data.json` oder eine bekannte Obsidian-Datei, nie die eigene. */
function isSettingsFile(configDir: string, path: string): boolean {
  const target = targetFromPath(configDir, path);
  return target !== null && isWritable(target) && targetPath(target, configDir) === path;
}

function checkedRun(items: readonly RestoreItem[], origin: string): CheckedRun {
  const saved = new Map<string, string>();
  for (const it of items) if (it.entry.saved !== null && it.savedText !== null) saved.set(it.entry.saved, it.savedText);
  return { manifest: { version: RUN_MANIFEST_VERSION, at: new Date(0).toISOString(), origin, entries: items.map((it) => it.entry) }, saved };
}

export async function loadRestoreItems(app: App, dir: string): Promise<RestoreItem[]> {
  const run = (await listSnapshots(app)).find((s) => s.dir === dir);
  if (!run) return [];
  const items: RestoreItem[] = [];
  for (const entry of run.manifest.entries) {
    const target = targetFromPath(app.vault.configDir, entry.path);
    // Das Manifest ist Dateiinhalt, also Eingabe: der Pfad muss exakt aus dem Target rückrechenbar sein.
    if (!target || !isSettingsFile(app.vault.configDir, entry.path)) continue;
    // Verschobene Dateien schreibt dieses Plugin nie; ein Eintrag mit Vorstand, aber ohne gesicherte Datei hieße „löschen“.
    if (entry.movedFrom !== undefined || (entry.existed && entry.saved === null)) continue;
    const savedText = entry.saved === null ? null : await app.vault.adapter.read(`${snapshotRoot(app)}/${dir}/${entry.saved}`);
    items.push({ target, entry, savedText });
  }
  return items;
}

/** Beim Schreiben der Datei eines Plugins wird es kurz entladen und wieder geladen, ohne den gespeicherten Zustand zu ändern (`persist: false`); das Plugin selbst schaltet es nie (`self`). Ein Fehlschlag hält den Lauf an wie der Wurf der alten Fassung. */
const CYCLE = { self: PLUGIN_ID, persist: false } as const;
function cycled(r: PluginSwitchResult): void {
  if (!r.ok) throw new Error(r.code === "self" ? "self" : r.message);
}

export function makePorts(app: App, policy: GfsPolicy): ApplyPorts {
  // hotkeys.json wird wie jede andere Datei geschrieben: gemessen (Task 1) wirkt sie über vault.adapter ohne Neustart.
  return {
    read: (path) => readConfig(app, path),
    write: (path, text) => writeConfig(app, path, text),
    remove: (path) => removeConfig(app, path),
    isEnabled: (id) => isPluginEnabled(app, id),
    isInstalled: (id) => isPluginInstalled(app, id),
    disable: async (id) => { cycled(await disablePlugin(app, id, CYCLE)); },
    enable: async (id) => { cycled(await enablePlugin(app, id, CYCLE)); },
    beginSnapshot: (paths, origin, opts) => beginSnapshot(app, paths, origin, policy, opts),
  };
}
