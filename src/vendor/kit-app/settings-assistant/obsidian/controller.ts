// vendored from obsidian-kit@0.172.0, src/apps/settings-assistant/obsidian/controller.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { registerThinkingCommand } from "../../../kit-obsidian/model-bar";
import { Component, MarkdownRenderer, MarkdownView, Notice, normalizePath, type Plugin, type WorkspaceLeaf } from "obsidian";
import { getLang, t, tn } from "../../../kit/i18n";
import { thinkingLevelTexts, thinkingOffTexts } from "../../../kit-obsidian/thinking-control";
import { openChatLeaf } from "../../../kit-obsidian/chat-leaf";
import { createChatArchive, type ChatArchive } from "../../../kit/chat-archive-store";
import { chatArchiveAdapter } from "../../../kit-obsidian/chat-archive-adapter";
import { clampChatKeep } from "../../../kit-obsidian/chat-archive-settings";
import type { EndpointConfig } from "../../../kit/endpoint_config";
import { onLevelFor, thinkingFor, withThinkingLevel, type RequestSettings, type ThinkingLevel } from "../../../kit/sampling-profiles";
import { createLlmConnection, type LlmConnection } from "../../../kit-obsidian/llm-connection";
import { managerErrorText, resolveLlmConnectionStrings } from "../../../kit-obsidian/llm-connection-strings";
import { onEndpointManagerChanged } from "../../../kit-obsidian/endpoint-source";
import { createNote } from "../../../kit-obsidian/create-note";
import { loadSettings, loadSettingsChecked, type SettingsAssistantSettings } from "../core/settings";
import { applyLlmPatch, toLlmSettings } from "../core/llm-settings";
import { ApplyService } from "./apply-service";
import { createSettingsAssistantApi, type SettingsAssistantApi } from "./api";
import { createSharedValues, type SharedValues } from "../core/shared-values";
import { openPluginSettings } from "../../../kit-obsidian/plugin-settings";
import { renderProfileBlock } from "./profile-block";
import { CHAT_MODE, SettingsAssistantSettingTab } from "./settings-tab";
import { listSnapshots, pickUndoTarget } from "./snapshots";
import { SettingsChatHost, VIEW_TYPE_SA_CHAT, newChatState, refreshChatViews } from "./chat-host";
import { registerSettingsAssistantCli } from "./cli";
import type { CliRegistration } from "../../../kit-obsidian/cli-actions";
import { otherPlugins, readConfig } from "./config-io";
import { openExportState } from "./export-state";
import { targetPath } from "../core/write-policy";
import { latestSuggestion, profileAt } from "../core/chat-context";
import { profileNoteName, redactedProfileNote } from "../core/profile-note";
import type { SettingsProfile } from "../core/types";
import { errorMessage } from "../../../kit/error-message";
import { addOpenSidebarCommand } from "../../../kit-obsidian/sidebar-view";

/** `clampChatKeep` liegt im Kit-Modul mit `obsidian`-Import und kann deshalb nicht in `core/` stehen. Ein Wert, der keine Zahl ist, wird die Vorgabe dieses Plugins (0, Verlauf aus), nicht die des Kits (50): ein kaputter Eintrag schaltet den Verlauf nie ein. */
function normalizeChatSettings(settings: SettingsAssistantSettings): void {
  settings.chatKeep = typeof settings.chatKeep === "number" ? clampChatKeep(settings.chatKeep) : 0;
  if (typeof settings.chatFolder !== "string") settings.chatFolder = "";
}

/** Zustand und Abläufe eines laufenden Settings Assistant; `mountSettingsAssistant` baut ihn und reicht die Naht ans Plugin-Objekt durch. */
export class SettingsAssistantController {
  settings: SettingsAssistantSettings = loadSettings(undefined);
  applyService!: ApplyService;
  /** Anbieter-API v1 (docs/API.md): `app.plugins.plugins["settings-assistant"].api`. */
  api!: SettingsAssistantApi;
  /** Die LLM-Anbindung: Endpunkt-Quelle, Auflösung, Parameter, Client, Prüfung der Antwort und die Settings-Abschnitte. */
  llm!: LlmConnection;
  /** Was beim Anmelden der Befehle am Obsidian-CLI herauskam (ohne die API: `available: false`). */
  cli!: CliRegistration;
  private unsubscribeManager: () => void = () => {};
  /** Gemeinsame Werte für andere Plugins; erst nach dem Laden der Einstellungen gebaut. */
  private shared: SharedValues | null = null;
  private settingTab: SettingsAssistantSettingTab | null = null;
  /** Verlauf und Plugin-Auswahl des Chats: nur im Speicher, überleben das Schließen und Öffnen der Ansicht. */
  private readonly chatState = newChatState();
  private readonly markdownHost = new Component();
  /** Der Verlauf vergangener Chats: eine `.json` je Chat im Vault-Ordner der Einstellung `chatFolder` (Getter, damit eine Änderung ohne Neuaufbau wirkt). */
  private archive!: ChatArchive;

  constructor(private readonly plugin: Plugin) {}

  private get app(): Plugin["app"] { return this.plugin.app; }
  private get manifest(): Plugin["manifest"] { return this.plugin.manifest; }

  /** data.json kam von außen (Sync): derselbe Prüfweg wie beim Start; abhängige Zustände und der Einstellungs-Tab ziehen nach. */
  reloadSettings(data: Record<string, unknown>): void {
    const loaded = loadSettingsChecked(data);
    if (loaded.dropped.length > 0) console.warn("settings-assistant: stored settings dropped", loaded.dropped);
    normalizeChatSettings(loaded.settings);
    // An Ort und Stelle: der Einstellungs-Tab hält dieses Objekt.
    Object.assign(this.settings, loaded.settings);
    this.shared?.changed();
    this.llm.invalidate();
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_SA_CHAT)) if (leaf.view instanceof SettingsChatHost) leaf.view.refreshArchive();
    void this.refreshChatViews({ models: true });
    this.settingTab?.update();
  }

  async start(): Promise<void> {
    const raw: unknown = await this.plugin.loadData();
    const loaded = loadSettingsChecked(raw);
    this.settings = loaded.settings;
    if (loaded.dropped.length > 0) {
      new Notice(tn("load.dropped", loaded.dropped.length));
      console.warn("settings-assistant: stored settings dropped", loaded.dropped);
    }
    normalizeChatSettings(this.settings);
    // Das frühere globale Modell ist in die Zeilen gewandert; den Altschlüssel einmal von der Platte nehmen.
    if (typeof raw === "object" && raw !== null && "localModel" in raw) await this.saveSettings();
    this.llm = createLlmConnection({
      app: this.app,
      pluginId: this.manifest.id,
      caller: "settings-assistant",
      capability: "chat",
      // Zusage: Text geht nur an den gewählten Endpunkt. Fällt er aus (abgeschaltet, gelöscht, ohne Schlüssel), springt keiner ein (`strictChoice`).
      strictChoice: true,
      // Die Antwort ist ein schema-validiertes Profil, kein freier Agent-Loop.
      mode: CHAT_MODE,
      // „Am Limit ohne Text“ bleibt ein Fehler (nicht ein leerer Antwortblock).
      truncated: "error",
      lang: () => getLang(),
      // Claude als Endpunkt des Managers (`provider: "anthropic"`): ohne den Opt-in fragt die Verbindung ihn nie danach. Die Chat-Sendung selbst
      // ist transportneutral (`llm.complete`), `anthropic-transport` und `anthropic-wire` sind vendort.
      transports: { anthropic: true },
      getSettings: () => toLlmSettings(this.settings),
      // Erst in die Settings schreiben, dann speichern: die Endpunkt-Liste liest ihre Zeilen danach zurück.
      persist: (patch) => {
        applyLlmPatch(this.settings, patch);
        // Die Modellzeile des Chats zeigt Endpunkt und Modell: ändern sich die Zeilen oder die Wahl, lädt sie auch die Modell-Liste neu.
        return this.saveSettings().then(() => this.refreshChatViews({ models: patch.request === undefined }));
      },
    });
    this.archive = createChatArchive({
      adapter: chatArchiveAdapter(this.app),
      folder: () => this.settings.chatFolder,
      defaultFolder: `${this.manifest.name}/Chats`,
      keep: () => this.settings.chatKeep,
      plugin: this.manifest.id,
      configDir: this.app.vault.configDir,
      normalizePath,
      onError: (message) => { new Notice(message); },
    });
    this.applyService = new ApplyService(this.app, () => this.settings);
    this.shared = createSharedValues(() => this.settings.shared, { setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms), clearTimeout: (id: number) => { window.clearTimeout(id); } },
      (e) => { console.warn("settings-assistant: a listener of a shared value failed", errorMessage(e)); });
    this.api = createSettingsAssistantApi({ app: this.app, service: this.applyService, shared: this.shared });
    this.plugin.registerMarkdownCodeBlockProcessor("settings-profile", (src, el, ctx) =>
      renderProfileBlock(el, src, { service: this.applyService, sourcePath: ctx.sourcePath, openPluginSettings: (id) => { openPluginSettings(this.app, id); } }));

    this.settingTab = new SettingsAssistantSettingTab(this.app, this.plugin, {
      settings: this.settings,
      llm: this.llm,
      saveSettings: () => this.saveSettings(),
      // Die Aufbewahrung bestimmt, ob der Verlauf-Knopf des Chat-Fensters da ist: die offenen Fenster zeichnen nach.
      onChatKeepChanged: () => { for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_SA_CHAT)) if (leaf.view instanceof SettingsChatHost) leaf.view.refreshArchive(); },
      restore: (dir) => this.applyService.restoreInteractive(dir),
    });
    this.plugin.addSettingTab(this.settingTab);

    this.plugin.addCommand({
      id: "undo-last-apply",
      name: t("cmd.undo"),
      callback: () => { void this.undoLastApply(); },
    });

    this.plugin.addChild(this.markdownHost);
    this.plugin.registerView(VIEW_TYPE_SA_CHAT, (leaf: WorkspaceLeaf) => new SettingsChatHost(leaf, {
      app: this.app,
      llm: this.llm,
      state: this.chatState,
      archive: this.archive,
      service: this.applyService,
      installed: () => otherPlugins(this.app),
      readSettings: (id) => readConfig(this.app, targetPath({ kind: "plugin", id }, this.app.vault.configDir)),
      describeEndpoint: () => this.describeEndpoint(),
      resolveEndpoint: async () => (await this.resolveEndpoint()) !== null,
      endpointReason: () => this.endpointReason,
      openOwnSettings: () => { openPluginSettings(this.app, this.manifest.id); },
      openPluginSettings: (id) => { openPluginSettings(this.app, id); },
      renderMarkdown: (el, md) => MarkdownRenderer.render(this.app, md, el, "", this.markdownHost),
      saveNote: (name, text) => this.saveProfileNote(name, text),
      thinking: {
        family: () => this.llm.source().family,
        backend: () => this.llm.source().backend,
        current: () => thinkingFor(this.settings.request, CHAT_MODE, this.llm.thinkingContext()),
        onLevel: () => onLevelFor(this.settings.request, CHAT_MODE),
        setLevel: (l) => this.setChatThinking(l),
        // Die Modellzeile zeigt die Stufen seit Kit 0.73.0 immer als Auswahl; die Einstellung „Stufenwahl im Chat“ (`levelPickerInChat`) hat dort keine Wirkung mehr. Der Kit-Vertrag verlangt die Funktion trotzdem.
        levelPicker: () => false,
        strings: {
          // „aus nicht möglich“ (Gemma 4 auf LM Studio, Claude) kommt als Beschriftung samt Tooltip aus dem Kit; `button` wird dann nicht gerufen.
          button: (level) => level !== "off" ? t("chat.think.on", t(`request.level.${level}`)) : t("chat.think.off"),
          offNotPossible: thinkingOffTexts(getLang()),
          level: (l) => t(`request.level.${l}`),
          pickerLabel: t("request.thinkingLevel"),
          // Namen des Dropdowns (Stufe, Standard des Modells, Kostenhinweis bei xhigh/max) und der gesperrte Eintrag kommen aus dem Kit.
          name: thinkingLevelTexts(getLang()).name,
          costNote: thinkingLevelTexts(getLang()).costNote,
          lockedLevel: thinkingLevelTexts(getLang()).lockedLevel,
        },
      },
      input: { enterSends: () => this.settings.enterSends, position: () => this.settings.chatInputPosition },
      now: () => new Date(),
    }));
    // „Denken umschalten“ (Kit, E4): wirkt auf die Modellzeile des offenen Chat-Fensters.
    registerThinkingCommand(this.plugin, () => this.chatView()?.thinkingBar(), { strings: { lang: getLang() } });
    this.plugin.addCommand({
      id: "new-chat",
      name: t("cmd.newChat"),
      checkCallback: (checking) => {
        const view = this.chatView();
        if (view === null) return false;
        if (!checking) view.newChat();
        return true;
      },
    });
    this.plugin.addCommand({
      id: "open-past-chats",
      name: t("cmd.pastChats"),
      checkCallback: (checking) => {
        const view = this.chatView();
        if (view === null) return false;
        if (!checking) view.openArchive();
        return true;
      },
    });
    addOpenSidebarCommand(this.plugin, { id: "open-chat", lang: getLang(), open: () => { void this.openChat(); } });
    this.plugin.addCommand({
      id: "export-plugin-state",
      name: t("cmd.exportState"),
      callback: () => { void openExportState({ app: this.app, save: (name, text) => this.saveProfileNote(name, text), now: () => new Date() }); },
    });
    // Die beiden Knöpfe mit Wirkung nach außen (Profilblock, Chat-Vorschlag) haben auch einen Befehl (UI-STANDARD, Befehle 3).
    this.plugin.addCommand({
      id: "apply-profile",
      name: t("cmd.apply"),
      checkCallback: (checking) => {
        const view = this.commandView();
        if (view === null || view.file === null) return false;
        const profile = profileAt(view.getViewData(), view.getMode() === "source" ? view.editor.getCursor().line : null);
        if (profile === null) return false;
        const origin = `note:${view.file.path}`;
        if (!checking) void this.applyService.applyInteractive(profile, origin).catch((e: unknown) => { new Notice(t("apply.failed", errorMessage(e))); });
        return true;
      },
    });
    this.plugin.addCommand({
      id: "save-suggestion-as-note",
      name: t("cmd.saveSuggestion"),
      checkCallback: (checking) => {
        const profile = latestSuggestion(this.chatState.history);
        if (profile === null) return false;
        if (!checking) void this.saveSuggestion(profile);
        return true;
      },
    });
    this.plugin.addRibbonIcon("sliders-horizontal", t("cmd.chat"), () => { void this.openChat(); });
    this.cli = registerSettingsAssistantCli(this.plugin, this);

    void this.llm.resolve().catch(() => undefined);
    this.unsubscribeManager = onEndpointManagerChanged(this.app, () => { this.llm.invalidate(); void this.llm.resolve().then(() => this.refreshChatViews({ models: true })).catch(() => undefined); });
    this.plugin.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => { if (leaf?.view instanceof SettingsChatHost) void leaf.view.reload(); }));
  }

  /** Alle offenen Chat-Ansichten neu auflösen (Endpunkt, Modell oder Denkstufe geändert); `models`: auch die Modell-Liste neu laden. */
  async refreshChatViews(opts: { models?: boolean } = {}): Promise<void> {
    await refreshChatViews(this.app.workspace.getLeavesOfType(VIEW_TYPE_SA_CHAT), opts);
  }

  /** Die Notiz eines Befehls: die aktive Markdown-Ansicht. Hat der eigene Chat den Fokus (frisch geöffnet oder eben bedient), gilt die Notiz im Hauptbereich;
   *  sonst nähme das Öffnen des Chats dem Befehl die Notiz. Jede andere Ansicht mit Fokus bleibt „keine Notiz“. */
  private commandView(): MarkdownView | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active !== null) return active;
    if (this.app.workspace.getActiveViewOfType(SettingsChatHost) === null) return null;
    return mainMarkdownView(this.app)?.view ?? null;
  }

  /** Die offene Chat-Ansicht (die erste), sonst `null`: die Befehle „Start new chat“ und „Open past chats…“ gibt es nur, solange sie offen ist. */
  private chatView(): SettingsChatHost | null {
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_SA_CHAT)[0];
    return leaf?.view instanceof SettingsChatHost ? leaf.view : null;
  }

  /** Wo der Chat öffnet, entscheidet das Kit (`openChatLeaf`, seit 0.77.0): Desktop rechte Seitenleiste, Handy und Tablet ein Tab im Hauptbereich (unter der Schublade hängt Obsidians Tab-Auswahl, der Chat endet dort rund 155 px über der Tastatur);
   *  ein Chat, der noch in der Schublade gespeichert ist, wird geschlossen und öffnet im Hauptbereich. Der Verlauf hält das Plugin im Speicher (`chatState.history`), nicht das Blatt; er überlebt das Schließen. */
  private async openChat(): Promise<void> {
    await openChatLeaf(this.app.workspace, VIEW_TYPE_SA_CHAT);
  }

  private async setChatThinking(level: ThinkingLevel): Promise<void> {
    await this.saveRequestSettings(withThinkingLevel(this.settings.request, CHAT_MODE, level, this.llm.thinkingContext()));
  }

  /** Neue Notiz im Ordner der aktiven Notiz (sonst Vault-Wurzel) über den Kit-Baustein `createNote` (obsidian-kit 0.111.0): ein vorhandener Name bekommt ` 2`, ` 3` …,
   *  der Name läuft durch die Dateinamen-Richtlinie. `origin: "own"`: Im Codeblock ist schon alles Text (`quietJson`), ein Zeichen im Wert käme beim Anwenden in den Einstellungen an. Ein Fehler wirft wie früher `vault.create`, die Aufrufer zeigen ihn. */
  private async saveProfileNote(name: string, text: string): Promise<string> {
    const folder = this.app.workspace.getActiveFile()?.parent?.path ?? "";
    const r = await createNote(this.app, { folder, name, content: text, caller: this.manifest.id, origin: "own" });
    if (!r.ok) throw new Error(r.message);
    return r.path;
  }

  private async saveSuggestion(profile: SettingsProfile): Promise<void> {
    try {
      const note = redactedProfileNote(profile);
      const path = await this.saveProfileNote(profileNoteName(new Date()), note.text);
      new Notice([t("chat.saved", path), ...(note.redacted.length > 0 ? [t("chat.saveRedacted", note.redacted.join(", "))] : [])].join("\n"));
    } catch (e) {
      new Notice(t("chat.saveFailed", errorMessage(e)));
    }
  }

  stop(): void {
    this.unsubscribeManager();
    this.shared?.dispose();
  }

  async saveSettings(): Promise<void> {
    this.shared?.changed();
    await this.plugin.saveData(this.settings);
  }

  async saveRequestSettings(next: RequestSettings): Promise<void> {
    this.settings.request = next;
    await this.saveSettings();
    await this.refreshChatViews();
  }

  /** Neuester Schnappschuss, der nicht selbst ein Zurückholen ist (Herkunft ≠ `restore:`). */
  private async undoLastApply(): Promise<void> {
    try {
      const latest = pickUndoTarget(await listSnapshots(this.app));
      if (!latest) { new Notice(t("snap.empty")); return; }
      await this.applyService.restoreInteractive(latest.dir);
    } catch (e) {
      new Notice(t("restore.failed", errorMessage(e)));
    }
  }

  private endpointReason: string | undefined;
  private endpointNo = 0;
  private endpointDoneNo = 0;

  /** Löst die Chat-Quelle auf (Manager, sonst lokale Liste); die Verbindung merkt die lokale Auflösung bis `invalidate()`. */
  async resolveEndpoint(): Promise<EndpointConfig | null> {
    const no = ++this.endpointNo;
    const r = await this.llm.resolve();
    // Der Grund gehört zur zuletzt begonnenen Auflösung, wie der Zustand im Chat (`chat-host`).
    if (no >= this.endpointDoneNo) {
      this.endpointDoneNo = no;
      this.endpointReason = r.kind === "manager" && r.config === null && r.reason !== undefined && r.reason !== "no-endpoint"
        ? managerErrorText(resolveLlmConnectionStrings({ lang: getLang() }), r.reason) : undefined;
    }
    return r.config ?? null;
  }

  /** Anzeige für „Sent context“: Endpunkt-URL und das Modell, wie es gesendet wird (nie Schlüssel). */
  async describeEndpoint(): Promise<{ endpoint: string; model: string }> {
    try {
      const r = await this.llm.resolve();
      return { endpoint: r.config?.url ?? "", model: r.sentModel || r.model };
    } catch { return { endpoint: "", model: "" }; }
  }
}
