// vendored from obsidian-kit@0.129.0, src/apps/settings-assistant/obsidian/settings-tab.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Muster (nicht Aufbau): lingotuner/src/obsidian/settings-tab.ts — Endpunkt-Quelle, Modell, Abschnitt „Anfrage“.
import { Notice, PluginSettingTab, Setting, type App, type Plugin, type SettingDefinitionItem } from "obsidian";
import { getLang, t } from "../../../kit/i18n";
import { tn } from "../core/plural";
import { isValidRetentionValue, type SettingsAssistantSettings } from "../core/settings";
import { listSnapshots } from "./snapshots";
import { FolderSuggest } from "../../../kit-obsidian/folder-suggest";
import { cleanSharedValue } from "../../../kit/shared-settings";
import { githubHelpUrls, helpSettingDefinition, HELP_SETTING_TEXTS_DE, HELP_SETTING_TEXTS_EN } from "../../../kit-obsidian/help-setting";
import { settingBodyHost } from "../../../kit-obsidian/setting-body-host";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import { buildVersionList } from "../../../kit-obsidian/version-list";
import { chatArchiveSettingDefinitions } from "../../../kit-obsidian/chat-archive-settings";
import { chatInputSettingDefinitions } from "../../../kit-obsidian/chat-input-settings";
import { resolveChatArchiveStrings } from "../../../kit/chat-archive-strings";
import type { ModeId } from "../../../kit/sampling-profiles";
import type { GfsPolicy } from "../../../kit/rotation";

/** Chat-Modus für „Anfrage“: schema-validierte Antwort (das Profil), kein freier Agent-Loop. */
export const CHAT_MODE: ModeId = "structured";

/** Was der Tab vom Plugin braucht — als Naht, damit der Tab ohne Plugin-Objekt prüfbar ist. */
export interface SettingsTabHost {
  settings: SettingsAssistantSettings;
  llm: LlmConnection;
  saveSettings(): Promise<void>;
  /** Die Aufbewahrung der vergangenen Chats hat sich geändert: offene Chat-Fenster zeichnen den Verlauf-Knopf nach (0 = aus). */
  onChatKeepChanged?(): void;
  /** Zurückholen (Dialog + Schreibweg); der Tab zeichnet danach die Liste neu. Die Liste liest die Hatch-Zeile bei jedem Zeigen des Tabs neu. */
  restore(dir: string): Promise<unknown>;
}

const RETENTION_FIELDS: Array<keyof GfsPolicy> = ["today", "days", "weeks", "months"];

export class SettingsAssistantSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: Plugin, private readonly host: SettingsTabHost) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const retention = RETENTION_FIELDS.map((field) => ({ name: t(`set.retention.${field}`), render: (s: Setting) => { this.renderRetention(s, field); } }));
    const defs = [
      // UI-STANDARD §8: die Hilfe-Zeile ist das erste Element des Tabs.
      helpSettingDefinition({
        ...githubHelpUrls("settings-assistant"),
        texts: getLang() === "de" ? HELP_SETTING_TEXTS_DE : HELP_SETTING_TEXTS_EN,
      }),
      { type: "group", heading: t("set.chatModel"), items: [
        { render: (s: Setting) => { this.host.llm.renderSettings(settingBodyHost(s), { lang: getLang() }); } },
      ] },
      // Eingabe des Chat-Fensters: die zwei Zeilen des Kits (`chat-input-settings`), gelesen und geschrieben über die Control-Naht unten.
      { type: "group", heading: t("set.chatInput"), items: chatInputSettingDefinitions({ keys: { inputPosition: "chatInputPosition", enterSends: "enterSends" }, strings: { lang: getLang() } }) },
      // Vergangene Chats: Ordner und Aufbewahrung; Texte und Prüfung des Ordners kommen aus dem Kit (`chat-archive-settings`).
      { type: "group", heading: resolveChatArchiveStrings({ lang: getLang() }).settingsHeading, items: chatArchiveSettingDefinitions({
        app: this.app,
        folder: this.host.settings.chatFolder,
        keep: this.host.settings.chatKeep,
        defaultFolder: `${this.plugin.manifest.name}/Chats`,
        configDir: this.app.vault.configDir,
        strings: { lang: getLang() },
        onChange: async (key, value) => {
          if (key === "folder") this.host.settings.chatFolder = String(value);
          else this.host.settings.chatKeep = Number(value);
          await this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
          if (key === "keep") this.host.onChatKeepChanged?.();
        },
      }) },
      // Gemeinsame Werte (Kit `pure/shared-settings`): andere Plugins lesen sie über die API (`getShared`), eine Unterseite.
      { type: "page", name: t("set.shared"), desc: t("set.shared.desc"), items: [
        { name: t("set.shared.themesFolder"), desc: t("set.shared.themesFolder.desc"), render: (s: Setting) => { this.renderThemesFolder(s); } },
      ] },
      {
        type: "group",
        heading: t("set.snapshots"),
        items: [
          { name: t("set.retention.title"), desc: t("set.retention.desc"), render: () => {} },
          ...retention,
          { render: (s: Setting) => { void this.renderSnapshotList(settingBodyHost(s)); } },
        ],
      },
    ];
    return defs as unknown as SettingDefinitionItem[];
  }

  hide(): void { this.host.llm.hideSettings(); }

  /** Nur die zwei Eingabe-Zeilen sind Control-Zeilen; alle anderen zeichnen sich selbst (render-Hatches). */
  getControlValue(key: string): string | boolean | undefined {
    if (key === "chatInputPosition") return this.host.settings.chatInputPosition;
    return key === "enterSends" ? this.host.settings.enterSends : undefined;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "chatInputPosition") this.host.settings.chatInputPosition = value === "top" ? "top" : "bottom";
    else if (key === "enterSends") this.host.settings.enterSends = value !== false;
    else return;
    await this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
  }

  /** Gespeichert bei jedem Tastendruck, so wie getippt; ob der Wert geteilt wird, entscheidet die Prüfung beim Herausgeben, und die Zeile sagt es. */
  private renderThemesFolder(setting: Setting): void {
    const base = t("set.shared.themesFolder.desc");
    const describe = (v: string): void => {
      const unusable = v.trim() !== "" && cleanSharedValue("themesFolder", v) === null;
      setting.setDesc(unusable ? `${base} ${t("set.shared.themesFolder.invalid")}` : base);
    };
    describe(this.host.settings.shared.themesFolder);
    setting.addText((tx) => {
      tx.setValue(this.host.settings.shared.themesFolder).onChange((v) => {
        this.host.settings.shared.themesFolder = v;
        describe(v);
        void this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
      });
      tx.inputEl.setAttribute("aria-label", t("set.shared.themesFolder"));
      new FolderSuggest(this.app, tx.inputEl);
    });
  }

  private renderRetention(setting: Setting, field: keyof GfsPolicy): void {
    setting.addText((tx) => {
      tx.setValue(String(this.host.settings.retention[field])).onChange((v) => {
        // Nur gültige Werte (ganze Zahl ≥ 0) werden übernommen; alles andere lässt den gespeicherten Wert stehen.
        const n = v.trim() === "" ? Number.NaN : Number(v);
        if (!isValidRetentionValue(n)) return;
        this.host.settings.retention[field] = n;
        void this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
      });
      tx.inputEl.type = "number";
      tx.inputEl.min = "0";
      tx.inputEl.setAttribute("aria-label", `${t(`set.retention.${field}`)} — ${t("set.retention.unit")}`);
    });
  }

  private async renderSnapshotList(outer: HTMLElement): Promise<void> {
    const all = await listSnapshots(this.app).catch(() => []);
    outer.empty();
    const host = outer.createDiv({ cls: "sa-snapshots" });
    if (all.length === 0) {
      host.createDiv({ cls: "sa-empty", text: t("snap.empty") });
      return;
    }
    host.createDiv({ cls: "sa-snapshots-hint", text: t("snap.hint") });
    buildVersionList(host, {
      heading: t("snap.heading"),
      minItems: 1,
      mode: "action",   // Klick öffnet den Zurückholen-Dialog: kein aria-pressed an den Zeilen
      items: all.map((s) => ({
        label: new Date(s.manifest.at).toLocaleString(getLang()),
        meta: `${s.manifest.origin} · ${tn("snap.files", s.manifest.entries.length)}`,
      })),
      onSelect: (i) => {
        const dir = all[i]?.dir;
        if (dir === undefined) return;
        void this.host.restore(dir).then(() => this.renderSnapshotList(outer));
      },
    });
  }
}
