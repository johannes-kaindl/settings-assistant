// vendored from obsidian-kit@0.116.0, src/apps/settings-assistant/obsidian/plugin-host.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// uebernommen aus anysource-sideloader/src/obsidian/installer.ts (PluginManager, pluginManager), 2026-10-03
// Angepasst: „aktiv“ = geladen ODER gespeichert (Spec § 12), Selbstschutz, kein loadManifests.
import type { App } from "obsidian";
import type { PluginInfo } from "../core/chat-context";
import { isSelfPluginId } from "../core/write-policy";

// `app.plugins` ist nicht in `obsidian.d.ts` deklariert — schmales lokales Interface
// (undokumentierte, BRAT-erprobte API); vor jedem Aufruf ein Formcheck.
interface PluginManager {
  plugins: Record<string, unknown>;
  enabledPlugins: Set<string>;
  manifests: Record<string, { id: string; name: string }>;
  disablePlugin(id: string): Promise<void>;
  enablePlugin(id: string): Promise<void>;
}

/** Nur eigene Schlüssel: `constructor`, `toString` & Co. sind gültige Plugin-IDs, aber nie installiert. */
function hasOwn(o: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key);
}

function manager(app: App): PluginManager | null {
  const m = (app as unknown as { plugins?: PluginManager }).plugins;
  return m && typeof m === "object" ? m : null;
}

/** Geladen ODER gespeichert: ein Plugin, das gerade nicht läuft, aber eingeschaltet ist, zählt als aktiv. */
export function isPluginEnabled(app: App, id: string): boolean {
  const m = manager(app);
  if (!m) return false;
  const loaded = typeof m.plugins === "object" && m.plugins !== null && hasOwn(m.plugins, id) && m.plugins[id] !== undefined;
  const persisted = m.enabledPlugins instanceof Set && m.enabledPlugins.has(id);
  return loaded || persisted;
}

export function installedPlugins(app: App): PluginInfo[] {
  const m = manager(app);
  if (!m || typeof m.manifests !== "object" || m.manifests === null) return [];
  return Object.values(m.manifests)
    .filter((x) => !isSelfPluginId(x.id))
    .map((x) => ({ id: x.id, name: x.name }));
}

export function isInstalled(app: App, id: string): boolean {
  const m = manager(app);
  return !!m && typeof m.manifests === "object" && m.manifests !== null && hasOwn(m.manifests, id) && m.manifests[id] !== undefined;
}

export async function disablePlugin(app: App, id: string): Promise<void> {
  if (isSelfPluginId(id)) throw new Error("self");
  const m = manager(app);
  if (m && typeof m.disablePlugin === "function") await m.disablePlugin(id);
}

export async function enablePlugin(app: App, id: string): Promise<void> {
  if (isSelfPluginId(id)) throw new Error("self");
  const m = manager(app);
  if (m && typeof m.enablePlugin === "function") await m.enablePlugin(id);
}
