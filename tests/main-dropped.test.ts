import { describe, expect, it, vi } from "vitest";
import { makeFakeApp, Notice } from "./vendor/kit/obsidian-mock";
import SettingsAssistantPlugin from "../src/main";

// Was beim Laden verworfen wird, steht in einer Meldung (CORE-DATA-01), nicht nur im verlorenen Eintrag.
async function laden(data: unknown): Promise<void> {
  const app = makeFakeApp();
  (app as any).vault.configDir = ".obsidian";
  (app as any).vault.adapter = { exists: async () => false, list: async () => ({ files: [], folders: [] }) };
  const p = new SettingsAssistantPlugin(app as never, { id: "settings-assistant", name: "Settings Assistant", version: "0", minAppVersion: "1.15.1", description: "", author: "", authorUrl: "", isDesktopOnly: false } as never);
  (p as unknown as { loadData: () => Promise<unknown> }).loadData = () => Promise.resolve(data);
  (p as unknown as { saveData: () => Promise<void> }).saveData = () => Promise.resolve();
  (p as unknown as { addChild: () => void }).addChild = () => {};
  await p.onload();
}

describe("verworfene Einstellungen beim Laden", () => {
  it("meldet die Zahl der verworfenen Einträge", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    Notice.instances.length = 0;
    await laden({ endpoints: [{ url: "http://a" }, { url: 5 }] });
    expect(Notice.instances.map((n) => n.message)).toContain("1 stored setting could not be read and was left out.");
    vi.restoreAllMocks();
  });
  it("meldet nichts, wenn alles lesbar ist", async () => {
    Notice.instances.length = 0;
    await laden({ endpoints: [{ url: "http://a" }] });
    expect(Notice.instances).toEqual([]);
  });
});
