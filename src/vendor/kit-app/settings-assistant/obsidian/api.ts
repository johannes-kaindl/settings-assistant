// vendored from obsidian-kit@0.168.0, src/apps/settings-assistant/obsidian/api.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { App } from "obsidian";
import type { ApplyReport, RowOutcome } from "../core/apply-run";
import { isValidPluginId, parseProfile } from "../core/profile";
import type { CheckRow, RowStatus } from "../core/reconcile";
import { parseTarget } from "../core/reconcile";
import { redactFields, SECRET_REDACT_RULES } from "../../../kit/redact";
import { OBSIDIAN_FILES, isPlainObject, targetKey, type Json, type ObsidianFile, type SettingsProfile } from "../core/types";
import { CURRENT_STAGE, isSelfPluginId, isWritable, targetPath } from "../core/write-policy";
import type { ProviderCallOptions, ProviderConfirmPreview, ProviderResult, ToolLang } from "../../../kit/tool-provider";
import { createToolRunner, type ConfirmedWrite } from "../../../kit/tool-runner";
import { validateInput, type ObjectSchema } from "../../../kit/validate-input";
import { hasInvisible } from "../../../kit/visible-line";
import { readConfig } from "./config-io";
import { isPluginInstalled } from "../../../kit-obsidian/plugin-host";
import { snapshotRoot } from "./snapshots";
import type { SharedValues } from "../core/shared-values";

/** Typen für Konsumenten: kopieren, nicht importieren (docs/API.md). */
export interface ApiCheckRow { target: string; path: string; status: RowStatus; current?: Json; desired?: Json; note?: string }
export interface ApiToolDefinition { name: string; description: string; parameters: object; writes: boolean; confirms: "provider" | "caller" }
export interface ApiApplyResult { results: Array<{ path: string; outcome: RowOutcome; actual?: Json }>; snapshot: string | null }
export type ApiError = { error: string };

export interface SettingsAssistantApi {
  apiVersion: 1;
  /** Vertrag aus der Bibliothek (Kit `tool-provider`, `TOOL_PROVIDER_API_VERSION`); `apiVersion` bleibt der eigene Vertrag des Plugins. */
  version: 1;
  status(): { busy: boolean; writable: string[]; stage: "v1" };
  readSettings(q: { plugin: string } | { file: ObsidianFile }): Promise<{ settings: Json | null; redacted: string[] } | ApiError>;
  planProfile(profile: unknown): Promise<{ rows: ApiCheckRow[] } | ApiError>;
  applyProfile(profile: unknown, opts: { origin: string }): Promise<ApiApplyResult | { cancelled: true } | { busy: true } | ApiError>;
  /** Beide Verträge teilen die Liste: `writes` und `confirms` (eigener Vertrag), `name`/`description`/`parameters`/`writes` (Bibliothek). */
  tools(opts?: { lang?: ToolLang }): ApiToolDefinition[];
  execute(name: string, args: unknown): Promise<unknown>;
  /** Werkzeugvertrag der Bibliothek: ein Schritt, Fehler sind Werte. Schreibend nur nach `opts.confirm` UND dem eigenen Diff-Dialog. */
  executeTool(name: string, args: Record<string, unknown>, opts?: ProviderCallOptions): Promise<ProviderResult>;
  /** Gemeinsame Werte (Kit `pure/shared-settings`): nur lesen, ohne Dialog, nur die Schlüssel der Positivliste (`SHARED_SETTING_KEYS`: Themen-Ordner, Ausgabeziel, Ausgabeordner, Aufbau der Einstellungen), nie Geheimnisse; `null` sonst oder wenn nicht gesetzt. */
  getShared(key: string): string | null;
  /** Ruft `cb` nach jeder Änderung eines gemeinsamen Werts; gibt die Abmeldung zurück. Ein Schlüssel außerhalb der Positivliste wird nie gemeldet. */
  onSharedChange(key: string, cb: (value: string | null) => void): () => void;
}

/** Der Teil des ApplyService, den die API braucht. `applyInteractive` öffnet immer den eigenen Dialog. */
export interface ApplyApiService {
  readonly busy: boolean;
  plan(profile: SettingsProfile): Promise<CheckRow[]>;
  applyInteractive(profile: SettingsProfile, origin: string): Promise<ApplyReport | { cancelled: true } | { busy: true } | { error: string }>;
}

const FAILED: ApiError = { error: "failed" };
const BAD_ARGS: ApiError = { error: "bad-args" };
const ORIGIN_MAX = 80;

export function sanitizeOrigin(origin: unknown): string {
  if (typeof origin !== "string" || origin.trim() === "" || origin.length > ORIGIN_MAX || hasInvisible(origin)) return "api:unknown";
  return `api:${origin}`;
}

/** Profil als Objekt oder JSON-Text; nur der Fehlercode verlässt das Plugin, nie `detail`. Die Zahlenwache (`number-loss`) greift am Text und am Objekt: In einem Objekt ist eine
 *  Ganzzahl jenseits von 2^53 schon beim Aufrufer gerundet, sie wird abgelehnt; wer solche Werte reicht, reicht JSON-Text. */
function toProfile(input: unknown): { ok: true; profile: SettingsProfile } | ApiError {
  let text: string;
  if (typeof input === "string") text = input;
  else {
    let rounded = false;
    try {
      text = JSON.stringify(input, (_key, value: unknown) => {
        if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) rounded = true;
        return value;
      });
    } catch { return { error: "invalid-profile" }; }
    if (typeof text !== "string") return { error: "invalid-profile" };
    if (rounded) return { error: "number-loss" };
  }
  const r = parseProfile(text);
  return r.ok ? r : { error: r.error.code };
}

/** Eine Prüfzeile, wie sie das Plugin nach außen gibt (API und CLI). */
export function toApiRow(r: CheckRow): ApiCheckRow {
  const target = targetKey(r.target);
  const path = r.path.join(".");
  // 🔒-Zeilen tragen nur Schlüsselname und Status — weder Wert noch Notiz.
  if (r.status === "secret") return { target, path, status: "secret" };
  // Die eigenen Einstellungen liest die API nie (readSettings → own-settings); der Plan zeigt sie deshalb ohne Werte.
  if (r.target.kind === "plugin" && isSelfPluginId(r.target.id)) return { target, path, status: "read-only" };
  return {
    target, path, status: r.status,
    ...(r.current !== undefined ? { current: r.current } : {}),
    ...(r.desired !== undefined ? { desired: r.desired } : {}),
    ...(r.note !== undefined ? { note: r.note } : {}),
  };
}

function toApiResult(report: ApplyReport): ApiApplyResult {
  return {
    snapshot: report.snapshotDir,
    results: report.results.map((r) => ({
      path: `${targetKey(r.row.target)}.${r.row.path.join(".")}`,
      outcome: r.outcome,
      ...(r.actual !== undefined && r.row.status !== "secret" ? { actual: redactFields(r.actual, { text: SECRET_REDACT_RULES }).value } : {}),
    })),
  };
}

const FILE_PARAM = { type: "string" as const, enum: [...OBSIDIAN_FILES], description: "Obsidian config file (secrets are redacted)" };
const READ_DESCRIPTION = "Read the current settings of one installed plugin or one Obsidian config file. Secret values are always redacted.";
const READ_SCHEMA: ObjectSchema = { type: "object", properties: { plugin: { type: "string", description: "Plugin id" }, file: FILE_PARAM }, additionalProperties: false };
const PROPOSE_DESCRIPTION = "Propose a settings profile. Settings Assistant shows its own diff dialog; nothing is written unless the user confirms there.";
const PROPOSE_SCHEMA: ObjectSchema = { type: "object", properties: { profile: { type: "object", description: "Profile: { version: 1, plugins?: { <id>: {…} }, hotkeys?: {…}, notes?: { <path>: <reason> } }" } }, required: ["profile"], additionalProperties: false };

export function createSettingsAssistantApi(deps: { app: App; service: ApplyApiService; shared: SharedValues }): SettingsAssistantApi {
  const { app, service, shared } = deps;

  const status = (): ReturnType<SettingsAssistantApi["status"]> => ({
    busy: service.busy,
    writable: ["plugins/*/data.json", ...OBSIDIAN_FILES.filter((file) => isWritable({ kind: "obsidian", file }, CURRENT_STAGE))],
    stage: "v1",
  });

  async function readSettings(q: unknown): Promise<{ settings: Json | null; redacted: string[] } | ApiError> {
    try {
      if (!isPlainObject(q)) return BAD_ARGS;
      const rec = q as Record<string, unknown>;
      const hasPlugin = rec.plugin !== undefined;
      const hasFile = rec.file !== undefined;
      if (hasPlugin === hasFile) return BAD_ARGS;
      let path: string;
      if (hasPlugin) {
        if (typeof rec.plugin !== "string" || !isValidPluginId(rec.plugin)) return BAD_ARGS;
        if (isSelfPluginId(rec.plugin)) return { error: "own-settings" };
        if (!isPluginInstalled(app, rec.plugin)) return { error: "not-installed" };
        path = targetPath({ kind: "plugin", id: rec.plugin }, app.vault.configDir);
      } else {
        const file = OBSIDIAN_FILES.find((f) => f === rec.file);
        if (file === undefined) return BAD_ARGS;
        path = targetPath({ kind: "obsidian", file }, app.vault.configDir);
      }
      const parsed = parseTarget(await readConfig(app, path));
      if (!parsed.ok) return { error: "unreadable" };
      if (parsed.content === null) return { settings: null, redacted: [] };
      const r = redactFields(parsed.content, { text: SECRET_REDACT_RULES });
      return { settings: r.value, redacted: r.redacted };
    } catch { return FAILED; }
  }

  async function planProfile(input: unknown): Promise<{ rows: ApiCheckRow[] } | ApiError> {
    try {
      const p = toProfile(input);
      if (!("ok" in p)) return p;
      return { rows: (await service.plan(p.profile)).map(toApiRow) };
    } catch { return FAILED; }
  }

  async function applyProfile(input: unknown, opts: { origin: string }): Promise<ApiApplyResult | { cancelled: true } | { busy: true } | ApiError> {
    try {
      const p = toProfile(input);
      if (!("ok" in p)) return p;
      if (service.busy) return { busy: true };
      // Es gibt keinen Parameter, der die Bestätigung überspringt: der Dienst öffnet immer seinen eigenen Dialog.
      const r = await service.applyInteractive(p.profile, sanitizeOrigin(isPlainObject(opts) ? opts.origin : undefined));
      if ("cancelled" in r || "busy" in r) return r;
      if ("error" in r) return FAILED; // der Meldungstext des Dienstes bleibt im Plugin
      return toApiResult(r);
    } catch { return FAILED; }
  }

  const tools = (): ApiToolDefinition[] => [
    {
      name: "read_settings",
      description: READ_DESCRIPTION,
      parameters: READ_SCHEMA,
      writes: false, confirms: "caller",
    },
    {
      name: "propose_settings",
      description: PROPOSE_DESCRIPTION,
      parameters: PROPOSE_SCHEMA,
      writes: true, confirms: "provider",
    },
  ];

  async function execute(name: string, args: unknown): Promise<unknown> {
    try {
      if (name !== "read_settings" && name !== "propose_settings") return { error: "unknown-tool" };
      if (typeof args !== "object" || args === null || Array.isArray(args)) return BAD_ARGS;
      const a = args as Record<string, unknown>;
      // Dasselbe Schema wie `executeTool` (Kit `tool-runner`): sonst nähme der eine Weg an, was der andere ablehnt.
      if (!validateInput(name === "read_settings" ? READ_SCHEMA : PROPOSE_SCHEMA, a, { unknownFields: "ignore" }).ok) return BAD_ARGS;
      if (name === "read_settings") return await readSettings(a);
      return await applyProfile(a.profile, { origin: "propose_settings" });
    } catch { return FAILED; }
  }

  // --- Werkzeugvertrag der Bibliothek (Kit `tool-runner`) ---------------------------------------------------------------------------------------
  // Das Gerüst des Kits prüft die Argumente gegen das Schema, ruft `prepare` nur mit Bestätigungsfunktion des Wirts und schreibt nur in `run`, nachdem `confirm` genau `true` geliefert hat.
  // Die Sprache nennt der Wirt, den Text liefert das Plugin (Festlegung (b) des Vertrags); ohne Angabe Englisch wie die Werkzeugbeschreibungen.
  const say = (lang: ToolLang, en: string, de: string): string => (lang === "de" ? de : en);
  const failed = (lang: ToolLang): ProviderResult => ({ ok: false, reason: "failed", message: say(lang, "Reading the settings failed.", "Das Lesen der Einstellungen ist fehlgeschlagen.") });
  const busyResult = (lang: ToolLang): ProviderResult => ({ ok: false, reason: "unavailable", detail: "busy", message: say(lang, "Settings Assistant is busy with another run.", "Settings Assistant ist mit einem anderen Lauf beschäftigt.") });
  const fail = (lang: ToolLang, en: string, de: string): ProviderResult => ({ ok: false, reason: "failed", message: say(lang, en, de) });

  async function readTool(args: Record<string, unknown>, lang: ToolLang): Promise<ProviderResult> {
    const r = await readSettings(args);
    if ("error" in r) {
      switch (r.error) {
        case "bad-args": return { ok: false, reason: "bad-args", field: "plugin", message: say(lang, "Give exactly one of `plugin` (a plugin id) or `file` (an Obsidian config file).", "Genau eines von `plugin` (Plugin-ID) oder `file` (Obsidian-Konfigurationsdatei) angeben.") };
        case "own-settings": return fail(lang, "The settings of Settings Assistant itself are not readable through the tools.", "Die Einstellungen von Settings Assistant selbst sind über die Werkzeuge nicht lesbar.");
        case "not-installed": return fail(lang, "That plugin is not installed.", "Dieses Plugin ist nicht installiert.");
        case "unreadable": return fail(lang, "The settings file could not be read.", "Die Einstellungsdatei ließ sich nicht lesen.");
        default: return failed(lang);
      }
    }
    return { ok: true, content: JSON.stringify(r), data: r };
  }

  /** Nebenwirkungsfreie Vorschau und der Schreibschritt; ohne Bestätigung des Wirts kommt der Runner nie hierher. */
  async function proposeTool(args: Record<string, unknown>, lang: ToolLang): Promise<ProviderResult | ConfirmedWrite> {
    const p = toProfile(args.profile);
    if (!("ok" in p)) return { ok: false, reason: "bad-args", field: "profile", message: say(lang, `The profile is not valid (${p.error}).`, `Das Profil ist ungültig (${p.error}).`) };
    if (service.busy) return busyResult(lang);
    // Nur Zielnamen und Pfade, nie Werte (Geheimnisse bleiben so draußen).
    const writable = (await service.plan(p.profile)).filter((row) => row.selectable);
    if (writable.length === 0) return { ok: true, content: say(lang, "Nothing to change: every setting in the profile already has the proposed value or cannot be written.", "Nichts zu ändern: jede Einstellung im Profil hat schon den vorgeschlagenen Wert oder ist nicht schreibbar."), data: { results: [], snapshot: null } };
    const targets = [...new Set(writable.map((row) => targetKey(row.target)))];
    const paths = [...new Set(writable.map((row) => targetPath(row.target, app.vault.configDir)))];
    const preview: ProviderConfirmPreview = {
      // Obergrenze der berührten Pfade: die Zieldateien und der Ordner des Schnappschusses, der vor dem ersten Schreiben angelegt wird.
      paths: [...paths, snapshotRoot(app)],
      summary: say(
        lang,
        `Change ${writable.length} ${writable.length === 1 ? "setting" : "settings"} in ${targets.join(", ")}. Settings Assistant then shows its own diff dialog; nothing is written unless the user confirms there.`,
        `${writable.length} ${writable.length === 1 ? "Einstellung" : "Einstellungen"} in ${targets.join(", ")} ändern. Settings Assistant zeigt danach seinen eigenen Diff-Dialog; ohne Bestätigung dort wird nichts geschrieben.`,
      ),
    };
    return {
      preview,
      // Es gibt keinen Parameter, der den eigenen Dialog überspringt: die Bestätigung des Wirts ersetzt ihn nicht.
      async run(): Promise<ProviderResult> {
        const r = await service.applyInteractive(p.profile, sanitizeOrigin("propose_settings"));
        if ("cancelled" in r) return { ok: false, reason: "needs-confirm", message: say(lang, "Nothing was written: the user declined in Settings Assistant's own diff dialog.", "Nichts geschrieben: der Nutzer hat im eigenen Diff-Dialog von Settings Assistant abgelehnt.") };
        if ("busy" in r) return busyResult(lang);
        if ("error" in r) return fail(lang, "Applying the profile failed.", "Das Anwenden des Profils ist fehlgeschlagen."); // der Meldungstext des Dienstes bleibt im Plugin
        const result = toApiResult(r);
        return { ok: true, content: result.results.map((x) => `${x.path} — ${x.outcome}`).join("\n"), data: result };
      },
    };
  }

  const runner = createToolRunner({
    tools: [
      {
        name: "read_settings",
        writes: false,
        define: () => ({ description: READ_DESCRIPTION, parameters: READ_SCHEMA }),
        run: (args, lang) => readTool(args, lang),
      },
      {
        name: "propose_settings",
        writes: true,
        define: () => ({ description: PROPOSE_DESCRIPTION, parameters: PROPOSE_SCHEMA }),
        check: (args, lang) => {
          const p = toProfile(args.profile);
          return "ok" in p ? null : { field: "profile", message: say(lang, `The profile is not valid (${p.error}).`, `Das Profil ist ungültig (${p.error}).`) };
        },
        prepare: (args, lang) => proposeTool(args, lang),
      },
    ],
  });

  const getShared = (key: string): string | null => shared.get(key);
  const onSharedChange = (key: string, cb: (value: string | null) => void): (() => void) => shared.subscribe(key, cb);

  return { apiVersion: 1, version: runner.version, status, readSettings, planProfile, applyProfile, tools, execute, executeTool: (name, args, opts) => runner.executeTool(name, args, opts), getShared, onSharedChange };
}
