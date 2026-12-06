// vendored from obsidian-kit@0.136.0, src/apps/settings-assistant/obsidian/restore-modal.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Dialog „Schnappschuss zurückholen“: der Kit-Baustein `run-restore-modal` (bis Welle 42 stand er hier und ist von hier ins Kit gezogen) mit den Texten dieser App.
import type { App } from "obsidian";
import { t } from "../../../kit/i18n";
import { openRunRestoreModal } from "../../../kit-obsidian/run-restore-modal";
import { tn } from "../core/plural";
import type { RestoreRow } from "./apply-service";

export function openRestoreModal(app: App, rows: RestoreRow[]): Promise<Set<string> | null> {
  return openRunRestoreModal(app, rows, {
    strings: {
      title: t("restore.title"),
      cancel: t("modal.cancel"),
      apply: (n) => tn("restore.apply", n),
      select: (path) => t("restore.select", path),
      state: { restore: t("restore.state.restore"), changed: t("restore.state.changed"), unverified: t("restore.state.unverified") },
    },
  });
}
