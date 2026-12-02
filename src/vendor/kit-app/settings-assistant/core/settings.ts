// vendored from obsidian-kit@0.117.0, src/apps/settings-assistant/core/settings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { EndpointConfig } from "../../../kit/endpoint_config";
import type { EndpointChoice } from "../../../kit/endpoint-source";
import { DEFAULT_GFS_POLICY, type GfsPolicy } from "../../../kit/rotation";
import { loadLlmSettings } from "../../../kit/llm-settings";
import { DEFAULT_REQUEST_SETTINGS, type RequestSettings } from "../../../kit/sampling-profiles";
import { mergeSettings } from "../../../kit/settings";
import { isPlainObject as isObj } from "../../../kit/settings_schema";

export interface SettingsAssistantSettings {
  retention: GfsPolicy;
  endpoints: EndpointConfig[];
  endpointChoice: EndpointChoice;
  request: RequestSettings;
  /** Ordner der vergangenen Chats im Vault (leer = `<Plugin-Name>/Chats`); der Speicher prüft ihn. */
  chatFolder: string;
  /** Wie viele vergangene Chats bleiben (0 bis 500; 0 = kein Verlauf). Vorgabe 0 = Verlauf aus (Entscheidung Johannes 2026-11-01); das Kit schlüge 50 vor (`DEFAULT_CHAT_KEEP`), `tests/settings.test.ts` hält den Unterschied fest. */
  chatKeep: number;
}

export const DEFAULT_SETTINGS: SettingsAssistantSettings = {
  retention: DEFAULT_GFS_POLICY,
  endpoints: [],
  endpointChoice: {},
  request: DEFAULT_REQUEST_SETTINGS,
  chatFolder: "",
  chatKeep: 0,
};


/** Aufbewahrungswert: ganze Zahl ≥ 0 (0 heißt „keine“); alles andere fällt auf den Default des Feldes zurück. */
export function isValidRetentionValue(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function loadRetention(raw: unknown): GfsPolicy {
  const r = isObj(raw) ? raw : {};
  const pick = (k: keyof GfsPolicy): number => (isValidRetentionValue(r[k]) ? r[k] : DEFAULT_GFS_POLICY[k]);
  return { today: pick("today"), days: pick("days"), weeks: pick("weeks"), months: pick("months") };
}

/** Werte prüfen, nicht durchreichen; unbekannte Felder bleiben erhalten (Spec § 12). Endpunkt-Zeilen, Wahl und Anfrage-Block liest der
 *  Kit-Baustein `llm-settings`; was er verwirft, steht in `dropped` und wird in `main.ts` gemeldet (CORE-DATA-01).
 *  Migration: das frühere globale Modell `localModel` wandert einmalig in die Endpunkt-Zeilen ohne eigenes Modell. Der Altschlüssel muss
 *  aus dem Ergebnis verschwinden — `...merged` trägt ihn sonst bei jedem Start wieder mit, und die Migration füllte eine bewusst geleerte
 *  Zeile erneut auf. Gespeichert wird in `main.ts`, wenn er dastand. */
export function loadSettingsChecked(raw: unknown): { settings: SettingsAssistantSettings; dropped: string[] } {
  const merged = mergeSettings(DEFAULT_SETTINGS, raw) as SettingsAssistantSettings & Record<string, unknown>;
  const { localModel: _legacyModel, ...rest } = merged;
  const { llm, dropped } = loadLlmSettings(raw, { choice: "endpointChoice", legacyModel: "localModel" }, { defaultEndpoints: [] });
  return {
    settings: { ...rest, retention: loadRetention(merged.retention), endpoints: llm.endpoints, endpointChoice: llm.choice, request: llm.request },
    dropped,
  };
}

export function loadSettings(raw: unknown): SettingsAssistantSettings {
  return loadSettingsChecked(raw).settings;
}
