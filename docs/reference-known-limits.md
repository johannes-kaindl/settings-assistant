---
plugin: settings-assistant
bereich: reference
summary: "API keys, also those of the local endpoint list used without the LLM Endpoint Manager, are kept in Obsidian's secret storage."
---

# Known limits

## Version 1 scope

- **Writable:** `plugins/<id>/data.json` of other plugins, and `hotkeys.json`. Nothing else.
- **Read, not written:** `app.json`, `appearance.json`, `core-plugins.json` and `community-plugins.json`. A profile may name them; the rows read **read-only in this version** and nothing is silently dropped.
- **Not planned in the plugin:** appearance and CSS (themes and snippets).
- **Never written:** the plugin's own `data.json`, because reloading itself in the middle of an apply would close its own interface. The plugin never switches itself off or on.
- **Secrets are not transferred.** See [Why secrets are left out](explanation-secrets.md) for the rule and for what it cannot see.

## The chat

- The open conversation lives in memory; if you switch the history on (**Chats to keep** above 0; the default is 0, off) each round is also filed as a `.json` file in the past-chats folder of your vault, and a chat closed with **New chat** can be opened again from the history button. The file holds what the window shows, including the **Sent context**, and it sits in your vault, so a sync or publish of the vault takes it along (see [Why secrets are left out](explanation-secrets.md#where-the-rule-stops)). Whether Obsidian Sync carries `.json` files of a vault is not measured. The past-chats list was tried on the desktop file adapter only, not on the mobile adapter. To keep a proposal as a note, use **Save as profile note**.
- The model knows a key only by its name. The rows catch invented keys, not misunderstood ones. The plugin's documentation is not part of the context.
- The chat needs a reachable endpoint. It is built to run on mobile. It was measured in Obsidian's mobile emulation on the desktop: the controls stay reachable with a long history on a 390 × 844 and a 320 × 568 screen, the plugin loads without console errors, and the key comes from the secret storage. On a phone the chat opens as a tab in the main area. Measured in Obsidian's mobile emulation (390 × 844 and, with the keyboard open, 390 × 508, set the way an iPhone reports it: Obsidian shrinks its app container and sets the safe-area variable to the keyboard height): with the keyboard closed the chat ends just above Obsidian's floating navigation bar, with it open nothing is left empty between Send and the keyboard, the answer area shows about nine lines on the 390 × 508 container (about ten on 390 × 546) because the plugin row hides behind a **Plugins (n)** button in the row next to New while the keyboard is open (one tap shows it again), and with the keyboard closed the plugin chips and the plugin dropdown stand in one line. On an iPhone the library's test view showed that the navigation bar stays in the document but sits behind the keyboard and that the window does not shrink, only Obsidian's container; version 0.9.2 of this plugin ran on an iPhone on 2026-10-28 (the buttons were large enough to hit). Touch scrolling, the network path to an endpoint on your local network and the secret storage on the phone have not been tried on a device, and the current build has not been measured there, so these are still open.

## Applying

- Only one apply or restore runs at a time, including calls through the API.
- A plugin that is switched on is switched off, written and switched on again, so its open views close. A plugin that is switched off is only written.
- On an error the run stops; it does not roll back on its own.
- Number-like keys such as `"10"` are sorted to the front of an object by JavaScript when they are inserted into a file. Obsidian's own settings do not have such keys today.

## Snapshots

- The snapshot list in the settings (a vendored list component) marks its entries `aria-pressed="false"` although they act as buttons. A fix is tracked in the shared component library; until then it stays so.
- The snapshot copies the file as it is, secrets included (see [Why secrets are left out](explanation-secrets.md#where-the-rule-stops)).

## Endpoint keys

API keys, also those of the local endpoint list used without the LLM Endpoint Manager, are kept in Obsidian's secret storage. Existing plaintext keys are moved there at the first start and removed from `data.json`. The plugin requires Obsidian 1.15.1 or newer; where secret storage is missing, a plaintext key would remain until it can be migrated.
