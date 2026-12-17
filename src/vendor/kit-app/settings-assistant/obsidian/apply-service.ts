// vendored from obsidian-kit@0.159.2, src/apps/settings-assistant/obsidian/apply-service.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { Notice, type App } from "obsidian";
import { t } from "../../../kit/i18n";
import type { GfsPolicy } from "../../../kit/rotation";
import { restoreState, runApply, type ApplyPorts, type ApplyReport, type RestoreItem, type RestoreResult, type RestoreState, type RowResult } from "../core/apply-run";
import { reconcile, type CheckRow } from "../core/reconcile";
import { redactFields, SECRET_REDACT_RULES } from "../../../kit/redact";
import { sameTarget, targetKey, type SettingsProfile, type Target } from "../core/types";
import { openApplyModal } from "./apply-modal";
import { readTargetStates } from "./config-io";
import { isPluginEnabled } from "../../../kit-obsidian/plugin-host";
import { openRestoreModal } from "./restore-modal";
import { loadRestoreItems, makePorts, runRestore } from "./snapshots";
import { errorMessage } from "../../../kit/error-message";

export interface RestoreRow { path: string; decision: "restore" | "changed" | "unverified"; checked: boolean }
export interface RestoreReport { origin: string; snapshotDir: string | null; results: RestoreResult[] }
/** Was ein Zurückholen vorlegt, bevor jemand entscheidet: je Datei mit etwas zum Zurückholen eine Zeile; `done` zählt die Dateien, die schon wie vor dem Lauf sind. */
export interface RestorePlan { items: RestoreItem[]; decisions: Map<string, Exclude<RestoreState, "done">>; rows: RestoreRow[]; done: number }

export interface ApplyDeps {
  ports?: ApplyPorts;
  confirm?: (rows: CheckRow[], willReload: string[]) => Promise<CheckRow[] | null>;
  /** Liefert die angehakten Pfade; `null` = Abbruch. */
  confirmRestore?: (rows: RestoreRow[]) => Promise<Set<string> | null>;
}

function outcomeText(r: RowResult): string {
  switch (r.outcome) {
    // Ein Plugin kann an den Pfad einen Teilbaum mit geheimem Namen zurückschreiben: nur geschwärzt zeigen.
    case "corrected": return t("outcome.corrected", r.actual === undefined ? "—" : JSON.stringify(redactFields(r.actual, { text: SECRET_REDACT_RULES }).value));
    case "error": return t("outcome.error", r.error ?? "");
    default: return t(`outcome.${r.outcome}`);
  }
}

/** Text für Notice und API. Zeilen mit status "secret" tragen keine Werte und erscheinen nie mit welchen. */
export function formatReport(report: ApplyReport): string {
  const lines = [t("report.head", report.origin)];
  for (const r of report.results) {
    const where = `${targetKey(r.row.target)}.${r.row.path.join(".")}`;
    lines.push(r.row.status === "secret" ? `${where} — ${t("status.secret")}` : `${where} — ${outcomeText(r)}`);
  }
  if (report.stopped) lines.push(t("report.stopped"));
  if (report.snapshotDir) lines.push(t("report.snapshot", report.snapshotDir));
  return lines.join("\n");
}

/** Text für Notice: nur Pfade und Ergebnis, nie Dateiinhalt. */
export function formatRestoreReport(report: RestoreReport): string {
  const lines = [t("restore.report.head", report.origin)];
  for (const r of report.results) {
    lines.push(`${r.path} — ${r.outcome === "error" ? t("restore.outcome.error", r.error ?? "") : t(`restore.outcome.${r.outcome}`)}`);
  }
  if (report.snapshotDir) lines.push(t("restore.report.safety", report.snapshotDir));
  return lines.join("\n");
}

export class ApplyService {
  private running = false;

  constructor(
    private readonly app: App,
    private readonly settings: () => { retention: GfsPolicy },
    private readonly deps: ApplyDeps = {},
  ) {}

  get busy(): boolean { return this.running; }

  async plan(profile: SettingsProfile): Promise<CheckRow[]> {
    const targets: Target[] = [];
    for (const e of profile.entries) if (!targets.some((x) => sameTarget(x, e.target))) targets.push(e.target);
    return reconcile(profile, await readTargetStates(this.app, targets));
  }

  /** Die eingeschalteten Plugins unter diesen Zielen: sie werden zum Schreiben aus- und wieder eingeschaltet. */
  willReload(targets: readonly Target[]): string[] {
    const ids = new Set<string>();
    for (const t_ of targets) if (t_.kind === "plugin" && isPluginEnabled(this.app, t_.id)) ids.add(t_.id);
    return [...ids];
  }

  /** Rechnet das Zurückholen eines Laufs, ohne zu schreiben: dieselbe Grundlage für den Dialog und die Vorschau am CLI. */
  async planRestore(dir: string, ports: ApplyPorts = this.ports()): Promise<RestorePlan> {
    // Dateien, die schon wie vor dem Lauf sind (`done`), haben nichts zum Zurückholen und stehen nicht im Dialog.
    const items: RestoreItem[] = [];
    const decisions = new Map<string, Exclude<RestoreState, "done">>();
    let done = 0;
    for (const it of await loadRestoreItems(this.app, dir)) {
      const state = restoreState(it, await ports.read(it.entry.path));
      if (state === "done") { done++; continue; }
      items.push(it);
      decisions.set(it.entry.path, state);
    }
    const rows: RestoreRow[] = items.map((it) => {
      const decision = decisions.get(it.entry.path) ?? "changed";
      return { path: it.entry.path, decision, checked: decision === "restore" };
    });
    return { items, decisions, rows, done };
  }

  private ports(): ApplyPorts {
    return this.deps.ports ?? makePorts(this.app, this.settings().retention);
  }

  async applyInteractive(profile: SettingsProfile, origin: string): Promise<ApplyReport | { cancelled: true } | { busy: true } | { error: string }> {
    // Wie bei Restore/Undo: jeder Aufrufer ist ein Klick; Schweigen sähe aus wie „nichts passiert“.
    if (this.running) { new Notice(t("restore.busy")); return { busy: true }; }
    this.running = true;
    try {
      const rows = await this.plan(profile);
      const confirm = this.deps.confirm ?? ((rs, reload) => openApplyModal(this.app, rs, reload));
      const selected = await confirm(rows, this.willReload(rows.filter((r) => r.selectable).map((r) => r.target)));
      if (selected === null) return { cancelled: true };
      const ports = this.ports();
      const report = await runApply(selected, ports, { configDir: this.app.vault.configDir, origin });
      new Notice(formatReport(report));
      return report;
    } catch (e) {
      // Nur Error.message — nie Dateiinhalt in die Meldung.
      const error = errorMessage(e);
      new Notice(t("apply.failed", error));
      return { error };
    } finally {
      this.running = false;
    }
  }

  /** Spec § 7 „Zurückholen“: Dialog je Datei, dann derselbe Weg mit dem Schnappschuss als Quelle. */
  async restoreInteractive(dir: string): Promise<RestoreReport | { cancelled: true } | { busy: true } | { error: string }> {
    // Alle Aufrufer (Befehl, Einstellungs-Tab) sind Klicks des Nutzers: Schweigen sähe aus wie „nichts passiert“.
    if (this.running) { new Notice(t("restore.busy")); return { busy: true }; }
    this.running = true;
    try {
      const ports = this.ports();
      const { items, decisions, rows } = await this.planRestore(dir, ports);
      if (items.length === 0) { new Notice(t("restore.none")); return { cancelled: true }; }
      const confirm = this.deps.confirmRestore ?? ((rs) => openRestoreModal(this.app, rs));
      const chosen = await confirm(rows);
      if (chosen === null || !rows.some((r) => chosen.has(r.path))) return { cancelled: true };
      // Abgewählte unveränderte Dateien fallen ganz heraus; abgewählte geänderte bleiben im Eingang und erscheinen im Bericht als „bleibt“.
      const todo = items.filter((it) => decisions.get(it.entry.path) !== "restore" || chosen.has(it.entry.path));
      const force = new Set([...chosen].filter((p) => decisions.get(p) !== "restore"));
      const origin = `restore:${dir}`;
      const run = await runRestore(this.app, dir, todo, force, ports, { origin });
      const report: RestoreReport = { origin, ...run };
      new Notice(formatRestoreReport(report));
      return report;
    } catch (e) {
      // Nur Error.message — nie Dateiinhalt in die Meldung.
      const error = errorMessage(e);
      new Notice(t("restore.failed", error));
      return { error };
    } finally {
      this.running = false;
    }
  }
}
