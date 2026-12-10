// vendored from obsidian-kit@0.144.0, src/apps/settings-assistant/obsidian/cli.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Die Befehle des Plugins am Obsidian-CLI (Vertrag: code-kit `cli-contract`, Anmeldung: obsidian-kit `cli-actions`). Jede Aktion übersetzt nur: die Liste der Schnappschüsse ist `listSnapshots`,
 *  das Lesen die Anbieter-API (`readSettings`), die Prüfzeilen rechnet `ApplyService.plan`, die Vorschau des Zurückholens `ApplyService.planRestore`, also dieselben Funktionen wie hinter den Dialogen.
 *  Zugesagt ist „ein Diff vor jedem Schreiben“: am CLI wird nichts angewendet und nichts zurückgeholt, `applyInteractive` und `restoreInteractive` ruft hier niemand (sie öffnen Dialoge).
 *  Was von Einstellungen in eine Antwort darf, entscheidet `core/cli-view`. Die Texte sind Englisch und laufen nicht über die Sprachtexte des Plugins. */
import { normalizePath, TFile, type Plugin } from "obsidian";
import { cliTargetNote, registerCliActions, type CliAction, type CliCall, type CliRegistration } from "../../../kit-obsidian/cli-actions";
import { createNote } from "../../../kit-obsidian/create-note";
import { pathReserved } from "../../../kit-obsidian/path-reservation";
import { readPluginApi } from "../../../kit-obsidian/plugin-api";
import { FILENAME_SANITIZER_PLUGIN_ID, isFilenameSanitizerApi } from "../../../kit/filename-sanitizer-source";
import { applyPolicy, DEFAULT_FILENAME_POLICY, firstFreeNameAsync } from "../../../kit/filename-policy";
import { CliActionError, cliNumberParam, cliStateText, type CliOutcome, type CliParamSpec } from "../../../kit/cli-contract";
import { profileBlocksOfNote } from "../core/chat-context";
import { cliSafeRow, cliSafeText, cliSafeValue, type CliRowIn } from "../core/cli-view";
import { isValidPluginId, type ProfileError } from "../core/profile";
import { profileFromState, type ExportRefusal } from "../core/profile-export";
import { profileNoteName, redactedProfileNote } from "../core/profile-note";
import type { CheckRow, RowStatus } from "../core/reconcile";
import { leaves, OBSIDIAN_FILES, targetKey, type Json, type SettingsProfile } from "../core/types";
import { isSelfPluginId, targetPath } from "../core/write-policy";
import { toApiRow } from "./api";
import { readConfig } from "./config-io";
import type { SettingsAssistantController } from "./controller";
import { isInstalled } from "./plugin-host";
import { listSnapshots, snapshotRoot } from "./snapshots";

const DEFAULT_LIMIT = 20;
const LIMIT: CliParamSpec = { name: "limit", value: "<n>", description: `At most this many snapshots (default ${DEFAULT_LIMIT}).` };
const CONFIGS = OBSIDIAN_FILES.join(", ");

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Was nicht schon eine Antwort des Vertrags ist, verlässt das Plugin ohne seinen Meldungstext: er kann Dateiinhalt tragen. */
async function sealed(work: () => Promise<CliOutcome>): Promise<CliOutcome> {
  try { return await work(); } catch (e) {
    if (e instanceof CliActionError) throw e;
    throw new CliActionError("failed", "Settings Assistant could not read what this action needs", "Open the plugin in the app to see the details.");
  }
}

/** Ein leerer Wert kommt durch die Parameterprüfung des Vertrags und würde sonst still übergangen. */
function valueOf(call: CliCall, name: string): string | undefined {
  const v = call.values[name];
  if (v === "") throw new CliActionError("usage", `${name}= needs a value`);
  return v;
}

async function snapshots(call: CliCall): Promise<CliOutcome> {
  valueOf(call, "limit");
  const limit = cliNumberParam(call.values, "limit", { fallback: DEFAULT_LIMIT, min: 1, whole: true });
  const all = await listSnapshots(call.app);
  const items = all.slice(0, limit).map((s) => ({ id: s.dir, time: s.manifest.at, origin: cliSafeText(s.manifest.origin), files: s.manifest.entries.length }));
  return {
    summary: all.length === 0 ? "Settings Assistant has no snapshot yet." : `Showing ${items.length} of ${count(all.length, "snapshot")}, newest first.`,
    effect: "none",
    details: items.map((i) => `${i.id}  ${i.time}  ${i.origin}  (${count(i.files, "file")})`),
    data: { total: all.length, truncated: all.length > items.length, items },
  };
}

async function read(ctl: SettingsAssistantController, call: CliCall): Promise<CliOutcome> {
  const plugin = valueOf(call, "plugin");
  const config = valueOf(call, "config");
  if ((plugin === undefined) === (config === undefined)) throw new CliActionError("usage", "give exactly one of plugin=<id> or config=<name>", `config= is one of ${CONFIGS}.`);
  const file = OBSIDIAN_FILES.find((f) => f === config);
  if (config !== undefined && file === undefined) throw new CliActionError("usage", `config= is one of ${CONFIGS}`);
  const r = await ctl.api.readSettings(plugin !== undefined ? { plugin } : { file: file as (typeof OBSIDIAN_FILES)[number] });
  if ("error" in r) {
    switch (r.error) {
      case "bad-args": throw new CliActionError("usage", "plugin= takes the id of a plugin (the name of its folder)");
      case "own-settings": throw new CliActionError("refused", "the settings of Settings Assistant itself are not readable from outside", "Its status command shows the switches it gives away.");
      case "not-installed": throw new CliActionError("not-found", "no installed plugin with this id", "plugin= takes the id as the folder under the plugins of the vault is named.");
      case "unreadable": throw new CliActionError("failed", "the settings file is not valid JSON", "Open it in an editor.");
      default: throw new CliActionError("failed", "reading the settings failed");
    }
  }
  const target = plugin !== undefined ? ({ kind: "plugin", id: plugin } as const) : ({ kind: "obsidian", file: file as (typeof OBSIDIAN_FILES)[number] } as const);
  const label = targetKey(target);
  const path = targetPath(target, call.app.vault.configDir);
  if (r.settings === null) {
    return { summary: `${label} has no settings file (${path}).`, effect: "none", data: { target: label, file: path, exists: false, settings: null, withheld: [] } };
  }
  const view = cliSafeValue(r.settings, label !== "hotkeys");
  // Was die API schon ausgeblendet hat und was die strengere Fassung hier zusätzlich wegnimmt, zusammen und ohne Doppel.
  const withheld = [...new Set([...r.redacted.map(cliSafeText), ...view.withheld])];
  const lines = leaves(view.value).map((l) => `${l.path.join(".") || "(whole file)"} = ${JSON.stringify(l.value)}`);
  return {
    summary: `Settings of ${label} (${path})${withheld.length === 0 ? "" : `; ${count(withheld.length, "entry", "entries")} withheld or blanked as secret`}.`,
    effect: "none",
    details: [...lines, ...(withheld.length === 0 ? [] : [`withheld: ${withheld.join(", ")}`])],
    data: { target: label, file: path, exists: true, settings: view.value, withheld },
  };
}

/** Nur das Diagnosewort, nie `detail` einer `JSON.parse`-Meldung. */
const why = (e: ProfileError | undefined): string => e?.code ?? "unclosed";

function pickBlock(text: string, wanted: number | null, note: string): { number: number; total: number; profile: SettingsProfile } {
  const blocks = profileBlocksOfNote(text);
  if (blocks.length === 0) throw new CliActionError("refused", `${note} has no settings-profile block`);
  const block = wanted === null ? (blocks.find((b) => b.result?.ok) ?? blocks[0]) : blocks[wanted - 1];
  if (block === undefined) throw new CliActionError("not-found", `${note} has ${count(blocks.length, "settings-profile block")}, there is no block ${wanted ?? 1}`);
  if (!block.result?.ok) {
    const code = why(block.result === null ? undefined : block.result.error);
    throw new CliActionError("refused", `block ${block.number} of ${note} is not a valid profile (${code})`, "The reading view of the note names the problem.");
  }
  return { number: block.number, total: blocks.length, profile: block.result.profile };
}

const STATUS_TEXT: Record<RowStatus, string> = {
  change: "would change", same: "already matches", "missing-key": "key would be added", "not-installed": "plugin not installed", unreadable: "settings file unreadable",
  "shape-conflict": "shape conflict", secret: "secret, left out", "read-only": "read-only", "number-loss": "file holds a number that cannot be rewritten",
};

function rowLine(r: CliRowIn): string {
  const where = `${r.target}.${r.path}`;
  const value = (v: Json | undefined): string => (v === undefined ? "(none)" : JSON.stringify(v));
  const shown = r.status === "change" ? `: ${value(r.current)} -> ${value(r.desired)}` : r.status === "missing-key" ? `: ${value(r.desired)}` : "";
  return `${where}  ${STATUS_TEXT[r.status as RowStatus]}${shown}`;
}

async function plan(ctl: SettingsAssistantController, call: CliCall): Promise<CliOutcome> {
  const wanted = valueOf(call, "block") === undefined ? null : cliNumberParam(call.values, "block", { fallback: 1, min: 1, whole: true });
  const file: TFile = cliTargetNote(call);
  const picked = pickBlock(await call.app.vault.cachedRead(file), wanted, file.path);
  const checked: CheckRow[] = await ctl.applyService.plan(picked.profile);
  const shown = checked.map((r) => {
    const row = cliSafeRow(toApiRow(r), r.path, !(r.target.kind === "obsidian" && r.target.file === "hotkeys"));
    // Eine Geheimzeile sagt auch nicht, ob der Dialog sie anhaken würde: das verriete den Vergleich.
    return { ...row, selectable: row.status !== "secret" && r.selectable, checked: row.status !== "secret" && r.checked };
  });
  const n = (s: RowStatus): number => shown.filter((r) => r.status === s).length;
  const counts = {
    change: n("change"), missing_key: n("missing-key"), same: n("same"), not_installed: n("not-installed"), unreadable: n("unreadable"),
    shape_conflict: n("shape-conflict"), secret: n("secret"), read_only: n("read-only"), number_loss: n("number-loss"),
  };
  // Nur aus den gezeigten Zeilen: ein Plugin, das allein wegen einer Geheimzeile neu lüde, verriete deren Vergleich.
  const reloads = ctl.applyService.willReload(checked.filter((r, i) => shown[i]?.selectable === true).map((r) => r.target));
  const unknown = picked.profile.unknownSections.map(cliSafeText);
  const other = shown.length - counts.change - counts.missing_key - counts.same - counts.secret;
  return {
    summary: `Block ${picked.number} of ${picked.total} in ${file.path}: ${count(counts.change, "setting")} would change, ${count(counts.missing_key, "key")} would be added, `
      + `${counts.same} already ${counts.same === 1 ? "matches" : "match"}, ${counts.secret} secret, ${other} cannot be written. Nothing was written; apply it in the app.`,
    effect: "none",
    details: [
      ...shown.map(rowLine),
      ...(reloads.length === 0 ? [] : [`applying in the app switches these plugins off and on again: ${reloads.join(", ")}`]),
      ...(unknown.length === 0 ? [] : [`sections this version does not know: ${unknown.join(", ")}`]),
    ],
    data: { note: file.path, block: picked.number, blocks: picked.total, counts, rows: shown, will_reload: reloads, unknown_sections: unknown },
  };
}

async function previewRestore(ctl: SettingsAssistantController, call: CliCall): Promise<CliOutcome> {
  const id = valueOf(call, "id");
  if (id === undefined) throw new CliActionError("usage", "id= names the snapshot", "The action snapshots lists the ids.");
  if (ctl.applyService.busy) throw new CliActionError("refused", "an apply or a restore is running", "Try again when it is done.");
  const found = (await listSnapshots(call.app)).find((s) => s.dir === id);
  if (found === undefined) throw new CliActionError("not-found", "no snapshot with this id", "The action snapshots lists the ids.");
  const p = await ctl.applyService.planRestore(id);
  const files = p.rows.map((row) => {
    const item = p.items.find((i) => i.entry.path === row.path);
    return { path: row.path, state: row.decision, action: item?.savedText === null ? "delete" : "write", checked: row.checked };
  });
  const fate = (f: (typeof files)[number]): string => {
    const would = f.action === "delete" ? "would be removed" : "would be written back";
    return f.checked ? would : `stays unless ticked in the app, then it ${would}`;
  };
  const back = files.filter((f) => f.checked);
  const held = files.filter((f) => !f.checked);
  const reloads = ctl.applyService.willReload(p.items.map((i) => i.target));
  const effect = back.length === 0 ? "unchanged" : back.every((f) => f.action === "delete") ? "deleted" : "changed";
  const summary = files.length === 0
    ? `Nothing to restore from snapshot ${id}: its files are as they were before that run.`
    : `Restoring snapshot ${id} in the app would bring back ${count(back.length, "file")}; ${count(held.length, "file")} changed since or cannot be verified and would stay unless ticked there.`;
  return {
    summary,
    effect,
    paths: back.map((f) => f.path),
    needsReview: held.map((f) => f.path),
    details: [
      ...files.map((f) => `${f.path}  ${f.state === "restore" ? "unchanged since the apply" : f.state === "changed" ? "changed since" : "unverified"}  (${fate(f)})`),
      ...(p.done === 0 ? [] : [`${count(p.done, "file")} already as before`]),
      ...(back.length === 0 ? [] : [`the app saves a safety snapshot below ${snapshotRoot(call.app)} first`]),
      ...(reloads.length === 0 ? [] : [`enabled plugins the app may switch off and on again: ${reloads.join(", ")}`]),
    ],
    data: { snapshot: id, origin: cliSafeText(found.manifest.origin), time: found.manifest.at, files, already_as_before: p.done, may_reload: reloads },
  };
}

const REFUSED: Record<ExportRefusal, [code: "usage" | "refused" | "not-found" | "failed", message: string]> = {
  self: ["refused", "the settings of Settings Assistant itself are never exported"],
  "bad-id": ["usage", "plugin= takes the id of a plugin (the name of its folder)"],
  "no-file": ["not-found", "this plugin has no settings file yet"],
  unreadable: ["failed", "the settings file is not valid JSON"],
  "not-object": ["refused", "the settings file holds no object"],
  empty: ["refused", "the settings file is empty"],
  "number-loss": ["refused", "the settings file holds a number that cannot be rewritten"],
};

const refuse = (reason: ExportRefusal): CliActionError => new CliActionError(REFUSED[reason][0], REFUSED[reason][1]);

/** Der Befehl „Ist-Stand als Profil speichern“ mit genanntem Zielordner (die App nimmt den Ordner der aktiven Notiz, die es am CLI nicht gibt).
 *  Probelauf und Lauf rechnen dieselbe Notiz; der Probelauf nennt den Pfad, den `createNote` jetzt vergäbe. */
async function exportState(call: CliCall, write: boolean): Promise<CliOutcome> {
  const id = valueOf(call, "plugin");
  if (id === undefined) throw new CliActionError("usage", "plugin= names the plugin");
  if (call.target?.kind !== "folder") throw new CliActionError("usage", "folder= names where the note goes");
  const folder = call.target.folder.isRoot() ? "" : call.target.folder.path;
  if (!isValidPluginId(id)) throw refuse("bad-id");
  if (isSelfPluginId(id)) throw refuse("self");
  if (!isInstalled(call.app, id)) throw new CliActionError("not-found", "no installed plugin with this id");
  const result = profileFromState(id, await readConfig(call.app, targetPath({ kind: "plugin", id }, call.app.vault.configDir)));
  if (!result.ok) throw refuse(result.reason);
  const note = redactedProfileNote(result.profile);
  const name = profileNoteName(new Date());
  const withheld = note.redacted.map(cliSafeText);
  let path: string;
  let nameMayDiffer = false;
  if (write) {
    const made = await createNote(call.app, { folder, name, content: note.text, caller: "settings-assistant" });
    if (!made.ok) throw new CliActionError("failed", "the note could not be created");
    path = made.path;
  } else {
    // Der Probelauf fragt `filename-sanitizer` nur (`checkName`): sein `sanitizeName` schreibt eine Änderung in sein Protokoll, also in den Vault.
    // Derselbe Weg wie yijing-oracle `peekReadingPath`; ändert das Plugin den Namen, folgt der genannte Pfad den Kit-Regeln.
    const sanitizer = readPluginApi(call.app, FILENAME_SANITIZER_PLUGIN_ID, isFilenameSanitizerApi);
    const wanted = `${name}.md`;
    let file = wanted;
    if (sanitizer === null) file = applyPolicy(wanted, DEFAULT_FILENAME_POLICY, "file").name;
    else {
      let check: unknown;
      try { check = sanitizer.checkName(wanted); } catch { check = null; }
      if (!(typeof check === "object" && check !== null && (check as { valid?: unknown }).valid === true)) {
        file = applyPolicy(wanted, DEFAULT_FILENAME_POLICY, "file").name;
        nameMayDiffer = true;
      }
    }
    const want = normalizePath(folder === "" ? file : `${folder}/${file}`);
    path = await firstFreeNameAsync(want, "file", async (p) => pathReserved(call.app, p) !== null || call.app.vault.getAbstractFileByPath(p) !== null || (await call.app.vault.adapter.exists(p)));
  }
  const blanked = withheld.length === 0 ? "" : `; ${count(withheld.length, "secret entry", "secret entries")} blanked`;
  const differ = nameMayDiffer ? " (Filename Sanitizer may still change the name)" : "";
  return {
    summary: `${write ? "Saved" : "Would save"} the settings of ${id} as a profile note: ${path}${differ}${blanked}.`,
    effect: "created",
    paths: [path],
    data: { plugin: id, note: path, withheld, ...(nameMayDiffer ? { nameMayDiffer: true } : {}) },
  };
}

export function settingsAssistantCliActions(ctl: SettingsAssistantController): CliAction[] {
  return [
    {
      name: "snapshots",
      description: "List the saved snapshots of Settings Assistant, newest first: id, time, origin and number of files, never file contents. Reads only.",
      writes: false,
      params: [LIMIT],
      run: (call) => sealed(() => snapshots(call)),
    },
    {
      name: "read",
      description: "Read the current settings of one installed plugin (plugin=) or one Obsidian config file (config=). Secrets are left out: fields with a secret-looking name are not listed, keys and credentials inside other texts are blanked, and data.withheld names the places. Recognition goes by names and text patterns. The settings of Settings Assistant itself are refused. Reads only.",
      writes: false,
      params: [
        { name: "plugin", value: "<id>", description: "Id of an installed plugin. Give this or config=." },
        { name: "config", value: "<name>", description: `An Obsidian config file: ${CONFIGS}. Give this or plugin=.` },
      ],
      run: (call) => sealed(() => read(ctl, call)),
    },
    {
      name: "plan",
      description: "Compare the settings profile in one note (path= or file=) with the current settings and show per setting what applying it would do. Secret settings appear without values. This is the preview only: nothing is written and nothing opens; applying stays in the app, behind its diff dialog.",
      writes: false,
      scope: ["path", "file"],
      params: [{ name: "block", value: "<n>", description: "Which settings-profile block of the note, counted from 1 (default: the first valid one)." }],
      run: (call) => sealed(() => plan(ctl, call)),
    },
    {
      name: "restore",
      description: "Show what restoring one snapshot (id=) would bring back: per settings file whether it is unchanged since the apply, changed since or unverified, never its contents. The app promises this check before it writes, so the CLI never restores: use dry-run for the preview; a real run answers needs-review. Restore in the app with the command \"Undo last apply\" or the snapshot list in the settings.",
      writes: true,
      dryRun: true,
      review: true,
      writesTo: { description: "restoring in the app writes the settings files the snapshot holds (data.json of other plugins, hotkeys.json) in the configuration folder, after a safety snapshot", state: "config_folder" },
      params: [{ name: "id", value: "<snapshot>", description: "Id of the snapshot, as the action snapshots lists it.", required: true }],
      preview: (call) => sealed(() => previewRestore(ctl, call)),
      // Der Vertrag ruft das für eine Aktion mit `review` nie; falls doch, wird nichts geschrieben.
      run: () => { throw new CliActionError("needs-review", "restoring happens in the app only"); },
    },
    {
      name: "export",
      description: "Save the current settings of one installed plugin (plugin=) as a new profile note in a folder (folder=), like the command that exports a plugin's state. Secrets are blanked in the note. Never overwrites: a taken name gets a number. Use dry-run to see the path first.",
      writes: true,
      dryRun: true,
      scope: ["folder"],
      params: [{ name: "plugin", value: "<id>", description: "Id of an installed plugin.", required: true }],
      preview: (call) => sealed(() => exportState(call, false)),
      run: (call) => sealed(() => exportState(call, true)),
    },
  ];
}

/** Was der Statusbefehl zeigt: Stufe, Orte und Zahlen; weder Endpunkt-Adressen noch Schlüssel noch Notizpfade. */
export function settingsAssistantCliState(plugin: Plugin, ctl: SettingsAssistantController): Record<string, unknown> {
  const api = ctl.api.status();
  const r = ctl.settings.retention;
  return {
    stage: api.stage,
    api_version: ctl.api.apiVersion,
    busy: api.busy,
    writable: cliStateText(api.writable.join(", ")),
    config_folder: cliStateText(plugin.app.vault.configDir),
    snapshot_folder: cliStateText(snapshotRoot(plugin.app)),
    keep_today: r.today,
    keep_days: r.days,
    keep_weeks: r.weeks,
    keep_months: r.months,
    chat_source_configured: ctl.settings.endpoints.some((e) => e.url.trim() !== "") || ctl.llm.endpoints().length > 0,
    chat_history_keep: ctl.settings.chatKeep,
  };
}

export function registerSettingsAssistantCli(plugin: Plugin, ctl: SettingsAssistantController): CliRegistration {
  return registerCliActions(plugin, settingsAssistantCliActions(ctl), { state: () => settingsAssistantCliState(plugin, ctl) });
}
