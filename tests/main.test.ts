import { describe, expect, it } from "vitest";
import { makeFakeApp } from "./vendor/kit/obsidian-mock";
import SettingsAssistantPlugin from "../src/main";

describe("Verdrahtung", () => {
  it("onload ruft den App-Einstieg: Befehle und die Anbieter-API v1 hängen am Plugin", async () => {
    const app = makeFakeApp();
    (app as any).vault.configDir = ".cfg";
    (app as any).vault.adapter = { exists: async () => false, list: async () => ({ files: [], folders: [] }) };
    const plugin = new SettingsAssistantPlugin(app as never, { id: "settings-assistant", name: "Settings Assistant", version: "0", minAppVersion: "1.15.1", description: "", author: "", authorUrl: "", isDesktopOnly: false, dir: "" } as never);
    const p = plugin as unknown as { loadData: () => Promise<unknown>; saveData: () => Promise<void>; addChild: () => void; commands: Array<{ id: string }>; api: { version: number; applyProfile: unknown } };
    p.loadData = () => Promise.resolve({});
    p.saveData = () => Promise.resolve();
    p.addChild = () => {};
    await plugin.onload();
    expect(p.commands.map((c) => c.id)).toEqual(expect.arrayContaining(["undo-last-apply", "open-chat", "export-plugin-state", "apply-profile"]));
    expect(typeof p.api.applyProfile).toBe("function");
  });
});
