// vendored from obsidian-kit@0.136.0, src/apps/settings-assistant/core/shared-values.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { debounced, type DebounceTimers } from "../../../kit/debounce";
import { cleanSharedValue, isSharedSettingKey, SHARED_SETTING_KEYS, type SharedSettingKey } from "../../../kit/shared-settings";

/** Die Anbieter-Seite der gemeinsamen Werte (`pure/shared-settings`): liefert nur Schlüssel der Positivliste, geprüft, und meldet Änderungen.
 *  Gelesen wird bei jedem Aufruf aus den Einstellungen; gemeldet wird erst nach {@link SHARED_ANNOUNCE_MS} Ruhe und nur, wenn sich der geprüfte Wert wirklich geändert hat
 *  (das Feld speichert bei jedem Tastendruck, ein Abnehmer soll nicht je Buchstabe neu lesen). */

export const SHARED_ANNOUNCE_MS = 400;

export type SharedStored = Record<SharedSettingKey, string>;

export interface SharedValues {
  /** Der gemeinsame Wert; `null` für einen nicht gesetzten, unbrauchbaren oder nicht teilbaren Schlüssel. */
  get(key: string): string | null;
  subscribe(key: string, cb: (value: string | null) => void): () => void;
  /** Nach dem Speichern rufen. */
  changed(): void;
  dispose(): void;
}

export function createSharedValues<H>(read: () => SharedStored, timers: DebounceTimers<H>, onError: (e: unknown) => void): SharedValues {
  const get = (key: string): string | null => (isSharedSettingKey(key) ? cleanSharedValue(key, read()[key]) : null);
  const known = new Map<SharedSettingKey, string | null>(SHARED_SETTING_KEYS.map((k) => [k, get(k)]));
  const listeners = new Map<SharedSettingKey, Set<(value: string | null) => void>>();
  const announce = debounced(() => {
    for (const key of SHARED_SETTING_KEYS) {
      const now = get(key);
      if (now === known.get(key)) continue;
      known.set(key, now);
      for (const cb of [...(listeners.get(key) ?? [])]) {
        try { cb(now); } catch (e) { onError(e); } // ein Abnehmer, der wirft, nimmt den anderen nichts
      }
    }
  }, SHARED_ANNOUNCE_MS, timers);
  return {
    get,
    subscribe(key, cb) {
      if (!isSharedSettingKey(key) || typeof cb !== "function") return () => {};
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      set.add(cb);
      return () => { set.delete(cb); };
    },
    changed() { announce.schedule(); },
    dispose() { announce.dispose(); listeners.clear(); },
  };
}
