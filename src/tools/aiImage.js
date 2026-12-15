// IA intégrées : supprimer l'arrière-plan, agrandir, gomme magique, sous-titres.
// Les modèles tournent sur le PC (onnxruntime dans l'application, Real-ESRGAN, Whisper).

import { isApp, invoke, listen, pickFiles, readBytes, saveOutput, outputPath, revealFile, stripExt, extOf, joinPath, writeFileAt } from "../platform.js";
import { el, esc, toast, dropzone, banner, progressBox } from "../ui.js";
import { icon } from "../icons.js";
import { packStatus, refreshPacks } from "../packs.js";
import { refineEdges } from "./edges.js";

const IMG = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
const VIDEO = [".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v", ".wmv", ".flv", ".3gp"];
const AUDIO = [".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".opus", ".wma"];
let jobN = 0;

// ---------------------------------------------------------------------
// Moteur ONNX (chargé seulement quand on en a besoin)
// ---------------------------------------------------------------------

let ortMod = null;
const sessions = {};

async function ort() {
  if (!ortMod) {
    ortMod = await import("onnxruntime-web/webgpu");
    ortMod.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  }
  return ortMod;
}

// Les IA tournent dans un « travailleur » à part : l'interface et les animations restent fluides
// pendant le calcul, même sur un PC peu puissant. Si le travailleur ne démarre pas, on calcule ici.
let worker = null, wid = 0;
const waits = new Map();
function aiWorker() {
  if (worker !== null) return worker;
  try {
    worker = new Worker(new URL("./aiWorker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const w = waits.get(e.data.id);
      if (!w) return;
      waits.delete(e.data.id);
      e.data.error ? w.rej(new Error(e.data.error)) : w.res(e.data);
    };
    worker.onerror = (e) => {
      console.warn("aiWorker", e.message);
      for (const w of waits.values()) w.rej(new Error(e.message || "travailleur arrêté"));
      waits.clear();
      worker = false;
    };
  } catch (e) { console.warn("aiWorker", e); worker = false; }
  return worker;
}
export const workerCall = (msg, transfer = []) => new Promise((res, rej) => {
  const w = aiWorker();
  if (!w) return rej(new Error("pas de travailleur"));
  const id = ++wid;
  clearTimeout(idleTimer);
  waits.set(id, { res: (v) => { res(v); scheduleRelease(); }, rej: (e) => { rej(e); scheduleRelease(); } });
  w.postMessage({ ...msg, id }, transfer);
});

// Comme les autres IA sur le PC, l'IA d'images est arrêtée peu après la fin de la tâche :
// la mémoire est rendue à l'ordinateur, elle se recharge en quelques secondes la fois suivante.
const RELEASE_MS = 90000;
let idleTimer = null;
function scheduleRelease() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (waits.size) return scheduleRelease();
    if (worker) worker.terminate();
    worker = null;
    for (const k of Object.keys(sessions)) delete sessions[k];
  }, RELEASE_MS);
}

/** Annulation : le calcul s'arrête tout de suite et la mémoire de l'IA est rendue. */
export function stopImageAi() {
  clearTimeout(idleTimer);
  if (worker) worker.terminate();
  worker = null;
  for (const w of waits.values()) w.rej(new Error("Annulé."));
  waits.clear();
  for (const k of Object.keys(sessions)) delete sessions[k];
}

async function modelBytes(what) {
  const path = await invoke("ai_pack_file", { what });
  return new Uint8Array(await invoke("read_file", { path }));
}

async function session(what, progress) {
  if (sessions[what]) return sessions[what];
  progress?.(null, "Chargement de l'IA (quelques secondes la première fois)");
  if (aiWorker()) {
    try {
      const bytes = await modelBytes(what);
      const r = await workerCall({ op: "load", what, bytes }, [bytes.buffer]);
      return (sessions[what] = { s: { inputNames: r.inputNames, outputNames: r.outputNames }, worker: true });
    } catch (e) { console.warn("aiWorker load", e); }
  }
  const bytes = await modelBytes(what);
  const o = await ort();
  let s = null;
  if (navigator.gpu) {
    try { s = { s: await o.InferenceSession.create(bytes, { executionProviders: ["webgpu"] }), gpu: true }; } catch (e) { console.warn("webgpu", e); }
  }
  if (!s) s = { s: await o.InferenceSession.create(bytes, { executionProviders: ["wasm"] }), gpu: false };
  s.bytes = bytes;
  sessions[what] = s;
  return s;
}

/** Lance le modèle ; si la carte graphique échoue, recommence avec le processeur. Entrées : { data, dims }. */
async function infer(what, feeds, progress) {
  const sess = await session(what, progress);
  scheduleRelease();
  if (sess.worker) {
    const r = await workerCall({ op: "run", what, feeds }, Object.values(feeds).map((f) => f.data.buffer));
    return r.outputs;
  }
  const o = await ort();
  const tf = Object.fromEntries(Object.entries(feeds).map(([k, f]) => [k, new o.Tensor("float32", f.data, f.dims)]));
  try {
    return await sess.s.run(tf);
  } catch (e) {
    if (!sess.gpu) throw e;
    console.warn("webgpu run", e);
    sess.s = await o.InferenceSession.create(sess.bytes, { executionProviders: ["wasm"] });
    sess.gpu = false;
    return sess.s.run(tf);
  }
}

export async function loadBitmap(item) {
  try {
    return await createImageBitmap(new Blob([await readBytes(item)]), { imageOrientation: "from-image" });
  } catch {
    throw new Error(`${item.name} : image illisible (formats acceptés : JPG, PNG, WebP, BMP).`);
  }
}

const canvasOf = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
const toBytes = (canvas, type = "image/png", q = 0.92) =>
  new Promise((res) => canvas.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), type, q));

/** Image → tenseur [1,3,H,W] (valeurs 0..1, puis transformées par norm). */
function toTensor(canvas, norm = (v) => v) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const f = new Float32Array(3 * w * h);
  for (let i = 0; i < w * h; i++) {
    f[i] = norm(d[i * 4] / 255);
    f[i + w * h] = norm(d[i * 4 + 1] / 255);
    f[i + 2 * w * h] = norm(d[i * 4 + 2] / 255);
  }
  return { data: f, dims: [1, 3, h, w] };
}

// ---------------------------------------------------------------------
// Supprimer l'arrière-plan (ISNet)
// ---------------------------------------------------------------------

export async function removeBackground(bmp, progress) {
  const S = 1024;
  const c = canvasOf(S, S);
  const cctx = c.getContext("2d");
  cctx.imageSmoothingQuality = "high";
  cctx.drawImage(bmp, 0, 0, S, S);
  const sess = await session("isnet", progress);
  progress?.(null, "L'IA détoure l'image");
  const out = await infer("isnet", { [sess.s.inputNames[0]]: toTensor(c, (v) => v - 0.5) }, progress);
  const m = out[sess.s.outputNames[0]].data;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < S * S; i++) { if (m[i] < lo) lo = m[i]; if (m[i] > hi) hi = m[i]; }
  const mc = canvasOf(S, S);
  const mctx = mc.getContext("2d");
  const id = mctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) id.data[i * 4 + 3] = Math.round(((m[i] - lo) / (hi - lo || 1)) * 255);
  mctx.putImageData(id, 0, 0);
  progress?.(null, "Finition des bords");
  // Masque agrandi à la taille d'origine (lissage de qualité), puis bords affinés.
  const W = bmp.width, H = bmp.height;
  const big = canvasOf(W, H);
  const bctx = big.getContext("2d");
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(mc, 0, 0, W, H);
  const alpha = bctx.getImageData(0, 0, W, H).data;
  const res = canvasOf(W, H);
  const ctx = res.getContext("2d");
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, W, H);
  await new Promise((r) => setTimeout(r, 0)); // laisse l'interface respirer
  try {
    const r = await workerCall({ op: "refine", px: img.data, alpha, W, H }, [img.data.buffer, alpha.buffer]);
    ctx.putImageData(new ImageData(r.px, W, H), 0, 0);
  } catch {
    const img2 = ctx.getImageData(0, 0, W, H);
    refineEdges(img2.data, bctx.getImageData(0, 0, W, H).data, W, H);
    ctx.putImageData(img2, 0, 0);
  }
  return res;
}

/** Applique le fond choisi (transparent, blanc ou couleur). */
function flatten(cut, opts) {
  if (opts.bg === "transparent") return cut;
  const flat = canvasOf(cut.width, cut.height);
  const ctx = flat.getContext("2d");
  ctx.fillStyle = opts.bg === "white" ? "#ffffff" : opts.color;
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(cut, 0, 0);
  return flat;
}
const bgName = (f, opts) => `${stripExt(f.name)} (sans fond).${opts.bg !== "transparent" ? "jpg" : "png"}`;

const bgRemove = {
  stop: stopImageAi,
  accept: IMG, multiple: true, requires: ["ai-image"], action: "Supprimer l'arrière-plan", chainable: true,
  options: [
    { id: "bg", label: "Nouveau fond", type: "select", default: "transparent", choices: [["transparent", "Transparent (PNG)"], ["white", "Blanc"], ["color", "Couleur au choix"]] },
    { id: "color", label: "Couleur du fond (si « Couleur au choix »)", type: "color", default: "#2E86DE" },
  ],
  hint: "L'IA fonctionne sur ton PC : tes photos ne sont envoyées nulle part. Tu verras le résultat avant de l'enregistrer, avec une brosse pour retoucher.",
  async run({ files, opts, progress }) {
    const outputs = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      progress((i / files.length) * 100, f.name);
      const bmp = await loadBitmap(f);
      const cut = await removeBackground(bmp, (p, m) => progress((i / files.length) * 100, `${f.name} : ${m}`));
      const jpg = opts.bg !== "transparent";
      outputs.push({ name: bgName(f, opts), edit: { bmp, cut, file: f }, bytes: await toBytes(flatten(cut, opts), jpg ? "image/jpeg" : "image/png") });
    }
    return outputs;
  },
  custom: (body, outputs, again, meta) => bgEditor(body, outputs, again, meta),
};

/**
 * Aperçu avant d'enregistrer, avec la brosse magique (efface les restes de fond de couleur proche)
 * et la brosse de restauration (fait revenir une partie effacée par erreur).
 */
async function bgEditor(body, outputs, again, meta) {
  const { saveAll, showResult } = await import("../toolpage.js");
  const opts = { ...meta.opts };
  let cur = 0;
  let tool = "magic";
  let size = 40;
  let tol = 35;
  let compare = false;
  const undo = [];
  body.innerHTML = "";
  const ui = el(`<div class="bge">
    <div class="panel bge-main">
      <div class="annot-bar">
        <div class="seg">
          <button data-t="view" title="Regarder">${icon("MousePointer2", 16)}</button>
          <button data-t="magic" title="Brosse magique : efface les restes de fond">${icon("WandSparkles", 16)}</button>
          <button data-t="erase" title="Gomme : efface tout sous la brosse">${icon("Eraser", 16)}</button>
          <button data-t="restore" title="Restaurer : fait revenir l'image d'origine">${icon("Brush", 16)}</button>
        </div>
        <label class="bge-ctl">Taille <input type="range" class="size" min="6" max="200" value="${size}"/></label>
        <label class="bge-ctl tolc">Précision <input type="range" class="tol" min="5" max="100" value="${tol}"/></label>
        <span class="grow"></span>
        <button class="btn ghost small undo" title="Annuler (Ctrl+Z)">${icon("Undo2", 14)}Annuler</button>
        <button class="btn ghost small cmp">${icon("Eye", 14)}Avant</button>
      </div>
      <div class="bge-stage"><canvas></canvas><div class="bge-cursor"></div></div>
      <div class="bge-thumbs"></div>
    </div>
    <div class="panel bge-side">
      <h3>Aperçu</h3>
      <p class="muted bge-help"></p>
      <div class="field"><label>Fond</label><select class="bg"><option value="transparent">Transparent (PNG)</option><option value="white">Blanc</option><option value="color">Couleur au choix</option></select></div>
      <div class="field colorf"><label>Couleur</label><input type="color" class="color"/></div>
      <button class="btn primary big save">Enregistrer${outputs.length > 1 ? ` les ${outputs.length} images` : ""}</button>
      <button class="btn ghost" style="width:100%;margin-top:8px">${icon("RotateCcw", 14)}Recommencer</button>
    </div></div>`);
  body.append(ui);
  const canvas = ui.querySelector("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const stage = ui.querySelector(".bge-stage");
  const cursor = ui.querySelector(".bge-cursor");
  const HELP = {
    view: "Regarde le résultat. Choisis une brosse pour retoucher.",
    magic: "Brosse magique : passe sur les restes de fond. Elle efface seulement les couleurs proches de l'endroit où tu commences. Règle la précision si elle en efface trop ou pas assez.",
    erase: "Gomme : efface tout ce qui est sous la brosse.",
    restore: "Restaurer : passe sur une partie effacée par erreur pour la faire revenir.",
  };
  // Données de travail de chaque image : pixels du résultat et de l'original
  const work = outputs.map((o) => {
    const W = o.edit.cut.width, H = o.edit.cut.height;
    const oc = canvasOf(W, H);
    oc.getContext("2d").drawImage(o.edit.bmp, 0, 0);
    return { o, W, H, cut: o.edit.cut.getContext("2d").getImageData(0, 0, W, H), orig: oc.getContext("2d").getImageData(0, 0, W, H), dirty: false };
  });
  const w = () => work[cur];

  function draw() {
    const { W, H, cut, orig } = w();
    canvas.width = W; canvas.height = H;
    ctx.putImageData(compare ? orig : cut, 0, 0);
    stage.style.setProperty("--bgc", opts.bg === "white" ? "#fff" : opts.bg === "color" ? opts.color : "transparent");
    stage.classList.toggle("solid", opts.bg !== "transparent");
  }
  function drawThumbs() {
    const t = ui.querySelector(".bge-thumbs");
    t.hidden = work.length < 2;
    t.innerHTML = "";
    work.forEach((x, i) => {
      const b = el(`<button class="${i === cur ? "on" : ""}" title="${esc(x.o.name)}"></button>`);
      const c = canvasOf(64, 64);
      const r = Math.min(64 / x.W, 64 / x.H);
      c.getContext("2d").drawImage(x.o.edit.cut, (64 - x.W * r) / 2, (64 - x.H * r) / 2, x.W * r, x.H * r);
      b.append(c);
      b.onclick = () => { cur = i; undo.length = 0; draw(); drawThumbs(); };
      t.append(b);
    });
  }
  const setTool = (t) => {
    tool = t;
    ui.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    ui.querySelector(".tolc").hidden = t !== "magic";
    ui.querySelector(".bge-help").textContent = HELP[t];
    stage.classList.toggle("painting", t !== "view");
  };
  ui.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => setTool(b.dataset.t)));
  ui.querySelector(".size").oninput = (e) => (size = +e.target.value);
  ui.querySelector(".tol").oninput = (e) => (tol = +e.target.value);
  const cmp = ui.querySelector(".cmp");
  cmp.onmousedown = () => { compare = true; draw(); };
  const endCmp = () => { if (compare) { compare = false; draw(); } };
  cmp.onmouseup = endCmp; cmp.onmouseleave = endCmp;
  const doUndo = () => {
    const u = undo.pop();
    if (!u || u.i !== cur) return;
    // on remet seulement le rectangle touché par le dernier coup de brosse
    const { W, cut } = w();
    for (let y = 0; y < u.h; y++) cut.data.set(u.data.subarray(y * u.w * 4, (y + 1) * u.w * 4), ((u.y + y) * W + u.x) * 4);
    draw();
  };
  ui.querySelector(".undo").onclick = doUndo;
  const onKey = (e) => {
    if (!document.body.contains(ui)) return document.removeEventListener("keydown", onKey);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); doUndo(); }
  };
  document.addEventListener("keydown", onKey);

  // Peinture : calcul léger (pas de racine carrée par pixel), affichage regroupé une fois par image,
  // et l'annulation ne garde que la zone touchée (pas une copie entière de la photo à chaque coup).
  let painting = false, seed = null, last = null, before = null, box = null, dirty = null, raf = 0;
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height, k: canvas.width / r.width };
  };
  const grow = (b, x0, y0, x1, y1) => (b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]);
  const flush = () => {
    raf = 0;
    if (!dirty) return;
    const [x0, y0, x1, y1] = dirty;
    ctx.putImageData(w().cut, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    dirty = null;
  };
  function dab(x, y, k) {
    const { W, H, cut, orig } = w();
    const R = (size / 2) * k, R2 = R * R, soft = Math.max(1, R * 0.25);
    const x0 = Math.max(0, Math.floor(x - R)), x1 = Math.min(W - 1, Math.ceil(x + R));
    const y0 = Math.max(0, Math.floor(y - R)), y1 = Math.min(H - 1, Math.ceil(y + R));
    if (x1 < x0 || y1 < y0) return;
    const d = cut.data, od = orig.data;
    const lim = (tol / 100) * 200, lim2 = lim * lim;
    const magic = tool === "magic" && seed, restore = tool === "restore";
    for (let yy = y0; yy <= y1; yy++) {
      const dy = yy - y, dy2 = dy * dy;
      for (let xx = x0; xx <= x1; xx++) {
        const dx = xx - x, q = dx * dx + dy2;
        if (q > R2) continue;
        const i = (yy * W + xx) * 4;
        const fall = Math.min(1, (R - Math.sqrt(q)) / soft); // bord de brosse adouci
        if (restore) {
          const na = Math.max(d[i + 3], 255 * fall);
          if (na > d[i + 3]) { d[i] = od[i]; d[i + 1] = od[i + 1]; d[i + 2] = od[i + 2]; d[i + 3] = na; }
        } else {
          if (magic) {
            const r = od[i] - seed[0], g = od[i + 1] - seed[1], b = od[i + 2] - seed[2];
            if (r * r + g * g + b * b > lim2) continue;
          }
          const na = 255 * (1 - fall);
          if (na < d[i + 3]) d[i + 3] = na;
        }
      }
    }
    box = grow(box, x0, y0, x1, y1);
    dirty = grow(dirty, x0, y0, x1, y1);
    if (!raf) raf = requestAnimationFrame(flush);
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (tool === "view") return;
    canvas.setPointerCapture(e.pointerId);
    painting = true;
    const { cut } = w();
    if (!before || before.length !== cut.data.length) before = new Uint8ClampedArray(cut.data.length);
    before.set(cut.data);
    box = null;
    const p = pos(e);
    const { W, orig } = w();
    const i = (Math.round(p.y) * W + Math.round(p.x)) * 4;
    seed = [orig.data[i], orig.data[i + 1], orig.data[i + 2]];
    last = p;
    dab(p.x, p.y, p.k);
    w().dirty = true;
  });
  let pending = null;
  canvas.addEventListener("pointermove", (e) => {
    const r = stage.getBoundingClientRect();
    cursor.style.cssText = `left:${e.clientX - r.left}px;top:${e.clientY - r.top}px;width:${size}px;height:${size}px`;
    if (!painting) return;
    const p = pos(e);
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - last.x, p.y - last.y) / ((size * p.k) / 4)));
    for (let s = 1; s <= steps; s++) dab(last.x + ((p.x - last.x) * s) / steps, last.y + ((p.y - last.y) * s) / steps, p.k);
    last = p;
    void pending;
  });
  const endStroke = () => {
    if (!painting) return;
    painting = false;
    if (raf) { cancelAnimationFrame(raf); flush(); }
    if (!box || !before) return;
    const { W } = w();
    const [x0, y0, x1, y1] = box, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const data = new Uint8ClampedArray(bw * bh * 4);
    for (let y = 0; y < bh; y++) data.set(before.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x1 + 1) * 4), y * bw * 4);
    undo.push({ i: cur, x: x0, y: y0, w: bw, h: bh, data });
    if (undo.length > 30) undo.shift();
  };
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  stage.addEventListener("pointerleave", () => (cursor.style.cssText = "display:none"));

  // Fond
  const bgSel = ui.querySelector(".bg"), col = ui.querySelector(".color");
  bgSel.value = opts.bg; col.value = opts.color || "#2E86DE";
  const syncBg = () => { ui.querySelector(".colorf").hidden = opts.bg !== "color"; draw(); };
  bgSel.onchange = () => { opts.bg = bgSel.value; syncBg(); };
  col.oninput = () => { opts.color = col.value; draw(); };

  ui.querySelector(".save").onclick = async (e) => {
    e.target.disabled = true;
    try {
      const outs = [];
      for (const x of work) {
        const c = canvasOf(x.W, x.H);
        c.getContext("2d").putImageData(x.cut, 0, 0);
        const jpg = opts.bg !== "transparent";
        outs.push({ name: bgName(x.o.edit.file, opts), bytes: await toBytes(flatten(c, opts), jpg ? "image/jpeg" : "image/png") });
      }
      showResult(body, await saveAll(outs), again, meta);
    } catch (err) { toast(String(err.message || err), 6000, "TriangleAlert"); e.target.disabled = false; }
  };
  ui.querySelector(".bge-side .btn.ghost").onclick = again;
  setTool("magic");
  syncBg();
  drawThumbs();
}

// ---------------------------------------------------------------------
// Agrandir (Real-ESRGAN)
// ---------------------------------------------------------------------

const upscale = {
  stop: stopImageAi,
  accept: IMG, multiple: true, requires: ["ai-image"], action: "Agrandir",
  options: [
    { id: "scale", label: "Agrandissement", type: "select", default: "4", choices: [["2", "× 2"], ["4", "× 4"]] },
    { id: "kind", label: "Type d'image", type: "select", default: "photo", choices: [["photo", "Photo"], ["drawing", "Dessin, manga, logo"]] },
  ],
  hint: "Utilise la carte graphique si possible. Une grande image peut prendre une minute.",
  async run({ files, opts, progress, setJob }) {
    const outputs = [];
    const tmp = await invoke("temp_dir");
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f.path) throw new Error("Disponible uniquement dans l'application DocIt installée.");
      const ext = ["png", "webp"].includes(extOf(f.name)) ? extOf(f.name) : "jpg";
      const name = `${stripExt(f.name)} (×${opts.scale}).${ext}`;
      const direct = opts.scale === "4";
      const out = direct ? await outputPath(name) : `${tmp}${tmp.includes("\\") ? "\\" : "/"}docit-up-${Date.now()}.png`;
      const id = `up-${++jobN}`;
      setJob?.(id);
      const un = await listen("job-progress", (e) => { if (e.id === id && e.percent != null) progress(((i + e.percent / 100) / files.length) * 100, f.name); });
      progress((i / files.length) * 100, f.name);
      try {
        await invoke("run_ai_program", { id, program: "realesrgan", args: ["-i", f.path, "-o", out, "-s", "4", "-n", opts.kind === "drawing" ? "realesrgan-x4plus-anime" : "realesrgan-x4plus", "-f", direct ? ext : "png"] });
      } catch (e) {
        throw new Error(/vulkan|gpu/i.test(String(e)) ? "Ta carte graphique ne permet pas l'agrandissement par IA (Vulkan indisponible). Mets à jour son pilote puis réessaie." : String(e));
      } finally { un(); }
      if (direct) { outputs.push({ path: out, name: out.split(/[\\/]/).pop() }); continue; }
      const big = await createImageBitmap(new Blob([new Uint8Array(await invoke("read_file", { path: out }))]));
      const c = canvasOf(Math.round(big.width / 2), Math.round(big.height / 2));
      const ctx = c.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(big, 0, 0, c.width, c.height);
      invoke("remove_file", { path: out }).catch(() => {});
      outputs.push({ name, bytes: await toBytes(c, ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", 0.93) });
    }
    return outputs;
  },
};

// ---------------------------------------------------------------------
// Sous-titres (Whisper)
// ---------------------------------------------------------------------

const LANGS = [["auto", "Détecter automatiquement"], ["fr", "Français"], ["en", "Anglais"], ["es", "Espagnol"], ["de", "Allemand"], ["it", "Italien"], ["pt", "Portugais"], ["nl", "Néerlandais"], ["ar", "Arabe"], ["zh", "Chinois"], ["ja", "Japonais"], ["ru", "Russe"], ["tr", "Turc"], ["pl", "Polonais"]];

const subtitles = {
  stop: stopImageAi,
  accept: [...VIDEO, ...AUDIO], multiple: true, requires: ["video", "ai-subtitles"], action: "Créer les sous-titres",
  options: [
    { id: "lang", label: "Langue parlée", type: "select", default: "auto", choices: LANGS },
    { id: "output", label: "Résultat", type: "select", default: "srt", choices: [["srt", "Fichier de sous-titres (.srt)"], ["soft", "Vidéo avec sous-titres activables"], ["burn", "Vidéo avec sous-titres incrustés"], ["txt", "Transcription en texte (.txt)"]] },
    { id: "translate", label: "Traduire les sous-titres en anglais", type: "checkbox", default: false },
  ],
  hint: "La transcription se fait sur ton PC. Compte environ la moitié de la durée de la vidéo (plus rapide sur un PC récent).",
  async run({ files, opts, progress, setJob }) {
    const outputs = [];
    const tmp = await invoke("temp_dir");
    const sep = tmp.includes("\\") ? "\\" : "/";
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f.path) throw new Error("Disponible uniquement dans l'application DocIt installée.");
      const step = (p, m) => progress(((i + p) / files.length) * 100, `${f.name} : ${m}`);
      const base = `${tmp}${sep}docit-sub-${Date.now()}`;
      const wav = `${base}.wav`;
      let id = `sub-${++jobN}`;
      setJob?.(id);
      step(0, "préparation du son");
      await invoke("run_ffmpeg", { id, args: ["-i", f.path, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], duration: null });
      id = `sub-${++jobN}`;
      setJob?.(id);
      const un = await listen("job-progress", (e) => { if (e.id === id && e.percent != null) step(0.05 + (e.percent / 100) * 0.85, `transcription ${Math.round(e.percent)} %`); });
      step(0.05, "transcription");
      try {
        await invoke("run_ai_program", { id, program: "whisper", args: ["-f", wav, "-l", opts.lang, ...(opts.translate ? ["-tr"] : []), opts.output === "txt" ? "-otxt" : "-osrt", "-of", base] });
      } finally { un(); invoke("remove_file", { path: wav }).catch(() => {}); }
      const ext = opts.output === "txt" ? "txt" : "srt";
      const subPath = `${base}.${ext}`;
      const subBytes = new Uint8Array(await invoke("read_file", { path: subPath }));
      if (opts.output === "srt" || opts.output === "txt") {
        outputs.push({ name: `${stripExt(f.name)}.${ext}`, bytes: subBytes });
        invoke("remove_file", { path: subPath }).catch(() => {});
        continue;
      }
      if (AUDIO.includes(`.${extOf(f.name)}`)) {
        outputs.push({ name: `${stripExt(f.name)}.srt`, bytes: subBytes });
        continue;
      }
      step(0.9, "ajout des sous-titres à la vidéo");
      id = `sub-${++jobN}`;
      setJob?.(id);
      let duration = null;
      try { duration = await invoke("media_duration", { path: f.path }); } catch {}
      const un2 = await listen("job-progress", (e) => { if (e.id === id && e.percent != null) step(0.9 + (e.percent / 100) * 0.1, "ajout des sous-titres"); });
      try {
        if (opts.output === "soft") {
          const out = await outputPath(`${stripExt(f.name)} (sous-titres).mp4`);
          await invoke("run_ffmpeg", { id, duration, args: ["-i", f.path, "-i", subPath, "-map", "0:v?", "-map", "0:a?", "-map", "1:0", "-c:v", "copy", "-c:a", "copy", "-c:s", "mov_text", "-metadata:s:s:0", `language=${opts.translate ? "eng" : "und"}`, out] });
          outputs.push({ path: out, name: out.split(/[\\/]/).pop() });
        } else {
          const out = await outputPath(`${stripExt(f.name)} (sous-titres incrustés).mp4`);
          const esc = subPath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
          await invoke("run_ffmpeg", { id, duration, args: ["-i", f.path, "-vf", `subtitles='${esc}'`, "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "copy", out] });
          outputs.push({ path: out, name: out.split(/[\\/]/).pop() });
        }
      } finally { un2(); }
      outputs.push({ name: `${stripExt(f.name)}.srt`, bytes: subBytes });
      invoke("remove_file", { path: subPath }).catch(() => {});
    }
    return outputs;
  },
};

// ---------------------------------------------------------------------
// Supprimer l'arrière-plan d'une vidéo (ISNet image par image)
// ---------------------------------------------------------------------
// ffmpeg extrait les images de la vidéo, l'IA calcule pour chacune un masque (la personne ou
// l'objet en blanc, le fond en noir), puis ffmpeg remet le tout ensemble avec le nouveau fond.

const VBG_SIZE = 1024; // taille de travail de l'IA

const videoBgRemove = {
  stop: stopImageAi,
  accept: VIDEO, multiple: false, requires: ["video", "ai-image"], ffmpeg: true, action: "Supprimer l'arrière-plan",
  options: [
    { id: "bg", label: "Nouveau fond", type: "select", default: "webm", choices: [
      ["webm", "Transparent (WebM, pour les montages et les sites web)"],
      ["mov", "Transparent (MOV, pour Premiere, DaVinci, Final Cut)"],
      ["green", "Fond vert (MP4)"],
      ["color", "Couleur au choix (MP4)"],
      ["blur", "Fond flouté (MP4)"],
    ] },
    { id: "color", label: "Couleur du fond (si « Couleur au choix »)", type: "color", default: "#FFFFFF", showIf: (o) => o.bg === "color" },
    { id: "fps", label: "Fluidité", type: "select", default: "orig", choices: [["orig", "Comme la vidéo d'origine"], ["15", "15 images par seconde (2 fois plus rapide)"]] },
    { id: "part", label: "Partie traitée", type: "select", default: "all", choices: [["all", "Toute la vidéo"], ["5", "Essai : les 5 premières secondes"]] },
  ],
  hint: "L'IA travaille sur ton PC, image par image : compte de quelques secondes à une minute par seconde de vidéo selon ta carte graphique. Fais d'abord un essai sur 5 secondes. Marche le mieux avec une personne ou un objet bien net devant un fond simple.",
  async run({ files, opts, progress, setJob, signal }) {
    const f = files[0];
    if (!f?.path) throw new Error("Disponible uniquement dans l'application DocIt installée.");
    const info = await invoke("media_probe", { path: f.path });
    if (!info.width || !info.height) throw new Error(`${f.name} : aucune image vidéo trouvée.`);
    // dimensions paires (obligatoire pour la plupart des formats vidéo)
    const W = info.width - (info.width % 2), H = info.height - (info.height % 2);
    const fps = opts.fps === "15" ? Math.min(15, info.fps || 15) : Math.min(60, info.fps || 30);
    const limit = opts.part === "5" ? ["-t", "5"] : [];
    const dur = opts.part === "5" ? Math.min(5, info.duration || 5) : info.duration || null;
    const tmp = joinPath(await invoke("temp_dir"), `vbg-${Date.now()}`);
    await invoke("ensure_dir", { path: tmp });
    let jobN2 = 0;
    const job = () => { const id = `vbg-${Date.now()}-${++jobN2}`; setJob?.(id); return id; };
    try {
      // 1. images de la vidéo, à la taille de travail de l'IA
      progress(0, "Préparation des images");
      await invoke("run_ffmpeg", { id: job(), duration: dur, args: ["-i", f.path, ...limit, "-an", "-vf", `fps=${fps},scale=${VBG_SIZE}:${VBG_SIZE}`, "-q:v", "3", joinPath(tmp, "f%06d.jpg")] });
      const frames = (await invoke("list_dir", { path: tmp })).filter((e) => /^f\d+\.jpg$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
      if (!frames.length) throw new Error("Impossible de lire les images de cette vidéo.");
      // 2. un masque par image
      const sess = await session("isnet", (p, m) => progress(2, m));
      const c = canvasOf(VBG_SIZE, VBG_SIZE), cctx = c.getContext("2d", { willReadFrequently: true });
      const mc = canvasOf(VBG_SIZE, VBG_SIZE), mctx = mc.getContext("2d");
      const N = VBG_SIZE * VBG_SIZE;
      let prev = null;
      const t0 = performance.now();
      for (const [i, fr] of frames.entries()) {
        if (signal?.aborted) throw new Error("Annulé.");
        const bmp = await createImageBitmap(new Blob([new Uint8Array(await invoke("read_file", { path: fr.path }))]));
        cctx.drawImage(bmp, 0, 0, VBG_SIZE, VBG_SIZE);
        bmp.close?.();
        const out = await infer("isnet", { [sess.s.inputNames[0]]: toTensor(c, (v) => v - 0.5) });
        const m = out[sess.s.outputNames[0]].data;
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < N; k++) { if (m[k] < lo) lo = m[k]; if (m[k] > hi) hi = m[k]; }
        const range = hi - lo > 0.2 ? hi - lo : 1; // image sans sujet : masque vide plutôt qu'amplifié
        const cur = new Float32Array(N);
        for (let k = 0; k < N; k++) cur[k] = (m[k] - lo) / range;
        // lissage d'une image à l'autre : évite que les bords clignotent
        if (prev) for (let k = 0; k < N; k++) cur[k] = cur[k] * 0.7 + prev[k] * 0.3;
        prev = cur;
        const id = mctx.createImageData(VBG_SIZE, VBG_SIZE);
        for (let k = 0; k < N; k++) { const v = Math.round(cur[k] * 255); id.data[k * 4] = v; id.data[k * 4 + 1] = v; id.data[k * 4 + 2] = v; id.data[k * 4 + 3] = 255; }
        mctx.putImageData(id, 0, 0);
        await writeFileAt(joinPath(tmp, `m${fr.name.slice(1, -4)}.png`), await toBytes(mc));
        invoke("remove_file", { path: fr.path }).catch(() => {});
        const done = i + 1;
        const per = (performance.now() - t0) / done;
        const left = Math.round((per * (frames.length - done)) / 1000);
        const eta = left > 90 ? `environ ${Math.round(left / 60)} min restantes` : `environ ${Math.max(1, left)} s restantes`;
        progress(3 + (done / frames.length) * 85, `Image ${done} / ${frames.length} · ${eta}`);
      }
      // 3. assemblage avec le nouveau fond
      progress(90, "Assemblage de la vidéo");
      const base = `${stripExt(f.name)} (sans fond)`;
      const masks = joinPath(tmp, "m%06d.png");
      const pre = `[0:v]fps=${fps},scale=${W}:${H},setsar=1`;
      const mask = `[1:v]scale=${W}:${H},format=gray,gblur=sigma=1.2[m]`;
      let filter, ext, codec;
      if (opts.bg === "webm" || opts.bg === "mov") {
        filter = `${pre},format=rgba[v];${mask};[v][m]alphamerge[o]`;
        ext = opts.bg;
        codec = opts.bg === "webm"
          ? ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30", "-row-mt", "1", "-auto-alt-ref", "0", "-c:a", "libopus"]
          : ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-c:a", "aac"];
      } else {
        const col = opts.bg === "green" ? "0x00FF00" : `0x${String(opts.color || "#FFFFFF").replace("#", "")}`;
        const back = opts.bg === "blur" ? `[b0]boxblur=20:2[bg]` : `color=c=${col}:s=${W}x${H}:r=${fps}[bg]`;
        filter = opts.bg === "blur"
          ? `${pre},split[v0][b0];${back};[v0]format=rgba[v];${mask};[v][m]alphamerge[a];[bg][a]overlay=shortest=1,format=yuv420p[o]`
          : `${pre},format=rgba[v];${mask};[v][m]alphamerge[a];${back};[bg][a]overlay=shortest=1,format=yuv420p[o]`;
        ext = "mp4";
        codec = ["-c:v", "libx264", "-crf", "20", "-preset", "medium", "-c:a", "aac", "-movflags", "+faststart"];
      }
      const outPath = await outputPath(`${base}.${ext}`);
      await invoke("run_ffmpeg", { id: job(), duration: dur, args: ["-i", f.path, "-framerate", String(fps), "-i", masks, ...limit, "-filter_complex", filter, "-map", "[o]", "-map", "0:a?", ...codec, "-shortest", outPath] });
      return [{ path: outPath, name: outPath.split(/[\\/]/).pop() }];
    } finally {
      invoke("remove_temp_dir", { path: tmp }).catch(() => {});
    }
  },
};

// ---------------------------------------------------------------------
// Gomme magique (LaMa)
// ---------------------------------------------------------------------

async function inpaint(img, mask, progress) {
  // Zone autour du masque, en carré, pour garder le maximum de détails.
  const md = mask.getContext("2d").getImageData(0, 0, mask.width, mask.height).data;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
    if (md[(y * mask.width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) throw new Error("Passe d'abord le pinceau sur ce que tu veux effacer.");
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  let side = Math.max(512, Math.round(Math.max(bw, bh) * 1.8));
  side = Math.min(side, Math.max(img.width, img.height));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let sx = Math.round(Math.min(Math.max(0, cx - side / 2), Math.max(0, img.width - side)));
  let sy = Math.round(Math.min(Math.max(0, cy - side / 2), Math.max(0, img.height - side)));
  const sw = Math.min(side, img.width), sh = Math.min(side, img.height);
  const S = 512;
  const ic = canvasOf(S, S);
  ic.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, S, S);
  const mc = canvasOf(S, S);
  mc.getContext("2d").drawImage(mask, sx, sy, sw, sh, 0, 0, S, S);
  const sess = await session("lama", progress);
  const mdata = mc.getContext("2d").getImageData(0, 0, S, S).data;
  const mf = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) mf[i] = mdata[i * 4 + 3] > 10 ? 1 : 0;
  const names = sess.s.inputNames;
  const maskName = names.find((n) => /mask/i.test(n)) || names[1];
  const imgName = names.find((n) => n !== maskName);
  progress?.(null, "L'IA efface");
  const out = await infer("lama", { [imgName]: toTensor(ic), [maskName]: { data: mf, dims: [1, 1, S, S] } }, progress);
  const t = out[sess.s.outputNames[0]];
  const [oh, ow] = t.dims.slice(-2);
  const d = t.data;
  let mx = 0;
  for (let i = 0; i < Math.min(d.length, 50000); i++) if (d[i] > mx) mx = d[i];
  const k = mx <= 1.5 ? 255 : 1;
  const rc = canvasOf(ow, oh);
  const rctx = rc.getContext("2d");
  const id = rctx.createImageData(ow, oh);
  for (let i = 0; i < ow * oh; i++) {
    id.data[i * 4] = d[i] * k; id.data[i * 4 + 1] = d[i + ow * oh] * k; id.data[i * 4 + 2] = d[i + 2 * ow * oh] * k; id.data[i * 4 + 3] = 255;
  }
  rctx.putImageData(id, 0, 0);
  // On ne remplace que la zone peinte (bords adoucis).
  const patch = canvasOf(sw, sh);
  const pctx = patch.getContext("2d");
  pctx.imageSmoothingQuality = "high";
  pctx.drawImage(rc, 0, 0, sw, sh);
  const soft = canvasOf(sw, sh);
  const sctx = soft.getContext("2d");
  sctx.filter = `blur(${Math.max(2, Math.round(sw / 256))}px)`;
  sctx.drawImage(mask, sx, sy, sw, sh, 0, 0, sw, sh);
  sctx.drawImage(mask, sx, sy, sw, sh, 0, 0, sw, sh);
  pctx.globalCompositeOperation = "destination-in";
  pctx.drawImage(soft, 0, 0);
  const res = canvasOf(img.width, img.height);
  const ctx = res.getContext("2d");
  ctx.drawImage(img, 0, 0);
  ctx.drawImage(patch, sx, sy);
  return res;
}

function eraser(body, ctx) {
  if (!isApp) body.append(banner("La gomme magique fonctionne uniquement dans l'application DocIt installée."));
  const open = async (item) => {
    body.innerHTML = "";
    let img = await loadBitmap(item).catch((e) => { toast(e.message); return null; });
    if (!img) return eraser(body, ctx);
    const history = [];
    let brush = 40;
    const wrap = el(`<div class="tool-layout">
      <div class="panel"><div class="stage-wrap"><div class="stage" style="cursor:crosshair"><canvas class="page"></canvas><canvas class="mask-layer" style="position:absolute;inset:0;width:100%;height:100%;opacity:.55;pointer-events:none"></canvas></div></div></div>
      <div class="panel right"><h3>Gomme magique</h3>
        <p class="muted" style="font-size:var(--fs-xs);margin-bottom:14px">Peins sur l'objet, la personne ou le texte à faire disparaître, puis clique sur « Effacer ».</p>
        <div class="opt-label">Taille du pinceau</div>
        <div class="range-row" style="margin-bottom:16px"><input type="range" class="size" min="5" max="200" value="${brush}"/><span class="sv">${brush}</span></div>
        <div class="row" style="margin-bottom:16px;gap:8px;flex-wrap:wrap"><button class="btn ghost small clear">${icon("Eraser", 14)}Effacer le pinceau</button><button class="btn ghost small undo" disabled>${icon("Undo2", 14)}Annuler</button></div>
        <button class="btn primary big run">${icon("WandSparkles", 16)}Effacer</button>
        <div class="prog"></div>
        <button class="btn ghost big save" style="margin-top:10px">${icon("Save", 16)}Enregistrer l'image</button>
        <button class="btn ghost small other" style="margin-top:10px">Choisir une autre image</button></div></div>`);
    body.append(wrap);
    const canvas = wrap.querySelector("canvas.page");
    const maskView = wrap.querySelector(".mask-layer");
    const mask = canvasOf(img.width, img.height);
    const mctx = mask.getContext("2d");
    const draw = () => {
      canvas.width = img.width; canvas.height = img.height;
      canvas.getContext("2d").drawImage(img, 0, 0);
      maskView.width = img.width; maskView.height = img.height;
      const v = maskView.getContext("2d");
      v.clearRect(0, 0, img.width, img.height);
      v.drawImage(mask, 0, 0);
      v.globalCompositeOperation = "source-in";
      v.fillStyle = "#ff3b5c";
      v.fillRect(0, 0, img.width, img.height);
      v.globalCompositeOperation = "source-over";
    };
    draw();
    const size = wrap.querySelector(".size");
    size.oninput = () => { brush = +size.value; wrap.querySelector(".sv").textContent = brush; };
    let painting = false, last = null;
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * img.width, y: ((e.clientY - r.top) / r.height) * img.height, k: img.width / r.width }; };
    const paint = (p) => {
      mctx.strokeStyle = mctx.fillStyle = "#000";
      mctx.lineCap = "round"; mctx.lineJoin = "round";
      mctx.lineWidth = brush * p.k;
      mctx.beginPath();
      if (last) { mctx.moveTo(last.x, last.y); mctx.lineTo(p.x, p.y); mctx.stroke(); }
      else { mctx.arc(p.x, p.y, (brush * p.k) / 2, 0, Math.PI * 2); mctx.fill(); }
      last = p;
      draw();
    };
    canvas.addEventListener("pointerdown", (e) => { painting = true; last = null; canvas.setPointerCapture(e.pointerId); paint(pt(e)); });
    canvas.addEventListener("pointermove", (e) => painting && paint(pt(e)));
    canvas.addEventListener("pointerup", () => { painting = false; last = null; });
    wrap.querySelector(".clear").onclick = () => { mctx.clearRect(0, 0, mask.width, mask.height); draw(); };
    const undo = wrap.querySelector(".undo");
    undo.onclick = () => { if (history.length) { img = history.pop(); draw(); } undo.disabled = !history.length; };
    wrap.querySelector(".run").onclick = async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      const p = progressBox();
      wrap.querySelector(".prog").replaceChildren(p.node);
      try {
        const res = await inpaint(img, mask, p.set);
        history.push(img);
        img = await createImageBitmap(res);
        mctx.clearRect(0, 0, mask.width, mask.height);
        undo.disabled = false;
        draw();
        p.node.remove();
      } catch (e) {
        p.node.replaceWith(el(`<div class="error">${esc(e.message || e)}</div>`));
      }
      b.disabled = false;
    };
    wrap.querySelector(".save").onclick = async () => {
      const c = canvasOf(img.width, img.height);
      c.getContext("2d").drawImage(img, 0, 0);
      const png = extOf(item.name) === "png";
      const path = await saveOutput(`${stripExt(item.name)} (retouchée).${png ? "png" : "jpg"}`, await toBytes(c, png ? "image/png" : "image/jpeg", 0.94));
      toast("Image enregistrée.", 3000, "Check");
      if (isApp) revealFile(path);
    };
    wrap.querySelector(".other").onclick = () => { body.innerHTML = ""; eraser(body, ctx); };
  };
  const dz = dropzone("Choisis une photo", "Tu pourras ensuite peindre sur ce que tu veux effacer.", "Choisir une image", "Eraser");
  dz.onclick = async () => { const f = (await pickFiles({ accept: IMG, multiple: false }))[0]; if (f) open(f); };
  body.append(dz);
  ctx?.setDropHandler?.((items) => { const f = items.find((i) => IMG.includes(`.${extOf(i.name)}`)); if (f) open(f); });
  const first = ctx?.initialFiles?.find((i) => IMG.includes(`.${extOf(i.name)}`));
  if (first) open(first);
}
eraser.requires = ["ai-image"];

export const aiImageTools = { "img-bg-remove": bgRemove, "video-bg-remove": videoBgRemove, "img-upscale": upscale, "video-subtitles": subtitles };
export const aiImageCustom = { "img-eraser": eraser };
