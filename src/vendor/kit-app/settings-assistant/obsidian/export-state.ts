// vendored from obsidian-kit@0.161.0, src/apps/settings-assistant/obsidian/export-state.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Befehl „Plugin-Stand als Profilnotiz speichern“: ein Plugin wählen, seinen Ist-Stand (data.json) ohne Modell als Profilnotiz ablegen.
// Dieselbe Notiz, derselbe Schwärz-Weg und derselbe Ablageort wie „Als Profilnotiz speichern“ im Chat; der Import ist die Notiz selbst
// (Codeblock `settings-profile`, Anwenden über den Prüfdialog). Auswahl: Obsidian-natives FuzzySuggestModal (Vorbild `ImagePickerModal` in local-image-generator).
import { Notice, type App } from "obsidian";
import { pickItem } from "../../../kit-obsidian/pick-note";
import { t } from "../../../kit/i18n";
import type { PluginInfo } from "../core/chat-context";
import { profileFromState } from "../core/profile-export";
import { profileNoteName, redactedProfileNote } from "../core/profile-note";
import { targetPath } from "../core/write-policy";
import { otherPlugins, readConfig } from "./config-io";
import { errorMessage } from "../../../kit/error-message";

export interface ExportStateDeps {
  app: App;
  /** Legt die Notiz an und gibt ihren Pfad zurück (`saveProfileNote` des Plugins, wie im Chat). */
  save(name: string, text: string): Promise<string>;
  now(): Date;
}

/** Öffnet die Auswahl; ohne weitere Plugins nur eine Meldung. */
export async function openExportState(deps: ExportStateDeps): Promise<void> {
  const plugins = otherPlugins(deps.app);
  if (plugins.length === 0) { new Notice(t("export.none")); return; }
  const picked = await pickItem(deps.app, { items: plugins, itemText: (p) => `${p.name} (${p.id})`, placeholder: t("export.placeholder") });
  if (picked !== null) await exportPluginState(deps, picked);
}

/** Liest den Ist-Stand, schwärzt Geheimnisse und legt die Notiz ab. Jede Ablehnung nennt nur den Grund, nie Text oder eine `JSON.parse`-Meldung. */
export async function exportPluginState(deps: ExportStateDeps, plugin: PluginInfo): Promise<void> {
  try {
    const text = await readConfig(deps.app, targetPath({ kind: "plugin", id: plugin.id }, deps.app.vault.configDir));
    const result = profileFromState(plugin.id, text);
    if (!result.ok) { new Notice(t(`export.refused.${result.reason}`, plugin.name)); return; }
    const note = redactedProfileNote(result.profile);
    const path = await deps.save(profileNoteName(deps.now()), note.text);
    new Notice(t("chat.saved", path));
    if (note.redacted.length > 0) new Notice(t("chat.saveRedacted", note.redacted.join(", ")));
  } catch (e) {
    new Notice(t("chat.saveFailed", errorMessage(e)));
  }
}
