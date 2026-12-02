import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreState, runApply, runRestore } from "../src/core/apply-run";
import { DEFAULT_GFS_POLICY } from "../src/vendor/kit/rotation";
import { runTextHash } from "../src/vendor/kit/run-manifest";
import { beginSnapshot, listSnapshots, loadRestoreItems, makePorts, pickUndoTarget, snapshotRoot } from "../src/obsidian/snapshots";

function fakeApp(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const dirs = new Set<string>();
  const isFolder = (p: string): boolean => dirs.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`));
  const adapter = {
    exists: async (p: string) => files.has(p) || isFolder(p),
    read: async (p: string) => { const t = files.get(p); if (t === undefined) throw new Error(`ENOENT ${p}`); return t; },
    write: async (p: string, t: string) => { files.set(p, t); },
    mkdir: async (p: string) => { dirs.add(p); },
    remove: async (p: string) => { files.delete(p); },
    rmdir: async (p: string) => {
      for (const k of [...files.keys()]) if (k.startsWith(`${p}/`)) files.delete(k);
      for (const d of [...dirs]) if (d === p || d.startsWith(`${p}/`)) dirs.delete(d);
    },
    list: async (p: string) => {
      const sub = new Set<string>();
      for (const k of [...files.keys(), ...dirs]) if (k.startsWith(`${p}/`)) sub.add(`${p}/${k.slice(p.length + 1).split("/")[0]}`);
      return { files: [] as string[], folders: [...sub].filter((s) => !files.has(s)) };
    },
  };
  const app = { vault: { configDir: ".cfg", adapter } } as never;
  return { app, files, dirs, adapter };
}

const DATA = ".cfg/plugins/foo/data.json";
const HK = ".cfg/hotkeys.json";
const ROOT = ".cfg/plugins/settings-assistant/snapshots";
const KEEP = DEFAULT_GFS_POLICY;
const NONE = { today: 0, days: 0, weeks: 0, months: 0 };

/** Ein Lauf, wie ihn die Fassungen bis 0.14.0 geschrieben haben (Format „settings-assistant“, Version 1, `snapshots/<Zeit>/`). */
function legacyRun(files: Map<string, string>, name: string, at: string, entries: Array<{ path: string; saved: string | null; after: string | null }>, origin = "profile:alt"): void {
  const dir = `${ROOT}/${name}`;
  files.set(`${dir}/manifest.json`, JSON.stringify({ version: 1, at, origin, files: entries.map((e) => ({ path: e.path, existed: e.saved !== null, afterHash: e.after === null ? null : runTextHash(e.after) })) }));
  for (const e of entries) if (e.saved !== null) files.set(`${dir}/files/${e.path}`, e.saved);
}

interface Stored { version: number; origin: string; entries: Array<{ path: string; existed: boolean; saved: string | null; afterHash: string | null }> }
const manifestOf = (files: Map<string, string>, id: string): Stored => JSON.parse(files.get(`${ROOT}/${id}/manifest.json`) ?? "") as Stored;

describe("snapshots (Kit run-snapshot)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-03T14:05:12.345Z")); });
  afterEach(() => { vi.useRealTimers(); });

  it("sichert vor der ersten Änderung unter snapshots/by-run; eine fehlende Datei ist existed:false", async () => {
    const { app, files } = fakeApp({ [DATA]: '{"a":1}' });
    const h = await beginSnapshot(app, [DATA, HK], "api:test", KEEP);
    // Wie bisher die Kennung unterhalb von `snapshots/` (API-Vertrag: `snapshot` nennt den Ordner dort).
    expect(h.dir.startsWith("by-run/")).toBe(true);
    expect(files.get(`${ROOT}/${h.dir}/files/${DATA}`)).toBe('{"a":1}');
    const m = manifestOf(files, h.dir);
    expect(m.version).toBe(2);
    expect(m.origin).toBe("api:test");
    expect(m.entries).toEqual([
      { path: DATA, existed: true, saved: `files/${DATA}`, afterHash: null },
      { path: HK, existed: false, saved: null, afterHash: null },
    ]);
  });

  it("finish trägt den Hash dessen ein, was der Lauf hinterlassen hat, nicht was danach auf der Platte steht", async () => {
    const { app, files } = fakeApp({ [DATA]: "{}" });
    const h = await beginSnapshot(app, [DATA], "api:test", KEEP);
    files.set(DATA, "von jemand anderem, während der Lauf noch läuft");
    await h.finish(new Map([[DATA, "geschrieben vom Lauf"]]));
    expect(manifestOf(files, h.dir).entries[0]?.afterHash).toBe(runTextHash("geschrieben vom Lauf"));
  });

  it("eine nicht geschriebene Datei (Drift) gilt nie als Ergebnis des Laufs: „changed“, nicht „restore“", async () => {
    const { app, files } = fakeApp({ [DATA]: "vorher" });
    const h = await beginSnapshot(app, [DATA], "api:test", KEEP);
    files.set(DATA, "fremd geändert");
    await h.finish(new Map());
    const items = await loadRestoreItems(app, h.dir);
    expect(restoreState(items[0]!, "fremd geändert")).toBe("changed");
    expect(restoreState(items[0]!, "vorher")).toBe("done");
  });

  it("zwei Läufe in derselben Millisekunde bekommen verschiedene Ordner", async () => {
    const { app } = fakeApp({ [DATA]: "{}" });
    const a = await beginSnapshot(app, [DATA], "o", KEEP);
    const b = await beginSnapshot(app, [DATA], "o", KEEP);
    expect(a.dir).not.toBe(b.dir);
    expect(await listSnapshots(app)).toHaveLength(2);
  });

  it("lässt sich nicht sichern, wirft beginSnapshot und hinterlässt keinen Lauf", async () => {
    const { app, adapter } = fakeApp({ [DATA]: "{}" });
    const write = adapter.write;
    adapter.write = async (p: string, t: string) => { if (p.includes("/files/")) throw new Error("disk full"); await write(p, t); };
    await expect(beginSnapshot(app, [DATA], "o", KEEP)).rejects.toThrow("disk full");
    expect(await listSnapshots(app)).toEqual([]);
  });

  it("liest Altläufe am alten Ort, listet sie neben neuen (neueste zuerst) und holt sie zurück", async () => {
    const { app, files } = fakeApp({ [DATA]: '{"a":2}' });
    legacyRun(files, "2026-10-01T10-00-00", "2026-10-01T10:00:00.000Z", [{ path: DATA, saved: '{"a":1}', after: '{"a":2}' }]);
    const h = await beginSnapshot(app, [DATA], "profile:neu", KEEP);
    expect((await listSnapshots(app)).map((x) => x.dir)).toEqual([h.dir, "2026-10-01T10-00-00"]);
    const items = await loadRestoreItems(app, "2026-10-01T10-00-00");
    expect(items.map((i) => i.savedText)).toEqual(['{"a":1}']);
    const r = await runRestore(items, new Set(), { ...makePorts(app, KEEP), isEnabled: () => false }, { origin: "restore:alt" });
    expect(r.results).toEqual([{ path: DATA, outcome: "restored" }]);
    expect(files.get(DATA)).toBe('{"a":1}');
    expect(files.has(`${ROOT}/2026-10-01T10-00-00/manifest.json`)).toBe(true);
  });

  it("dünnt nach der Aufbewahrung aus, Altläufe mit; der eben abgeschlossene Lauf bleibt auch bei 0/0/0/0", async () => {
    const { app, files } = fakeApp({ [DATA]: "{}" });
    legacyRun(files, "2026-01-01T10-00-00", "2026-01-01T10:00:00.000Z", [{ path: DATA, saved: "{}", after: "{}" }]);
    const h = await beginSnapshot(app, [DATA], "o", NONE);
    await h.finish(new Map([[DATA, "{}"]]));
    expect((await listSnapshots(app)).map((x) => x.dir)).toEqual([h.dir]);
    expect(files.has(`${ROOT}/2026-01-01T10-00-00/manifest.json`)).toBe(false);
  });

  it("verwirft ein Manifest mit unsicherem Pfad ganz und löscht es nie", async () => {
    const { app, files } = fakeApp({ [DATA]: "{}" });
    legacyRun(files, "boese", "2026-10-01T10:00:00.000Z", [{ path: "../../x", saved: "x", after: "x" }]);
    expect(await listSnapshots(app)).toEqual([]);
    const h = await beginSnapshot(app, [DATA], "o", NONE);
    await h.finish(new Map([[DATA, "{}"]]));
    expect(files.has(`${ROOT}/boese/manifest.json`)).toBe(true);
  });

  it("loadRestoreItems lässt Pfade fallen, die sich nicht auf ein schreibbares Ziel zurückrechnen lassen", async () => {
    const { app, files } = fakeApp();
    const bad = [".cfg/plugins/a b/data.json", ".cfg/plugins/settings-assistant/data.json", ".cfg/plugins/Settings-Assistant/data.json", ".cfg/plugins/__proto__/data.json", "etc/passwd"];
    legacyRun(files, "n", "2026-10-01T10:00:00.000Z", [...bad, DATA, HK].map((path) => ({ path, saved: "{}", after: "{}" })));
    const items = await loadRestoreItems(app, "n");
    expect(items.map((i) => i.entry.path)).toEqual([DATA, HK]);
    expect(items[0]?.target).toEqual({ kind: "plugin", id: "foo" });
    expect(items[1]?.target).toEqual({ kind: "obsidian", file: "hotkeys" });
  });

  it("eine vom Lauf angelegte Datei hat keinen gesicherten Text; Zurückholen löscht sie", async () => {
    const { app, files } = fakeApp();
    const h = await beginSnapshot(app, [HK], "o", KEEP);
    files.set(HK, "[]");
    await h.finish(new Map([[HK, "[]"]]));
    const items = await loadRestoreItems(app, h.dir);
    expect(items[0]?.savedText).toBeNull();
    await runRestore(items, new Set(), makePorts(app, KEEP), { origin: "restore:x" });
    expect(files.has(HK)).toBe(false);
  });

  it("Zurückholen eines Zurückholens, das eine Datei gelöscht hat, ist angehakt wählbar („restore“)", async () => {
    const { app, files } = fakeApp();
    const h = await beginSnapshot(app, [HK], "o", KEEP);
    files.set(HK, "[]");
    await h.finish(new Map([[HK, "[]"]]));
    const undone = await runRestore(await loadRestoreItems(app, h.dir), new Set(), makePorts(app, KEEP), { origin: "restore:1" });
    const items = await loadRestoreItems(app, undone.snapshotDir!);
    expect(restoreState(items[0]!, null)).toBe("restore");
  });

  it("runApply über makePorts: Lauf unter by-run, Hash des geschriebenen Texts", async () => {
    const { app, files } = fakeApp({ [HK]: "{}" });
    const rows = [{ target: { kind: "obsidian", file: "hotkeys" }, path: ["a"], status: "change", current: undefined, desired: 1, checked: true, selectable: true }] as never;
    const report = await runApply(rows, makePorts(app, KEEP), { configDir: ".cfg", origin: "o" });
    expect(report.snapshotDir).toMatch(/^by-run\//);
    expect(manifestOf(files, report.snapshotDir!).entries[0]?.afterHash).toBe(runTextHash(files.get(HK)!));
  });

  it("makePorts schreibt und löscht Konfig-Dateien mit Ordnerkette", async () => {
    const { app, files } = fakeApp();
    const ports = makePorts(app, KEEP);
    expect(await ports.read(DATA)).toBeNull();
    await ports.write(DATA, "{}");
    expect(files.get(DATA)).toBe("{}");
    await ports.remove(DATA);
    expect(files.has(DATA)).toBe(false);
    expect(snapshotRoot(app)).toBe(ROOT);
  });
});

describe("pickUndoTarget", () => {
  const e = (dir: string, origin: string) => ({ dir, manifest: { origin } });
  it("nimmt den neuesten Nicht-restore-Eintrag", () => {
    expect(pickUndoTarget([e("c", "restore:b"), e("b", "profile:x"), e("a", "profile:y")])?.dir).toBe("b");
  });
  it("leere oder nur-restore-Liste: null", () => {
    expect(pickUndoTarget([])).toBeNull();
    expect(pickUndoTarget([e("a", "restore:z")])).toBeNull();
  });
});
