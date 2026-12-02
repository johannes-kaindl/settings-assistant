import { Plugin } from "obsidian";
import { mountSettingsAssistant } from "./vendor/kit-app/settings-assistant";

/** Alles Fachliche liegt im Kit (`obsidian-kit` `src/apps/settings-assistant/`, vendort unter `src/vendor/kit-app/`); dieses Plugin ruft nur den Einstieg. Die Anbieter-API v1 (`api`, docs/API.md) hängt der Einstieg ans Plugin-Objekt. */
export default class SettingsAssistantPlugin extends Plugin {
  async onload(): Promise<void> {
    await mountSettingsAssistant(this);
  }
}
