// Studio GIF et mèmes, convertisseur d'unités et de devises, palette de couleurs.
import { GIFEncoder, quantize, applyPalette } from "gifenc";
import { readBytes, saveOutput, extOf, stripExt, pickFiles } from "../platform.js";
import { el, esc, toast, dropzone, progressBox } from "../ui.js";
import { icon } from "../icons.js";
import { copyText } from "../clipboard.js";

const lazy = (name) => import("../toolpage.js").then((m) => m[name]);
const IMG = ["jpg", "jpeg", "png", "webp", "bmp"];
const VID = ["mp4", "webm", "mov", "m4v", "mkv"];

// =====================================================================
// Studio GIF et mèmes
// =====================================================================
const STICKERS = ["😂", "🔥", "👍", "😎", "❤️", "💯", "😱", "🎉", "🤔", "👀", "🙏", "⭐"];

function memeStudio(body, ctx) {
  let src = null;           // { kind: "image" | "gif" | "video", name, bitmap?, frames?, video?, duration }
  let stickers = [];        // { ch, x, y, s } en fraction de l'image
  let sel = -1;
  const ui = el(`<div class="tool-layout meme">
    <div class="panel left"><div class="meme-stage"></div><p class="muted meme-help"></p></div>
    <div class="panel right"><h3>Texte</h3>
      <div class="field"><label>Texte du haut</label><input class="input top" type="text" placeholder="QUAND LE PDF EST ENFIN PRÊT"/></div>
      <div class="field"><label>Texte du bas</label><input class="input bottom" type="text"/></div>
      <div class="field"><label>Taille du texte</label><input type="range" class="tsize" min="4" max="16" value="9"/></div>
      <div class="field"><label>Style</label><select class="tstyle"><option value="classic">Blanc contour noir (classique)</option><option value="dark">Noir contour blanc</option><option value="caption">Bandeau blanc au-dessus</option></select></div>
      <h3 style="margin-top:18px">Autocollants</h3>
      <div class="sticker-row">${STICKERS.map((s) => `<button class="stk" title="Ajouter">${s}</button>`).join("")}</div>
      <p class="muted small-p">Fais-les glisser sur l'image. Molette pour changer la taille, Suppr pour retirer.</p>
      <div class="anim-opts" hidden><h3 style="margin-top:18px">Animation</h3>
        <div class="field"><label>Début (secondes)</label><input type="number" class="input start" min="0" step="0.1" value="0"/></div>
        <div class="field"><label>Durée (secondes, 10 au plus)</label><input type="number" class="input dur" min="0.5" max="10" step="0.5" value="3"/></div>
        <div class="field"><label>Fluidité</label><select class="fps"><option value="10">10 images/s (plus léger)</option><option value="15" selected>15 images/s</option><option value="20">20 images/s</option></select></div>
        <div class="field"><label>Largeur</label><select class="gw"><option value="320">320 px (messages)</option><option value="480" selected>480 px</option><option value="640">640 px</option></select></div></div>
      <div class="field still-opts" hidden><label>Format</label><select class="fmt"><option value="png">PNG</option><option value="jpg">JPG (plus léger)</option><option value="gif">GIF</option></select></div>
      <button class="btn primary big make" disabled>Créer</button>
      <button class="btn ghost change" style="width:100%;margin-top:8px" hidden>Changer d'image ou de vidéo</button>
      <div class="prog"></div></div></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  const stage = $(".meme-stage");
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d");

  const empty = () => {
    stage.innerHTML = "";
    const dz = dropzone("Choisis une image, un GIF ou une vidéo", "Ajoute un texte et des autocollants, puis crée une image ou un GIF animé.", "Choisir un fichier", "Sticker");
    dz.onclick = async () => load((await pickFiles({ accept: [...IMG, "gif", ...VID].map((e) => "." + e), multiple: false }))[0]);
    stage.append(dz);
    $(".meme-help").textContent = "";
  };

  async function load(item) {
    if (!item) return;
    const ext = extOf(item.name);
    const bytes = await readBytes(item);
    stickers = []; sel = -1;
    try {
      if (ext === "gif" && "ImageDecoder" in window) {
        const dec = new ImageDecoder({ data: bytes, type: "image/gif" });
        await dec.tracks.ready;
        const n = dec.tracks.selectedTrack.frameCount;
        const frames = [];
        for (let i = 0; i < Math.min(n, 300); i++) {
          const { image } = await dec.decode({ frameIndex: i });
          frames.push({ bmp: await createImageBitmap(image), delay: (image.duration || 100000) / 1000 });
          image.close();
        }
        src = { kind: "gif", name: item.name, frames, w: frames[0].bmp.width, h: frames[0].bmp.height };
      } else if (VID.includes(ext)) {
        const video = document.createElement("video");
        video.muted = true; video.preload = "auto"; video.src = URL.createObjectURL(new Blob([bytes]));
        await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error("Cette vidéo ne peut pas être lue ici. Convertis-la d'abord en MP4 avec « Convertir une vidéo »."));
        });
        src = { kind: "video", name: item.name, video, w: video.videoWidth, h: video.videoHeight, duration: video.duration };
        $(".start").max = Math.max(0, video.duration - 0.5).toFixed(1);
      } else {
        src = { kind: "image", name: item.name, bitmap: await createImageBitmap(new Blob([bytes])) };
        src.w = src.bitmap.width; src.h = src.bitmap.height;
      }
    } catch (e) { toast(String(e.message || e), 5000, "TriangleAlert"); return; }
    $(".anim-opts").hidden = src.kind === "image";
    $(".still-opts").hidden = src.kind !== "image";
    $(".make").disabled = false;
    $(".make").textContent = src.kind === "image" ? "Créer l'image" : "Créer le GIF";
    $(".change").hidden = false;
    $(".meme-help").textContent = src.kind === "video" ? `Vidéo de ${src.duration.toFixed(1)} s. Choisis le passage à transformer en GIF.` : src.kind === "gif" ? `GIF de ${src.frames.length} images.` : "";
    const max = 900, s = Math.min(1, max / Math.max(src.w, src.h));
    canvas.width = Math.round(src.w * s); canvas.height = Math.round(src.h * s);
    stage.replaceChildren(canvas);
    await preview();
  }

  const seek = (video, t) => new Promise((res) => { if (Math.abs(video.currentTime - t) < 0.01) return res(); video.onseeked = () => res(); video.currentTime = t; });
  async function baseFrame() {
    if (src.kind === "image") return src.bitmap;
    if (src.kind === "gif") return src.frames[0].bmp;
    await seek(src.video, Math.min(+$(".start").value || 0, src.duration - 0.05));
    return src.video;
  }

  function overlay(ctx2, w, h, extraTop = 0) {
    const top = $(".top").value.trim().toUpperCase(), bottom = $(".bottom").value.trim().toUpperCase();
    const style = $(".tstyle").value;
    const fs = Math.round((w * +$(".tsize").value) / 100);
    ctx2.textAlign = "center"; ctx2.lineJoin = "round";
    ctx2.font = `${style === "caption" ? 700 : 900} ${fs}px Impact, "Arial Black", "Manrope Variable", sans-serif`;
    const wrap = (txt) => {
      const words = txt.split(/\s+/), lines = []; let cur = "";
      for (const wd of words) { const t = cur ? cur + " " + wd : wd; if (ctx2.measureText(t).width > w * 0.92 && cur) { lines.push(cur); cur = wd; } else cur = t; }
      if (cur) lines.push(cur);
      return lines;
    };
    const draw = (txt, yTop, fromBottom) => {
      if (!txt) return;
      const lines = wrap(txt), lh = fs * 1.08;
      lines.forEach((line, i) => {
        const y = fromBottom ? h - fs * 0.35 - (lines.length - 1 - i) * lh : yTop + fs + i * lh;
        if (style === "caption") { ctx2.fillStyle = "#111"; ctx2.fillText(line, w / 2, y); return; }
        ctx2.lineWidth = Math.max(2, fs / 7);
        ctx2.strokeStyle = style === "dark" ? "#fff" : "#000"; ctx2.fillStyle = style === "dark" ? "#000" : "#fff";
        ctx2.strokeText(line, w / 2, y); ctx2.fillText(line, w / 2, y);
      });
    };
    if (style === "caption") draw([top, bottom].filter(Boolean).join(" "), fs * 0.1, false);
    else { draw(top, fs * 0.15 + extraTop, false); draw(bottom, 0, true); }
    for (const [i, st] of stickers.entries()) {
      const s = st.s * w;
      ctx2.font = `${s}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx2.textBaseline = "middle";
      ctx2.fillText(st.ch, st.x * w, st.y * (h - extraTop) + extraTop);
      ctx2.textBaseline = "alphabetic";
      if (i === sel && ctx2 === g) { ctx2.strokeStyle = "rgba(46,134,222,.9)"; ctx2.lineWidth = 2; ctx2.setLineDash([6, 4]); ctx2.strokeRect(st.x * w - s * 0.6, st.y * (h - extraTop) + extraTop - s * 0.6, s * 1.2, s * 1.2); ctx2.setLineDash([]); }
    }
  }

  // Le style « bandeau » ajoute une bande blanche au-dessus de l'image.
  const bandOf = (w) => ($(".tstyle").value === "caption" && ($(".top").value || $(".bottom").value) ? Math.round((w * +$(".tsize").value) / 100 * 1.6) : 0);
  function compose(ctx2, frame, w, h) {
    const band = bandOf(w);
    ctx2.fillStyle = "#fff"; ctx2.fillRect(0, 0, w, h + band);
    ctx2.drawImage(frame, 0, band, w, h);
    overlay(ctx2, w, h + band, band);
  }
  async function preview() {
    if (!src) return;
    const frame = await baseFrame();
    const w = canvas.width, h = Math.round((src.h / src.w) * w);
    const band = bandOf(w);
    if (canvas.height !== h + band) canvas.height = h + band;
    compose(g, frame, w, h);
  }
  for (const s of [".top", ".bottom", ".tsize", ".tstyle", ".start"]) $(s).addEventListener("input", preview);

  // Autocollants : ajout, glisser, molette, suppression
  ui.querySelectorAll(".stk").forEach((b) => (b.onclick = () => { if (!src) return; stickers.push({ ch: b.textContent, x: 0.5, y: 0.5, s: 0.16 }); sel = stickers.length - 1; preview(); }));
  const hit = (e) => {
    const r = canvas.getBoundingClientRect(), band = bandOf(canvas.width) * (r.height / canvas.height);
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top - band) / (r.height - band);
    for (let i = stickers.length - 1; i >= 0; i--) { const st = stickers[i]; if (Math.abs(st.x - x) < st.s * 0.6 && Math.abs(st.y - y) < (st.s * 0.6 * r.width) / (r.height - band)) return { i, x, y }; }
    return { i: -1, x, y };
  };
  let drag = null;
  canvas.addEventListener("pointerdown", (e) => { const h = hit(e); sel = h.i; if (h.i >= 0) { drag = { dx: stickers[h.i].x - h.x, dy: stickers[h.i].y - h.y }; canvas.setPointerCapture(e.pointerId); } preview(); });
  canvas.addEventListener("pointermove", (e) => { if (!drag || sel < 0) return; const h = hit(e); stickers[sel].x = h.x + drag.dx; stickers[sel].y = h.y + drag.dy; preview(); });
  canvas.addEventListener("pointerup", () => (drag = null));
  canvas.addEventListener("wheel", (e) => { if (sel < 0) return; e.preventDefault(); stickers[sel].s = Math.min(0.6, Math.max(0.05, stickers[sel].s * (e.deltaY < 0 ? 1.1 : 0.9))); preview(); }, { passive: false });
  const onKey = (e) => {
    if (!document.body.contains(ui)) { document.removeEventListener("keydown", onKey); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && sel >= 0 && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { stickers.splice(sel, 1); sel = -1; preview(); }
  };
  document.addEventListener("keydown", onKey);

  $(".change").onclick = () => { src = null; $(".make").disabled = true; $(".change").hidden = true; empty(); };
  $(".make").onclick = async () => {
    const btn = $(".make"); btn.disabled = true;
    const p = progressBox(); $(".prog").replaceChildren(p.node);
    const keepSel = sel; sel = -1;
    try {
      const base = stripExt(src.name);
      let out;
      if (src.kind === "image" && $(".fmt").value !== "gif") {
        const c = new OffscreenCanvas(src.w, src.h + bandOf(src.w)); const g2 = c.getContext("2d");
        compose(g2, src.bitmap, src.w, src.h);
        const type = $(".fmt").value === "jpg" ? "image/jpeg" : "image/png";
        out = { name: `${base} (mème).${$(".fmt").value}`, bytes: new Uint8Array(await (await c.convertToBlob({ type, quality: 0.92 })).arrayBuffer()) };
      } else {
        const W = src.kind === "image" ? Math.min(640, src.w) : +$(".gw").value;
        const H = Math.round((src.h / src.w) * W), band = bandOf(W);
        const c = new OffscreenCanvas(W, H + band); const g2 = c.getContext("2d", { willReadFrequently: true });
        const gif = GIFEncoder();
        const frames = [];
        if (src.kind === "gif") { let t = 0; for (const f of src.frames) { frames.push({ draw: f.bmp, delay: f.delay }); t += f.delay; } }
        else if (src.kind === "image") frames.push({ draw: src.bitmap, delay: 1000 });
        else {
          const fps = +$(".fps").value, start = +$(".start").value || 0, dur = Math.min(10, Math.max(0.5, +$(".dur").value || 3));
          const n = Math.round(Math.min(dur, src.duration - start) * fps);
          for (let i = 0; i < n; i++) frames.push({ t: start + i / fps, delay: 1000 / fps });
        }
        for (const [i, f] of frames.entries()) {
          p.set((i / frames.length) * 100, `Image ${i + 1} / ${frames.length}`);
          if (f.t != null) await seek(src.video, f.t);
          compose(g2, f.draw || src.video, W, H);
          const { data } = g2.getImageData(0, 0, W, H + band);
          const palette = quantize(data, 256);
          gif.writeFrame(applyPalette(data, palette), W, H + band, { palette, delay: Math.round(f.delay) });
        }
        gif.finish();
        out = { name: `${base} (mème).gif`, bytes: gif.bytes() };
      }
      const path = await saveOutput(out.name, out.bytes);
      const showResult = await lazy("showResult");
      showResult(body, [{ ...out, path }], () => { body.innerHTML = ""; memeStudio(body, ctx); });
    } catch (e) {
      $(".prog").replaceChildren(el(`<div class="error">${esc(e.message || e)}</div>`));
      btn.disabled = false; sel = keepSel;
    }
  };
  ctx.setDropHandler((items) => load(items[0]));
  empty();
  if (ctx.initialFiles?.length) load(ctx.initialFiles[0]);
}

// =====================================================================
// Convertisseur d'unités et de devises
// =====================================================================
const UNITS = {
  length: { name: "Longueur", units: [["mm", "Millimètre", 0.001], ["cm", "Centimètre", 0.01], ["m", "Mètre", 1], ["km", "Kilomètre", 1000], ["in", "Pouce", 0.0254], ["ft", "Pied", 0.3048], ["yd", "Yard", 0.9144], ["mi", "Mile", 1609.344], ["nmi", "Mille marin", 1852]] },
  mass: { name: "Masse", units: [["mg", "Milligramme", 1e-6], ["g", "Gramme", 0.001], ["kg", "Kilogramme", 1], ["t", "Tonne", 1000], ["oz", "Once", 0.028349523125], ["lb", "Livre (lb)", 0.45359237], ["st", "Stone", 6.35029318]] },
  cooking: { name: "Cuisine", units: [["ml", "Millilitre", 0.001], ["cl", "Centilitre", 0.01], ["dl", "Décilitre", 0.1], ["l", "Litre", 1], ["cac", "Cuillère à café", 0.005], ["cas", "Cuillère à soupe", 0.015], ["tasse", "Tasse (US)", 0.2365882365], ["verre", "Verre (20 cl)", 0.2], ["floz", "Once liquide (US)", 0.0295735295625], ["pint", "Pinte (UK)", 0.56826125]] },
  volume: { name: "Volume", units: [["cm3", "Centimètre cube", 1e-6], ["l", "Litre", 0.001], ["m3", "Mètre cube", 1], ["galus", "Gallon (US)", 0.003785411784], ["galuk", "Gallon (UK)", 0.00454609]] },
  temp: { name: "Température", units: [["c", "Celsius (°C)"], ["f", "Fahrenheit (°F)"], ["k", "Kelvin (K)"]] },
  speed: { name: "Vitesse", units: [["kmh", "km/h", 1 / 3.6], ["ms", "m/s", 1], ["mph", "mph", 0.44704], ["kn", "Nœud", 0.514444]] },
  area: { name: "Surface", units: [["cm2", "cm²", 1e-4], ["m2", "m²", 1], ["a", "Are", 100], ["ha", "Hectare", 1e4], ["km2", "km²", 1e6], ["ft2", "Pied carré", 0.09290304], ["ac", "Acre", 4046.8564224]] },
  data: { name: "Données", units: [["o", "Octet", 1], ["ko", "Ko", 1e3], ["mo", "Mo", 1e6], ["go", "Go", 1e9], ["to", "To", 1e12], ["kio", "Kio", 1024], ["mio", "Mio", 1024 ** 2], ["gio", "Gio", 1024 ** 3]] },
  time: { name: "Durée", units: [["s", "Seconde", 1], ["min", "Minute", 60], ["h", "Heure", 3600], ["j", "Jour", 86400], ["sem", "Semaine", 604800], ["an", "Année", 31557600]] },
  money: { name: "Devises", units: [] },
};
const CURRENCIES = { EUR: "Euro", USD: "Dollar américain", GBP: "Livre sterling", CHF: "Franc suisse", CAD: "Dollar canadien", JPY: "Yen", CNY: "Yuan", AUD: "Dollar australien", TRY: "Livre turque", MAD: "Dirham marocain", DZD: "Dinar algérien", TND: "Dinar tunisien", XOF: "Franc CFA", SEK: "Couronne suédoise", NOK: "Couronne norvégienne", DKK: "Couronne danoise", PLN: "Zloty", BRL: "Real", INR: "Roupie indienne", MXN: "Peso mexicain", KRW: "Won" };

async function rates() {
  const cached = JSON.parse(localStorage.getItem("docit.rates") || "null");
  if (cached && Date.now() - cached.at < 6 * 3600e3) return cached;
  for (const url of ["https://open.er-api.com/v6/latest/EUR", "https://api.frankfurter.app/latest?from=EUR"]) {
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      const j = await r.json();
      const table = j.rates; if (!table) continue;
      table.EUR = 1;
      const out = { at: Date.now(), date: j.time_last_update_utc || j.date || "", rates: table };
      localStorage.setItem("docit.rates", JSON.stringify(out));
      return out;
    } catch {}
  }
  if (cached) return { ...cached, stale: true };
  throw new Error("Impossible de récupérer les taux de change : vérifie ta connexion internet.");
}

function unitConverter(body) {
  const ui = el(`<div class="units">
    <div class="seg unit-cats">${Object.entries(UNITS).map(([k, c]) => `<button data-k="${k}">${esc(c.name)}</button>`).join("")}</div>
    <div class="panel unit-box">
      <div class="unit-side"><input class="input big-num a" type="text" inputmode="decimal" value="1"/><select class="input ua"></select></div>
      <button class="btn ghost icon-only swap" title="Inverser">${icon("ArrowLeftRight", 18)}</button>
      <div class="unit-side"><input class="input big-num b" type="text" inputmode="decimal"/><select class="input ub"></select></div>
    </div>
    <p class="muted unit-note"></p>
    <div class="panel unit-all"><h3>Toutes les conversions</h3><div class="unit-grid"></div></div></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  let cat = "length", money = null;
  const num = (v) => parseFloat(String(v).replace(/\s/g, "").replace(",", "."));
  const fmt = (v) => !isFinite(v) ? "" : Math.abs(v) >= 1e9 || (Math.abs(v) < 1e-4 && v !== 0) ? v.toExponential(4).replace(".", ",") : (+v.toPrecision(10)).toLocaleString("fr-FR", { maximumFractionDigits: 6 });
  const list = () => cat === "money" ? Object.keys(CURRENCIES).filter((c) => money?.rates[c]).map((c) => [c, `${c} · ${CURRENCIES[c]}`]) : UNITS[cat].units.map(([id, n]) => [id, n]);
  const convert = (v, from, to) => {
    if (cat === "temp") {
      const c = from === "c" ? v : from === "f" ? (v - 32) * 5 / 9 : v - 273.15;
      return to === "c" ? c : to === "f" ? c * 9 / 5 + 32 : c + 273.15;
    }
    if (cat === "money") return (v / money.rates[from]) * money.rates[to];
    const f = Object.fromEntries(UNITS[cat].units.map((u) => [u[0], u[2]]));
    return (v * f[from]) / f[to];
  };
  const fill = () => {
    const opts = list().map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join("");
    $(".ua").innerHTML = opts; $(".ub").innerHTML = opts;
    const defaults = { length: ["cm", "in"], mass: ["kg", "lb"], cooking: ["cas", "ml"], volume: ["l", "galus"], temp: ["c", "f"], speed: ["kmh", "mph"], area: ["m2", "ft2"], data: ["go", "mo"], time: ["h", "min"], money: ["EUR", "USD"] }[cat];
    $(".ua").value = defaults[0]; $(".ub").value = defaults[1];
  };
  const calc = (fromB = false) => {
    const [i, o, si, so] = fromB ? [$(".b"), $(".a"), $(".ub"), $(".ua")] : [$(".a"), $(".b"), $(".ua"), $(".ub")];
    const v = num(i.value);
    o.value = isFinite(v) && (cat !== "money" || money) ? fmt(convert(v, si.value, so.value)) : "";
    const grid = $(".unit-grid"); grid.innerHTML = "";
    const base = num($(".a").value);
    if (isFinite(base) && (cat !== "money" || money)) for (const [id, n] of list()) if (id !== $(".ua").value) grid.append(el(`<div class="unit-cell"><b>${fmt(convert(base, $(".ua").value, id))}</b><span>${esc(n)}</span></div>`));
  };
  const setCat = async (k) => {
    cat = k;
    ui.querySelectorAll(".unit-cats button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
    $(".unit-note").textContent = "";
    if (k === "money") {
      $(".unit-note").textContent = "Récupération des taux du jour";
      try {
        money = await rates();
        const d = money.date ? new Date(money.date) : new Date(money.at);
        $(".unit-note").textContent = money.stale ? `Pas de connexion : derniers taux connus, du ${d.toLocaleDateString()}.` : `Taux du ${d.toLocaleDateString()}. Indicatif : ta banque peut appliquer des frais.`;
      } catch (e) { $(".unit-note").textContent = e.message; money = null; }
    }
    fill(); calc();
  };
  ui.querySelectorAll(".unit-cats button").forEach((b) => (b.onclick = () => setCat(b.dataset.k)));
  $(".a").oninput = () => calc(); $(".b").oninput = () => calc(true);
  $(".ua").onchange = () => calc(); $(".ub").onchange = () => calc();
  $(".swap").onclick = () => { const a = $(".ua").value; $(".ua").value = $(".ub").value; $(".ub").value = a; calc(); };
  setCat("length");
}

// =====================================================================
// Palette de couleurs et pipette
// =====================================================================
const hex = ([r, g, b]) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
  }
  return `hsl(${Math.round(h)}, ${Math.round(s * 100)} %, ${Math.round(l * 100)} %)`.replace(/ %/g, "%");
}
/** Couleurs principales d'une image (k-moyennes sur une version réduite). */
export function extractPalette(data, k = 8) {
  const px = [];
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) px.push([data[i], data[i + 1], data[i + 2]]);
  if (!px.length) return [];
  let cents = Array.from({ length: k }, (_, i) => px[Math.floor(((i + 0.5) / k) * px.length)].slice());
  const assign = new Array(px.length).fill(0);
  for (let it = 0; it < 12; it++) {
    for (let i = 0; i < px.length; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < cents.length; c++) { const d = (px[i][0] - cents[c][0]) ** 2 + (px[i][1] - cents[c][1]) ** 2 + (px[i][2] - cents[c][2]) ** 2; if (d < bd) { bd = d; best = c; } }
      assign[i] = best;
    }
    const sum = cents.map(() => [0, 0, 0, 0]);
    px.forEach((p, i) => { const s = sum[assign[i]]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; });
    cents = sum.map((s, c) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : cents[c]));
  }
  const counts = cents.map((_, c) => assign.filter((a) => a === c).length);
  const out = cents.map((c, i) => ({ rgb: c.map(Math.round), n: counts[i] })).filter((c) => c.n > 0).sort((a, b) => b.n - a.n);
  // fusionne les couleurs presque identiques
  const merged = [];
  for (const c of out) if (!merged.some((m) => Math.hypot(m.rgb[0] - c.rgb[0], m.rgb[1] - c.rgb[1], m.rgb[2] - c.rgb[2]) < 18)) merged.push(c);
  return merged.map((c) => ({ ...c, share: c.n / px.length }));
}

function colorPalette(body, ctx) {
  let colors = [];
  const picked = JSON.parse(localStorage.getItem("docit.picked") || "[]");
  const ui = el(`<div class="tool-layout palette">
    <div class="panel left"><div class="pal-img"></div><div class="pal-swatches"></div></div>
    <div class="panel right"><h3>Pipette</h3>
      <p class="muted small-p">Prends la couleur de n'importe quel point de l'écran, même en dehors de DocIt.</p>
      <button class="btn primary big pick">${icon("Eyedropper", 16)}Prendre une couleur à l'écran</button>
      <div class="picked"></div>
      <h3 style="margin-top:18px">Palette</h3>
      <div class="field"><label>Nombre de couleurs</label><select class="k"><option>5</option><option selected>8</option><option>12</option></select></div>
      <button class="btn ghost css" disabled style="width:100%">Copier en CSS</button>
      <button class="btn ghost png" disabled style="width:100%;margin-top:8px">Enregistrer la palette (PNG)</button></div></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  const swatch = (c) => {
    const h = hex(c.rgb);
    const s = el(`<button class="sw" title="Cliquer pour copier"><i style="background:${h}"></i><b>${h}</b><span>rgb(${c.rgb.join(", ")})</span><span>${hsl(c.rgb)}</span>${c.share ? `<em>${Math.round(c.share * 100)} %</em>` : ""}</button>`);
    s.onclick = () => { copyText(h); toast(`${h} copié`, 1800, "Check"); };
    return s;
  };
  const drawPicked = () => {
    const box = $(".picked"); box.innerHTML = "";
    picked.slice(0, 8).forEach((h) => {
      const rgb = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      box.append(swatch({ rgb }));
    });
  };
  drawPicked();
  $(".pick").onclick = async () => {
    if (!("EyeDropper" in window)) { toast("La pipette n'est pas disponible sur ce système.", 4000, "TriangleAlert"); return; }
    try {
      const { sRGBHex } = await new EyeDropper().open();
      const h = sRGBHex.startsWith("#") ? sRGBHex.toUpperCase() : hex(sRGBHex.match(/\d+/g).map(Number));
      picked.unshift(h); picked.splice(20);
      localStorage.setItem("docit.picked", JSON.stringify(picked));
      drawPicked(); copyText(h); toast(`${h} copié`, 1800, "Check");
    } catch {}
  };
  let bitmap = null;
  const analyse = () => {
    if (!bitmap) return;
    const s = Math.min(1, 140 / Math.max(bitmap.width, bitmap.height));
    const c = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * s)), Math.max(1, Math.round(bitmap.height * s)));
    const g = c.getContext("2d"); g.drawImage(bitmap, 0, 0, c.width, c.height);
    colors = extractPalette(g.getImageData(0, 0, c.width, c.height).data, +$(".k").value);
    const box = $(".pal-swatches"); box.innerHTML = "";
    colors.forEach((c) => box.append(swatch(c)));
    $(".css").disabled = $(".png").disabled = !colors.length;
  };
  const load = async (item) => {
    if (!item || ![...IMG, "gif"].includes(extOf(item.name))) return;
    bitmap = await createImageBitmap(new Blob([await readBytes(item)]));
    const img = document.createElement("canvas");
    img.width = bitmap.width; img.height = bitmap.height; img.getContext("2d").drawImage(bitmap, 0, 0);
    img.title = "Clique pour prendre une couleur";
    img.onclick = (e) => {
      const r = img.getBoundingClientRect();
      const d = img.getContext("2d").getImageData(Math.floor(((e.clientX - r.left) / r.width) * img.width), Math.floor(((e.clientY - r.top) / r.height) * img.height), 1, 1).data;
      const h = hex([d[0], d[1], d[2]]);
      picked.unshift(h); picked.splice(20); localStorage.setItem("docit.picked", JSON.stringify(picked)); drawPicked(); copyText(h); toast(`${h} copié`, 1800, "Check");
    };
    $(".pal-img").replaceChildren(img);
    analyse();
  };
  const empty = () => {
    const dz = dropzone("Choisis une image", "DocIt en tire les couleurs principales. Clique ensuite sur l'image pour prendre une couleur précise.", "Choisir une image", "Palette");
    dz.onclick = async () => load((await pickFiles({ accept: [...IMG, "gif"].map((e) => "." + e), multiple: false }))[0]);
    $(".pal-img").replaceChildren(dz);
  };
  $(".k").onchange = analyse;
  $(".css").onclick = () => { copyText(`:root {\n${colors.map((c, i) => `  --couleur-${i + 1}: ${hex(c.rgb)};`).join("\n")}\n}`); toast("Palette copiée en CSS", 2000, "Check"); };
  $(".png").onclick = async () => {
    const W = 160, c = new OffscreenCanvas(W * colors.length, 220), g = c.getContext("2d");
    colors.forEach((col, i) => { g.fillStyle = hex(col.rgb); g.fillRect(i * W, 0, W, 170); g.fillStyle = "#fff"; g.fillRect(i * W, 170, W, 50); g.fillStyle = "#222"; g.font = "600 20px sans-serif"; g.textAlign = "center"; g.fillText(hex(col.rgb), i * W + W / 2, 203); });
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    const path = await saveOutput("Palette.png", bytes);
    toast(`Enregistré : ${path.split(/[\\/]/).pop()}`, 3500, "Check");
  };
  ctx.setDropHandler((items) => load(items[0]));
  empty();
  if (ctx.initialFiles?.length) load(ctx.initialFiles[0]);
}

export const funCustom = { "gif-meme": memeStudio, "unit-convert": unitConverter, "color-palette": colorPalette };
