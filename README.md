# Settings Assistant

> 🇬🇧 English · [🇩🇪 Deutsch](https://github.com/johannes-kaindl/settings-assistant/blob/main/README.de.md)

**Change plugin settings and hotkeys through reviewed profiles or an LLM chat — recognised secrets left out, a diff before applying, and snapshots to roll back.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](https://github.com/johannes-kaindl/settings-assistant/blob/main/LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](https://github.com/johannes-kaindl/settings-assistant/blob/main/LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/settings-assistant?label=release)](https://github.com/johannes-kaindl/settings-assistant/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.16.2%2B%20·%20desktop%20%26%20mobile-7c3aed)

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/hero-clip.webp" width="800" alt="The settings chat proposes two changes for an example plugin with old and new values; Apply 2 changes is clicked in the chat and again in the confirm dialog, then a note shows bigger text and highlighted headings"></p>

Ask the settings chat for a change, check old and new value, then confirm. The wait for the model is shortened here: it took 13.8 s in this recording, while other renders ran on the same machine (`qwen/qwen4-35b-a3b` in LM Studio). “Reading Comfort” is an example plugin made for this recording; you will not find it in the community store.

Settings live in JSON files inside your configuration folder, and changing them by hand is easy to get wrong and hard to undo. Settings Assistant puts a review step in between: you describe the change as a profile (or ask the chat to draft one), the plugin compares it with the current state, shows every difference, and writes only what you tick — after saving a snapshot you can restore later.

## What it does

- **Profiles as notes.** A fenced block with the language `settings-profile` holds the settings you want. In reading view it shows a live comparison with the current state and an apply button. The same profile applied in another vault brings two vaults in line.
- **A diff before every apply.** Each key becomes a check row: will change, already set, key not found, plugin not installed, and so on. Rows that would change something are ticked, everything else is not. Nothing is written until you confirm. Restoring a snapshot lists the affected files and whether they changed since, not the values.
- **Recognised secrets are left out.** Values under names like `apiKey`, `token`, `password` or `authorization`, and text that looks like a key or token (`sk-…`, `AKIA…`, `Bearer …`) in any field, are left out of profiles, chat context, saved notes and the API. They appear as a locked row with a button to the plugin's own settings. Recognition goes by field name and key shape, so a secret under a harmless name without a recognisable pattern is not caught. Snapshots copy a file unchanged, secrets included, and stay in your configuration folder; see [Why secrets are left out](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/explanation-secrets.md#where-the-rule-stops).
- **Snapshots and undo.** Before any write the affected files are saved. The command **Undo last apply** and the snapshot list in the settings restore them, with a per-file check whether the file changed since.
- **A settings chat.** A chat with your model, local by default (in the sidebar, on a phone as a tab) drafts a profile from a question. Under each question you see the plugins, the withheld keys, the endpoint and the full prompt with the settings, your current question and the earlier turns of the conversation that are sent along. You also see the raw profile block. The chat never writes by itself. Past chats are filed in your vault and can be opened again (on by default; set **Chats to keep** to 0 to turn it off).
- **Chat input your way.** In the settings under **Chat input** you choose whether the input sits at the bottom or the top and whether Enter sends. The command **Toggle thinking** switches a model's thinking on and off, where the model allows it.
- **Hotkeys too.** Besides each plugin's `data.json`, version 1 can write `hotkeys.json`. The other Obsidian files can be read and appear as read-only rows.
- **For other plugins.** A small, versioned API offers redacted reading, a plan, and a write path with its own confirmation dialog. See [`docs/API.md`](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/API.md).
- **Model-agnostic, local by default.** No model name is hard-coded. Endpoints come from the LLM Endpoint Manager if it is installed, otherwise from a local list in the settings. API keys of that list are stored in Obsidian's secret storage, not in `data.json`.
- **Bilingual interface.** English is canonical; the interface follows Obsidian's display language and ships a full German translation.

## Requirements

- **Obsidian 1.16.2+** (desktop or mobile; the chat was measured in Obsidian's mobile emulation on the desktop, not yet on a device). The floor follows the current public Obsidian version.
- **For the chat only:** an OpenAI-compatible server with a chat model loaded, usually a local one, such as [LM Studio](https://lmstudio.ai), [Ollama](https://ollama.com) or MLX — or the LLM Endpoint Manager plugin, which supplies the endpoints. New to local LLMs? The **[local LLM setup guide](https://jkaindl.de/uplink/llm-setup/)** walks you through server, model and access end to end. Profiles in notes work without any model.
- **Not covered in version 1:** appearance and CSS, and writing `app.json`, `appearance.json`, `core-plugins.json` or `community-plugins.json`. See [Known limits](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-known-limits.md).

## Install

### Community plugins

Open **Settings → Community plugins → Browse**, search for **Settings Assistant**, install and enable it.

### Manual

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/johannes-kaindl/settings-assistant/releases) into `<vault>/.obsidian/plugins/settings-assistant/` (use your configuration folder if it is not `.obsidian`), then enable **Settings Assistant** under **Settings → Community plugins**.

### From source

```bash
git clone https://github.com/johannes-kaindl/settings-assistant
cd settings-assistant
npm install
npm run build   # produces main.js
```

## Usage

1. Write a profile in any note. Reading view then shows the comparison:

   ````markdown
   ```settings-profile
   {
     "version": 1,
     "plugins": {
       "my-plugin": { "maxRounds": 20 }
     },
     "notes": {
       "plugins.my-plugin.maxRounds": "Shorter runs on the work machine."
     }
   }
   ```
   ````

2. Press **Apply N change(s)**. A dialog lists the rows grouped by file; untick what you do not want, then confirm. A plugin that is switched on is turned off, written and turned on again, so open views of it close. The command **Apply profile in this note…** does the same for the block under the cursor, else for the first one.
3. To ask instead of write: run **Open sidebar** (or use the ribbon icon), name a plugin in your question, and read the answer. A proposed profile appears with the same rows and the same apply button; **Save as profile note** keeps it for another vault (command: **Save latest suggestion as profile note**). To save the current state of a plugin without asking, run **Save plugin settings as profile note…** and choose the plugin; the note is the same, secrets are left out the same way.
4. To undo: run **Undo last apply**, or pick a snapshot in the settings under **Snapshots**. A file that changed since the apply is shown as such and is not ticked.

<img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/apply-dialog.png" width="550" alt="The Apply settings dialog: rows grouped by plugin with checkboxes, a reload notice, a locked secret row and the Apply 3 changes button">

<a href="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/chat.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/thumbs/chat.png" width="380" alt="The settings chat in the sidebar with a drafted profile, its check rows and an Apply button"></a><br><sub>Click the preview for the full-size chat</sub>

<img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/history.png" width="550" alt="The Past chats dialog: three filed chats with their titles and dates, a search field, and the icons to save one as a note or delete it">

<img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/restore-dialog.png" width="550" alt="The Restore snapshot dialog with one file marked unchanged since the apply">

The walk-through [First profile](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/tutorial-first-profile.md) does all of this once, step by step.

## Command line

The plugin adds commands to Obsidian's command line interface (switch it on in Obsidian's general settings; it exists since Obsidian 1.12.2, and this plugin needs 1.16.2 anyway). They run as `obsidian <command>`, work against the running desktop app and answer in English. In a vault that is not the default one, put `vault=<name>` **in front of** the command, otherwise the answer is `Error: Command … not found`. The command line exits with code 0 even when a call fails: a failure is a line that starts with `Error: ` on standard output, or `"ok": false` with `format=json`.

**Nothing is applied or restored from the command line.** The rule of a diff before applying holds there too: writing settings stays in the app behind its dialogs. The one command that writes, `export`, only creates a new note. The chat is not available there.

| Command | Parameters | What it does |
|---|---|---|
| `settings-assistant:status` | | Lists the commands, the write stage, the places and the retention |
| `settings-assistant:snapshots` | `limit=` (default 20) | Lists the snapshots, newest first: id, time, origin, number of files |
| `settings-assistant:read` | exactly one of `plugin=<id>` or `config=<name>` (`hotkeys`, `app`, `appearance`, `core-plugins`, `community-plugins`) | Reads the current settings, secrets left out |
| `settings-assistant:plan` | exactly one of `path=`, `file=`; `block=<n>` (default: the first valid block) | Shows what applying the profile in that note would change |
| `settings-assistant:restore` | `id=<snapshot>`; `dry-run` | Shows per file what restoring the snapshot would bring back; a real run answers `needs-review` (or `unchanged` when there is nothing to restore) |
| `settings-assistant:export` | `plugin=<id>`, `folder=<folder>`; `dry-run` | Saves the current settings of one plugin as a new profile note in that folder, secrets blanked; never overwrites. `dry-run` shows the target path without writing |

All commands take `format=json` for scripts. Answers shortened to what carries the result:

```text
$ obsidian settings-assistant:read plugin=sa-proof-probe format=json
{"ok":true,"effect":"none","data":{"target":"plugins.sa-proof-probe","exists":true,"settings":{"folder":"Exports","count":3,"server":"https://[redacted]@example.invalid/api","note":"use [redacted-token] here"},"withheld":["apiKey","note","privateKey","server"]}, …}

$ obsidian settings-assistant:plan file=demo
Block 1 of 3 in profiles/demo.md: 1 setting would change, 1 key would be added, 1 already matches, 1 secret, 1 cannot be written. Nothing was written; apply it in the app.
plugins.sa-proof-probe.folder  would change: "Exports" -> "Archive"
plugins.sa-proof-probe.count  already matches
plugins.sa-proof-probe.extra  key would be added: true
plugins.sa-proof-probe.apiKey  secret, left out
plugins.sa-proof-absent.a  plugin not installed

$ obsidian settings-assistant:restore id=2026-01-02T03-04-05 dry-run
(dry run, nothing written) Restoring snapshot 2026-01-02T03-04-05 in the app would bring back 2 files; 1 file changed since or cannot be verified and would stay unless ticked there.
.obsidian/plugins/sa-proof-probe/data.json  unchanged since the apply  (would be written back)
.obsidian/hotkeys.json  changed since  (stays unless ticked in the app, then it would be written back)
.obsidian/plugins/sa-proof-new/data.json  unchanged since the apply  (would be removed)
the app saves a safety snapshot below .obsidian/plugins/settings-assistant/snapshots first
needs a review in the app: .obsidian/hotkeys.json

$ obsidian settings-assistant:restore id=2026-01-02T03-04-05 format=json
{"ok":false,"error":{"code":"needs-review","message":"the app promises a review before \"settings-assistant:restore\" writes, so the CLI only shows what it would do: …","hint":"Apply it in the app. With dry-run the preview comes as an ordinary answer."}, …}
```

**Secrets.** Fields with a secret-looking name are not listed, keys and credentials inside other texts are blanked, and `data.withheld` names the places. In `plan`, a row with such a value shows no value and does not say whether it would change. The command line is stricter than the check rows in the app and also hides names such as `key`, `passphrase` or `webhook` (not in `hotkeys.json`), so some harmless fields are missing too. Recognition goes by names and text patterns: a secret under a harmless name without a recognisable pattern, for example inside the path of a web address, is shown. The settings of Settings Assistant itself are not readable.

Apart from `export`, none of these commands writes a file; none of them creates a snapshot, opens a dialog or switches a plugin off.

## Configuration

**Settings → Community plugins → Settings Assistant**, from top to bottom:

| Setting | What it does |
|---|---|
| Help | Opens the documentation and the issue tracker. |
| Endpoint | With the LLM Endpoint Manager installed: choose an endpoint or let the first reachable one win. Without it: an ordered list of OpenAI-compatible servers, each with an optional API key and model (or **— (server picks)**), a connection status (an API key belongs to the server it was entered for: after a change of host, port or `http`/`https` it is not sent until you press **Use it here too**), the context length of the model when the server names it, and a **Test connection** button |
| Request | The sampling values, thinking level and token budget actually sent for the current model family (with a model profile of the LLM Endpoint Manager, the profile it comes from is named), with the last request and any deviations of the session. |
| Retention | How many snapshots stay: **Keep from today**, **Keep per day**, **Keep per week**, **Keep per month**. Defaults 6, 7, 4 and 6; 0 keeps none for that period. |
| Saved snapshots | The list of snapshots, newest first. Selecting one opens the restore dialog. |

<a href="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/settings.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/settings-assistant/main/docs/images/thumbs/settings.png" width="380" alt="The Snapshots section of the settings: retention fields and the list of saved snapshots"></a><br><sub>Click the preview for the full-size section</sub>

## How it works

Everything that is about settings lives in a pure core without any Obsidian import: parsing a profile, comparing it with the files, finding secrets, patching JSON while keeping unknown keys, order and indentation, and deciding what a restore may touch. A gate keeps that boundary, so the core is tested in plain Node.

All three entrances — a note, the chat and the API — deliver a profile and an origin to one write path: read the files, compare, show the dialog, save a snapshot (if that fails, nothing is written), write each file, read it back and report what the plugin corrected. On an error it stops and offers a restore instead of rolling back on its own. Only one apply runs at a time.

Writing is limited to `plugins/<id>/data.json` of other plugins and `hotkeys.json`. The plugin's own `data.json` is never written through a profile, and the plugin never switches itself off or on.

## Documentation

- [Documentation index](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/README.md) — all pages in one place.
- [Getting started: First profile](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/tutorial-first-profile.md) — from the install to your first applied change.
- [Troubleshooting](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/troubleshooting.md) — the exact message, its cause and the fix.
- [Align two vaults](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/howto-align-two-vaults.md) and [Ask the chat](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/howto-ask-the-chat.md) — task-oriented guides.
- [Profile format](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-profile-format.md), [Check rows](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-check-rows.md) and [Known limits](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/reference-known-limits.md) — reference.
- [Why secrets are left out](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/explanation-secrets.md) and [Snapshots and retention](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/explanation-snapshots.md) — explanation.
- [Plugin API v1](https://github.com/johannes-kaindl/settings-assistant/blob/main/docs/API.md) — for plugin authors.

## Contributing

- [`AGENTS.md`](https://github.com/johannes-kaindl/settings-assistant/blob/main/AGENTS.md) — architecture, conventions and gotchas for contributors and AI agents.
- [`CHANGELOG.md`](https://github.com/johannes-kaindl/settings-assistant/blob/main/CHANGELOG.md) — what changed per release.

## License

Code AGPL-3.0-or-later ([`LICENSE`](LICENSE)), documentation CC BY-SA 4.0 ([`LICENSE-DOCS`](LICENSE-DOCS)).

## Acknowledgements

Lessons learned from Config Sync (MIT, xooooooooox/obsidian-config-sync) informed several edge cases. No code was copied.
