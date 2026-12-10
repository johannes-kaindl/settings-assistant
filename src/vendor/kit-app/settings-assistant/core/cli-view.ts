// vendored from obsidian-kit@0.144.0, src/apps/settings-assistant/core/cli-view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Was eine Antwort am CLI von Einstellungen zeigen darf. Strenger als die Prüfzeilen und die Anbieter-API, weil der Umschlag kein Geheimnis tragen darf: Ein Feld mit geheimem Namen wird weggelassen
 *  (nicht geschwärzt stehen gelassen, der Vertrag lehnt jeden Text unter so einem Namen ab), Schlüssel und Adressen mit Zugangsdaten in harmlosen Feldern werden ausgeblendet.
 *  `broad` nimmt zusätzliche Namen dazu (`key`, `passphrase`, `webhook`, `privatekey` …); für `hotkeys.json` ist es aus, dort heißt die Taste `key`.
 *  Grenze: Namen und Textmuster. Ein Geheimnis unter harmlosem Namen ohne erkennbares Muster (etwa im Pfad einer Adresse unter `url`) bleibt stehen, wie in der Anbieter-API. */
import { isSecretValue, redactText, SECRET_REDACT_RULES } from "../../../kit/redact";
import { cliSecretName } from "../../../kit/cli-contract";
import { REDACTED_NAME } from "./reconcile";
import { isPlainObject, type Json } from "./types";

const EXTRA_WORDS: readonly string[] = ["passwd", "passphrase", "pwd", "bearer", "webhook", "webhooks", "jwt", "dsn", "pat", "otp", "totp"];
const ALONE: readonly string[] = ["key", "keys", "pin", "pass", "salt"];
const GLUED = /(?:private|access|signing|encryption|master|client|license|ssh|gpg)[_-]?keys?/i;
const BLANK = "[redacted]";
const USERINFO = /(\/\/)[^\s/?#@]+@/g;
const QUERY = /([?&#])([^?&#=\s]{1,64})=([^&#\s]+)/g;
const QUERY_NAME = /key|token|secret|passw|pwd|auth|sig/i;

/** Sagt der Feldname, dass sein Wert am CLI nicht erscheinen darf? */
export function cliHiddenName(name: string, broad: boolean): boolean {
  if (cliSecretName(name)) return true;
  if (!broad) return false;
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== "");
  return words.some((w) => EXTRA_WORDS.includes(w)) || (words.length === 1 && ALONE.includes(words[0] ?? "")) || GLUED.test(name);
}

/** Ein Text ohne Schlüssel (Kit-Textregeln) und ohne Zugangsdaten in Adressen. */
export function cliSafeText(text: string): string {
  return redactText(text, SECRET_REDACT_RULES).text
    .replace(USERINFO, `$1${BLANK}@`)
    .replace(QUERY, (hit, lead: string, name: string) => (QUERY_NAME.test(name) ? `${lead}${name}=${BLANK}` : hit));
}

const carries = (v: Json): boolean => (typeof v === "string" ? v.length > 0 : typeof v === "object" && v !== null);

export interface CliView {
  value: Json;
  /** Punkt-Pfade, die weggelassen oder ausgeblendet wurden; nie Werte. */
  withheld: string[];
}

export function cliSafeValue(value: Json, broad: boolean): CliView {
  const withheld: string[] = [];
  const walk = (v: Json, path: string[]): Json => {
    if (typeof v === "string") {
      const safe = cliSafeText(v);
      if (safe !== v) withheld.push(path.join("."));
      return safe;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, [...path, String(i)]));
    if (!isPlainObject(v)) return v;
    const out: { [k: string]: Json } = {};
    for (const [k, x] of Object.entries(v)) {
      const name = cliSafeText(k);
      // Ein Schlüsselname, der selbst ein Geheimnis ist (eine Zuordnung je Token), fällt samt Inhalt weg.
      // `REDACTED_NAME`: die Anbieter-API hat den Namen schon ersetzt, bevor er hier ankommt.
      if (name !== k || REDACTED_NAME.test(k) || isSecretValue(k, x) || (cliHiddenName(k, broad) && carries(x))) { withheld.push([...path, name].join(".")); continue; }
      // defineProperty statt Zuweisung: ein geparster Schlüssel "__proto__" bleibt Datum.
      Object.defineProperty(out, k, { value: walk(x, [...path, k]), enumerable: true, writable: true, configurable: true });
    }
    return out;
  };
  const safe = walk(value, []);
  return { value: safe, withheld };
}

/** Eine Prüfzeile, wie sie die Anbieter-API ausgibt (`toApiRow`). */
export interface CliRowIn { target: string; path: string; status: string; current?: Json; desired?: Json; note?: string }

/** Die Zeile am CLI. Muss an `current` oder `desired` etwas ausgeblendet werden, wird aus ihr eine Geheimzeile ohne Werte, Notiz und Vergleich:
 *  „gleich“ oder „ändert sich“ verriete sonst, ob ein geratener Wert stimmt. */
export function cliSafeRow(row: CliRowIn, segments: readonly string[], broad: boolean): CliRowIn {
  const bare: CliRowIn = { target: cliSafeText(row.target), path: cliSafeText(row.path), status: "secret" };
  if (row.status === "secret" || bare.target !== row.target || bare.path !== row.path) return bare;
  const values = [row.current, row.desired].filter((v): v is Json => v !== undefined);
  if (segments.some((s) => cliHiddenName(s, broad)) && values.some(carries)) return bare;
  if (values.some((v) => cliSafeValue(v, broad).withheld.length > 0)) return bare;
  return { ...row, ...(row.note !== undefined ? { note: cliSafeText(row.note) } : {}) };
}
