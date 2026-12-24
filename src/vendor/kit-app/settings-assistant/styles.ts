// vendored from obsidian-kit@0.164.6, src/apps/settings-assistant/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { DROPDOWN_MEASURE_CSS } from "../../kit-obsidian/dropdown-measure";
import { KODA_HANDOFF_CSS } from "../../kit-obsidian/koda-handoff";
/** Eigene Regeln von Settings Assistant (Präfix `sa-`, nur Theme-Variablen, UI-STANDARD §3). Das Plugin schreibt den Text in seine `styles.css`, vor die Kit-Bausteine. Reines Literal. */
export const SETTINGS_ASSISTANT_CSS = DROPDOWN_MEASURE_CSS + KODA_HANDOFF_CSS + `
/* Nur Theme-CSS-Variablen (UI-STANDARD). Praefix sa-. Kein !important. */

.sa-group { margin-bottom: var(--size-4-3); }
.sa-group-title { margin: 0 0 var(--size-4-1); font-size: var(--font-ui-medium); }
.sa-group-reload { color: var(--text-warning); font-size: var(--font-ui-smaller); margin-bottom: var(--size-4-1); }
.sa-rows { display: flex; flex-direction: column; gap: var(--size-4-2); }
.sa-row { padding: var(--size-4-1) var(--size-4-2); border-radius: var(--radius-s); background: var(--background-secondary); }
.sa-row-head { display: flex; align-items: center; gap: var(--size-4-2); }
.sa-row-icon { color: var(--text-muted); }
.sa-row.is-change .sa-row-icon { color: var(--text-accent); }
.sa-row.is-same .sa-row-icon { color: var(--text-success); }
.sa-row.is-not-installed .sa-row-icon,
.sa-row.is-unreadable .sa-row-icon,
.sa-row.is-number-loss .sa-row-icon,
.sa-row.is-shape-conflict .sa-row-icon { color: var(--text-warning); }
.sa-row-path { font-family: var(--font-monospace); font-size: var(--font-ui-small); word-break: break-all; }
.sa-row-status { color: var(--text-muted); font-size: var(--font-ui-smaller); }
.sa-row-values { font-family: var(--font-monospace); font-size: var(--font-ui-smaller); word-break: break-all; }
.sa-row-note { color: var(--text-muted); font-size: var(--font-ui-smaller); font-style: italic; }
.sa-empty { color: var(--text-faint); font-size: var(--font-ui-small); }
.sa-profile { display: flex; flex-direction: column; gap: var(--size-4-2); padding: var(--size-4-2); border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m); }
.sa-profile-title { margin: 0; font-size: var(--font-ui-medium); }
.sa-profile-error { color: var(--text-error); font-size: var(--font-ui-small); }
.sa-profile-unknown { color: var(--text-warning); font-size: var(--font-ui-smaller); }
.sa-apply { align-self: flex-start; }

/* Eigene Regeln der Schnappschuss-Liste */
.sa-snapshots {
  width: 100%;
  box-sizing: border-box;
  padding: var(--size-4-3);
  background: var(--background-secondary);
  border-radius: var(--radius-m);
}
.sa-snapshots-hint { color: var(--text-muted); font-size: var(--font-ui-small); margin-bottom: var(--size-4-2); }
.sa-snapshots .okit-vlist { margin-bottom: 0; }
.sa-snapshots .okit-vlist-heading { font-size: var(--font-ui-small); font-weight: var(--font-semibold); color: var(--text-normal); }

/* Chat-Ansicht */
/* Der Wirt des Kit-Chatfensters braucht eine begrenzte Höhe, sonst rollt der Verlauf nicht (obsidian-kit chat-window, Fallen beim Übernehmen). */
.sa-chat-host { height: 100%; }

.sa-chat-block { display: flex; flex-direction: column; gap: var(--size-4-1); margin-top: var(--size-4-2); }
.sa-chat-block-note { display: flex; flex-direction: column; align-items: flex-start; gap: var(--size-4-1); }
.sa-chat-block-info { color: var(--text-muted); font-size: var(--font-ui-smaller); }
.sa-chat-block-info.is-error { color: var(--text-error); }
.sa-chat-raw { margin-top: var(--size-4-2); font-size: var(--font-ui-smaller); color: var(--text-muted); }
.sa-chat-raw > summary { cursor: var(--cursor); color: var(--text-muted); min-height: var(--size-4-6); padding-block: var(--size-2-2); box-sizing: border-box; }
.sa-chat-raw-text { max-height: 16em; overflow: auto; white-space: pre-wrap; background: var(--background-secondary); padding: var(--size-4-2); }
.sa-chat-sent { margin-top: var(--size-4-2); font-size: var(--font-ui-smaller); color: var(--text-muted); }
.sa-chat-sent > summary { cursor: var(--cursor); color: var(--text-muted); min-height: var(--size-4-6); padding-block: var(--size-2-2); box-sizing: border-box; }
.sa-chat-sent-label { margin-top: var(--size-4-1); color: var(--text-muted); }
/* Mobil ist die Tippfläche so groß wie Obsidians eigene Knöpfe (--input-height, 44 px). */
.is-mobile .sa-chat-raw > summary { min-height: var(--input-height); padding-block: var(--size-4-3); }
.is-mobile .sa-chat-sent > summary { min-height: var(--input-height); padding-block: var(--size-4-3); }
.sa-chat-prompt { max-height: 16em; overflow: auto; white-space: pre-wrap; background: var(--background-secondary); padding: var(--size-4-2); }
/* Plugin-Chips und „Plugin hinzufügen…“ stehen immer in einer Zeile (Daumen-Test Welle 29, Kriterium c): die Chips kürzen ihre Namen, die Auswahl behält ihren Platz, und was die Zeile nicht fasst, rollt waagerecht. */
.sa-chat-chips { display: flex; flex-wrap: nowrap; align-items: center; gap: var(--size-4-1); overflow-x: auto; }
.sa-chat-chips:empty { display: none; }
.sa-chip { flex: 0 1 auto; align-self: center; min-width: 5em; display: inline-flex; align-items: center; gap: var(--size-4-1); padding: 0 var(--size-4-1) 0 var(--size-4-2); border-radius: var(--radius-m); background: var(--background-modifier-hover); font-size: var(--font-ui-smaller); }
/* Auf dem Handy ist der Chip so hoch wie das Dropdown daneben (Obsidians Eingabehöhe): gleiche Pillen auf einer Mittellinie, und das × trifft man mit dem Daumen. */
.is-mobile .sa-chip { min-height: var(--input-height); }
.sa-chip-remove { flex: 0 0 auto; padding: 0; }
.sa-chip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sa-chip-add { flex: 0 0 auto; max-width: 60%; }
/* Plugins (n): bei offener Tastatur am Handy steht die Chip-Zeile hinter einem Knopf in der Knopfreihe (neben Neu und Verlauf), ein Tipp klappt sie auf (Entscheidung Johannes 2026-11-03: gemessen kostete die Zeile 52 px,
   dem Chat blieben bei 508 px Fensterhöhe 6,7 statt gut 9 Zeilen). Die Tastatur ist offen, solange die Eingabe den Fokus hat (die Klasse sa-kbd-open am Chat-Stamm setzt ein Fokus-Handler; :has meldet der Store-Scanner); auf dem Desktop und bei geschlossener Tastatur bleibt alles wie es war. */
.sa-chips-toggle { display: none; padding-inline: var(--size-4-3); font-size: var(--font-ui-smaller); }
.is-mobile .okit-chat.sa-kbd-open .sa-chips-toggle:not(.is-empty) { display: inline-flex; align-items: center; min-height: var(--input-height); }
.is-mobile .okit-chat.sa-kbd-open .sa-chat-chips:not(.is-open) { display: none; }
`;
