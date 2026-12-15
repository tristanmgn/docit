// Mini éditeur vidéo (façon CapCut) : frise avec plusieurs pistes (vidéo, musique, textes, sous-titres),
// découpe, déplacement, vitesse, fondus, aperçu en direct, sous-titres automatiques (IA de sous-titres)
// et export aux formats TikTok, YouTube et Instagram. Le rendu final est fait par ffmpeg.

import { isApp, invoke, listen, pickFiles, mediaSrc, outputPath, writeFileAt, extOf, stripExt } from "../platform.js";
import { el, esc, toast, dropzone, progressBox, modal, friendlyError } from "../ui.js";
import { icon } from "../icons.js";
import { packStatus, installPack } from "../packs.js";
import { editorFonts } from "../fontpack.js";

const VIDEO = ["mp4", "mov", "mkv", "webm", "avi", "m4v", "wmv"];
const AUDIO = ["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus"];
const IMAGE = ["jpg", "jpeg", "png", "webp"];
const PRESETS = {
  youtube: { name: "YouTube (16:9, 1080p)", w: 1920, h: 1080 },
  tiktok: { name: "TikTok, Reels, Shorts (9:16)", w: 1080, h: 1920 },
  instagram: { name: "Instagram (carré)", w: 1080, h: 1080 },
  insta45: { name: "Instagram portrait (4:5)", w: 1080, h: 1350 },
  hd720: { name: "Léger (720p, 16:9)", w: 1280, h: 720 },
};
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${(s % 60).toFixed(1).padStart(4, "0")}`; };
let uid = 0, jobN = 0;
const nid = () => `c${++uid}`;

function studio(body) {
  const st = {
    preset: "youtube",
    clips: [],     // piste vidéo, à la suite : { id, item, kind: video|image, dur, in, out, speed, vol, fade }
    music: [],     // { id, item, dur, start, in, out, vol }
    texts: [],     // { id, text, start, dur, x, y, size, color, font, bg, sub }
    sel: null,     // { type, id }
    t: 0, playing: false, zoom: 40,  // pixels par seconde
  };
  const undoStack = [];
  const snap = () => { undoStack.push(JSON.stringify({ clips: st.clips.map(strip), music: st.music.map(strip), texts: st.texts })); if (undoStack.length > 60) undoStack.shift(); };
  const strip = (c) => ({ ...c, item: { name: c.item.name, path: c.item.path, _k: c.item._k } });
  const items = new Map(); // garde les fichiers (avec leur File dans le navigateur)
  const undo = () => {
    const s = undoStack.pop(); if (!s) return;
    const d = JSON.parse(s);
    const back = (c) => ({ ...c, item: items.get(c.item._k) || c.item });
    st.clips = d.clips.map(back); st.music = d.music.map(back); st.texts = d.texts; st.sel = null; draw();
  };

  const ui = el(`<div class="studio">
    <div class="st-top">
      <div class="panel st-preview"><div class="st-screen"><div class="st-frame"><video class="v1" playsinline></video><video class="v2" playsinline></video><img class="st-img" alt=""/><canvas class="st-over"></canvas></div></div>
        <div class="st-transport">
          <button class="btn ghost icon-only small back5" title="Début">${icon("ChevronLeft", 16)}</button>
          <button class="btn primary icon-only play" title="Lecture (Espace)">${icon("Play", 16)}</button>
          <span class="st-time">0:00.0 / 0:00.0</span>
          <span class="grow"></span>
          <select class="preset" title="Format d'export">${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join("")}</select>
        </div></div>
      <div class="panel st-side"><div class="st-props"></div></div>
    </div>
    <div class="panel st-timeline">
      <div class="st-tools">
        <button class="btn ghost small add-video">${icon("Plus", 14)}Vidéo ou photo</button>
        <button class="btn ghost small add-music">${icon("Music", 14)}Musique</button>
        <button class="btn ghost small add-text">${icon("Type", 14)}Texte</button>
        <button class="btn ghost small auto-subs">${icon("Captions", 14)}Sous-titres auto</button>
        <span class="sep"></span>
        <button class="btn ghost small split" title="Couper à la tête de lecture (S)">${icon("Scissors", 14)}Couper</button>
        <button class="btn ghost small del" title="Supprimer (Suppr)">${icon("Trash2", 14)}</button>
        <button class="btn ghost small undo" title="Annuler (Ctrl+Z)">${icon("Undo2", 14)}</button>
        <span class="grow"></span>
        <label class="zoomc">${icon("ZoomIn", 14)}<input type="range" class="zoom" min="8" max="160" value="40"/></label>
        <button class="btn primary small export">${icon("Export", 14)}Exporter</button>
      </div>
      <div class="st-scroll"><div class="st-tracks">
        <div class="st-ruler"></div>
        <div class="st-track" data-tr="video"><span class="st-lbl">${icon("Film", 13)}</span><div class="st-lane"></div></div>
        <div class="st-track" data-tr="text"><span class="st-lbl">${icon("Type", 13)}</span><div class="st-lane"></div></div>
        <div class="st-track" data-tr="music"><span class="st-lbl">${icon("Music", 13)}</span><div class="st-lane"></div></div>
        <div class="st-head"></div>
      </div></div>
      <div class="st-prog"></div>
    </div></div>`);
  body.append(ui);
  const $ = (s) => ui.querySelector(s);
  const v1 = $(".v1"), v2 = $(".v2"), img = $(".st-img"), over = $(".st-over"), oc = over.getContext("2d");
  const audios = new Map();
  let fonts = ["Manrope Variable", "Arial", "Impact"];
  editorFonts().then((f) => { fonts = f; drawProps(); });

  // ---------- Calculs de la frise ----------
  const clipLen = (c) => (c.out - c.in) / c.speed;
  const starts = () => { let t = 0; return st.clips.map((c) => { const s = t; t += clipLen(c); return s; }); };
  const total = () => Math.max(st.clips.reduce((a, c) => a + clipLen(c), 0), ...st.music.map((m) => m.start + (m.out - m.in)), ...st.texts.map((x) => x.start + x.dur), 0);
  const at = (t) => { const s = starts(); for (let i = 0; i < st.clips.length; i++) if (t >= s[i] && t < s[i] + clipLen(st.clips[i])) return { c: st.clips[i], s: s[i], i }; return null; };
  const findSel = () => !st.sel ? null : (st.sel.type === "clip" ? st.clips : st.sel.type === "music" ? st.music : st.texts).find((x) => x.id === st.sel.id);

  // ---------- Ajouter des médias ----------
  async function probe(item) {
    const ext = extOf(item.name);
    if (IMAGE.includes(ext)) return 4;
    if (item.path && isApp) { try { const d = await invoke("media_duration", { path: item.path }); if (d) return d; } catch {} }
    return await new Promise((res) => {
      const m = document.createElement(AUDIO.includes(ext) ? "audio" : "video");
      m.preload = "metadata"; m.src = mediaSrc(item);
      m.onloadedmetadata = () => res(isFinite(m.duration) ? m.duration : 5);
      m.onerror = () => res(5);
    });
  }
  async function thumb(item, tsec) {
    if (IMAGE.includes(extOf(item.name))) return mediaSrc(item);
    return await new Promise((res) => {
      const v = document.createElement("video");
      v.muted = true; v.preload = "auto"; v.src = mediaSrc(item);
      v.onloadeddata = () => { v.currentTime = Math.min(tsec || 0.5, (v.duration || 1) / 2); };
      v.onseeked = () => { try { const c = document.createElement("canvas"); c.width = 96; c.height = 54; c.getContext("2d").drawImage(v, 0, 0, 96, 54); res(c.toDataURL("image/jpeg", 0.6)); } catch { res(""); } };
      v.onerror = () => res("");
      setTimeout(() => res(""), 6000);
    });
  }
  const keep = (item) => { item._k ??= nid(); items.set(item._k, item); return item; };
  async function addMedia(list) {
    if (!list?.length) return;
    snap();
    for (const raw of list) {
      const item = keep(raw);
      const ext = extOf(item.name);
      if (AUDIO.includes(ext)) {
        const dur = await probe(item);
        st.music.push({ id: nid(), item, dur, start: st.t, in: 0, out: dur, vol: 80 });
      } else if (VIDEO.includes(ext) || IMAGE.includes(ext)) {
        const dur = await probe(item);
        const c = { id: nid(), item, kind: IMAGE.includes(ext) ? "image" : "video", dur: IMAGE.includes(ext) ? 600 : dur, in: 0, out: IMAGE.includes(ext) ? 4 : dur, speed: 1, vol: 100, fade: false };
        st.clips.push(c);
        thumb(item).then((u) => { c.thumb = u; drawTimeline(); });
      }
    }
    draw();
  }
  $(".add-video").onclick = async () => addMedia(await pickFiles({ accept: [...VIDEO, ...IMAGE].map((e) => "." + e), multiple: true }));
  $(".add-music").onclick = async () => addMedia(await pickFiles({ accept: AUDIO.map((e) => "." + e), multiple: true }));
  $(".add-text").onclick = () => {
    snap();
    const x = { id: nid(), text: "Ton texte", start: st.t, dur: 3, x: 0.5, y: 0.2, size: 8, color: "#ffffff", font: "Manrope Variable", bg: false, bold: true };
    st.texts.push(x); st.sel = { type: "text", id: x.id }; draw();
  };

  // ---------- Couper, supprimer ----------
  function split() {
    const h = at(st.t);
    if (h) {
      const { c, s, i } = h;
      const cut = c.in + (st.t - s) * c.speed;
      if (cut - c.in < 0.1 || c.out - cut < 0.1) return;
      snap();
      const b = { ...c, id: nid(), in: cut, fade: false };
      c.out = cut;
      st.clips.splice(i + 1, 0, b);
      st.sel = { type: "clip", id: b.id };
      thumb(b.item, b.in + 0.2).then((u) => { b.thumb = u; drawTimeline(); });
      draw();
      return;
    }
    const m = st.music.find((x) => st.t > x.start && st.t < x.start + (x.out - x.in));
    if (m) { snap(); const cut = m.in + (st.t - m.start); const b = { ...m, id: nid(), in: cut, start: st.t }; m.out = cut; st.music.push(b); draw(); }
  }
  function del() {
    const s = st.sel; if (!s) return;
    snap();
    if (s.type === "clip") st.clips = st.clips.filter((x) => x.id !== s.id);
    if (s.type === "music") st.music = st.music.filter((x) => x.id !== s.id);
    if (s.type === "text") st.texts = st.texts.filter((x) => x.id !== s.id);
    st.sel = null; draw();
  }
  $(".split").onclick = split;
  $(".del").onclick = del;
  $(".undo").onclick = undo;
  $(".zoom").oninput = (e) => { st.zoom = +e.target.value; drawTimeline(); };
  $(".preset").onchange = (e) => { st.preset = e.target.value; layoutScreen(); renderFrame(); };

  // ---------- Frise ----------
  const lanes = { video: ui.querySelector('[data-tr="video"] .st-lane'), text: ui.querySelector('[data-tr="text"] .st-lane'), music: ui.querySelector('[data-tr="music"] .st-lane') };
  const head = $(".st-head"), ruler = $(".st-ruler"), scroll = $(".st-scroll"), tracks = $(".st-tracks");
  const LBL = 34;
  function drawTimeline() {
    const z = st.zoom, T = Math.max(total() + 5, 20);
    tracks.style.width = `${LBL + T * z + 40}px`;
    const step = z >= 80 ? 1 : z >= 30 ? 2 : z >= 15 ? 5 : 10;
    ruler.innerHTML = Array.from({ length: Math.ceil(T / step) + 1 }, (_, i) => `<span style="left:${LBL + i * step * z}px">${fmt(i * step).replace(/\.0$/, "")}</span>`).join("");
    const s = starts();
    lanes.video.innerHTML = "";
    st.clips.forEach((c, i) => {
      const b = el(`<div class="st-clip ${c.kind} ${st.sel?.id === c.id ? "sel" : ""}" style="left:${s[i] * z}px;width:${Math.max(6, clipLen(c) * z)}px;${c.thumb ? `background-image:url('${c.thumb}')` : ""}">
        <i class="hl"></i><span class="nm">${esc(c.item.name)}${c.speed !== 1 ? ` · x${c.speed}` : ""}</span>${transOf(c) !== "none" && i ? `<b class="fd" title="Transition : ${esc(TRANS[transOf(c)])}"></b>` : ""}${(c.kf || []).map((k) => `<em class="kf" data-t="${k.t}" style="left:max(7px, ${k.t * z}px)" title="Losange à ${fmt(k.t)}"></em>`).join("")}<i class="hr"></i></div>`);
      bindClip(b, c, i);
      lanes.video.append(b);
    });
    lanes.music.innerHTML = "";
    for (const m of st.music) {
      const b = el(`<div class="st-clip music ${st.sel?.id === m.id ? "sel" : ""}" style="left:${m.start * z}px;width:${Math.max(6, (m.out - m.in) * z)}px"><i class="hl"></i><span class="nm">${esc(m.item.name)}</span><i class="hr"></i></div>`);
      bindFree(b, m, "music");
      lanes.music.append(b);
    }
    lanes.text.innerHTML = "";
    for (const x of st.texts) {
      const b = el(`<div class="st-clip text ${x.sub ? "sub" : ""} ${st.sel?.id === x.id ? "sel" : ""}" style="left:${x.start * z}px;width:${Math.max(6, x.dur * z)}px"><i class="hl"></i><span class="nm">${esc(x.text)}</span><i class="hr"></i></div>`);
      bindFree(b, x, "text");
      lanes.text.append(b);
    }
    head.style.left = `${LBL + st.t * z}px`;
  }
  // glisser un élément : déplacer (milieu) ou rogner (bords)
  function drag(e, onMove, onEnd) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX; let moved = false;
    const mv = (ev) => { const dx = (ev.clientX - x0) / st.zoom; if (Math.abs(ev.clientX - x0) > 2 && !moved) { moved = true; snap(); } if (moved) onMove(dx, ev); };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); onEnd?.(moved); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }
  function bindClip(b, c, i) {
    // clic sur un losange : la tête de lecture va dessus
    b.querySelectorAll(".kf").forEach((k) => k.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      st.sel = { type: "clip", id: c.id };
      st.t = (starts()[st.clips.indexOf(c)] || 0) + +k.dataset.t;
      renderFrame(true); drawProps(); drawTimeline();
    }));
    b.onpointerdown = (e) => {
      st.sel = { type: "clip", id: c.id };
      const edge = e.target.classList.contains("hl") ? "l" : e.target.classList.contains("hr") ? "r" : "";
      const o = { in: c.in, out: c.out };
      drag(e, (dx, ev) => {
        if (edge === "l") c.in = Math.min(o.out - 0.1, Math.max(0, o.in + dx * c.speed));
        else if (edge === "r") c.out = Math.max(o.in + 0.1, Math.min(c.dur, o.out + dx * c.speed));
        else {
          // réordonner : on vise la place sous la souris
          const t = (ev.clientX - lanes.video.getBoundingClientRect().left) / st.zoom;
          const s = starts(); let j = st.clips.length - 1;
          for (let k = 0; k < st.clips.length; k++) if (t < s[k] + clipLen(st.clips[k]) / 2) { j = k; break; }
          const cur = st.clips.indexOf(c);
          if (j !== cur) { st.clips.splice(cur, 1); st.clips.splice(j, 0, c); }
        }
        drawTimeline();
      }, () => { draw(); });
      drawProps(); drawTimeline();
    };
  }
  function bindFree(b, x, type) {
    b.onpointerdown = (e) => {
      st.sel = { type, id: x.id };
      const edge = e.target.classList.contains("hl") ? "l" : e.target.classList.contains("hr") ? "r" : "";
      const o = { start: x.start, dur: x.dur, in: x.in, out: x.out };
      drag(e, (dx) => {
        if (type === "text") {
          if (edge === "l") { const ns = Math.max(0, Math.min(o.start + o.dur - 0.2, o.start + dx)); x.dur = o.dur + (o.start - ns); x.start = ns; }
          else if (edge === "r") x.dur = Math.max(0.2, o.dur + dx);
          else x.start = Math.max(0, o.start + dx);
        } else {
          if (edge === "l") { const ni = Math.max(0, Math.min(o.out - 0.2, o.in + dx)); x.start = o.start + (ni - o.in); x.in = ni; }
          else if (edge === "r") x.out = Math.max(o.in + 0.2, Math.min(x.dur, o.out + dx));
          else x.start = Math.max(0, o.start + dx);
        }
        drawTimeline();
      }, () => draw());
      drawProps(); drawTimeline();
    };
  }
  // cliquer dans la frise = déplacer la tête de lecture
  tracks.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".st-clip")) return;
    const seek = (ev) => { st.t = Math.max(0, Math.min(total(), (ev.clientX - tracks.getBoundingClientRect().left - LBL) / st.zoom)); if (!e.target.closest(".st-clip")) { st.sel = st.sel; } head.style.left = `${LBL + st.t * st.zoom}px`; renderFrame(true); };
    seek(e);
    const up = () => { removeEventListener("pointermove", seek); removeEventListener("pointerup", up); };
    addEventListener("pointermove", seek); addEventListener("pointerup", up);
  });

  // ---------- Propriétés de l'élément choisi ----------
  function drawProps() {
    const box = $(".st-props");
    const x = findSel();
    box.innerHTML = "";
    if (!x) {
      box.append(el(`<div><h3>Montage</h3><p class="muted small-p">Ajoute des vidéos, des photos, une musique et des textes. Glisse les morceaux dans la frise pour les ranger, tire leurs bords pour les raccourcir, et « Couper » sépare à la tête de lecture.</p>
        <p class="muted small-p">Durée totale : <b>${fmt(total())}</b></p></div>`));
      return;
    }
    const f = (html) => { const n = el(html); box.append(n); return n; };
    const on = (sel, ev, fn) => box.querySelector(sel)?.addEventListener(ev, (e) => { fn(e.target); renderFrame(); drawTimeline(); });
    if (st.sel.type === "clip") {
      f(`<h3>${icon(x.kind === "image" ? "Image" : "Film", 16)} ${esc(x.item.name)}</h3>`);
      if (x.kind === "image") f(`<div class="field"><label>Durée à l'écran (secondes)</label><input class="input dur" type="number" min="0.5" max="600" step="0.5" value="${(x.out - x.in).toFixed(1)}"/></div>`);
      else {
        f(`<div class="field"><label>Vitesse</label><select class="speed">${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((v) => `<option value="${v}" ${v === x.speed ? "selected" : ""}>x${v}</option>`).join("")}</select></div>`);
        f(`<div class="field"><label>Volume du son</label><div class="range-row"><input type="range" class="vol" min="0" max="200" value="${x.vol}"/><span>${x.vol} %</span></div></div>`);
        f(`<p class="muted small-p">Passage gardé : ${fmt(x.in)} à ${fmt(x.out)}</p>`);
      }
      // Cadrage, mouvement et couleurs du morceau
      const sel = (cls, list, cur) => `<select class="${cls}">${list.map(([v, n]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${n}</option>`).join("")}</select>`;
      const slider = (cls, label, min, max, v, unit = "") => `<div class="field"><label>${label}</label><div class="range-row"><input type="range" class="${cls}" min="${min}" max="${max}" value="${v}"/><span>${v > 0 && min < 0 ? "+" : ""}${v}${unit}</span></div></div>`;
      if (st.clips.indexOf(x) > 0) {
        f(`<h4 class="st-sub">Transition avec le morceau d'avant</h4>`);
        f(`<div class="row2"><div class="field"><label>Effet</label>${sel("trans", Object.entries(TRANS).map(([k, v]) => [k, v]), transOf(x))}</div>
          <div class="field"><label>Durée</label><div class="range-row"><input type="range" class="tdur" min="2" max="20" value="${Math.round((x.transDur || 0.6) * 10)}"/><span>${(x.transDur || 0.6).toFixed(1)} s</span></div></div></div>`);
      }
      f(`<h4 class="st-sub">Cadrage</h4>`);
      f(`<div class="seg st-fit"><button data-v="fit" class="${x.fit !== "fill" ? "on" : ""}">Ajuster</button><button data-v="fill" class="${x.fit === "fill" ? "on" : ""}">Remplir l'écran</button></div>`);
      f(`<div class="row2"><div class="field"><label>Pivoter</label>${sel("rot", [[0, "Non"], [90, "1/4 de tour à droite"], [180, "Demi-tour"], [270, "1/4 de tour à gauche"]], x.rot || 0)}</div>
        ${x.kind === "image" ? `<div class="field"><label>Mouvement</label>${sel("motion", [["none", "Aucun"], ["in", "Zoom avant lent"], ["out", "Zoom arrière lent"], ["left", "Glisse vers la gauche"], ["right", "Glisse vers la droite"]], x.motion || "none")}</div>` : ""}</div>`);
      const cr = x.crop || {};
      f(`<details class="st-fold" ${x.crop && Object.values(x.crop).some(Boolean) ? "open" : ""}><summary>Rogner</summary>
        ${slider("cl", "À gauche", 0, 45, cr.l || 0, " %")}${slider("cr", "À droite", 0, 45, cr.r || 0, " %")}${slider("ct", "En haut", 0, 45, cr.t || 0, " %")}${slider("cb", "En bas", 0, 45, cr.b || 0, " %")}</details>`);
      const colored = (x.look && x.look !== "none") || COLOR_SLIDERS.some(([k]) => x[k]);
      f(`<details class="st-fold" ${colored ? "open" : ""}><summary>Couleurs</summary>
        <div class="field"><label>Filtre</label>${sel("look", Object.entries(LOOKS).map(([k, v]) => [k, v.name]), x.look || "none")}</div>
        ${COLOR_SLIDERS.map(([k, n, a, b]) => slider(k, n, a, b, x[k] || 0)).join("")}
        <button class="btn ghost small st-reset">${icon("RotateCcw", 14)}Remettre les couleurs d'origine</button></details>`);
      // Images clés (les petits losanges) : zoom, position et rotation qui changent au fil du morceau
      const local = Math.max(0, st.t - (starts()[st.clips.indexOf(x)] || 0));
      const inside = local <= clipLen(x) + 0.01;
      const cam = camAt(x, local);
      const kHere = (x.kf || []).find((k) => Math.abs(k.t - local) < 0.06);
      f(`<h4 class="st-sub">Animation</h4>`);
      f(`<p class="muted small-p">Place la tête de lecture, règle le zoom, la position ou la rotation : un losange se pose sur le morceau. Entre deux losanges, DocIt fait le mouvement tout seul.</p>`);
      f(slider("kz", "Zoom", 100, 300, Math.round(cam.z * 100), " %"));
      f(slider("kx", "Position gauche / droite", -100, 100, Math.round(cam.x * 100)));
      f(slider("ky", "Position haut / bas", -100, 100, Math.round(cam.y * 100)));
      f(slider("kr", "Rotation", -180, 180, Math.round(cam.r), "°"));
      f(`<div class="st-kf-row"><button class="btn ghost small kadd" ${inside ? "" : "disabled"}>${icon("DiamondIc", 14)}${kHere ? "Losange posé ici" : "Poser un losange ici"}</button>
        ${kHere ? `<button class="btn ghost small kdel">${icon("Trash2", 14)}Enlever</button>` : ""}
        ${(x.kf || []).length ? `<button class="btn ghost small kclear">Tout enlever</button>` : ""}</div>`);
      f(`<p class="muted small-p">${(x.kf || []).length ? `${x.kf.length} losange${x.kf.length > 1 ? "s" : ""} sur ce morceau.` : "Aucun losange : les réglages valent pour tout le morceau."}</p>`);
      box.querySelectorAll(".st-fit button").forEach((b) => (b.onclick = () => { snap(); x.fit = b.dataset.v; box.querySelectorAll(".st-fit button").forEach((y) => y.classList.toggle("on", y === b)); renderFrame(); }));
      on(".rot", "change", (t) => { snap(); x.rot = +t.value; });
      on(".motion", "change", (t) => { snap(); x.motion = t.value; });
      on(".look", "change", (t) => { snap(); x.look = t.value; });
      const label = (t, v, unit = "") => (t.nextElementSibling.textContent = `${v > 0 && +t.min < 0 ? "+" : ""}${v}${unit}`);
      for (const [k] of COLOR_SLIDERS) { on(`.${k}`, "pointerdown", () => snap()); on(`.${k}`, "input", (t) => { x[k] = +t.value; label(t, x[k]); }); }
      box.querySelector(".st-reset").onclick = () => { snap(); Object.assign(x, { look: "none" }, Object.fromEntries(COLOR_SLIDERS.map(([k]) => [k, 0]))); drawProps(); renderFrame(); };
      for (const [cls, k] of [["cl", "l"], ["cr", "r"], ["ct", "t"], ["cb", "b"]]) { on(`.${cls}`, "pointerdown", () => snap()); on(`.${cls}`, "input", (t) => { x.crop = { ...(x.crop || {}), [k]: +t.value }; label(t, +t.value, " %"); }); }
      on(".trans", "change", (t) => { snap(); x.trans = t.value; x.fade = t.value !== "none"; });
      on(".tdur", "input", (t) => { x.transDur = +t.value / 10; t.nextElementSibling.textContent = `${x.transDur.toFixed(1)} s`; });
      // réglage d'animation : s'il y a déjà des losanges, on pose / modifie celui sous la tête de lecture
      const setCam = (k, v) => {
        if (!inside) return;
        if ((x.kf || []).length) {
          let kf = x.kf.find((q) => Math.abs(q.t - local) < 0.06);
          if (!kf) { kf = { t: +local.toFixed(2), ...camAt(x, local) }; x.kf.push(kf); x.kf.sort((a, b) => a.t - b.t); }
          kf[k] = v;
        } else x.cam = { ...camAt(x, local), [k]: v };
      };
      for (const [cls, k, div, unit] of [["kz", "z", 100, " %"], ["kx", "x", 100, ""], ["ky", "y", 100, ""], ["kr", "r", 1, "°"]]) {
        on(`.${cls}`, "pointerdown", () => snap());
        on(`.${cls}`, "input", (t) => { setCam(k, +t.value / div); label(t, +t.value, unit); });
        on(`.${cls}`, "change", () => drawProps());
      }
      box.querySelector(".kadd")?.addEventListener("click", () => {
        if (kHere || !inside) return;
        snap(); x.kf = [...(x.kf || []), { t: +local.toFixed(2), ...camAt(x, local) }].sort((a, b) => a.t - b.t);
        drawProps(); drawTimeline();
      });
      box.querySelector(".kdel")?.addEventListener("click", () => { snap(); x.kf = x.kf.filter((k) => k !== kHere); drawProps(); drawTimeline(); renderFrame(); });
      box.querySelector(".kclear")?.addEventListener("click", () => { snap(); x.cam = camAt(x, local); x.kf = []; drawProps(); drawTimeline(); renderFrame(); });
      on(".dur", "change", (t) => { snap(); x.out = x.in + Math.max(0.5, +t.value || 4); });
      on(".speed", "change", (t) => { snap(); x.speed = +t.value; });
      on(".vol", "input", (t) => { x.vol = +t.value; t.nextElementSibling.textContent = `${x.vol} %`; });
    } else if (st.sel.type === "music") {
      f(`<h3>${icon("Music", 16)} ${esc(x.item.name)}</h3>`);
      f(`<div class="field"><label>Volume</label><div class="range-row"><input type="range" class="vol" min="0" max="200" value="${x.vol}"/><span>${x.vol} %</span></div></div>`);
      f(`<div class="field check"><input type="checkbox" id="st-mf" class="mfade" ${x.fadeOut !== false ? "checked" : ""}/><label for="st-mf">Fondu à la fin</label></div>`);
      on(".vol", "input", (t) => { x.vol = +t.value; t.nextElementSibling.textContent = `${x.vol} %`; });
      on(".mfade", "change", (t) => { x.fadeOut = t.checked; });
    } else {
      f(`<h3>${icon("Type", 16)} ${x.sub ? "Sous-titre" : "Texte"}</h3>`);
      f(`<div class="field"><label>Texte</label><textarea class="input txt" rows="2"></textarea></div>`).querySelector("textarea").value = x.text;
      f(`<div class="field"><label>Police</label><select class="font">${fonts.map((n) => `<option ${n === x.font ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></div>`);
      f(`<div class="row2"><div class="field"><label>Taille</label><input type="range" class="size" min="2" max="20" value="${x.size}"/></div><div class="field"><label>Couleur</label><input type="color" class="color" value="${x.color}"/></div></div>`);
      f(`<div class="field check"><input type="checkbox" id="st-bg" class="bg" ${x.bg ? "checked" : ""}/><label for="st-bg">Bandeau derrière le texte</label></div>`);
      f(`<div class="field check"><input type="checkbox" id="st-b" class="bold" ${x.bold ? "checked" : ""}/><label for="st-b">Gras</label></div>`);
      f(`<p class="muted small-p">Fais glisser le texte sur l'aperçu pour le placer.</p>`);
      on(".txt", "input", (t) => { x.text = t.value; });
      on(".font", "change", (t) => { x.font = t.value; });
      on(".size", "input", (t) => { x.size = +t.value; });
      on(".color", "input", (t) => { x.color = t.value; });
      on(".bg", "change", (t) => { x.bg = t.checked; });
      on(".bold", "change", (t) => { x.bold = t.checked; });
      if (x.sub) {
        const all = f(`<button class="btn ghost small" style="margin-top:6px">Appliquer ce style à tous les sous-titres</button>`);
        all.onclick = () => { snap(); st.texts.filter((y) => y.sub).forEach((y) => Object.assign(y, { font: x.font, size: x.size, color: x.color, bg: x.bg, bold: x.bold, y: x.y })); renderFrame(); };
      }
    }
  }

  // ---------- Aperçu ----------
  const P = () => PRESETS[st.preset];
  function layoutScreen() {
    const fr = $(".st-frame"), sc = $(".st-screen");
    const { w, h } = P();
    const W = sc.clientWidth || 640, H = sc.clientHeight || 360;
    const k = Math.min(W / w, H / h);
    fr.style.width = `${Math.round(w * k)}px`; fr.style.height = `${Math.round(h * k)}px`;
    over.width = Math.round(w * k * devicePixelRatio); over.height = Math.round(h * k * devicePixelRatio);
  }
  new ResizeObserver(() => { layoutScreen(); renderFrame(); }).observe($(".st-screen"));
  let curSrc = "";
  // Aperçu du cadrage, du mouvement et des couleurs (le même rendu est refait par ffmpeg à l'export)
  function applyLook(node, c, local) {
    const len = Math.max(0.1, (c.out - c.in) / (c.speed || 1));
    const p = Math.min(1, Math.max(0, local / len));
    const { w, h } = P();
    let tf = "";
    const rot = c.rot || 0;
    if (rot) tf += ` rotate(${rot}deg)`;
    if (rot % 180) { const k = Math.min(w / h, h / w); tf += ` scale(${c.fit === "fill" ? 1 / k : k})`; }
    const hasCam = (c.kf || []).length || (c.cam && (c.cam.z > 1.001 || c.cam.r));
    const m = hasCam ? "none" : c.kind === "image" ? c.motion || "none" : "none";
    if (hasCam) {
      const q = camAt(c, local);
      const sh = (v) => -v * (0.5 - 0.5 / q.z) * 100;
      tf = ` rotate(${q.r}deg) scale(${q.z}) translate(${sh(q.x)}%, ${sh(q.y)}%)` + tf;
    }
    if (m === "in") tf += ` scale(${1 + 0.15 * p})`;
    if (m === "out") tf += ` scale(${1.15 - 0.15 * p})`;
    if (m === "left" || m === "right") tf += ` scale(1.15) translateX(${(m === "left" ? 1 : -1) * (6 - 12 * p)}%)`;
    node.style.transform = tf.trim();
    node.style.objectFit = c.fit === "fill" ? "cover" : "contain";
    node.style.filter = cssLook(c);
    const cr = c.crop || {};
    node.style.objectViewBox = cr.l || cr.r || cr.t || cr.b ? `inset(${cr.t || 0}% ${cr.r || 0}% ${cr.b || 0}% ${cr.l || 0}%)` : "";
    // transition : aperçu simplifié au début du morceau
    const T = Math.min(c.transDur || 0.6, len / 2);
    const tr = st.clips.indexOf(c) > 0 && local < T ? transOf(c) : "none";
    const q = Math.min(1, local / T);
    const fr = $(".st-frame");
    fr.dataset.tr = tr;
    fr.style.setProperty("--tp", q.toFixed(3));
  }
  function showClip(c, local, seek) {
    if (!c) { v1.style.opacity = 0; img.style.opacity = 0; v1.pause(); return; }
    applyLook(c.kind === "image" ? img : v1, c, local);
    if (c.kind === "image") {
      const u = c._url ??= mediaSrc(c.item);
      if (img.src !== u) img.src = u;
      img.style.opacity = 1; v1.style.opacity = 0; v1.pause();
      return;
    }
    img.style.opacity = 0; v1.style.opacity = 1;
    const u = c.item._url ??= mediaSrc(c.item);
    if (curSrc !== u) { curSrc = u; v1.src = u; }
    v1.playbackRate = c.speed;
    v1.volume = Math.min(1, c.vol / 100);
    const want = c.in + local * c.speed;
    if (seek || Math.abs(v1.currentTime - want) > 0.35) { try { v1.currentTime = want; } catch {} }
    if (st.playing && v1.paused) v1.play().catch(() => {});
    if (!st.playing && !v1.paused) v1.pause();
  }
  function syncMusic(seek) {
    for (const m of st.music) {
      let a = audios.get(m.id);
      if (!a) { a = new Audio(m.item._url ??= mediaSrc(m.item)); audios.set(m.id, a); }
      const local = st.t - m.start;
      const inside = local >= 0 && local < m.out - m.in;
      a.volume = Math.min(1, m.vol / 100);
      if (inside && st.playing) {
        if (seek || Math.abs(a.currentTime - (m.in + local)) > 0.35) a.currentTime = m.in + local;
        if (a.paused) a.play().catch(() => {});
      } else if (!a.paused) a.pause();
    }
    for (const [id, a] of audios) if (!st.music.some((m) => m.id === id)) { a.pause(); audios.delete(id); }
  }
  function drawText(g, x, W, H) {
    const fs = (x.size / 100) * H;
    g.font = `${x.bold ? 800 : 500} ${fs}px "${x.font}", sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    const lines = String(x.text).split("\n");
    const lh = fs * 1.2;
    const cx = x.x * W, cy = x.y * H;
    if (x.bg) {
      const w = Math.max(...lines.map((l) => g.measureText(l).width)) + fs * 0.8;
      g.fillStyle = "rgba(0,0,0,.6)";
      g.beginPath(); g.roundRect(cx - w / 2, cy - (lines.length * lh) / 2 - fs * 0.2, w, lines.length * lh + fs * 0.4, fs * 0.25); g.fill();
    }
    lines.forEach((l, i) => {
      const y = cy + (i - (lines.length - 1) / 2) * lh;
      if (!x.bg) { g.lineWidth = Math.max(2, fs / 9); g.strokeStyle = "rgba(0,0,0,.75)"; g.lineJoin = "round"; g.strokeText(l, cx, y); }
      g.fillStyle = x.color; g.fillText(l, cx, y);
    });
    return { cx, cy, w: Math.max(...lines.map((l) => g.measureText(l).width)), h: lines.length * lh };
  }
  function renderFrame(seek = false) {
    const h = at(st.t);
    const prev = h && h.c.fade && h.i > 0 && st.t - h.s < 0.5;
    v2.style.opacity = 0;
    showClip(h?.c, h ? st.t - h.s : 0, seek);
    // fondu : on montre le morceau d'avant qui s'efface
    $(".st-frame").style.setProperty("--fadein", prev ? ((st.t - h.s) / 0.5).toFixed(2) : 1);
    syncMusic(seek);
    const W = over.width, H = over.height;
    oc.clearRect(0, 0, W, H);
    for (const x of st.texts) if (st.t >= x.start && st.t < x.start + x.dur) {
      const r = drawText(oc, x, W, H);
      if (st.sel?.id === x.id && !st.playing) { oc.strokeStyle = "#5aa7ef"; oc.lineWidth = 2 * devicePixelRatio; oc.setLineDash([6, 4]); oc.strokeRect(r.cx - r.w / 2 - 8, r.cy - r.h / 2 - 6, r.w + 16, r.h + 12); oc.setLineDash([]); }
    }
    $(".st-time").textContent = `${fmt(st.t)} / ${fmt(total())}`;
    head.style.left = `${LBL + st.t * st.zoom}px`;
  }
  // déplacer un texte sur l'aperçu
  over.addEventListener("pointerdown", (e) => {
    const r = over.getBoundingClientRect();
    const hit = [...st.texts].reverse().find((x) => st.t >= x.start && st.t < x.start + x.dur && Math.abs((e.clientX - r.left) / r.width - x.x) < 0.3 && Math.abs((e.clientY - r.top) / r.height - x.y) < 0.08);
    if (!hit) return;
    st.sel = { type: "text", id: hit.id }; drawProps(); drawTimeline();
    snap();
    const mv = (ev) => { hit.x = Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width)); hit.y = Math.min(0.98, Math.max(0.02, (ev.clientY - r.top) / r.height)); renderFrame(); };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  });

  // ---------- Lecture ----------
  let raf = 0, last = 0;
  const loop = (now) => {
    if (!st.playing) return;
    st.t += (now - last) / 1000; last = now;
    if (st.t >= total()) { st.t = total(); pause(); renderFrame(); return; }
    renderFrame();
    raf = requestAnimationFrame(loop);
  };
  const play = () => { if (!total()) return; if (st.t >= total() - 0.05) st.t = 0; st.playing = true; last = performance.now(); $(".play").innerHTML = icon("Pause", 16); renderFrame(true); raf = requestAnimationFrame(loop); };
  const pause = () => { st.playing = false; cancelAnimationFrame(raf); v1.pause(); audios.forEach((a) => a.pause()); $(".play").innerHTML = icon("Play", 16); };
  $(".play").onclick = () => (st.playing ? pause() : play());
  $(".back5").onclick = () => { st.t = 0; renderFrame(true); };
  const onKey = (e) => {
    if (!document.body.contains(ui)) { removeEventListener("keydown", onKey); return; }
    if (e.target.closest("input, textarea, select")) return;
    if (e.key === " ") { e.preventDefault(); st.playing ? pause() : play(); }
    else if (e.key === "Delete") del();
    else if (e.key.toLowerCase() === "s" && !e.ctrlKey) split();
    else if (e.key.toLowerCase() === "z" && e.ctrlKey) { e.preventDefault(); undo(); }
    else if (e.key === "ArrowLeft") { st.t = Math.max(0, st.t - (e.shiftKey ? 1 : 0.1)); renderFrame(true); }
    else if (e.key === "ArrowRight") { st.t = Math.min(total(), st.t + (e.shiftKey ? 1 : 0.1)); renderFrame(true); }
  };
  addEventListener("keydown", onKey);

  function draw() { drawTimeline(); drawProps(); renderFrame(true); }

  // ---------- Sous-titres automatiques ----------
  $(".auto-subs").onclick = async () => {
    if (!isApp) return toast("Les sous-titres automatiques fonctionnent dans l'application DocIt installée.", 4000);
    const vids = st.clips.filter((c) => c.kind === "video");
    if (!vids.length) return toast("Ajoute d'abord une vidéo.", 3000);
    if (!packStatus().subtitles) {
      const ok = await new Promise((res) => modal({ title: "IA de sous-titres", icon: "Captions",
        body: `<p>Pour écrire les sous-titres tout seul, DocIt a besoin de l'IA de sous-titres (environ 500 Mo, une seule fois). Elle fonctionne sur ton PC, sans Internet ensuite.</p>`,
        actions: [{ label: "Plus tard", onClick: () => res(false) }, { label: "Installer", primary: true, onClick: () => res(true) }], onClose: () => res(false) }));
      if (!ok) return;
      const p = progressBox(); $(".st-prog").append(p.node);
      try { await installPack("subtitles", (pct, m) => p.set(pct ?? null, m)); } catch (e) { p.node.remove(); return toast(friendlyError(e), 6000); }
      p.node.remove();
    }
    const p = progressBox();
    $(".st-prog").innerHTML = ""; $(".st-prog").append(p.node);
    const tmp = await invoke("temp_dir");
    const sep = tmp.includes("\\") ? "\\" : "/";
    const s = starts();
    const made = [];
    try {
      for (const [k, c] of st.clips.entries()) {
        if (c.kind !== "video") continue;
        const base = `${tmp}${sep}docit-st-${Date.now()}-${k}`;
        p.set((k / st.clips.length) * 100, `Écoute du morceau ${k + 1} sur ${st.clips.length}`);
        await invoke("run_ffmpeg", { id: `st-${++jobN}`, args: ["-ss", String(c.in), "-to", String(c.out), "-i", c.item.path, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", `${base}.wav`], duration: null });
        const id = `st-${++jobN}`;
        const un = await listen("job-progress", (e) => e.id === id && e.percent != null && p.set(((k + e.percent / 100) / st.clips.length) * 100, `Écriture des sous-titres, ${Math.round(e.percent)} %`));
        try { await invoke("run_ai_program", { id, program: "whisper", args: ["-f", `${base}.wav`, "-l", "auto", "-osrt", "-ml", "42", "-of", base] }); }
        finally { un(); invoke("remove_file", { path: `${base}.wav` }).catch(() => {}); }
        const srt = new TextDecoder().decode(new Uint8Array(await invoke("read_file", { path: `${base}.srt` })));
        invoke("remove_file", { path: `${base}.srt` }).catch(() => {});
        for (const cue of parseSrt(srt)) {
          made.push({ id: nid(), sub: true, text: cue.text, start: s[k] + cue.a / c.speed, dur: Math.max(0.3, (cue.b - cue.a) / c.speed), x: 0.5, y: 0.85, size: 5.5, color: "#ffffff", font: "Manrope Variable", bg: true, bold: true });
        }
      }
      p.set(100, "Terminé");
      setTimeout(() => p.node.remove(), 1200);
      if (!made.length) return toast("Aucune parole n'a été reconnue.", 4000);
      snap();
      st.texts = [...st.texts.filter((x) => !x.sub), ...made];
      draw();
      toast(`${made.length} sous-titres ajoutés. Clique sur l'un d'eux pour corriger le texte.`, 5000, "Check");
    } catch (e) { p.node.remove(); toast(friendlyError(e), 7000, "TriangleAlert"); }
  };

  // ---------- Export ----------
  $(".export").onclick = async () => {
    if (!st.clips.length) return toast("Ajoute au moins une vidéo ou une photo.", 3000);
    if (!isApp) return toast("L'export vidéo fonctionne dans l'application DocIt installée.", 4000);
    pause();
    const btn = $(".export"); btn.disabled = true;
    const p = progressBox();
    $(".st-prog").innerHTML = ""; $(".st-prog").append(p.node);
    try {
      const out = await exportVideo(st, (pct, m) => p.set(pct, m));
      p.set(100, "Terminé");
      const { showResult } = await import("../toolpage.js");
      const back = el(`<div></div>`);
      modal({ title: "Vidéo exportée", icon: "Check", body: back, actions: [{ label: "Continuer le montage" }] });
      showResult(back, [{ path: out, name: out.split(/[\\/]/).pop() }], null, { inputs: st.clips.map((c) => c.item) });
    } catch (e) {
      console.error(e);
      toast(friendlyError(e), 8000, "TriangleAlert");
    } finally { btn.disabled = false; setTimeout(() => p.node.remove(), 800); }
  };

  // ---------- Démarrage ----------
  const empty = dropzone("Ajoute tes vidéos et tes photos", "Glisse-les ici ou clique pour les choisir. Tu pourras ajouter une musique et des textes ensuite.", "Choisir des fichiers", "Film");
  empty.classList.add("st-empty");
  empty.onclick = () => $(".add-video").click();
  $(".st-screen").append(empty);
  const obs = new MutationObserver(() => { empty.hidden = st.clips.length > 0; });
  obs.observe(lanes.video, { childList: true });
  layoutScreen();
  draw();
  return { addMedia };
}

function parseSrt(s) {
  const t = (x) => { const [h, m, r] = x.trim().replace(",", ".").split(":"); return +h * 3600 + +m * 60 + +r; };
  return s.replace(/\r/g, "").split(/\n\n+/).map((b) => {
    const lines = b.trim().split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) return null;
    const [a, z] = lines[i].split("-->");
    return { a: t(a), b: t(z), text: lines.slice(i + 1).join("\n").trim() };
  }).filter((c) => c && c.text);
}

// Les textes deviennent des images transparentes posées par ffmpeg au bon moment.
async function textPng(x, W, H) {
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const fs = (x.size / 100) * H;
  g.font = `${x.bold ? 800 : 500} ${fs}px "${x.font}", sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  const lines = String(x.text).split("\n"), lh = fs * 1.2, cx = x.x * W, cy = x.y * H;
  if (x.bg) {
    const w = Math.max(...lines.map((l) => g.measureText(l).width)) + fs * 0.8;
    g.fillStyle = "rgba(0,0,0,.6)"; g.beginPath(); g.roundRect(cx - w / 2, cy - (lines.length * lh) / 2 - fs * 0.2, w, lines.length * lh + fs * 0.4, fs * 0.25); g.fill();
  }
  lines.forEach((l, i) => {
    const y = cy + (i - (lines.length - 1) / 2) * lh;
    if (!x.bg) { g.lineWidth = Math.max(2, fs / 9); g.strokeStyle = "rgba(0,0,0,.75)"; g.lineJoin = "round"; g.strokeText(l, cx, y); }
    g.fillStyle = x.color; g.fillText(l, cx, y);
  });
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}
const atempo = (s) => { const f = []; let r = s; while (r > 2) { f.push("atempo=2"); r /= 2; } while (r < 0.5) { f.push("atempo=0.5"); r /= 0.5; } f.push(`atempo=${r}`); return f.join(","); };

// Filtres de couleur (aperçu CSS + équivalent ffmpeg)
const LOOKS = {
  none: { name: "Aucun", css: "", ff: "" },
  bw: { name: "Noir et blanc", css: "grayscale(1)", ff: "hue=s=0" },
  warm: { name: "Chaud", css: "sepia(.25) saturate(1.25)", ff: "colorbalance=rs=.12:gs=.03:bs=-.12" },
  cold: { name: "Froid", css: "hue-rotate(-12deg) saturate(.9) brightness(1.03)", ff: "colorbalance=rs=-.1:bs=.12" },
  vintage: { name: "Rétro", css: "sepia(.45) contrast(.9) saturate(1.1)", ff: "curves=preset=vintage" },
  vivid: { name: "Éclatant", css: "saturate(1.5) contrast(1.08)", ff: "eq=saturation=1.5:contrast=1.08" },
};
const COLOR_SLIDERS = [["bri", "Luminosité", -50, 50], ["con", "Contraste", -50, 50], ["satu", "Saturation", -100, 100], ["temp", "Température (froid / chaud)", -50, 50], ["hue", "Teinte", -180, 180], ["shad", "Ombres", -50, 50], ["high", "Hautes lumières", -50, 50]];
const TRANS = { none: "Aucune", fade: "Fondu enchaîné", fadeblack: "Fondu au noir", fadewhite: "Fondu au blanc", dissolve: "Dissolution", slideleft: "Glisser vers la gauche", slideright: "Glisser vers la droite", slideup: "Glisser vers le haut", wipeleft: "Balayage", circleopen: "Cercle qui s'ouvre", zoomin: "Zoom", pixelize: "Pixels", radial: "Radar" };
const transOf = (c) => c.trans || (c.fade ? "fade" : "none");
const curvePts = (c) => { const s = (c.shad || 0) / 400, h = (c.high || 0) / 400; return [0, 0.25 + s, 0.5 + (s + h) / 2, 0.75 + h, 1].map((v) => Math.min(1, Math.max(0, v))); };

/** Zoom, position et rotation du morceau à un instant (entre deux losanges : mouvement adouci). */
const ease = (p) => p * p * (3 - 2 * p);
function camAt(c, t) {
  const base = { z: 1, x: 0, y: 0, r: 0, ...(c.cam || {}) };
  const k = c.kf || [];
  if (!k.length) return base;
  if (t <= k[0].t) return { ...base, ...pick(k[0]) };
  const last = k[k.length - 1];
  if (t >= last.t) return { ...base, ...pick(last) };
  const i = k.findIndex((q) => q.t > t);
  const a = k[i - 1], b = k[i], p = ease((t - a.t) / (b.t - a.t || 1));
  return { z: a.z + (b.z - a.z) * p, x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, r: a.r + (b.r - a.r) * p };
}
const pick = (q) => ({ z: q.z, x: q.x, y: q.y, r: q.r });
/** Même mouvement en formule ffmpeg (V = le temps). */
function kfExpr(c, prop, V) {
  const k = c.kf || [];
  const n = (v) => (+v).toFixed(4);
  if (!k.length) return n(camAt(c, 0)[prop]);
  let e = n(k[k.length - 1][prop]);
  for (let i = k.length - 2; i >= 0; i--) {
    const a = k[i], b = k[i + 1];
    const p = `clip((${V}-${n(a.t)})/${n(Math.max(0.01, b.t - a.t))},0,1)`;
    e = `if(lt(${V},${n(b.t)}),${n(a[prop])}+(${n(b[prop] - a[prop])})*${p}*${p}*(3-2*${p}),${e})`;
  }
  return e;
}

// Filtre SVG de l'aperçu (température et ombres / hautes lumières), le même calcul que ffmpeg
function svgFx(c) {
  let svg = document.getElementById("st-fx-svg");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.id = "st-fx-svg"; svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.style.position = "absolute";
    svg.innerHTML = `<filter id="st-fx" color-interpolation-filters="sRGB"><feColorMatrix class="tm" type="matrix"/><feComponentTransfer><feFuncR class="cv" type="table"/><feFuncG class="cv" type="table"/><feFuncB class="cv" type="table"/></feComponentTransfer></filter>`;
    document.body.append(svg);
  }
  const a = (c.temp || 0) / 250;
  svg.querySelector(".tm").setAttribute("values", `${1 + a} 0 0 0 0  0 1 0 0 0  0 0 ${1 - a} 0 0  0 0 0 1 0`);
  const pts = curvePts(c).join(" ");
  svg.querySelectorAll(".cv").forEach((f) => f.setAttribute("tableValues", pts));
}
function cssLook(c) {
  const f = [];
  if (c.temp || c.shad || c.high) { svgFx(c); f.push("url(#st-fx)"); }
  f.push(LOOKS[c.look || "none"]?.css || "");
  if (c.bri) f.push(`brightness(${1 + c.bri / 100})`);
  if (c.con) f.push(`contrast(${1 + c.con / 100})`);
  if (c.satu) f.push(`saturate(${1 + c.satu / 100})`);
  if (c.hue) f.push(`hue-rotate(${c.hue}deg)`);
  return f.filter(Boolean).join(" ");
}
export function ffLook(c, W, H, len) {
  const f = [];
  const cr = c.crop || {};
  if (cr.l || cr.r || cr.t || cr.b) {
    const l = (cr.l || 0) / 100, r = (cr.r || 0) / 100, t = (cr.t || 0) / 100, b = (cr.b || 0) / 100;
    f.push(`crop=iw*${(1 - l - r).toFixed(4)}:ih*${(1 - t - b).toFixed(4)}:iw*${l.toFixed(4)}:ih*${t.toFixed(4)}`);
  }
  const rot = c.rot || 0;
  if (rot === 90) f.push("transpose=1");
  if (rot === 180) f.push("hflip,vflip");
  if (rot === 270) f.push("transpose=2");
  const kfs = c.kf || [];
  const camZ = kfs.length ? kfs.some((q) => q.z > 1.001) : (c.cam?.z || 1) > 1.001;
  const camR = kfs.length ? kfs.some((q) => Math.abs(q.r) > 0.01) : !!c.cam?.r;
  const m = kfs.length || camZ || camR ? "cam" : c.kind === "image" ? c.motion || "none" : "none";
  const zoomed = m !== "none" && m !== "cam" || camZ;
  const k = zoomed && c.kind === "image" ? 2 : 1; // image préparée en plus grand pour un mouvement sans saccades
  const w = W * k, h = H * k;
  if (c.fit === "fill") f.push(`scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`);
  else f.push(`scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`);
  f.push("fps=30");
  if (m === "cam") {
    if (camZ) {
      const Z = kfExpr(c, "z", "on/30"), X = kfExpr(c, "x", "on/30"), Y = kfExpr(c, "y", "on/30");
      f.push(`zoompan=z='${Z}':x='(iw-iw/zoom)*(1+(${X}))/2':y='(ih-ih/zoom)*(1+(${Y}))/2':d=1:s=${W}x${H}:fps=30`);
    } else if (k !== 1) f.push(`scale=${W}:${H}`);
    if (camR) f.push(`rotate=a='(${kfExpr(c, "r", "t")})*PI/180':c=black`);
  } else if (m !== "none") {
    const N = Math.max(1, Math.round(len * 30));
    const z = m === "in" ? `1+0.15*on/${N}` : m === "out" ? `1.15-0.15*on/${N}` : "1.15";
    const x = m === "left" ? `(iw-iw/zoom)*(1-on/${N})` : m === "right" ? `(iw-iw/zoom)*on/${N}` : "iw/2-(iw/zoom/2)";
    f.push(`zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=30`);
  }
  const look = LOOKS[c.look || "none"]?.ff;
  if (look) f.push(look);
  if (c.temp) { const a = c.temp / 250; f.push(`colorchannelmixer=rr=${(1 + a).toFixed(3)}:bb=${(1 - a).toFixed(3)}`); }
  if (c.shad || c.high) { const p = curvePts(c); f.push(`curves=all='0/0 0.25/${p[1].toFixed(3)} 0.5/${p[2].toFixed(3)} 0.75/${p[3].toFixed(3)} 1/1'`); }
  if (c.hue) f.push(`hue=h=${c.hue}`);
  if (c.bri || c.con || c.satu) f.push(`eq=brightness=${((c.bri || 0) / 200).toFixed(3)}:contrast=${(1 + (c.con || 0) / 100).toFixed(3)}:saturation=${(1 + (c.satu || 0) / 100).toFixed(3)}`);
  return "," + f.join(",");
}

async function exportVideo(st, progress) {
  const { w: W, h: H } = PRESETS[st.preset];
  const tmp = await invoke("temp_dir");
  const sep = tmp.includes("\\") ? "\\" : "/";
  const args = [], parts = [], temps = [];
  let n = 0;
  const hasA = [];
  progress(0, "Préparation");
  for (const c of st.clips) {
    if (c.kind === "image") { args.push("-loop", "1", "-t", String(c.out - c.in + 1), "-i", c.item.path); hasA.push(false); }
    else {
      args.push("-i", c.item.path);
      let a = false;
      try { const r = await invoke("run_program", { name: "ffprobe", args: ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", c.item.path] }); a = r.stdout.trim().length > 0; } catch {}
      hasA.push(a);
    }
    n++;
  }
  const lens = st.clips.map((c) => (c.out - c.in) / c.speed);
  st.clips.forEach((c, i) => {
    const sp = c.kind === "video" && c.speed !== 1 ? `,setpts=PTS/${c.speed}` : "";
    const trim = c.kind === "video" ? `trim=start=${c.in}:end=${c.out},setpts=PTS-STARTPTS${sp}` : `trim=duration=${c.out - c.in},setpts=PTS-STARTPTS`;
    parts.push(`[${i}:v]${trim}${ffLook(c, W, H, lens[i])},setsar=1,format=yuv420p,settb=AVTB[v${i}]`);
    if (hasA[i]) parts.push(`[${i}:a]atrim=start=${c.in}:end=${c.out},asetpts=PTS-STARTPTS${c.speed !== 1 ? "," + atempo(c.speed) : ""},aresample=44100,aformat=channel_layouts=stereo,volume=${c.vol / 100}[a${i}]`);
    else parts.push(`anullsrc=r=44100:cl=stereo,atrim=duration=${lens[i].toFixed(3)}[a${i}]`);
  });
  // assemblage, avec fondu entre deux morceaux si demandé
  let lv = "v0", la = "a0", offset = lens[0];
  for (let i = 1; i < st.clips.length; i++) {
    const tr = transOf(st.clips[i]);
    const T = tr !== "none" ? Math.min(st.clips[i].transDur || 0.6, lens[i] / 2, lens[i - 1] / 2) : 0;
    if (T > 0.05) {
      offset -= T;
      parts.push(`[${lv}][v${i}]xfade=transition=${tr}:duration=${T.toFixed(3)}:offset=${offset.toFixed(3)}[vx${i}]`);
      parts.push(`[${la}][a${i}]acrossfade=d=${T.toFixed(3)}[ax${i}]`);
    } else parts.push(`[${lv}][${la}][v${i}][a${i}]concat=n=2:v=1:a=1[vx${i}][ax${i}]`);
    lv = `vx${i}`; la = `ax${i}`; offset += lens[i];
  }
  const dur = offset;
  // musique
  const mus = [];
  for (const m of st.music) {
    if (m.start >= dur) continue;
    args.push("-i", m.item.path);
    const len = Math.min(m.out - m.in, dur - m.start);
    const fadeOut = m.fadeOut !== false ? `,afade=t=out:st=${Math.max(0, len - 1.5).toFixed(2)}:d=1.5` : "";
    parts.push(`[${n}:a]atrim=start=${m.in}:end=${m.in + len},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,volume=${m.vol / 100}${fadeOut},adelay=${Math.round(m.start * 1000)}:all=1[m${mus.length}]`);
    mus.push(`[m${mus.length}]`);
    n++;
  }
  if (mus.length) { parts.push(`[${la}]${mus.join("")}amix=inputs=${mus.length + 1}:duration=first:normalize=0[amx]`); la = "amx"; }
  // textes et sous-titres (images transparentes)
  const texts = st.texts.filter((x) => x.start < dur && x.text.trim());
  for (const [k, x] of texts.entries()) {
    progress((k / Math.max(1, texts.length)) * 10, "Préparation des textes");
    const p = `${tmp}${sep}docit-txt-${Date.now()}-${k}.png`;
    await writeFileAt(p, await textPng(x, W, H));
    temps.push(p);
    args.push("-i", p);
    parts.push(`[${lv}][${n}:v]overlay=0:0:enable='between(t,${x.start.toFixed(3)},${(x.start + x.dur).toFixed(3)})'[vt${k}]`);
    lv = `vt${k}`;
    n++;
  }
  const name = `Montage ${new Date().toLocaleDateString("fr-FR").replace(/\//g, "-")}.mp4`;
  const out = await outputPath(name);
  const id = `st-export-${++jobN}`;
  const un = await listen("job-progress", (e) => e.id === id && e.percent != null && progress(10 + e.percent * 0.9, `Création de la vidéo, ${Math.round(e.percent)} %`));
  try {
    await invoke("run_ffmpeg", { id, duration: dur, args: [...args, "-filter_complex", parts.join(";"), "-map", `[${lv}]`, "-map", `[${la}]`, "-t", dur.toFixed(3),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out] });
  } finally { un(); temps.forEach((p) => invoke("remove_file", { path: p }).catch(() => {})); }
  return out;
}

export const studioCustom = {
  "video-editor": Object.assign((body, ctx) => {
    const s = studio(body);
    ctx.setDropHandler((list) => s.addMedia(list));
    if (ctx.initialFiles?.length) s.addMedia(ctx.initialFiles);
  }, { requires: ["video"] }),
};
