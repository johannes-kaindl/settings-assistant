// vendored from obsidian-kit@0.164.6, src/apps/settings-assistant/obsidian/config-io.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { vaultDirname } from "../../../kit/vault-path";
import type { App } from "obsidian";
import { installedPlugins, isPluginInstalled } from "../../../kit-obsidian/plugin-host";
import type { PluginInfo } from "../core/chat-context";
import { isSelfPluginId, targetPath } from "../core/write-policy";
import type { TargetState } from "../core/reconcile";
import type { Target } from "../core/types";
import { ensureDir } from "../../../kit/ensure-dir";

export async function readConfig(app: App, path: string): Promise<string | null> {
  return (await app.vault.adapter.exists(path)) ? app.vault.adapter.read(path) : null;
}

/** Schreibt direkt (nicht über `replaceTextSafely`): die Ziele sind Konfigurationsdateien, die Obsidian und fremde Plugins lesen. Die kennen `.prev` nicht, und ein Abbruch zwischen den beiden
 *  `rename` ließe die Datei fehlen (Einstellungen fielen still auf die Vorgabe). Vor jeder Änderung liegt der Stand im Schnappschuss. */
export async function writeConfig(app: App, path: string, text: string): Promise<void> {
  await ensureDir(app.vault.adapter, vaultDirname(path));
  await app.vault.adapter.write(path, text);
}

export async function removeConfig(app: App, path: string): Promise<void> {
  if (await app.vault.adapter.exists(path)) await app.vault.adapter.remove(path);
}

export async function readTargetStates(app: App, targets: Target[]): Promise<TargetState[]> {
  return Promise.all(
    targets.map(async (target) => ({
      target,
      installed: target.kind === "obsidian" || isPluginInstalled(app, target.id),
      text: await readConfig(app, targetPath(target, app.vault.configDir)),
    })),
  );
}

/** Die installierten Plugins ohne dieses selbst (Auswahl „Plugin-Stand speichern“ und Chat-Kontext): der Kit-Leser filtert nichts, die eigene ID bietet das Plugin nie an. */
export function otherPlugins(app: App): PluginInfo[] {
  return installedPlugins(app).filter((p) => !isSelfPluginId(p.id)).map((p) => ({ id: p.id, name: p.name }));
}
