// Ein Schnappschuss je Lauf: Ablage, Liste, Altläufe und Ausdünnen kommen aus dem Kit (`run-snapshot`), das Zurückholen läuft über `core/apply-run`, weil je Datei
// wählbar ist (Dialog) und Plugin-Konfigurationen nur bei abgeschaltetem Plugin geschrieben werden — beides kann `restoreRun` des Kits nicht.
import type { App } from "obsidian";
import type { ApplyPorts, RestoreItem, SnapshotHandle } from "../core/apply-run";
import { isValidPluginId } from "../core/profile";
import { isSelfPluginId, isWritable, targetPath } from "../core/write-policy";
import { OBSIDIAN_FILES, type ObsidianFile, type Target } from "../core/types";
import { listRuns, startRunSnapshot, type RunLegacy, type RunSnapshotIo } from "../vendor/kit-obsidian/run-snapshot";
import type { RunManifest } from "../vendor/kit/run-manifest";
import type { GfsPolicy } from "../vendor/kit/rotation";
import { errorMessage } from "../vendor/kit/error-message";
import { escapeRegExp } from "../vendor/kit/regexp-escape";
import { readConfig, removeConfig, writeConfig } from "./config-io";
import { disablePlugin, enablePlugin, isPluginEnabled } from "./plugin-host";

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

/**
 * Sichert die betroffenen Dateien und legt das Manifest an — VOR der ersten Änderung.
 * Wirft, wenn gesichert nicht werden kann; dann wird nichts geschrieben und kein Lauf bleibt liegen.
 *
 * `finish` des Kits hasht, was am Ende in der Datei steht. Hier zählt, was der Lauf hinterlassen hat (`left`, sonst der gesicherte Stand), damit eine fremde Änderung
 * während des Laufs oder an einer übersprungenen Datei nie als Ergebnis des Laufs gilt und „Zurückholen“ nicht still darüberschreibt.
 */
export async function beginSnapshot(app: App, paths: string[], origin: string, policy: GfsPolicy): Promise<SnapshotHandle> {
  const left = new Map<string, string | null>();
  let finishing = false;
  const io: RunSnapshotIo = {
    async read(path) {
      if (finishing && left.has(path)) return left.get(path) ?? null;
      const text = await readConfig(app, path);
      left.set(path, text);
      return text;
    },
    write: (path, text) => writeConfig(app, path, text),
    remove: (path) => removeConfig(app, path),
    rename: () => Promise.reject(new Error("settings snapshots never move a file")),
  };
  const run = await startRunSnapshot(app, { pluginId: PLUGIN_ID, legacy: LEGACY, io, policy, origin });
  try {
    await run.capture(paths);
  } catch (e) {
    // Der Ordner mit dem leeren Manifest stünde sonst als Lauf mit 0 Dateien in der Liste und wäre „der letzte“.
    await app.vault.adapter.rmdir(`${app.vault.configDir}/plugins/${PLUGIN_ID}/${run.id}`, true).catch(() => undefined);
    throw new Error(errorMessage(e));
  }
  return {
    dir: run.id.slice(RUN_PREFIX.length),
    async finish(done: ReadonlyMap<string, string | null>): Promise<void> {
      for (const [path, text] of done) left.set(path, text);
      finishing = true;
      await run.finish();
    },
  };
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

export async function loadRestoreItems(app: App, dir: string): Promise<RestoreItem[]> {
  const run = (await listSnapshots(app)).find((s) => s.dir === dir);
  if (!run) return [];
  const items: RestoreItem[] = [];
  for (const entry of run.manifest.entries) {
    const target = targetFromPath(app.vault.configDir, entry.path);
    // Das Manifest ist Dateiinhalt, also Eingabe: der Pfad muss exakt aus dem Target rückrechenbar sein.
    if (!target || !isWritable(target) || targetPath(target, app.vault.configDir) !== entry.path) continue;
    // Verschobene Dateien schreibt dieses Plugin nie; ein Eintrag mit Vorstand, aber ohne gesicherte Datei hieße „löschen“.
    if (entry.movedFrom !== undefined || (entry.existed && entry.saved === null)) continue;
    const savedText = entry.saved === null ? null : await app.vault.adapter.read(`${snapshotRoot(app)}/${dir}/${entry.saved}`);
    items.push({ target, entry, savedText });
  }
  return items;
}

export function makePorts(app: App, policy: GfsPolicy): ApplyPorts {
  // hotkeys.json wird wie jede andere Datei geschrieben: gemessen (Task 1) wirkt sie über vault.adapter ohne Neustart.
  return {
    read: (path) => readConfig(app, path),
    write: (path, text) => writeConfig(app, path, text),
    remove: (path) => removeConfig(app, path),
    isEnabled: (id) => isPluginEnabled(app, id),
    disable: (id) => disablePlugin(app, id),
    enable: (id) => enablePlugin(app, id),
    beginSnapshot: (paths, origin) => beginSnapshot(app, paths, origin, policy),
  };
}
