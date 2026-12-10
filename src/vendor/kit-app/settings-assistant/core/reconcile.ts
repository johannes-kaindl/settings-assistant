// vendored from obsidian-kit@0.144.0, src/apps/settings-assistant/core/reconcile.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { noteKey } from "./profile";
import { hasNumberRoundtripLoss } from "../../../kit/json-roundtrip";
import { isSecretPath, redactFields, redactText, SECRET_REDACT_RULES } from "../../../kit/redact";
import { deepEqual, getAt, isPlainObject, leaves, sameTarget, type Json, type SettingsProfile, type Target } from "./types";
import { CURRENT_STAGE, isWritable, type Stage } from "./write-policy";

export type RowStatus = "change" | "same" | "missing-key" | "not-installed" | "unreadable" | "shape-conflict" | "secret" | "read-only" | "number-loss";
export interface CheckRow {
  target: Target; path: string[]; status: RowStatus;
  current?: Json; desired?: Json; note?: string;
  checked: boolean; selectable: boolean;
}
export interface TargetState { target: Target; installed: boolean; text: string | null }

export function parseTarget(text: string | null): { ok: true; content: Json | null } | { ok: false } {
  if (text === null) return { ok: true, content: null };
  try { return { ok: true, content: JSON.parse(text) as Json }; } catch { return { ok: false }; }
}

/** Ein Feldname, den die Schwärzung selbst geschrieben hat (`[redacted-token]`, `[redacted-token]#2`): seit code-kit 0.119.0 ersetzt `redactFields` auch
 *  schlüsselförmige NAMEN. Was darunter hängt, bleibt geheim, und der Platzhalter wird nie als Einstellung zurückgeschrieben. */
export const REDACTED_NAME = /\[redacted(?:-[a-z-]+)?\]/;

/** Würde `readSettings` an diesem Wert etwas schwärzen? Dieselben Regeln: geheime Namen (auch in Listen-Elementen, `endpoints[0].secretId`) und die
 *  Textmuster für Schlüssel in jedem Text, also auch unter harmlosem Namen. Eine solche Zeile ist weder zu sehen noch zu schreiben. */
function hidesSecret(v: Json | undefined): boolean {
  return v !== undefined && redactFields(v, { text: SECRET_REDACT_RULES }).redacted.length > 0;
}

/** Liegt auf dem Weg zu `path` ein vorhandener Wert, der kein Objekt ist? */
function hasShapeConflict(content: Json | null, path: readonly string[]): boolean {
  for (let i = 1; i < path.length; i++) {
    const v = getAt(content, path.slice(0, i));
    if (v !== undefined && !isPlainObject(v)) return true;
  }
  return false;
}

export function reconcile(profile: SettingsProfile, states: readonly TargetState[], stage: Stage = CURRENT_STAGE): CheckRow[] {
  const rows: CheckRow[] = [];
  for (const entry of profile.entries) {
    const target = entry.target;
    const state = states.find((s) => sameTarget(s.target, target)) ?? { target, installed: target.kind === "obsidian", text: null };
    const parsed = parseTarget(state.text);
    const content = parsed.ok ? parsed.content : null;
    const lossy = parsed.ok && state.text !== null && hasNumberRoundtripLoss(state.text);
    for (const { path, value } of leaves(entry.values)) {
      const note = profile.notes[noteKey(target, path)];
      // Die Notiz ist Freitext und kann den Schlüssel einer anderen Zeile wiederholen.
      const base = { target, path, ...(note !== undefined ? { note: redactText(note, SECRET_REDACT_RULES).text } : {}) };
      const no = { checked: false, selectable: false };
      const currentRaw = getAt(content, path);
      // Ein Feldname kann selbst der Schlüssel sein (eine Zuordnung je Token). Die Zeile trägt dann den geschwärzten Pfad, denn er geht in Dialog, API, Bericht und CLI;
      // sie ist nicht wählbar, also wird mit ihm nie geschrieben.
      const shownPath = path.map((s) => redactText(s, SECRET_REDACT_RULES).text);
      if (shownPath.some((s, i) => s !== path[i])) { rows.push({ target, path: shownPath, status: "secret", ...no }); continue; }
      if (path.some((s) => REDACTED_NAME.test(s)) || isSecretPath(content, path) || isSecretPath(entry.values, path) || hidesSecret(currentRaw) || hidesSecret(value)) { rows.push({ target, path, status: "secret", ...no }); continue; }
      if (!state.installed) { rows.push({ ...base, status: "not-installed", desired: value, ...no }); continue; }
      if (!parsed.ok) { rows.push({ ...base, status: "unreadable", desired: value, ...no }); continue; }
      const current = currentRaw;
      if (!isWritable(target, stage)) { rows.push({ ...base, status: "read-only", ...(current !== undefined ? { current } : {}), desired: value, ...no }); continue; }
      if (hasShapeConflict(content, path)) { rows.push({ ...base, status: "shape-conflict", desired: value, ...no }); continue; }
      if (current !== undefined && deepEqual(current, value)) { rows.push({ ...base, status: "same", current, desired: value, ...no }); continue; }
      // Schreiben hieße die Datei neu serialisieren; mit solchen Zahlen darin wird sie nur gelesen.
      if (lossy) { rows.push({ ...base, status: "number-loss", ...(current !== undefined ? { current } : {}), desired: value, ...no }); continue; }
      if (current === undefined) { rows.push({ ...base, status: "missing-key", desired: value, checked: false, selectable: true }); continue; }
      rows.push({ ...base, status: "change", current, desired: value, checked: true, selectable: true });
    }
  }
  return rows;
}
