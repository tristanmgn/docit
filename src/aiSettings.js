// Paramètres > Intelligence artificielle : ajouter ses IA, tester, choisir l'IA par défaut.

import { settings } from "./settings.js";
import { isApp, invoke, openUrl, pickFiles } from "./platform.js";
import { el, esc, toast, modal } from "./ui.js";
import { icon } from "./icons.js";
import { PRESETS, presetOf, providers, saveProviders, defaultProvider, testProvider, parseAiError, isLocal, localProgram } from "./ai.js";
import { PACKS, packStatus, refreshPacks, installPack, removePack } from "./packs.js";

export function renderAiSettings(sec, row) {
  sec.id = "settings-ai";
  sec.append(el(`<p class="muted" style="font-size:var(--fs-xs);margin:4px 0 8px">Branche l'IA de ton choix : une IA qui tourne sur ton PC (gratuite et privée), ou un service en ligne avec ton propre compte et ta propre clé. Avec une IA en ligne, le texte des documents traités est envoyé à ce service.</p>`));
  const list = el(`<div class="ai-list"></div>`);
  sec.append(list);
  const add = el(`<button class="btn primary small">${icon("Plus", 15)}Ajouter une IA</button>`);
  add.onclick = () => editProvider(null, draw);
  const addWrap = el(`<div style="margin:6px 0 10px"></div>`);
  addWrap.append(add);
  sec.append(addWrap);

  function draw() {
    list.innerHTML = "";
    const all = providers();
    const def = defaultProvider();
    if (!all.length) list.append(el(`<p class="muted" style="font-size:var(--fs-sm);padding:10px 0">Aucune IA pour l'instant.</p>`));
    for (const p of all) {
      const r = el(`<div class="ai-provider">
        <div style="color:var(--primary)">${icon(isLocal(p) ? "Cpu" : "Cloud", 20)}</div>
        <div class="meta"><b>${esc(p.name)}${p.id === def?.id ? `<span class="tag">Par défaut</span>` : ""}</b>
          <span>${esc(p.model || "aucun modèle choisi")} · ${isLocal(p) ? "sur ton PC" : "en ligne"}</span></div>
        <div class="actions"></div></div>`);
      const actions = r.querySelector(".actions");
      const btn = (label, ic, fn) => { const b = el(`<button class="btn ghost small">${icon(ic, 14)}${esc(label)}</button>`); b.onclick = () => fn(b); actions.append(b); };
      if (p.id !== def?.id) btn("Par défaut", "Star", () => { settings.set("aiDefault", p.id); draw(); });
      btn("Tester", "Plug", async (b) => {
        b.disabled = true;
        try { await testProvider(p); toast(`${p.name} répond correctement.`, 3500, "Check"); }
        catch (e) { toast(parseAiError(e).message, 8000, "TriangleAlert"); }
        b.disabled = false;
      });
      if (p.builtin) { list.append(r); continue; }
      btn("Modifier", "Pencil", () => editProvider(p, draw));
      btn("Supprimer", "Trash2", () => modal({
        title: `Supprimer ${p.name} ?`, icon: "Trash2",
        body: `<p>DocIt oubliera cette IA et sa clé API. Ton compte chez ce service n'est pas touché.</p>`,
        actions: [{ label: "Annuler" }, { label: "Supprimer", danger: true, onClick: () => {
          invoke("ai_key_delete", { id: p.id }).catch(() => {});
          saveProviders(providers().filter((x) => x.id !== p.id));
          if (settings.get("aiDefault") === p.id) settings.set("aiDefault", "");
          draw();
        } }],
      }));
      list.append(r);
    }
  }
  draw();

  const sw = el(`<select><option value="ask">Me proposer de passer à une autre IA</option><option value="never">Arrêter et afficher l'erreur</option></select>`);
  sw.value = settings.get("aiSwitch") || "ask";
  sw.onchange = () => settings.set("aiSwitch", sw.value);
  row(sec, "Quand une IA n'a plus de crédit", "Ou quand elle ne répond plus. DocIt demande toujours avant de changer.", sw);
  sec.append(el(`<h3 style="font-size:var(--fs-md);margin:22px 0 4px">IA intégrées à DocIt</h3>`));
  sec.append(el(`<p class="muted" style="font-size:var(--fs-xs);margin:0 0 6px">Elles se téléchargent une fois puis fonctionnent sur ton PC, sans compte et sans envoyer tes fichiers.</p>`));
  const shows = [];
  for (const pk of PACKS) {
    const ctl = el(`<div class="row" style="gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap"><span class="st muted" style="font-size:var(--fs-xs);max-width:260px;text-align:right"></span></div>`);
    const inst = el(`<button class="btn primary small">${icon("Download", 14)}Installer</button>`);
    const rem = el(`<button class="btn ghost small">${icon("Trash2", 14)}Supprimer</button>`);
    ctl.append(inst, rem);
    const st = ctl.querySelector(".st");
    const show = () => {
      const on = packStatus()[pk.id];
      st.innerHTML = on ? `<span style="color:var(--success);display:flex;gap:5px;align-items:center">${icon("Check", 14)}Installée</span>` : esc(pk.size);
      inst.style.display = on ? "none" : "";
      rem.style.display = on ? "" : "none";
      if (!isApp) { inst.disabled = true; st.textContent = "Application uniquement"; }
    };
    inst.onclick = async () => {
      inst.disabled = true;
      try {
        await installPack(pk.id, (pct, msg) => (st.textContent = msg + (pct != null ? ` ${Math.floor(pct)} %` : "")));
        toast(`${pk.name} installée.`, 3500, "Check");
        draw();
      } catch (e) { toast(String(e), 9000, "TriangleAlert"); }
      inst.disabled = false;
      show();
    };
    rem.onclick = () => modal({
      title: `Supprimer ${pk.name} ?`, icon: "Trash2",
      body: `<p>Les fichiers de cette IA seront supprimés (${esc(pk.size)} libérés). Tu pourras la réinstaller à tout moment.</p>`,
      actions: [{ label: "Annuler" }, { label: "Supprimer", danger: true, onClick: async () => { await removePack(pk.id).catch((e) => toast(String(e))); show(); draw(); } }],
    });
    show();
    shows.push(show);
    row(sec, pk.name, pk.desc, ctl);
  }
  refreshPacks().then(() => { draw(); shows.forEach((f) => f()); });
}

/** Fenêtre « Ajouter / modifier une IA ». */
function editProvider(existing, onSaved) {
  const isNew = !existing;
  const p = existing ? { ...existing } : { id: `ia${Date.now().toString(36)}`, ...presetFields(PRESETS[0]) };
  let keyTyped = "";
  const body = el(`<div>
    <label class="field"><span>Service</span><select class="preset">
      <optgroup label="Sur ton PC (gratuit, privé)">${PRESETS.filter((x) => x.group === "local").map((x) => `<option value="${x.type}" ${x.soon ? "disabled" : ""}>${esc(x.name)}${x.soon ? " (Bientôt)" : ""}</option>`).join("")}</optgroup>
      <optgroup label="En ligne (avec ta clé API)">${PRESETS.filter((x) => x.group === "online").map((x) => `<option value="${x.type}">${esc(x.name)}</option>`).join("")}</optgroup>
    </select></label>
    <div class="banner help" style="margin-bottom:14px"></div>
    <label class="field"><span>Nom affiché</span><input type="text" class="name"/></label>
    <label class="field url-f"><span>Adresse</span><input type="url" class="url" spellcheck="false"/></label>
    <div class="field auto-f"><label class="field check" style="margin:0"><input type="checkbox" class="auto"/><span>Démarrer ce logiciel automatiquement quand un outil IA en a besoin</span></label>
      <div class="dir-row" style="margin-top:6px"><code class="exe"></code><button class="btn ghost small pick-exe" type="button">Choisir</button></div></div>
    <label class="field key-f"><span>${icon("KeyRound", 14)}Clé API</span><input type="password" class="key" autocomplete="off" spellcheck="false"/></label>
    <label class="field"><span>Modèle</span><div style="display:flex;gap:8px"><select class="model" style="flex:1"></select>
      <button class="btn ghost small load" type="button">${icon("RefreshCw", 14)}Charger la liste</button></div></label>
    <p class="muted status" style="font-size:var(--fs-xs);min-height:1.2em"></p></div>`);
  const $ = (s) => body.querySelector(s);
  $(".preset").value = p.type;

  const fillModels = (names, keep) => {
    const sel = $(".model");
    const opts = [...new Set([keep, ...names].filter(Boolean))];
    sel.innerHTML = opts.length ? opts.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("") : `<option value="">Charge la liste des modèles</option>`;
    if (keep) sel.value = keep;
  };
  const showPreset = async () => {
    const pr = presetOf(p);
    $(".help").innerHTML = `${icon("Info", 18)}<p>${esc(pr.help)}${pr.link ? ` <a href="#" class="link">${pr.key === true && pr.group === "online" ? "Obtenir une clé" : "Site officiel"}</a>` : ""}</p>`;
    $(".help a")?.addEventListener("click", (e) => { e.preventDefault(); openUrl(pr.link); });
    $(".name").value = p.name;
    $(".url").value = p.baseUrl;
    $(".url-f").style.display = pr.group === "local" ? "" : "none";
    $(".key-f").style.display = pr.key ? "" : "none";
    $(".auto-f").style.display = pr.group === "local" ? "" : "none";
    $(".auto").checked = p.autoStart !== false;
    const exe = await localProgram(p);
    $(".exe").textContent = exe || (pr.launch ? `${pr.name} introuvable à l'endroit habituel : choisis son programme (.exe).` : "Choisis le programme à lancer (.exe).");
    const has = isApp && pr.key ? await invoke("ai_key_exists", { id: p.id }).catch(() => false) : false;
    $(".key").placeholder = has ? "Déjà enregistrée (laisse vide pour la garder)" : pr.key === "optional" ? "Facultative" : "Colle ta clé ici";
    fillModels([], p.model);
  };
  $(".preset").onchange = () => { Object.assign(p, presetFields(PRESETS.find((x) => x.type === $(".preset").value))); p.model = presetOf(p).model || ""; showPreset(); };
  $(".name").oninput = (e) => (p.name = e.target.value);
  $(".url").oninput = (e) => (p.baseUrl = e.target.value.trim());
  $(".key").oninput = (e) => (keyTyped = e.target.value.trim());
  $(".model").onchange = (e) => (p.model = e.target.value);
  $(".auto").onchange = (e) => (p.autoStart = e.target.checked);
  $(".pick-exe").onclick = async () => {
    const [f] = await pickFiles({ accept: [".exe"], multiple: false });
    if (f?.path) { p.launchPath = f.path; $(".exe").textContent = f.path; }
  };
  if (!isApp) $(".pick-exe").disabled = true;

  const load = async () => {
    const st = $(".status");
    st.textContent = "Connexion";
    st.style.color = "";
    try {
      if (keyTyped) await invoke("ai_key_set", { id: p.id, key: keyTyped });
      const names = await testProvider(p);
      const keep = p.model && names.includes(p.model) ? p.model : presetOf(p).model && names.includes(presetOf(p).model) ? presetOf(p).model : names[0] || p.model;
      p.model = keep;
      fillModels(names, keep);
      st.textContent = `Connexion réussie : ${names.length} modèle${names.length > 1 ? "s" : ""} disponible${names.length > 1 ? "s" : ""}.`;
      st.style.color = "var(--success)";
      return true;
    } catch (e) {
      st.textContent = parseAiError(e).message;
      st.style.color = "var(--danger)";
      return false;
    }
  };
  $(".load").onclick = load;
  showPreset();

  modal({
    title: isNew ? "Ajouter une IA" : `Modifier ${existing.name}`,
    icon: "Sparkles",
    wide: true,
    body,
    onClose: () => { if (isNew) invoke("ai_key_delete", { id: p.id }).catch(() => {}); },
    actions: [
      { label: "Annuler", onClick: () => { if (isNew) invoke("ai_key_delete", { id: p.id }).catch(() => {}); } },
      { label: "Enregistrer", primary: true, onClick: async () => {
        if (!p.name.trim()) { toast("Donne un nom à cette IA."); return false; }
        if (presetOf(p).key === true && isNew && !keyTyped) { toast("Colle ta clé API."); return false; }
        if (isApp && keyTyped) await invoke("ai_key_set", { id: p.id, key: keyTyped }).catch((e) => toast(String(e)));
        if (!p.model && isApp) await load();
        const list = providers().filter((x) => x.id !== p.id);
        const idx = providers().findIndex((x) => x.id === p.id);
        list.splice(idx < 0 ? list.length : idx, 0, p);
        saveProviders(list);
        if (!settings.get("aiDefault") || !providers().some((x) => x.id === settings.get("aiDefault"))) settings.set("aiDefault", p.id);
        toast(p.model ? `${p.name} est prête.` : `${p.name} est enregistrée. Choisis un modèle dès qu'elle est joignable.`, 4000, "Check");
        onSaved();
      } },
    ],
  });
}

function presetFields(pr) {
  return { type: pr.type, name: pr.name, kind: pr.kind, baseUrl: pr.baseUrl, maxChars: pr.maxChars, model: pr.model || "", autoStart: true, launchPath: "" };
}
