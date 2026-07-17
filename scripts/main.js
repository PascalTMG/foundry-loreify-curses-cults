/**
 * Loreify: Fluch- & Kult-Generator
 * Portiert aus Phase 20 (DnD-Programm-Webapp). Eigenstaendig lauffaehig (keine Abhaengigkeit von loreify-generator),
 * da das dortige aktive Fluch/Kult-Tracking-System (Phase 19) bewusst nicht mitportiert wurde - dieses Modul
 * erzeugt stattdessen fertige Journal-Eintraege, die der GM frei weiterverwenden kann.
 */
const { Application } = foundry.appv1.api;

const MOD = "loreify-curses-cults";

const SCHEMAS = {
  fluch: {
    label: "Fluch",
    fields: [{ key: "thema", label: "Thema (optional, z.B. Meineid)" }],
    schema: "{ name, ausloeser, rettungswurfAttribut, rettungswurfSg, eskalationWoche, eskalationMonat, eskalationJahreszeit, konsequenz, gmTipp }"
  },
  kult: {
    label: "Kult",
    fields: [{ key: "thema", label: "Thema (optional, z.B. Kriegskult)" }],
    schema: "{ name, glaubenssatz, ziel, anfuehrer, geheimhaltung, raenge, beschreibung }"
  }
};

Hooks.once("init", () => {
  game.settings.register(MOD, "geminiApiKey", {
    name: "Google Gemini API-Key",
    hint: "Kostenloser Key unter aistudio.google.com/apikey.",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });
  game.settings.register(MOD, "geminiModel", {
    name: "Gemini-Modell",
    scope: "world",
    config: true,
    type: String,
    default: "gemini-flash-latest"
  });
});

class CurseCultApp extends Application {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { id: "loreify-curses-cults-app", title: "Loreify: Fluch & Kult", width: 480, height: "auto" });
  }

  async _renderInner() {
    const el = document.createElement("div");
    el.innerHTML = `
      <div class="loreify-curses-cults-app">
        <div class="form-group">
          <label>Art</label>
          <select name="kind"><option value="fluch">Fluch</option><option value="kult">Kult</option></select>
        </div>
        <div class="form-group"><label>Thema (optional)</label><input type="text" name="thema"/></div>
        <button type="button" data-action="generate">Generieren</button>
        <div class="results" data-results></div>
      </div>
    `;
    const html = $(el.firstElementChild);
    html.find("[data-action=generate]").on("click", () => this._onGenerate(html));
    return html;
  }

  async _onGenerate(html) {
    const kind = html.find("[name=kind]").val();
    const def = SCHEMAS[kind];
    const thema = html.find("[name=thema]").val();
    const resultsEl = html.find("[data-results]");
    resultsEl.prepend(`<div class="result pending">Generiere ${def.label}...</div>`);

    const prompt = `Erzeuge ausschliesslich als JSON-Objekt exakt im Format ${def.schema} einen vollstaendig selbst erfundenen ${def.label} fuer ein D&D-5e-Rollenspiel${thema ? ` zum Thema "${thema}"` : ""}. Alle Werte als deutsche Strings.`;
    const data = await CurseCultGenerator.generate(prompt);
    resultsEl.find(".pending").remove();
    if (!data) {
      resultsEl.prepend(`<div class="result error">Fehler bei der Generierung (siehe Konsole).</div>`);
      return;
    }
    const entries = Object.entries(data)
      .map(([k, v]) => `<div class="field"><strong>${k}:</strong> ${foundry.utils.escapeHTML(String(v)).replace(/\n/g, "<br/>")}</div>`)
      .join("");
    const rid = foundry.utils.randomID();
    resultsEl.prepend(`
      <div class="result" data-result-id="${rid}">
        <div class="result-title">${def.label}: ${foundry.utils.escapeHTML(data.name ?? "")}</div>
        ${entries}
        <button type="button" data-journal="${rid}">Als Journal anlegen</button>
      </div>
    `);
    resultsEl.find(`[data-journal="${rid}"]`).on("click", () => CurseCultGenerator.createJournal(def.label, data));
  }
}

class CurseCultGenerator {
  static async generate(prompt) {
    const apiKey = game.settings.get(MOD, "geminiApiKey");
    const model = game.settings.get(MOD, "geminiModel");
    if (!apiKey) {
      ui.notifications.warn("Kein Gemini API-Key gesetzt (Moduleinstellungen).");
      return null;
    }
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: "Erzeuge ausschliesslich originelle, selbst erfundene Inhalte ohne woertliche Uebernahme aus urheberrechtlich geschuetzten Quellen. Antworte ausschliesslich mit validem JSON, ohne Markdown-Codeblock." }]
          },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" }
        })
      });
      if (!res.ok) {
        console.error(MOD, res.status, await res.text());
        return null;
      }
      const json = await res.json();
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
      return JSON.parse(text);
    } catch (err) {
      console.error(MOD, err);
      return null;
    }
  }

  static async createJournal(label, data) {
    const content = Object.entries(data)
      .map(([k, v]) => `<p><strong>${k}:</strong> ${String(v).replace(/\n/g, "<br/>")}</p>`)
      .join("");
    let folder = game.folders.find(f => f.name === "Loreify" && f.type === "JournalEntry");
    if (!folder) folder = await Folder.create({ name: "Loreify", type: "JournalEntry" });
    const name = `${label}: ${data.name ?? "Unbenannt"}`;
    await JournalEntry.create({
      name,
      folder: folder.id,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
      pages: [{ name, type: "text", text: { content, format: 1 } }]
    });
    ui.notifications.info(`Journal-Eintrag "${name}" angelegt.`);
  }
}

Hooks.on("getSceneControlButtons", controls => {
  controls.tokens.tools["loreify-curses-cults"] = {
    name: "loreify-curses-cults",
    title: "Fluch & Kult Generator",
    icon: "fa-solid fa-skull-crossbones",
    button: true,
    visible: game.user.isGM,
    order: Object.keys(controls.tokens.tools).length,
    onChange: () => new CurseCultApp().render(true)
  };
});
