// vendored from obsidian-kit@0.172.0, src/apps/settings-assistant/index.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Settings Assistant als App im Kit: ändert Einstellungen von Obsidian und seinen Plugins über geprüfte Profile (Codeblock `settings-profile`) oder einen Chat mit einem lokalen LLM, mit Diff vor jedem Schreiben und Schnappschüssen.
 *  Das Plugin im Repo trägt nur Manifest, `main.ts` (Klasse `extends Plugin`, ruft `mountSettingsAssistant`) und `styles.css` (`SETTINGS_ASSISTANT_CSS` und die Kit-Bausteine).
 *  Kein Export über das Haupt-Barrel; vendort wird `src/apps/settings-assistant/` über `tools/kit-sync` nach `src/vendor/kit-app/settings-assistant/`. */
import type { Plugin } from "obsidian";
import { initPluginLanguage } from "../../kit-obsidian/plugin-language";
import type { LlmConnection } from "../../kit-obsidian/llm-connection";
import type { RequestSettings } from "../../kit/sampling-profiles";
import type { EndpointConfig } from "../../kit/endpoint_config";
import type { SettingsAssistantSettings } from "./core/settings";
import type { SettingsAssistantApi } from "./obsidian/api";
import type { ApplyService } from "./obsidian/apply-service";
import { SettingsAssistantController } from "./obsidian/controller";
import { SETTINGS_ASSISTANT_STRINGS, START_OVER } from "./strings";
import { watchExternalSettings } from "../../kit-obsidian/external-settings";

export { SETTINGS_ASSISTANT_STRINGS, SETTINGS_ASSISTANT_STRINGS_EN, SETTINGS_ASSISTANT_STRINGS_DE } from "./strings";
export { SettingsAssistantController } from "./obsidian/controller";
export type { SettingsAssistantApi } from "./obsidian/api";

/** Was `mountSettingsAssistant` am Plugin-Objekt bereitstellt: die Anbieter-API v1 (`api`, docs/API.md des Plugins) und die Naht für GUI-Smoke, Aufnahme-Treiber und Dach-Werkzeug. */
export interface SettingsAssistantSeam {
  /** Zustand und Abläufe: der GUI-Smoke setzt für Messungen und Gegenproben hier an (`chatState`, Methoden des Controllers). */
  readonly controller: SettingsAssistantController;
  settings: SettingsAssistantSettings;
  readonly api: SettingsAssistantApi;
  readonly llm: LlmConnection;
  readonly applyService: ApplyService;
  saveSettings(): Promise<void>;
  saveRequestSettings(next: RequestSettings): Promise<void>;
  refreshChatViews(opts?: { models?: boolean }): Promise<void>;
  resolveEndpoint(): Promise<EndpointConfig | null>;
  describeEndpoint(): Promise<{ endpoint: string; model: string }>;
}

/** Registriert Texte, Einstellungen, Codeblock, Chat-Ansicht, Befehle, Ribbon, Einstellungs-Tab und die API; die Abmeldung hängt an `plugin.register`. Aufrufort: `onload`. */
export async function mountSettingsAssistant(plugin: Plugin): Promise<SettingsAssistantController> {
  // Die Sprache vor jedem sichtbaren Text: Obsidian liest Befehlsnamen nur beim Registrieren.
  initPluginLanguage({ strings: SETTINGS_ASSISTANT_STRINGS });
  const ctl = new SettingsAssistantController(plugin);
  Object.defineProperties(plugin, {
    controller: { value: ctl, configurable: true },
    settings: { get: () => ctl.settings, set: (v: SettingsAssistantSettings) => { ctl.settings = v; }, configurable: true },
    api: { get: () => ctl.api, configurable: true },
    llm: { get: () => ctl.llm, configurable: true },
    applyService: { get: () => ctl.applyService, configurable: true },
    saveSettings: { value: () => ctl.saveSettings(), configurable: true },
    saveRequestSettings: { value: (next: RequestSettings) => ctl.saveRequestSettings(next), configurable: true },
    refreshChatViews: { value: (opts?: { models?: boolean }) => ctl.refreshChatViews(opts), configurable: true },
    resolveEndpoint: { value: () => ctl.resolveEndpoint(), configurable: true },
    describeEndpoint: { value: () => ctl.describeEndpoint(), configurable: true },
  });
  // Vor dem ersten loadData: Sync vom anderen Gerät neu einlesen (Kit `external-settings`).
  const external = watchExternalSettings(plugin, () => ctl.settings, (data) => ctl.reloadSettings(data), { startOver: START_OVER });
  external.onUnload(() => { ctl.stop(); });
  await external.start(() => ctl.start());
  return ctl;
}
