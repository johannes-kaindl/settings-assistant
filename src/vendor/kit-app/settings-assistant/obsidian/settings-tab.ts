// vendored from obsidian-kit@0.153.0, src/apps/settings-assistant/obsidian/settings-tab.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Muster (nicht Aufbau): lingotuner/src/obsidian/settings-tab.ts — Endpunkt-Quelle, Modell, Abschnitt „Anfrage“.
// Die Seite kommt aus der Kit-Übersicht (`settings-overview`), Hilfe-Zeile zuerst (UI-STANDARD § 8). Zuordnung der Zeilen:
//  - Fachbereich „Schnappschüsse“ (die eigene Sache des Plugins: Sicherung vor jeder Änderung): Aufbewahrung (Titel und vier Zahlen) und die Liste zum Zurückholen.
//  - Ablage: Ordner und Aufbewahrung der vergangenen Chats, dazu die vier gemeinsamen Werte (Themen-Ordner, Ausgabeziel, Ordner des Ausgabeziels, Aufbau der Einstellungen; Kit-Schlüssel `SHARED_SETTING_KEYS`),
//    die hier an einer Stelle stehen.
//  - Darstellung: die zwei Zeilen der Chat-Eingabe (Lage des Feldes, Enter sendet).
//  - Verbindung: Chat-Modell (Quelle, Liste, Anfrage der Kit-Verbindung).
// 15 Zeilen liegen unter der Schwelle von 20: eine Seite mit Abschnitten, keine Unterseiten; die frühere Unterseite „Gemeinsame Werte“ ist damit aufgelöst.
import { Notice, PluginSettingTab, Setting, type App, type Plugin, type SettingDefinitionItem } from "obsidian";
import { getLang, t } from "../../../kit/i18n";
import { tn } from "../core/plural";
import { isValidRetentionValue, type SettingsAssistantSettings } from "../core/settings";
import { listSnapshots } from "./snapshots";
import { FolderSuggest } from "../../../kit-obsidian/folder-suggest";
import { cleanSharedValue, SETTINGS_LAYOUTS } from "../../../kit/shared-settings";
import { OUTPUT_DESTINATIONS } from "../../../kit/output-target";
import { resolveOutputDestinationTexts } from "../../../kit-obsidian/output-destination-setting";
import { settingBodyHost } from "../../../kit-obsidian/setting-body-host";
import { installSettingsOverviewRefresh, resolveSettingsOverviewTexts, settingsOverviewDefinitions, type SettingsArea } from "../../../kit-obsidian/settings-overview";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import { buildVersionList } from "../../../kit-obsidian/version-list";
import { chatArchiveSettingDefinitions } from "../../../kit-obsidian/chat-archive-settings";
import { chatInputSettingDefinitions } from "../../../kit-obsidian/chat-input-settings";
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
    installSettingsOverviewRefresh(this, () => this.areas());
  }

  /** Die Zeilen nach Bereichen: Fachbereich Schnappschüsse, dann Ablage · Darstellung · Verbindung (feste Namen und Texte aus dem Kit). */
  private areas(): SettingsArea[] {
    const output = resolveOutputDestinationTexts({ lang: getLang() });
    const retention = RETENTION_FIELDS.map((field) => ({ name: t(`set.retention.${field}`), render: (s: Setting) => { this.renderRetention(s, field); } }));
    return [
      { kind: "fach", name: t("set.snapshots"), desc: t("set.snapshots.desc"), items: [
        { name: t("set.retention.title"), desc: t("set.retention.desc"), render: () => {} },
        ...retention,
        { name: "", render: (s: Setting) => { void this.renderSnapshotList(settingBodyHost(s)); } },
      ] },
      { kind: "storage", items: [
        // Vergangene Chats: Ordner und Aufbewahrung; Texte und Prüfung des Ordners kommen aus dem Kit (`chat-archive-settings`).
        ...chatArchiveSettingDefinitions({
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
        }),
        // Gemeinsame Werte (Kit `pure/shared-settings`): andere Plugins lesen sie über die API (`getShared`).
        { name: t("set.shared.themesFolder"), desc: t("set.shared.themesFolder.desc"), render: (s: Setting) => { this.renderSharedFolder(s, "themesFolder", t("set.shared.themesFolder"), t("set.shared.themesFolder.desc")); } },
        // Ausgabeziel der Export-Plugins: Namen und Ziele im Wortlaut des Kits (`output-destination-setting`).
        { name: output.name, desc: t("set.shared.outputDestination.desc"), render: (s: Setting) => { this.renderSharedDestination(s); } },
        { name: output.folderName, desc: t("set.shared.outputFolder.desc"), render: (s: Setting) => { this.renderSharedFolder(s, "outputFolder", output.folderName, t("set.shared.outputFolder.desc")); } },
        // Aufbau großer Einstellungsseiten (Einstellungs-Übersicht Runde 3): Namen der Gestalten im Wortlaut des Kits.
        { name: t("set.shared.settingsLayout"), desc: t("set.shared.settingsLayout.desc"), render: (s: Setting) => { this.renderSharedLayout(s); } },
      ] },
      // Eingabe des Chat-Fensters: die zwei Zeilen des Kits (`chat-input-settings`), gelesen und geschrieben über die Control-Naht unten.
      { kind: "appearance", items: chatInputSettingDefinitions({ keys: { inputPosition: "chatInputPosition", enterSends: "enterSends" }, strings: { lang: getLang() } }) },
      { kind: "connection", items: [
        { name: "", render: (s: Setting) => { this.host.llm.renderSettings(settingBodyHost(s), { lang: getLang() }); } },
      ] },
    ];
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return settingsOverviewDefinitions({ help: { repo: "settings-assistant" }, areas: this.areas(), lang: getLang() });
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
  private renderSharedFolder(setting: Setting, key: "themesFolder" | "outputFolder", name: string, base: string): void {
    const describe = (v: string): void => {
      const unusable = v.trim() !== "" && cleanSharedValue(key, v) === null;
      setting.setDesc(unusable ? `${base} ${t("set.shared.folderInvalid")}` : base);
    };
    describe(this.host.settings.shared[key]);
    setting.addText((tx) => {
      tx.setValue(this.host.settings.shared[key]).onChange((v) => {
        this.host.settings.shared[key] = v;
        describe(v);
        void this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
      });
      tx.inputEl.setAttribute("aria-label", name);
      new FolderSuggest(this.app, tx.inputEl);
    });
  }

  /** „Nicht gesetzt“ (leer) oder eines der vier Ziele. */
  private renderSharedDestination(setting: Setting): void {
    const texts = resolveOutputDestinationTexts({ lang: getLang() });
    setting.addDropdown((d) => {
      d.addOption("", t("set.shared.outputDestination.unset"));
      for (const value of OUTPUT_DESTINATIONS) d.addOption(value, texts[value]);
      const stored = this.host.settings.shared.outputDestination;
      // Ein fremder Wert (von Hand, alter Name) zeigte sonst eine leere Auswahl ohne Grund.
      if (stored !== "" && cleanSharedValue("outputDestination", stored) === null) setting.setDesc(t("set.shared.outputDestination.invalid"));
      d.setValue(stored);
      d.selectEl.setAttribute("aria-label", texts.name);
      d.onChange((v) => {
        this.host.settings.shared.outputDestination = v;
        void this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
      });
    });
  }

  /** „Jedes Plugin selbst“ (leer) oder eine der drei Gestalten. */
  private renderSharedLayout(setting: Setting): void {
    const texts = resolveSettingsOverviewTexts({ lang: getLang() });
    const labels = { jump: texts.layoutJump, pages: texts.layoutPages, single: texts.layoutSingle };
    setting.addDropdown((d) => {
      d.addOption("", t("set.shared.settingsLayout.unset"));
      for (const value of SETTINGS_LAYOUTS) d.addOption(value, labels[value]);
      const stored = this.host.settings.shared.settingsLayout;
      if (stored !== "" && cleanSharedValue("settingsLayout", stored) === null) setting.setDesc(t("set.shared.settingsLayout.invalid"));
      d.setValue(stored);
      d.selectEl.setAttribute("aria-label", t("set.shared.settingsLayout"));
      d.onChange((v) => {
        this.host.settings.shared.settingsLayout = v;
        void this.host.saveSettings().catch(() => { new Notice(t("set.saveFailed")); });
      });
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
