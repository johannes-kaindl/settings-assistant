// vendored from obsidian-kit@0.159.2, src/apps/settings-assistant/core/cli-view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Die Prüfzeile am CLI; Namen, Texte und Werte filtert code-kit `cli-safe`. Was eine Antwort am CLI von Einstellungen zeigen darf. Strenger als die Prüfzeilen und die Anbieter-API, weil der Umschlag kein Geheimnis tragen darf: Ein Feld mit geheimem Namen wird weggelassen
 *  (nicht geschwärzt stehen gelassen, der Vertrag lehnt jeden Text unter so einem Namen ab), Schlüssel und Adressen mit Zugangsdaten in harmlosen Feldern werden ausgeblendet.
 *  `broad` nimmt zusätzliche Namen dazu (`key`, `passphrase`, `webhook`, `privatekey` …); für `hotkeys.json` ist es aus, dort heißt die Taste `key`.
 *  Grenze: Namen und Textmuster. Ein Geheimnis unter harmlosem Namen ohne erkennbares Muster (etwa im Pfad einer Adresse unter `url`) bleibt stehen, wie in der Anbieter-API. */
import { cliHiddenName, cliSafeText, cliSafeValue } from "../../../kit/cli-safe";
import type { Json } from "./types";

const carries = (v: Json): boolean => (typeof v === "string" ? v.length > 0 : typeof v === "object" && v !== null);

/** Eine Prüfzeile, wie sie die Anbieter-API ausgibt (`toApiRow`). */
export interface CliRowIn { target: string; path: string; status: string; current?: Json; desired?: Json; note?: string }

/** Die Zeile am CLI. Muss an `current` oder `desired` etwas ausgeblendet werden, wird aus ihr eine Geheimzeile ohne Werte, Notiz und Vergleich:
 *  „gleich“ oder „ändert sich“ verriete sonst, ob ein geratener Wert stimmt. */
export function cliSafeRow(row: CliRowIn, segments: readonly string[], broad: boolean): CliRowIn {
  const bare: CliRowIn = { target: cliSafeText(row.target), path: cliSafeText(row.path), status: "secret" };
  if (row.status === "secret" || bare.target !== row.target || bare.path !== row.path) return bare;
  const values = [row.current, row.desired].filter((v): v is Json => v !== undefined);
  if (segments.some((s) => cliHiddenName(s, broad)) && values.some(carries)) return bare;
  if (values.some((v) => cliSafeValue(v, { broad }).withheld.length > 0)) return bare;
  return { ...row, ...(row.note !== undefined ? { note: cliSafeText(row.note) } : {}) };
}
