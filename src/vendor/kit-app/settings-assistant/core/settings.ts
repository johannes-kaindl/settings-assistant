// vendored from obsidian-kit@0.164.6, src/apps/settings-assistant/core/settings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import type { EndpointConfig } from "../../../kit/endpoint_config";
import type { EndpointChoice } from "../../../kit/endpoint-source";
import type { ChatInputPosition } from "../../../kit-obsidian/chat-input-settings";
import { SHARED_SETTING_KEYS } from "../../../kit/shared-settings";
import type { SharedStored } from "./shared-values";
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
  /** Eingabe des Chat-Fensters (Kit `chat-input-settings`, Schlüssel wie in vault-rag): wo sie sitzt, und ob Enter sendet oder eine neue Zeile macht. */
  chatInputPosition: ChatInputPosition;
  enterSends: boolean;
  /** Gemeinsame Werte für andere Plugins (`pure/shared-settings`), so gespeichert wie getippt; geprüft wird beim Herausgeben. */
  shared: SharedStored;
}

export const DEFAULT_SETTINGS: SettingsAssistantSettings = {
  retention: DEFAULT_GFS_POLICY,
  endpoints: [],
  endpointChoice: {},
  request: DEFAULT_REQUEST_SETTINGS,
  chatFolder: "",
  chatKeep: 0,
  // Wie `CHAT_INPUT_DEFAULTS` des Kits (`tests/apps/settings-assistant/chat-input.test.ts` hält sie gleich); der Wert selbst käme über eine Datei, die `obsidian` lädt.
  chatInputPosition: "bottom",
  enterSends: true,
  shared: { themesFolder: "", outputDestination: "", outputFolder: "", settingsLayout: "" },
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

/** Nur die Schlüssel der Positivliste, als Text so wie gespeichert; was kein Text ist, wird gemeldet (CORE-DATA-01). */
function loadShared(raw: unknown): { shared: SharedStored; dropped: string[] } {
  const r = isObj(raw) && isObj(raw.shared) ? raw.shared : {};
  const shared = { ...DEFAULT_SETTINGS.shared };
  const dropped: string[] = [];
  for (const key of SHARED_SETTING_KEYS) {
    const v = r[key];
    if (typeof v === "string") shared[key] = v;
    else if (v !== undefined) dropped.push(`shared.${key}`);
  }
  return { shared, dropped };
}

/** Eingabe des Chat-Fensters: ein fehlender Wert ist die Vorgabe, ein ungültiger auch, wird aber gemeldet (CORE-DATA-01). */
function loadChatInput(raw: unknown): { input: Pick<SettingsAssistantSettings, "chatInputPosition" | "enterSends">; dropped: string[] } {
  const r = isObj(raw) ? raw : {};
  const input = { chatInputPosition: DEFAULT_SETTINGS.chatInputPosition, enterSends: DEFAULT_SETTINGS.enterSends };
  const dropped: string[] = [];
  if (r.chatInputPosition === "top" || r.chatInputPosition === "bottom") input.chatInputPosition = r.chatInputPosition;
  else if (r.chatInputPosition !== undefined) dropped.push("chatInputPosition");
  if (typeof r.enterSends === "boolean") input.enterSends = r.enterSends;
  else if (r.enterSends !== undefined) dropped.push("enterSends");
  return { input, dropped };
}

/** Werte prüfen, nicht durchreichen; unbekannte Felder bleiben erhalten (Spec § 12). Endpunkt-Zeilen, Wahl und Anfrage-Block liest der
 *  Kit-Baustein `llm-settings`; was er verwirft, steht in `dropped` und wird in `main.ts` gemeldet (CORE-DATA-01).
 *  Migration: das frühere globale Modell `localModel` wandert einmalig in die Endpunkt-Zeilen ohne eigenes Modell. Der Altschlüssel muss
 *  aus dem Ergebnis verschwinden — `...merged` trägt ihn sonst bei jedem Start wieder mit, und die Migration füllte eine bewusst geleerte
 *  Zeile erneut auf. Gespeichert wird in `main.ts`, wenn er dastand. */
/** Bewusst nicht `validateSettings` (code-kit): die Endpunkte, gemeinsamen Werte und Chat-Felder haben eigene Lader, die Verworfenes benennen (`dropped`). */
export function loadSettingsChecked(raw: unknown): { settings: SettingsAssistantSettings; dropped: string[] } {
  const merged = mergeSettings(DEFAULT_SETTINGS, raw) as SettingsAssistantSettings & Record<string, unknown>;
  const { localModel: _legacyModel, ...rest } = merged;
  const { llm, dropped } = loadLlmSettings(raw, { choice: "endpointChoice", legacyModel: "localModel" }, { defaultEndpoints: [] });
  const shared = loadShared(raw);
  const chat = loadChatInput(raw);
  return {
    settings: { ...rest, ...chat.input, retention: loadRetention(merged.retention), endpoints: llm.endpoints, endpointChoice: llm.choice, request: llm.request, shared: shared.shared },
    dropped: [...dropped, ...shared.dropped, ...chat.dropped],
  };
}

export function loadSettings(raw: unknown): SettingsAssistantSettings {
  return loadSettingsChecked(raw).settings;
}
