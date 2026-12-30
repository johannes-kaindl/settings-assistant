# Security Policy

## Supported Versions

Security updates are provided for the most recently released version of Settings Assistant. Older versions do not receive backported fixes; please update to the latest release.

## Reporting a Vulnerability

Please do **not** report security vulnerabilities through public issues. Report them privately by email to **code@jkaindl.de** (PGP-encrypted mail is welcome). You will receive a prompt acknowledgement and updates as the fix progresses.

## Data Handling / Scope

Settings Assistant reads and changes the settings of other plugins. It has no account and no telemetry:

- **What it changes:** the `data.json` of other plugins and `hotkeys.json`, after a dialog that shows every change. It does not change its own settings this way and does not install, enable or disable plugins.
- **Recognised secrets are left out** of profiles, the chat context, saved notes and the plugin API. Recognition works by field name and by the shape of a key. A secret under a harmless name without a known pattern is **not** recognised.
- **Snapshots contain secrets.** Before each write the affected files are copied unchanged into the `snapshots` folder of the plugin, so that you can go back. If your configuration folder is synced or in a git repository, they go along.
- **What the chat sends, and when:** when you send a message, your question, the conversation, the list of installed plugins and the settings of the plugins you selected, without the recognised secrets. It goes to the endpoint you chose. If that endpoint is not available, nothing is sent and no other steps in. On "automatic" the first available endpoint is used; with the LLM Endpoint Manager plugin this can be a Claude (Anthropic API) entry. At start and when the endpoints change, the plugin checks which endpoint answers.
- **Keys.** An API key you enter in the plugin's own endpoint list is kept in the Obsidian keychain, not in `data.json`. A key is sent only over `https` or to your own machine; plain `http` to another device needs a switch on that endpoint. A key belongs to the server it was entered for: if the address of an entry changes to another host, port or protocol (also through sync), the key is not sent there until you allow it in that row.
- **A model answer cannot change anything by itself.** A suggested profile is checked and shown in the same dialog, and you apply it.
- **Chats are kept in memory.** Saving them as files in the vault is off by default.
- **Other installed plugins** can read settings without the recognised secrets through the plugin API and suggest changes; writing always opens the dialog.

If you have questions about the plugin's data handling beyond what is described here, the same private contact applies.
