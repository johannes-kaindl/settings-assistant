// Example plugin for the store pictures of settings-assistant (no build, plain JS). It really works: it reads its data.json on load
// and takes everything back on unload, so an apply (switch off, write, switch on) is visible in the note at once.
const { Plugin } = require("obsidian");

const DEFAULTS = { fontSizePx: 15, highlightHeadings: false, dictionaryApiKey: "" };

module.exports = class ReadingComfort extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    const px = Number(this.settings.fontSizePx);
    if (Number.isFinite(px) && px >= 10 && px <= 40) {
      document.body.style.setProperty("--reading-comfort-size", `${px}px`);
      document.body.classList.add("reading-comfort-size");
    }
    if (this.settings.highlightHeadings === true) document.body.classList.add("reading-comfort-headings");
  }

  onunload() {
    document.body.classList.remove("reading-comfort-size", "reading-comfort-headings");
    document.body.style.removeProperty("--reading-comfort-size");
  }
};
