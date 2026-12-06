// vendored from obsidian-kit@0.136.0, src/apps/settings-assistant/core/chat-context.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { parseProfile, type ParseResult } from "./profile";
import { findProfileFences } from "./profile-fence";
import type { ChatHistory } from "../../../kit/chat-history";
import { redactFields, SECRET_REDACT_RULES } from "../../../kit/redact";
import type { Json, SettingsProfile } from "./types";

export interface PluginInfo { id: string; name: string }
export interface BuiltContext { system: string; context: string; redacted: string[]; unreadable: string[] }

/** Drei Backticks, erzeugt statt wörtlich: ein wörtlicher Zaun beendet jeden Markdown-Codeblock, in dem diese Datei zitiert wird. */
const FENCE = "`".repeat(3);

/** Englisch, weil kleine lokale Modelle Anweisungen auf Englisch verlässlicher befolgen; geantwortet wird in der Sprache des Nutzers. */
export const SYSTEM_PROMPT = [
  "You help the user change settings of Obsidian plugins.",
  "You only see the settings listed below. Values shown as \"🔒\" are secrets: never repeat, guess or include them.",
  "Answer briefly, in the user's language.",
  "If a change is needed, add exactly one fenced code block with the language tag settings-profile containing JSON:",
  '{"version":1,"plugins":{"<plugin-id>":{"<key>":<value>}},"notes":{"plugins.<plugin-id>.<key>":"<one sentence why>"}}',
  "Use only plugin ids and keys that appear below. Keep value types exactly (numbers stay numbers, booleans stay booleans).",
  "If you do not know what a key does, say so instead of guessing.",
].join("\n");

export function suggestPlugins(message: string, installed: readonly PluginInfo[]): string[] {
  const m = message.toLowerCase();
  return installed
    .filter((p) => [p.id, p.id.replace(/-/g, " "), p.name].some((s) => s.length >= 3 && m.includes(s.toLowerCase())))
    .map((p) => p.id);
}

export function buildContext(input: { installed: readonly PluginInfo[]; selected: ReadonlyArray<{ id: string; text: string | null }> }): BuiltContext {
  const redacted: string[] = [];
  const unreadable: string[] = [];
  const parts = ["## Installed plugins", ...input.installed.map((p) => `- ${p.id}: ${p.name}`), "", "## Settings"];
  for (const s of input.selected) {
    parts.push(`### plugins.${s.id}`);
    if (s.text === null) { parts.push("(no settings file yet)"); continue; }
    let parsed: Json;
    try { parsed = JSON.parse(s.text) as Json; } catch { unreadable.push(s.id); parts.push("(settings file is not valid JSON)"); continue; }
    const r = redactFields(parsed, { text: SECRET_REDACT_RULES });
    for (const p of r.redacted) redacted.push(`plugins.${s.id}.${p}`);
    parts.push(`${FENCE}json`, JSON.stringify(r.value, null, 2), FENCE);
  }
  return { system: SYSTEM_PROMPT, context: parts.join("\n"), redacted, unreadable };
}

/** Nur geschlossene Blöcke: ein abgebrochener Stream liefert keinen halben Vorschlag (Erkennung: `profile-fence.ts`). */
export function extractProfileBlocks(answer: string): Array<{ raw: string; result: ParseResult }> {
  return findProfileFences(answer).filter((f) => f.closed).map((f) => ({ raw: f.body.trim(), result: parseProfile(f.body.trim()) }));
}

/** Alle `settings-profile`-Blöcke einer Notiz in Reihenfolge; `number` zählt ab 1 über alle Zäune, auch die ungültigen (`block=` am CLI). `result` ist `null`, solange der Zaun offen ist. */
export function profileBlocksOfNote(noteText: string): Array<{ number: number; start: number; end: number; result: ParseResult | null }> {
  return findProfileFences(noteText).map((f, i) => ({ number: i + 1, start: f.start, end: f.end, result: f.closed ? parseProfile(f.body.trim()) : null }));
}

/** Das Profil für „Apply profile in this note…“: der gültige Block, in dem die Zeile steht, sonst der erste; ohne Cursor (`null`, Lesemodus) der erste. */
export function profileAt(noteText: string, line: number | null): SettingsProfile | null {
  const valid = profileBlocksOfNote(noteText).flatMap((b) => (b.result?.ok ? [{ start: b.start, end: b.end, profile: b.result.profile }] : []));
  return (valid.find((b) => line !== null && line >= b.start && line < b.end) ?? valid[0])?.profile ?? null;
}

/** Der jüngste gültige Vorschlag des Chats: letzter Block der letzten fertigen Antwort, die einen trägt (laufende und gescheiterte zählen nicht, wie unter der Antwort selbst). */
export function latestSuggestion(history: ChatHistory): SettingsProfile | null {
  for (let i = history.entries.length - 1; i >= 0; i--) {
    const e = history.entries[i];
    if (e?.kind !== "assistant" || e.state !== "done") continue;
    for (const b of extractProfileBlocks(e.text).reverse()) if (b.result.ok) return b.result.profile;
  }
  return null;
}
