import { beforeEach, describe, expect, it, vi } from "vitest";
import "../src/i18n/strings";

import { makeFakeEl, Notice } from "./vendor/kit/obsidian-mock";
import { renderSettingDefinitions } from "../src/vendor/kit-obsidian/settings_walker";
import { DEFAULT_SETTINGS } from "../src/core/settings";
import { SettingsAssistantSettingTab, type SettingsTabHost } from "../src/obsidian/settings-tab";
import { createLlmConnection, type LlmConnection } from "../src/vendor/kit-obsidian/llm-connection";
import { applyLlmPatch, toLlmSettings } from "../src/core/llm-settings";
import type { SettingsAssistantSettings } from "../src/core/settings";

const PLUGIN = { manifest: { id: "settings-assistant", name: "Settings Assistant" } } as never;
type FakeEl = ReturnType<typeof makeFakeEl>;

function fakeApp(files: Record<string, string> = {}, withSecrets = false) {
  const adapter = {
    exists: async (p: string) => Object.keys(files).some((k) => k === p || k.startsWith(`${p}/`)),
    read: async (p: string) => files[p] as string,
    list: async (p: string) => {
      const sub = new Set<string>();
      for (const k of Object.keys(files)) if (k.startsWith(`${p}/`)) sub.add(`${p}/${k.slice(p.length + 1).split("/")[0]}`);
      return { files: [] as string[], folders: [...sub] };
    },
  };
  const secrets = new Map<string, string>();
  const secretStorage = { getSecret: (id: string) => secrets.get(id) ?? null, setSecret: (id: string, v: string) => { secrets.set(id, v); } };
  return { vault: { configDir: ".cfg", adapter }, plugins: { plugins: {} }, ...(withSecrets ? { secretStorage } : {}) } as never;
}

/** Die echte Verbindung mit derselben Zuordnung wie `main.ts` — `fakeApp` ist das App-Objekt des Tabs. */
function connection(app: unknown, settings: SettingsAssistantSettings, save: () => Promise<void>): LlmConnection {
  return createLlmConnection({
    app: app as never, pluginId: "settings-assistant", caller: "settings-assistant", capability: "chat", mode: "structured",
    getSettings: () => toLlmSettings(settings),
    persist: (patch) => { applyLlmPatch(settings, patch); return save(); },
  });
}

function host(over: Partial<SettingsTabHost> = {}): SettingsTabHost {
  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    llm: { renderSettings: vi.fn(), hideSettings: vi.fn(), invalidate: vi.fn() } as unknown as LlmConnection,
    saveSettings: vi.fn(async () => {}),
    restore: vi.fn(async () => ({ cancelled: true as const })),
    ...over,
  };
}

/** Ein Makrotask-Wechsel leert alle anstehenden Mikrotasks, gleich wie viele Wartestellen die Liste des Kits hat. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const manifest = (at: string, origin: string) => JSON.stringify({ version: 1, at, origin, files: [{ path: ".cfg/hotkeys.json", existed: true, afterHash: null }] });
const ROOT = ".cfg/plugins/settings-assistant/snapshots";

/** Zeichnet die Definitionen, wie der Host es tut. */
function draw(tab: SettingsAssistantSettingTab, app: unknown): FakeEl {
  const el = makeFakeEl();
  (tab as unknown as { containerEl: FakeEl }).containerEl = el;
  renderSettingDefinitions(el, tab.getSettingDefinitions(), tab as never, app as never);
  return el;
}

async function render(h: SettingsTabHost, files: Record<string, string> = {}, withSecrets = false): Promise<{ el: FakeEl; tab: SettingsAssistantSettingTab }> {
  const app = fakeApp(files, withSecrets);
  const tab = new SettingsAssistantSettingTab(app, PLUGIN, h);
  const el = draw(tab, app);
  await flush();
  return { el, tab };
}

beforeEach(() => { Notice.instances.length = 0; });

describe("SettingsAssistantSettingTab", () => {
  it("die Hilfe-Zeile ist das erste Kind des Containers", async () => {
    const { el } = await render(host());
    const first = el.children[0];
    expect(first.hasClass("setting-item")).toBe(true);
    expect(first.__setting.nameValue).toBe("Help");
    expect(first.querySelectorAll("button").length).toBeGreaterThan(0);
  });

  it("die Verbindung zeichnet Quelle, Liste und Anfrage in einen eigenen Host — nie in den Tab-Container", async () => {
    const h = host();
    const { el } = await render(h);
    const calls = (h.llm.renderSettings as unknown as { mock: { calls: Array<[FakeEl, { lang: string }]> } }).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).not.toBe(el);
    expect(calls[0]?.[1]).toEqual({ lang: "en" });
  });

  it("es gibt keine globale Modell-Zeile mehr: das Modell lebt nur in der Endpunkt-Zeile (mit und ohne Manager)", async () => {
    const h = host();
    const { el } = await render(h);
    expect(el.querySelectorAll("input").filter((i: FakeEl) => i.getAttribute("aria-label") === "Model")).toHaveLength(0);
    const app = fakeApp();
    (app as unknown as { plugins: { plugins: Record<string, unknown> } }).plugins.plugins["llm-endpoint-manager"] = { api: { version: 1, list: () => [], get: () => null, resolve: async () => ({}), materialize: async () => ({}), models: async () => [], importEndpoints: async () => ({}), on: () => () => {} } };
    const tab = new SettingsAssistantSettingTab(app, PLUGIN, host());
    const el2 = draw(tab, app);
    await flush();
    expect(el2.querySelectorAll("input").filter((i: FakeEl) => i.getAttribute("aria-label") === "Model")).toHaveLength(0);
  });

  // Floor 1.15.1: der Host zeichnet aus `getSettingDefinitions()` und ruft `display()` nie; Hatch-Zeilen laufen bei jedem Zeigen neu.
  it("bringt keine eigene display()-Methode mit", () => {
    expect(Object.prototype.hasOwnProperty.call(SettingsAssistantSettingTab.prototype, "display")).toBe(false);
  });

  it("jedes Zeichnen liest die Schnappschuss-Liste neu: ein inzwischen entstandener Lauf erscheint ohne eigenen Haken beim Öffnen", async () => {
    const files: Record<string, string> = {};
    const app = fakeApp(files);
    const tab = new SettingsAssistantSettingTab(app, PLUGIN, host());
    const first = draw(tab, app);
    await flush();
    expect(first.querySelectorAll(".okit-vlist-row")).toHaveLength(0);
    files[`${ROOT}/2026-10-02T10-00-00/manifest.json`] = manifest("2026-10-02T10:00:00.000Z", "chat:x");
    const second = draw(tab, app);
    await flush();
    expect(second.querySelectorAll(".okit-vlist-row")).toHaveLength(1);
  });

  it("hide() schließt die Modell-Listen der Verbindung", async () => {
    const h = host();
    const { tab } = await render(h);
    tab.hide();
    expect(h.llm.hideSettings).toHaveBeenCalledTimes(1);
  });

  it("lokale Endpunkt-Zeile über die echte Verbindung: Klartext-Schlüssel wandert in den Schlüsselbund, die Zeile zeigt „saved“", async () => {
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.endpoints = [{ url: "http://127.0.0.1:1234", apiKey: "sk-FAKE-TAB" }];
    const save = vi.fn(async () => {});
    const app = fakeApp({}, true);
    const h = host({ settings, saveSettings: save, llm: connection(app, settings, save) });
    const tab = new SettingsAssistantSettingTab(app, PLUGIN, h);
    const el = draw(tab, app);
    await flush();
    const saved = el.querySelectorAll(".okit-ep-secret");
    expect(saved).toHaveLength(1);
    expect(saved[0].textContent).toBe("saved");
    expect(JSON.stringify(settings.endpoints)).not.toContain("sk-FAKE-TAB");
    expect(settings.endpoints[0]?.secretId).toBeTruthy();
    expect(save).toHaveBeenCalled();
  });

  it("ohne Schnappschüsse steht der Empty-State", async () => {
    const { el } = await render(host());
    const empty = el.querySelectorAll(".sa-empty");
    expect(empty).toHaveLength(1);
    expect(empty[0].textContent).toBe("No snapshots yet");
    expect(el.querySelectorAll(".sa-snapshots")).toHaveLength(1);
    expect(el.querySelectorAll(".okit-vlist")).toHaveLength(0);
  });

  describe("Vergangene Chats", () => {
    const rows = (el: FakeEl): FakeEl[] => el.querySelectorAll(".setting-item").map((n: FakeEl) => n.__setting);
    const byName = (el: FakeEl, name: string): FakeEl | undefined => rows(el).find((r: FakeEl) => r.nameValue === name);

    it("die Zeilen stehen zwischen Chat-Modell und Schnappschüssen, mit Vorgabe-Ordner nach dem Anzeigenamen und Aufbewahrung 0 (Verlauf aus)", async () => {
      const { el } = await render(host());
      const names = rows(el).map((r: FakeEl) => r.nameValue);
      const folder = names.indexOf("Folder for past chats");
      expect(folder).toBeGreaterThan(-1);
      expect(names.indexOf("Chats to keep")).toBe(folder + 1);
      expect(folder).toBeLessThan(names.indexOf("Retention"));
      expect(byName(el, "Folder for past chats")!.descValue).toContain("Settings Assistant/Chats");
      expect(byName(el, "Chats to keep")!.components[0]._value).toBe(0);
    });

    it("eine geänderte Aufbewahrung wird gespeichert und den offenen Chat-Fenstern gemeldet; ein geänderter Ordner wird gespeichert, ohne sie zu melden", async () => {
      const onChatKeepChanged = vi.fn();
      const h = host({ onChatKeepChanged });
      const { el } = await render(h);
      byName(el, "Chats to keep")!.components[0].onChangeCB?.(10);
      await flush();
      expect(h.settings.chatKeep).toBe(10);
      expect(h.saveSettings).toHaveBeenCalledTimes(1);
      expect(onChatKeepChanged).toHaveBeenCalledTimes(1);
      byName(el, "Folder for past chats")!.components[0].onChangeCB?.("Eigene/Chats");
      await flush();
      expect(h.settings.chatFolder).toBe("Eigene/Chats");
      expect(h.saveSettings).toHaveBeenCalledTimes(2);
      expect(onChatKeepChanged).toHaveBeenCalledTimes(1);
    });

    it("ein ungültiger Ordner (Konfigurationsordner) wird nicht gespeichert", async () => {
      const h = host();
      const { el } = await render(h);
      byName(el, "Folder for past chats")!.components[0].onChangeCB?.(".cfg/plugins");
      await flush();
      expect(h.settings.chatFolder).toBe("");
      expect(h.saveSettings).not.toHaveBeenCalled();
    });
  });

  it("vier Zahlenfelder für die Aufbewahrung speichern gültige Werte und verwerfen ungültige", async () => {
    const h = host();
    const { el } = await render(h);
    const inputs = el.querySelectorAll("input").filter((i: FakeEl) => i.getAttribute("aria-label")?.startsWith("Keep"));
    expect(inputs).toHaveLength(4);
    const setting = (n: number) => (inputs[n].parentElement.parentElement as FakeEl).__setting;
    const comp = setting(1).components[0];
    comp.onChangeCB?.("3");
    await flush();
    expect(h.settings.retention.days).toBe(3);
    expect(h.saveSettings).toHaveBeenCalledTimes(1);
    comp.onChangeCB?.("-2");
    comp.onChangeCB?.("1.5");
    comp.onChangeCB?.("");
    await flush();
    expect(h.settings.retention.days).toBe(3);
    expect(h.saveSettings).toHaveBeenCalledTimes(1);
  });

  it("Schnappschüsse erscheinen neueste zuerst; ein Klick ruft restore mit dem Ordner", async () => {
    const h = host();
    const files = {
      [`${ROOT}/2026-10-01T10-00-00/manifest.json`]: manifest("2026-10-01T10:00:00.000Z", "note:A.md"),
      [`${ROOT}/2026-10-02T10-00-00/manifest.json`]: manifest("2026-10-02T10:00:00.000Z", "chat:x"),
    };
    const { el } = await render(h, files);
    const rows = el.querySelectorAll(".okit-vlist-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("chat:x");
    expect(rows[1].textContent).toContain("note:A.md");
    // Aktionszeilen: kein Umschalter, also weder aria-pressed noch is-active an irgendeiner Zeile (UI-STANDARD §8 Zustands-Knopf)
    for (const r of rows) { expect(r.getAttribute("aria-pressed")).toBeNull(); expect(r.classList?.contains?.("is-active") ?? false).toBe(false); }
    expect(el.querySelectorAll(".sa-empty")).toHaveLength(0);
    rows[0].click();
    expect(h.restore).toHaveBeenCalledWith("2026-10-02T10-00-00"); // Kennung wie bisher: der Ordner unter `snapshots/`
  });

  it("ein Fehler beim Lesen der Liste zeigt den Empty-State statt zu werfen", async () => {
    const app = fakeApp({ [`${ROOT}/x/manifest.json`]: "{}" }) as { vault: { adapter: { list: () => Promise<never> } } };
    app.vault.adapter.list = async () => { throw new Error("boom"); };
    const tab = new SettingsAssistantSettingTab(app as never, PLUGIN, host());
    const el = draw(tab, app);
    await flush();
    expect(el.querySelectorAll(".sa-empty")).toHaveLength(1);
  });
});
