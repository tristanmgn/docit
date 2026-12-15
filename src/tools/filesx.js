// Outils de fichiers : doublons et gros fichiers, suppression sécurisée, dossier chiffré, comparer des textes.

import { unzipSync, zipSync } from "fflate";
import { diffLines, diffWords } from "diff";
import { isApp, invoke, pickFolder, pickFiles, readBytes, writeFileAt, joinPath, joinSubdir, safeName, revealFile, saveOutput, outputDir } from "../platform.js";
import { el, esc, toast, modal, fmtSize, progressBox, banner, dropzone, loaderHtml } from "../ui.js";
import { icon } from "../icons.js";

const appOnly = (body) => { if (!isApp) { body.append(banner("Cet outil fonctionne uniquement dans l'application DocIt installée.")); return true; } return false; };

// ---------------------------------------------------------------------
// Doublons et gros fichiers
// ---------------------------------------------------------------------

function fileFinder(body) {
  if (appOnly(body)) return;
  let folder = null, all = [], mode = "dup", groups = null;
  const ui = el(`<div class="panel">
    <div class="row"><button class="btn primary pick">${icon("FolderOpen", 16)}Choisir un dossier</button><code class="no-i18n folder muted" style="font-size:var(--fs-xs)"></code></div>
    <div class="seg" style="margin-top:14px"><button data-m="dup" class="on">Fichiers en double</button><button data-m="big">Gros fichiers</button></div>
    <div class="ff-status muted" style="margin:12px 0;font-size:var(--fs-sm)">Choisis un dossier (par exemple Téléchargements ou Images). DocIt regarde aussi dans les sous-dossiers.</div>
    <div class="ff-list"></div>
    <div class="row ff-acts" hidden style="margin-top:14px"><span class="muted sel" style="flex:1;font-size:var(--fs-sm)"></span><button class="btn danger trash">${icon("Trash2", 15)}Mettre à la corbeille</button></div></div>`);
  body.append(ui);
  const list = ui.querySelector(".ff-list"), status = ui.querySelector(".ff-status");
  const chosen = new Set();
  const updateSel = () => {
    const size = [...chosen].reduce((n, p) => n + (all.find((f) => f.path === p)?.size || 0), 0);
    ui.querySelector(".ff-acts").hidden = !chosen.size;
    ui.querySelector(".sel").textContent = `${chosen.size} fichier${chosen.size > 1 ? "s" : ""} choisi${chosen.size > 1 ? "s" : ""} · ${fmtSize(size)} libérés`;
  };
  const row = (f, checked) => {
    const r = el(`<label class="ff-row"><input type="checkbox" ${checked ? "checked" : ""}/><span class="n no-i18n" title="${esc(f.path)}">${esc(f.name)}<small>${esc(f.path.replace(folder, "").replace(/[\\/][^\\/]+$/, "") || "\\")}</small></span><span class="muted">${fmtSize(f.size)}</span><button class="btn ghost small icon-only" title="Afficher">${icon("FolderOpen", 13)}</button></label>`);
    if (checked) chosen.add(f.path);
    r.querySelector("input").onchange = (e) => { e.target.checked ? chosen.add(f.path) : chosen.delete(f.path); updateSel(); };
    r.querySelector("button").onclick = (e) => { e.preventDefault(); revealFile(f.path); };
    return r;
  };
  async function draw() {
    list.innerHTML = ""; chosen.clear(); updateSel();
    if (!all.length) return;
    if (mode === "big") {
      const big = [...all].sort((a, b) => b.size - a.size).slice(0, 100);
      status.textContent = `Les 100 plus gros fichiers sur ${all.length}. Coche ceux à supprimer.`;
      big.forEach((f) => list.append(row(f, false)));
    } else {
      if (!groups) {
        const bySize = new Map();
        for (const f of all) if (f.size > 0) { const l = bySize.get(f.size) || []; l.push(f); bySize.set(f.size, l); }
        const cands = [...bySize.values()].filter((l) => l.length > 1).flat();
        status.textContent = `Comparaison de ${cands.length} fichiers de même taille`;
        groups = cands.length ? await invoke("find_duplicates", { paths: cands.map((f) => f.path) }) : [];
      }
      const total = groups.reduce((n, g) => n + (g.length - 1) * (all.find((f) => f.path === g[0])?.size || 0), 0);
      status.textContent = groups.length ? `${groups.length} groupes de doublons (${fmtSize(total)} récupérables). Les copies sont cochées, l'original (le plus ancien) est gardé.` : "Aucun doublon trouvé.";
      for (const g of groups.slice(0, 300)) {
        const files = g.map((p) => all.find((f) => f.path === p)).filter(Boolean).sort((a, b) => a.modified - b.modified);
        const box = el(`<div class="ff-group"></div>`);
        files.forEach((f, i) => box.append(row(f, i > 0)));
        list.append(box);
      }
    }
    updateSel();
  }
  ui.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { ui.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b)); mode = b.dataset.m; draw(); }));
  ui.querySelector(".pick").onclick = async () => {
    const d = await pickFolder({ title: "Dossier à analyser" });
    if (!d) return;
    folder = d; groups = null;
    ui.querySelector(".folder").textContent = d;
    status.innerHTML = `${loaderHtml(true)} Analyse du dossier`;
    all = await invoke("scan_files", { path: d });
    draw();
  };
  ui.querySelector(".trash").onclick = async () => {
    const paths = [...chosen];
    try {
      await invoke("trash_files", { paths });
      toast(`${paths.length} fichier${paths.length > 1 ? "s" : ""} mis à la corbeille. Tu peux les y récupérer.`, 5000, "Check");
      all = all.filter((f) => !chosen.has(f.path));
      groups = groups?.map((g) => g.filter((p) => !chosen.has(p))).filter((g) => g.length > 1) || null;
      draw();
    } catch (e) { toast(String(e), 6000, "TriangleAlert"); }
  };
}

// ---------------------------------------------------------------------
// Suppression sécurisée
// ---------------------------------------------------------------------

function secureDelete(body, ctx) {
  if (appOnly(body)) return;
  let files = [];
  const ui = el(`<div class="tool-layout"><div class="panel left"></div><div class="panel right">
    <h3>Options</h3>
    <div class="field"><label>Nombre de passages</label><select class="passes"><option value="1">1 passage (rapide)</option><option value="3" selected>3 passages (recommandé)</option><option value="7">7 passages</option></select></div>
    <div class="hint">${icon("Info", 16)}<span>Le contenu est remplacé par des données au hasard avant d'être supprimé : aucun logiciel de récupération ne pourra le retrouver. Sur un disque SSD, Windows peut garder des copies ailleurs ; chiffrer le disque (BitLocker) reste la meilleure protection.</span></div>
    <button class="btn danger big go" disabled>Supprimer définitivement</button></div></div>`);
  body.append(ui);
  const left = ui.querySelector(".left"), go = ui.querySelector(".go");
  const add = (items) => { files = [...files, ...items.filter((i) => i.path)]; draw(); };
  ctx.setDropHandler(add);
  function draw() {
    left.innerHTML = "";
    go.disabled = !files.length;
    if (!files.length) {
      const dz = dropzone("Choisis les fichiers à détruire", "ou dépose-les ici", "Choisir des fichiers", "Shredder");
      dz.onclick = async () => add(await pickFiles({ multiple: true }));
      left.append(dz);
      return;
    }
    const ul = el(`<ul class="files"></ul>`);
    files.forEach((f, i) => { const li = el(`<li class="file">${icon("FileX", 16)}<span class="name no-i18n">${esc(f.name)}</span><button class="x">${icon("X", 15)}</button></li>`); li.querySelector(".x").onclick = () => { files.splice(i, 1); draw(); }; ul.append(li); });
    left.append(el(`<h3>${files.length} fichier${files.length > 1 ? "s" : ""}</h3>`), ul);
  }
  go.onclick = () => modal({
    title: "Supprimer définitivement ?", icon: "TriangleAlert",
    body: `<p>${files.length} fichier${files.length > 1 ? "s seront détruits" : " sera détruit"}. Ils ne passeront pas par la corbeille et ne pourront pas être récupérés.</p>`,
    actions: [{ label: "Annuler" }, { label: "Détruire", danger: true, icon: "Trash2", onClick: async () => {
      go.disabled = true;
      try {
        const n = await invoke("secure_delete", { paths: files.map((f) => f.path), passes: +ui.querySelector(".passes").value });
        toast(`${n} fichier${n > 1 ? "s" : ""} détruit${n > 1 ? "s" : ""} définitivement.`, 5000, "Check");
        files = []; draw();
      } catch (e) { toast(String(e), 6000, "TriangleAlert"); go.disabled = false; }
    } }],
  });
  draw();
}

// ---------------------------------------------------------------------
// Dossier protégé par mot de passe (chiffrement AES-256)
// ---------------------------------------------------------------------

const MAGIC = new TextEncoder().encode("DOCITLOCK1");
async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

function folderLock(body) {
  if (appOnly(body)) return;
  const ui = el(`<div class="tool-layout"><div class="panel">
      <div class="seg"><button data-m="lock" class="on">Protéger un dossier</button><button data-m="unlock">Ouvrir un dossier protégé</button></div>
      <div class="fl-body" style="margin-top:18px"></div></div>
    <div class="panel"><h3>Comment ça marche</h3><p class="muted" style="font-size:var(--fs-sm)">DocIt range le dossier dans un seul fichier <b>.docitlock</b>, chiffré avec ton mot de passe (AES-256, comme les banques). Sans le mot de passe, personne ne peut l'ouvrir, pas même DocIt. Ton dossier d'origine n'est pas supprimé : fais-le toi-même une fois le fichier vérifié.</p></div></div>`);
  body.append(ui);
  const zone = ui.querySelector(".fl-body");
  let mode = "lock", target = null;
  const draw = () => {
    zone.innerHTML = "";
    const lock = mode === "lock";
    const f = el(`<div>
      <div class="field"><label>${lock ? "Dossier à protéger" : "Fichier .docitlock"}</label><div class="dir-row"><code class="no-i18n t">${esc(target || "Aucun")}</code><button class="btn ghost small pick">Choisir</button></div></div>
      <div class="field"><label>Mot de passe</label><input type="password" class="p1" autocomplete="new-password"/></div>
      ${lock ? `<div class="field"><label>Mot de passe (encore)</label><input type="password" class="p2" autocomplete="new-password"/></div><p class="muted" style="font-size:var(--fs-xs)">Note-le bien : s'il est perdu, le contenu est perdu aussi.</p>` : ""}
      <button class="btn primary go">${lock ? "Protéger" : "Ouvrir"}</button><div class="prog" style="margin-top:12px"></div></div>`);
    f.querySelector(".pick").onclick = async () => {
      target = lock ? await pickFolder({ title: "Dossier à protéger" }) : (await pickFiles({ accept: [".docitlock"], multiple: false }))[0]?.path || null;
      draw();
    };
    f.querySelector(".go").onclick = async () => {
      const p1 = f.querySelector(".p1").value;
      if (!target) return toast("Choisis d'abord un dossier ou un fichier.");
      if (p1.length < 6) return toast("Choisis un mot de passe d'au moins 6 caractères.");
      if (lock && p1 !== f.querySelector(".p2").value) return toast("Les deux mots de passe ne sont pas identiques.");
      const p = progressBox();
      f.querySelector(".prog").append(p.node);
      f.querySelector(".go").disabled = true;
      try {
        if (lock) {
          const list = await invoke("scan_files", { path: target });
          const total = list.reduce((n, x) => n + x.size, 0);
          if (total > 1.5e9) throw new Error("Ce dossier dépasse 1,5 Go : découpe-le en plusieurs dossiers plus petits.");
          const files = {};
          const root = target.replace(/[\\/]+$/, "");
          for (const [i, x] of list.entries()) {
            p.set((i / list.length) * 80, `Lecture : ${x.name}`);
            files[x.path.slice(root.length + 1).replace(/\\/g, "/")] = x.size ? await readBytes({ path: x.path }) : new Uint8Array(0); // fichier vide : gardé tel quel
          }
          p.set(85, "Chiffrement");
          const zip = zipSync(files, { level: 1 });
          const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
          const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(p1, salt), zip));
          const out = new Uint8Array(MAGIC.length + 28 + data.length);
          out.set(MAGIC); out.set(salt, MAGIC.length); out.set(iv, MAGIC.length + 16); out.set(data, MAGIC.length + 28);
          const name = root.split(/[\\/]/).pop();
          const path = await writeFileAt(joinPath(root.replace(/[\\/][^\\/]+$/, ""), `${name}.docitlock`), out);
          p.set(100, "Terminé");
          toast(`Dossier protégé : ${name}.docitlock`, 6000, "Check");
          revealFile(path);
        } else {
          const b = await readBytes({ path: target });
          if (new TextDecoder().decode(b.subarray(0, MAGIC.length)) !== "DOCITLOCK1") throw new Error("Ce fichier n'a pas été créé par DocIt.");
          p.set(30, "Déchiffrement");
          let zip;
          try { zip = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(MAGIC.length + 16, MAGIC.length + 28) }, await keyFrom(p1, b.subarray(MAGIC.length, MAGIC.length + 16)), b.subarray(MAGIC.length + 28))); }
          catch { throw new Error("Mot de passe incorrect."); }
          const files = unzipSync(zip);
          const dir = target.replace(/\.docitlock$/i, "") + " (ouvert)";
          const names = Object.keys(files);
          for (const [i, n] of names.entries()) { p.set(40 + (i / names.length) * 60, n); if (n.endsWith("/")) continue; const parts = n.split("/"), leaf = parts.pop(); await writeFileAt(joinPath(joinSubdir(dir, parts.join("/")), safeName(leaf)), files[n]); }
          p.set(100, "Terminé");
          toast("Dossier ouvert.", 5000, "Check");
          invoke("open_folder", { path: dir }).catch(() => {});
        }
      } catch (e) { f.querySelector(".prog").append(el(`<div class="error">${esc(e.message || e)}</div>`)); }
      f.querySelector(".go").disabled = false;
    };
    zone.append(f);
  };
  ui.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { ui.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b)); mode = b.dataset.m; target = null; draw(); }));
  draw();
}

// ---------------------------------------------------------------------
// Comparer deux textes
// ---------------------------------------------------------------------

function textDiff(body) {
  const ui = el(`<div><div class="diff-in">
      <div class="panel"><div class="row" style="margin-bottom:8px"><b style="flex:1">Version 1</b><button class="btn ghost small f" data-i="0">${icon("FolderOpen", 13)}Ouvrir un fichier</button></div><textarea class="input a" rows="10" placeholder="Colle le premier texte"></textarea></div>
      <div class="panel"><div class="row" style="margin-bottom:8px"><b style="flex:1">Version 2</b><button class="btn ghost small f" data-i="1">${icon("FolderOpen", 13)}Ouvrir un fichier</button></div><textarea class="input b" rows="10" placeholder="Colle le second texte"></textarea></div></div>
    <div class="row" style="margin:14px 0"><div class="seg"><button data-m="words" class="on">Par mots</button><button data-m="lines">Par lignes</button></div><span class="grow" style="flex:1"></span><span class="muted stats" style="font-size:var(--fs-sm)"></span></div>
    <div class="panel"><div class="report out muted">Les différences s'affichent ici : en vert ce qui a été ajouté, en rouge ce qui a été retiré.</div></div></div>`);
  body.append(ui);
  const [a, b] = [ui.querySelector(".a"), ui.querySelector(".b")];
  let mode = "words";
  const run = () => {
    if (!a.value && !b.value) return;
    const parts = mode === "lines" ? diffLines(a.value, b.value) : diffWords(a.value, b.value);
    let add = 0, del = 0;
    ui.querySelector(".out").classList.remove("muted");
    ui.querySelector(".out").innerHTML = parts.map((p) => { if (p.added) add += p.count || 1; if (p.removed) del += p.count || 1; return p.added ? `<ins>${esc(p.value)}</ins>` : p.removed ? `<del>${esc(p.value)}</del>` : esc(p.value); }).join("");
    ui.querySelector(".stats").textContent = add || del ? `${add} ajout${add > 1 ? "s" : ""}, ${del} suppression${del > 1 ? "s" : ""}` : "Les deux textes sont identiques.";
  };
  let t;
  [a, b].forEach((x) => (x.oninput = () => { clearTimeout(t); t = setTimeout(run, 250); }));
  ui.querySelectorAll(".seg button").forEach((x) => (x.onclick = () => { ui.querySelectorAll(".seg button").forEach((y) => y.classList.toggle("on", y === x)); mode = x.dataset.m; run(); }));
  ui.querySelectorAll(".f").forEach((x) => (x.onclick = async () => {
    const [f] = await pickFiles({ multiple: false });
    if (!f) return;
    const ext = f.name.split(".").pop().toLowerCase();
    let text;
    if (ext === "docx") {
      const files = unzipSync(await readBytes(f));
      text = new TextDecoder().decode(files["word/document.xml"]).replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "");
    } else if (ext === "pdf") {
      const { loadPdfJs } = await import("./pdf.js");
      const pdf = await loadPdfJs(f);
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) pages.push((await (await pdf.getPage(i)).getTextContent()).items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join(""));
      text = pages.join("\n");
    } else text = new TextDecoder().decode(await readBytes(f));
    (x.dataset.i === "0" ? a : b).value = text;
    run();
  }));
}

export const filesCustom = { "file-finder": fileFinder, "secure-delete": secureDelete, "folder-lock": folderLock, "text-diff": textDiff };
