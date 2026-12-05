// vendored from obsidian-kit@0.132.0, src/apps/settings-assistant/core/plural.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { t } from "../../../kit/i18n";

/** Zahlenrichtiger Text: waehlt `<key>.one` bei n === 1, sonst `<key>.many`; {0} ist n. */
export function tn(key: string, n: number): string {
  return t(n === 1 ? `${key}.one` : `${key}.many`, n);
}
