// Testplugin fuer den GUI-Smoke von settings-assistant (kein Build, reines JS).
// Zwei Eigenheiten, an denen der Schreibweg gemessen wird:
//  - onload korrigiert clamp > 100 auf 100 und speichert ("vom Plugin korrigiert")
//  - onunload speichert, wenn saveOnUnload gesetzt ist ("zwischenzeitlich geaendert")
const { Plugin } = require("obsidian");
module.exports = class SaProbe extends Plugin {
  async onload() {
    this.settings = Object.assign({ maxRounds: 50, clamp: 10, saveOnUnload: false }, await this.loadData());
    if (this.settings.clamp > 100) { this.settings.clamp = 100; await this.saveData(this.settings); }
  }
  async onunload() {
    if (this.settings.saveOnUnload) { this.settings.maxRounds = this.settings.maxRounds + 1; await this.saveData(this.settings); }
  }
};
