import { beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownView, Notice, makeFakeApp } from "./vendor/kit/obsidian-mock";
import SettingsAssistantPlugin from "../src/main";
import { setLang } from "../src/vendor/kit/i18n";
import { addUser, finishAnswer, startAnswer, EMPTY_CHAT, type ChatHistory } from "../src/vendor/kit/chat-history";

// Pflichtbefehle (UI-STANDARD, Befehle 3): jede Oberflächen-Aktion mit Wirkung nach außen hat einen Befehl — „Anwenden“ im Profilblock und
// „Als Profilnotiz speichern“ unter einem Chat-Vorschlag.
const FENCE = "`".repeat(3);
const block = (value: number): string => [`${FENCE}settings-profile`, JSON.stringify({ version: 1, plugins: { p: { a: value } } }), FENCE].join("\n");

type Command = { id: string; name: string; checkCallback: (checking: boolean) => boolean };
interface Inner {
  commands: Command[];
  applyService: { applyInteractive: ReturnType<typeof vi.fn> };
  chatState: { history: ChatHistory };
  saveProfileNote: ReturnType<typeof vi.fn>;
}

async function laden(): Promise<{ app: any; p: Inner; cmd: (id: string) => Command }> {
  const app = makeFakeApp() as any;
  app.vault.configDir = ".obsidian";
  app.vault.adapter = { exists: async () => false, list: async () => ({ files: [], folders: [] }) };
  const plugin = new SettingsAssistantPlugin(app as never, { id: "settings-assistant", name: "x", version: "0", minAppVersion: "1.15.1", description: "", author: "", authorUrl: "", isDesktopOnly: false, dir: "" } as never);
  (plugin as unknown as { loadData: () => Promise<unknown> }).loadData = () => Promise.resolve({});
  (plugin as unknown as { saveData: () => Promise<void> }).saveData = () => Promise.resolve();
  (plugin as unknown as { addChild: () => void }).addChild = () => {};
  await plugin.onload();
  setLang("en");
  const p = plugin as unknown as Inner;
  return { app, p, cmd: (id) => p.commands.find((c) => c.id === id)! };
}

function markdownView(text: string, cursorLine: number, mode = "source"): MarkdownView {
  const view = new (MarkdownView as unknown as new () => MarkdownView)() as any;
  view.getViewData = () => text;
  view.getMode = () => mode;
  view.editor = { getCursor: () => ({ line: cursorLine, ch: 0 }) };
  view.file = { path: "Notes/Profil.md" };
  return view;
}

const wait = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { Notice.instances.length = 0; });

describe("Befehl „Apply profile in this note…“", () => {
  const text = ["Zwei Vorschläge", block(1), "dazwischen", block(2)].join("\n");

  it("ist ohne Markdown-Ansicht oder ohne gültigen Profilblock nicht verfügbar", async () => {
    const { app, cmd } = await laden();
    expect(cmd("apply-profile").name).toBe("Apply profile in this note…");
    expect(cmd("apply-profile").checkCallback(true)).toBe(false);
    app.workspace.getActiveViewOfType.mockReturnValue(markdownView([`${FENCE}settings-profile`, "kein json", FENCE].join("\n"), 0));
    expect(cmd("apply-profile").checkCallback(true)).toBe(false);
  });

  it("öffnet den Anwenden-Dialog für den Block unter dem Cursor, sonst für den ersten; die Herkunft ist die Notiz", async () => {
    const { app, p, cmd } = await laden();
    const apply = vi.fn(async () => ({ cancelled: true }));
    p.applyService.applyInteractive = apply;
    app.workspace.getActiveViewOfType.mockReturnValue(markdownView(text, 6));
    expect(cmd("apply-profile").checkCallback(true)).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    cmd("apply-profile").checkCallback(false);
    await wait();
    expect((apply.mock.calls[0] as unknown[])[1]).toBe("note:Notes/Profil.md");
    expect(JSON.stringify((apply.mock.calls[0] as unknown[])[0])).toContain('"a":2');
    // Lesemodus: der Cursor des Editors ist dort ohne Aussage.
    app.workspace.getActiveViewOfType.mockReturnValue(markdownView(text, 6, "preview"));
    cmd("apply-profile").checkCallback(false);
    await wait();
    expect(JSON.stringify((apply.mock.calls[1] as unknown[])[0])).toContain('"a":1');
  });
});

describe("Befehl „Save latest suggestion as profile note“", () => {
  function history(...answers: string[]): ChatHistory {
    let h = EMPTY_CHAT;
    for (const a of answers) {
      h = addUser(h, "frage").history;
      const s = startAnswer(h);
      h = finishAnswer(s.history, s.id, { text: a });
    }
    return h;
  }

  it("ist ohne fertigen Vorschlag im Chat nicht verfügbar", async () => {
    const { p, cmd } = await laden();
    expect(cmd("save-suggestion-as-note").checkCallback(true)).toBe(false);
    p.chatState.history = history("nur Text");
    expect(cmd("save-suggestion-as-note").checkCallback(true)).toBe(false);
    const s = startAnswer(addUser(EMPTY_CHAT, "frage").history); // läuft noch
    p.chatState.history = s.history;
    expect(cmd("save-suggestion-as-note").checkCallback(true)).toBe(false);
  });

  it("speichert den jüngsten Vorschlag, auch wenn danach eine Antwort ohne Block kam, und meldet den Pfad", async () => {
    const { p, cmd } = await laden();
    const save = vi.fn(async (_name: string, _text: string) => "Notes/Settings profile.md");
    p.saveProfileNote = save;
    p.chatState.history = history(block(1), [block(2), block(3)].join("\n"), "ohne Block");
    cmd("save-suggestion-as-note").checkCallback(false);
    await wait();
    expect(save.mock.calls[0]?.[1]).toContain('"a": 3');
    expect(Notice.instances.map((n) => n.message).join(" ")).toContain("Notes/Settings profile.md");
  });
});
