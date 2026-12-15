// Scanner avec le téléphone, enregistreur d'écran, capture d'écran annotée,
// éditeur audio et visionneuse universelle.

import QRCode from "qrcode";
import { unzipSync, strFromU8 } from "fflate";
import { isApp, invoke, listen, readBytes, saveOutput, outputPath, writeFileAt, joinPath, extOf, stripExt, openFolder, revealFile, pickFiles, itemFromPath } from "../platform.js";
import { el, esc, toast, banner, dropzone, progressBox, fmtSize } from "../ui.js";
import { icon } from "../icons.js";
import { copyText } from "../clipboard.js";
import { loadPdfJs, renderPage } from "./pdf.js";
import { extractBlocks } from "./ai.js";
import { toolById, CONVERSIONS } from "../registry.js";

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())}`;
};
const lazy = (name) => import("../toolpage.js").then((m) => m[name]);

// =====================================================================
// Scanner avec le téléphone
// =====================================================================

function phoneScan(body) {
  if (!isApp) { body.append(banner("Le scanner fonctionne uniquement dans l'application DocIt installée.")); return; }
  const photos = [];
  const node = el(`<div class="tool-layout">
    <div class="panel left phone-qr"><h3>1. Scanne ce QR code avec ton téléphone</h3>
      <div class="qr-box"><canvas></canvas></div>
      <p class="muted small-p">Ouvre l'appareil photo du téléphone et vise le QR code. Le téléphone doit être connecté au même Wi-Fi que cet ordinateur.</p>
      <p class="muted small-p no-i18n url"></p>
      <p class="hint small-p">${icon("Info", 14)}<span>Si Windows demande l'autorisation pour le réseau, accepte pour les réseaux privés.</span></p>
      <details class="no-wifi"><summary>Pas de Wi-Fi commun ?</summary>
        <p class="muted small-p">DocIt peut allumer le point d'accès mobile de Windows : le téléphone se connecte alors directement à ce PC. Il faut que le PC soit connecté à Internet et ait le Wi-Fi.</p>
        <button class="btn ghost small hs">Connecter le téléphone directement à ce PC</button>
        <div class="hs-out"></div>
        <p class="muted small-p">Autre solution : active le partage de connexion de ton téléphone et connecte ce PC dessus. Ensuite, scanne à nouveau le QR code ci-dessus.</p>
      </details></div>
    <div class="panel right"><h3>2. Prends tes pages en photo</h3>
      <div class="phone-photos"><p class="muted empty-p">Les photos arrivent ici dès que tu les prends.</p></div>
      <div class="field" style="margin-top:14px"><label>Format des pages</label><select class="size"><option value="a4">A4</option><option value="fit">Taille de la photo</option></select></div>
      <div class="field check"><input type="checkbox" id="ph-clean" checked/><label for="ph-clean">Rendre le texte plus lisible (fond blanc, contraste)</label></div>
      <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn primary big make" disabled>Créer le PDF</button>
      <button class="btn ghost save" disabled>Enregistrer les photos</button></div><div class="prog"></div></div></div>`);
  body.append(node);
  const grid = node.querySelector(".phone-photos");
  const refresh = () => {
    grid.innerHTML = photos.length ? "" : `<p class="muted empty-p">Les photos arrivent ici dès que tu les prends.</p>`;
    photos.forEach((p, i) => {
      const t = el(`<div class="ph"><img src="${p.url}" alt=""/><span>${i + 1}</span><button class="x" title="Retirer">${icon("X", 14)}</button></div>`);
      t.querySelector(".x").onclick = () => { photos.splice(i, 1); refresh(); };
      grid.append(t);
    });
    node.querySelector(".make").disabled = !photos.length;
    node.querySelector(".save").disabled = !photos.length;
  };
  let un = null, closed = false;
  (async () => {
    try {
      const info = await invoke("phone_start");
      // Page quittée pendant le démarrage : on referme tout de suite la connexion pour le téléphone.
      if (closed) { invoke("phone_stop").catch(() => {}); return; }
      node.querySelector(".hs").onclick = async (e) => {
        const out = node.querySelector(".hs-out");
        e.target.disabled = true;
        out.replaceChildren(el(`<p class="muted small-p">Allumage du point d'accès</p>`));
        try {
          const hs = await invoke("phone_hotspot");
          const esc2 = (v) => String(v).replace(/([\\;,:"])/g, "\\$1");
          const box = el(`<div class="hs-steps"><p class="small-p"><b>a.</b> Scanne ce code pour connecter le téléphone au réseau <b class="no-i18n">${esc(hs.ssid)}</b> (mot de passe <span class="no-i18n">${esc(hs.pass)}</span>).</p><div class="qr-box"><canvas class="wifi"></canvas></div>
            <p class="small-p"><b>b.</b> Puis scanne celui-ci pour ouvrir le scanner.</p><div class="qr-box"><canvas class="page"></canvas></div></div>`);
          out.replaceChildren(box);
          await QRCode.toCanvas(box.querySelector(".wifi"), `WIFI:T:WPA;S:${esc2(hs.ssid)};P:${esc2(hs.pass)};;`, { width: 200, margin: 1 });
          await QRCode.toCanvas(box.querySelector(".page"), info.url.replace(/\/\/[^/:]+:/, "//192.168.137.1:"), { width: 200, margin: 1 });
        } catch (err) {
          out.replaceChildren(el(`<div class="error">${esc(err?.message || err)}</div>`));
          e.target.disabled = false;
        }
      };
      await QRCode.toCanvas(node.querySelector("canvas"), info.url, { width: 240, margin: 1 });
      node.querySelector(".url").textContent = info.url.replace(/\?t=.*/, "");
      const stop = await listen("phone-photo", async (p) => {
        const bytes = await readBytes({ path: p.path });
        photos.push({ ...p, name: `Page ${photos.length + 1}.jpg`, url: URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })) });
        refresh();
        toast(`Photo ${photos.length} reçue.`, 1800, "Check");
      });
      if (closed) stop(); else un = stop;
    } catch (e) {
      node.querySelector(".qr-box").replaceWith(el(`<div class="error">${esc(e?.message || e)}</div>`));
    }
  })();

  const cleaned = async (p) => {
    const img = await createImageBitmap(new Blob([await readBytes({ path: p.path })]));
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    if (node.querySelector("#ph-clean").checked) g.filter = "grayscale(1) contrast(1.35) brightness(1.12)";
    g.drawImage(img, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88));
    return { name: p.name, size: blob.size, file: new File([blob], p.name, { type: "image/jpeg" }) };
  };

  node.querySelector(".make").onclick = async () => {
    const prog = progressBox();
    node.querySelector(".prog").replaceChildren(prog.node);
    try {
      const IMPLS = await lazy("IMPLS");
      const files = [];
      for (const [i, p] of photos.entries()) { prog.set((i / photos.length) * 50, `Préparation des pages ${i + 1}/${photos.length}`); files.push(await cleaned(p)); }
      const outputs = await IMPLS["img-to-pdf"].run({ files, opts: { size: node.querySelector(".size").value, margin: "small", orientation: "auto" }, progress: (pct, m) => prog.set(50 + pct / 2, m) });
      outputs.forEach((o) => (o.name = `Scan ${stamp()}.pdf`));
      const [saveAll, showResult] = await Promise.all([lazy("saveAll"), lazy("showResult")]);
      showResult(body, await saveAll(outputs), null);
    } catch (e) {
      node.querySelector(".prog").replaceChildren(el(`<div class="error">${esc(e?.message || e)}</div>`));
    }
  };
  node.querySelector(".save").onclick = async () => {
    const saved = [];
    for (const p of photos) {
      const c = await cleaned(p);
      const bytes = c.file ? new Uint8Array(await c.file.arrayBuffer()) : await readBytes({ path: p.path });
      saved.push({ name: c.name, path: await saveOutput(`Scan ${stamp()} - ${c.name}`, bytes, `Scan ${stamp()}`) });
    }
    const showResult = await lazy("showResult");
    showResult(body, saved, null);
  };
  return () => { closed = true; un?.(); photos.forEach((p) => URL.revokeObjectURL(p.url)); invoke("phone_stop").catch(() => {}); };
}

// =====================================================================
// Enregistrer l'écran
// =====================================================================

function screenRecord(body) {
  const node = el(`<div class="tool-layout"><div class="panel left rec-left">
      <div class="rec-preview"><video muted playsinline></video><div class="rec-idle">${icon("Monitor", 40)}<p>Clique sur « Commencer » puis choisis l'écran ou la fenêtre à filmer.</p></div></div>
      <div class="rec-bar"><span class="rec-dot"></span><b class="rec-time">00:00</b></div></div>
    <div class="panel right"><h3>Options</h3>
      <div class="field"><label>Son</label><select class="audio">
        <option value="system">Son de l'ordinateur</option><option value="mic">Mon micro</option><option value="both">Son de l'ordinateur + micro</option><option value="none">Aucun son</option></select></div>
      <div class="field"><label>Format</label><select class="fmt"><option value="mp4">MP4 (le plus compatible)</option><option value="webm">WebM (plus rapide)</option></select></div>
      <div class="field"><label>Qualité</label><select class="fps"><option value="30">Normale (30 images/s)</option><option value="60">Fluide (60 images/s)</option><option value="15">Légère (15 images/s)</option></select></div>
      <div class="hint">${icon("Info", 16)}<span>Pour arrêter, reviens dans DocIt ou clique sur « Arrêter le partage » dans la barre de Windows.</span></div>
      <button class="btn primary big start">${icon("Play", 16)}Commencer</button>
      <div class="row rec-ctl" style="gap:8px;display:none"><button class="btn ghost pause">Pause</button><button class="btn danger stop">${icon("CircleStop", 16)}Arrêter</button></div>
      <div class="prog"></div></div></div>`);
  body.append(node);
  const $ = (s) => node.querySelector(s);
  let rec = null, streams = [], chunks = [], t0 = 0, paused = 0, pauseAt = 0, tick = null, ctx = null;

  const stopAll = () => { streams.forEach((s) => s.getTracks().forEach((t) => t.stop())); streams = []; ctx?.close(); ctx = null; clearInterval(tick); };
  const fmtTime = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

  $(".start").onclick = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) { toast("Ton ordinateur ne permet pas d'enregistrer l'écran depuis DocIt."); return; }
    const mode = $(".audio").value;
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: +$(".fps").value }, audio: mode === "system" || mode === "both" });
      streams.push(display);
      const tracks = [...display.getVideoTracks()];
      const audioSources = [];
      if (display.getAudioTracks().length) audioSources.push(display);
      if (mode === "mic" || mode === "both") {
        try { const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } }); streams.push(mic); audioSources.push(mic); }
        catch { toast("Micro indisponible : l'enregistrement continue sans le micro."); }
      }
      if (audioSources.length === 1) tracks.push(...audioSources[0].getAudioTracks());
      else if (audioSources.length > 1) {
        ctx = new AudioContext();
        const dest = ctx.createMediaStreamDestination();
        audioSources.forEach((s) => ctx.createMediaStreamSource(s).connect(dest));
        tracks.push(...dest.stream.getAudioTracks());
      }
      const stream = new MediaStream(tracks);
      const v = $("video");
      v.srcObject = display; v.play().catch(() => {});
      $(".rec-idle").style.display = "none";
      const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
      chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = finish;
      display.getVideoTracks()[0].onended = () => rec?.state !== "inactive" && rec.stop();
      rec.start(1000);
      t0 = Date.now(); paused = 0;
      tick = setInterval(() => { if (rec?.state === "recording") $(".rec-time").textContent = fmtTime(Date.now() - t0 - paused); }, 250);
      node.classList.add("recording");
      $(".start").style.display = "none";
      $(".rec-ctl").style.display = "flex";
    } catch (e) {
      stopAll();
      if (e?.name !== "NotAllowedError") toast(String(e?.message || e));
    }
  };
  $(".pause").onclick = () => {
    if (rec.state === "recording") { rec.pause(); pauseAt = Date.now(); $(".pause").textContent = "Reprendre"; node.classList.remove("recording"); }
    else { rec.resume(); paused += Date.now() - pauseAt; $(".pause").textContent = "Pause"; node.classList.add("recording"); }
  };
  $(".stop").onclick = () => rec?.state !== "inactive" && rec.stop();

  async function finish() {
    stopAll();
    node.classList.remove("recording");
    $(".rec-ctl").style.display = "none";
    const prog = progressBox();
    $(".prog").replaceChildren(prog.node);
    prog.set(null, "Enregistrement");
    try {
      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      const base = `Enregistrement écran ${stamp()}`;
      let saved;
      const st = isApp ? await invoke("tools_status").catch(() => ({})) : {};
      if ($(".fmt").value === "mp4" && isApp && st.ffmpeg) {
        const tmp = joinPath(await invoke("temp_dir"), `rec-${Date.now()}.webm`);
        await writeFileAt(tmp, bytes);
        const out = await outputPath(`${base}.mp4`);
        prog.set(null, "Conversion en MP4");
        await invoke("run_ffmpeg", { id: `rec-${Date.now()}`, args: ["-y", "-i", tmp, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out], duration: null });
        invoke("remove_file", { path: tmp }).catch(() => {});
        saved = [{ name: out.split(/[\\/]/).pop(), path: out }];
      } else {
        if ($(".fmt").value === "mp4" && isApp) toast("Les outils vidéo ne sont pas installés : la vidéo est enregistrée en WebM.");
        saved = [{ name: `${base}.webm`, bytes, path: await saveOutput(`${base}.webm`, bytes) }];
      }
      const showResult = await lazy("showResult");
      showResult(body, saved, () => { body.innerHTML = ""; screenRecord(body); });
    } catch (e) {
      $(".prog").replaceChildren(el(`<div class="error">${esc(e?.message || e)}</div>`));
      $(".start").style.display = "";
    }
  }
  return () => { if (rec && rec.state !== "inactive") { rec.onstop = null; rec.stop(); } stopAll(); };
}

// =====================================================================
// Capture d'écran annotée
// =====================================================================

async function grabScreen() {
  const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const v = document.createElement("video");
    v.srcObject = s; v.muted = true;
    await v.play();
    await new Promise((r) => setTimeout(r, 350));
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    return c;
  } finally {
    s.getTracks().forEach((t) => t.stop());
  }
}

function screenCapture(body, ctx) {
  const start = el(`<div class="panel" style="text-align:center;padding:40px 24px">
    <div class="dz-icon cap-ic">${icon("Monitor", 26)}</div>
    <h2 style="font-size:var(--fs-lg)">Capture ton écran, puis annote-la</h2>
    <p class="muted" style="max-width:480px;margin:8px auto 20px">Ajoute des flèches, des cadres, du texte, surligne ou floute les informations privées.</p>
    <div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap"><button class="btn primary grab">${icon("Monitor", 16)}Capturer l'écran</button>
    <button class="btn ghost open">${icon("Image", 16)}Ouvrir une image</button></div>
    <p class="muted" style="font-size:var(--fs-xs);margin-top:14px">Astuce : tu peux aussi coller une image avec Ctrl+V.</p></div>`);
  body.append(start);
  const openCanvas = (c) => { body.innerHTML = ""; annotator(body, c); };
  start.querySelector(".grab").onclick = async () => {
    try { openCanvas(await grabScreen()); } catch (e) { if (e?.name !== "NotAllowedError") toast(String(e?.message || e)); }
  };
  const fromItem = async (item) => {
    const img = await createImageBitmap(new Blob([await readBytes(item)]));
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    openCanvas(c);
  };
  start.querySelector(".open").onclick = async () => { const [f] = await pickFiles({ accept: [".png", ".jpg", ".jpeg", ".webp", ".bmp"], multiple: false }); if (f) fromItem(f); };
  ctx.setDropHandler((items) => items[0] && fromItem(items[0]));
  const paste = async (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/"));
    if (f && start.isConnected) fromItem({ name: f.name, file: f });
  };
  window.addEventListener("paste", paste);
  if (ctx.initialFiles?.[0]) fromItem(ctx.initialFiles[0]);
  return () => window.removeEventListener("paste", paste);
}

function annotator(body, base) {
  const node = el(`<div class="annot">
    <div class="annot-bar">
      <div class="seg tools">
        <button data-t="arrow" class="on" title="Flèche">${icon("MoveUpRight", 17)}</button>
        <button data-t="rect" title="Cadre">${icon("Square", 17)}</button>
        <button data-t="pen" title="Crayon">${icon("Pencil", 17)}</button>
        <button data-t="mark" title="Surligneur">${icon("Highlighter", 17)}</button>
        <button data-t="text" title="Texte">${icon("Type", 17)}</button>
        <button data-t="blur" title="Flouter">${icon("EyeOff", 17)}</button>
      </div>
      <div class="colors"></div>
      <select class="width input-s" title="Épaisseur"><option value="3">Fin</option><option value="6" selected>Moyen</option><option value="10">Épais</option></select>
      <button class="btn ghost small undo" title="Annuler (Ctrl+Z)">${icon("Undo2", 15)}</button>
      <span style="flex:1"></span>
      <button class="btn ghost small copy">${icon("Copy", 15)}Copier</button>
      <button class="btn primary small save">${icon("Save", 15)}Enregistrer en PNG</button>
    </div>
    <div class="annot-stage"><canvas></canvas></div></div>`);
  body.append(node);
  const canvas = node.querySelector("canvas");
  canvas.width = base.width; canvas.height = base.height;
  const g = canvas.getContext("2d");
  const ops = [];
  let tool = "arrow", color = "#E5484D", width = 6, cur = null;
  const COLORS = ["#E5484D", "#F5A524", "#2E9E77", "#2E86DE", "#111111", "#FFFFFF"];
  const cbox = node.querySelector(".colors");
  COLORS.forEach((c, i) => {
    const b = el(`<button class="sw ${i ? "" : "on"}" style="background:${c}" title="${c}"></button>`);
    b.onclick = () => { color = c; cbox.querySelectorAll(".sw").forEach((x) => x.classList.toggle("on", x === b)); };
    cbox.append(b);
  });
  node.querySelectorAll(".tools button").forEach((b) => (b.onclick = () => { tool = b.dataset.t; node.querySelectorAll(".tools button").forEach((x) => x.classList.toggle("on", x === b)); }));
  node.querySelector(".width").onchange = (e) => (width = +e.target.value);
  const scale = () => canvas.width / canvas.getBoundingClientRect().width;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * scale(), (e.clientY - r.top) * scale()]; };

  function drawOp(o) {
    g.save();
    g.strokeStyle = o.color; g.fillStyle = o.color; g.lineWidth = o.width * o.k; g.lineCap = "round"; g.lineJoin = "round";
    const [x1, y1, x2, y2] = o.box || [];
    if (o.t === "rect") g.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    else if (o.t === "arrow") {
      const a = Math.atan2(y2 - y1, x2 - x1), h = Math.max(14, o.width * 3.2) * o.k;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2 - Math.cos(a) * h * 0.6, y2 - Math.sin(a) * h * 0.6); g.stroke();
      g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - h * Math.cos(a - 0.45), y2 - h * Math.sin(a - 0.45)); g.lineTo(x2 - h * Math.cos(a + 0.45), y2 - h * Math.sin(a + 0.45)); g.closePath(); g.fill();
    } else if (o.t === "pen" || o.t === "mark") {
      if (o.t === "mark") { g.globalAlpha = 0.35; g.lineWidth = o.width * 4 * o.k; g.globalCompositeOperation = "multiply"; }
      g.beginPath(); o.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
    } else if (o.t === "blur") {
      const x = Math.round(Math.min(x1, x2)), y = Math.round(Math.min(y1, y2)), w = Math.round(Math.abs(x2 - x1)), h = Math.round(Math.abs(y2 - y1));
      if (w > 2 && h > 2) {
        const px = Math.max(8, Math.round(Math.min(w, h) / 8));
        const small = document.createElement("canvas");
        small.width = Math.max(1, Math.round(w / px)); small.height = Math.max(1, Math.round(h / px));
        small.getContext("2d").drawImage(base, x, y, w, h, 0, 0, small.width, small.height);
        g.imageSmoothingEnabled = false;
        g.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
      }
    } else if (o.t === "text") {
      g.font = `600 ${o.size}px Inter, system-ui, sans-serif`;
      g.textBaseline = "top";
      g.lineWidth = o.size / 6; g.strokeStyle = o.color === "#FFFFFF" ? "#111" : "#fff";
      o.text.split("\n").forEach((l, i) => { g.strokeText(l, o.x, o.y + i * o.size * 1.2); g.fillText(l, o.x, o.y + i * o.size * 1.2); });
    }
    g.restore();
  }
  function redraw() {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(base, 0, 0);
    ops.forEach((o) => o.t === "blur" && drawOp(o));
    ops.forEach((o) => o.t !== "blur" && drawOp(o));
    if (cur) drawOp(cur);
  }
  redraw();

  canvas.onpointerdown = (e) => {
    const [x, y] = pos(e);
    const k = scale();
    if (tool === "text") { e.preventDefault(); return; }
    canvas.setPointerCapture(e.pointerId);
    cur = { t: tool, color, width, k, box: [x, y, x, y], pts: [[x, y]] };
  };
  canvas.onpointermove = (e) => {
    if (!cur) return;
    const [x, y] = pos(e);
    cur.box[2] = x; cur.box[3] = y;
    if (cur.t === "pen" || cur.t === "mark") cur.pts.push([x, y]);
    redraw();
  };
  canvas.onclick = (e) => { if (tool === "text") { const [x, y] = pos(e); placeText(e, x, y); } };
  canvas.onpointerup = () => {
    if (!cur) return;
    const [x1, y1, x2, y2] = cur.box;
    if (Math.hypot(x2 - x1, y2 - y1) > 4 || cur.pts.length > 2) ops.push(cur);
    cur = null;
    redraw();
  };
  function placeText(e, x, y) {
    const stage = node.querySelector(".annot-stage");
    const r = stage.getBoundingClientRect();
    const size = Math.round((14 + width * 2.6) * scale());
    const ta = el(`<textarea class="annot-text" rows="1" placeholder="Écris ici, puis Entrée"></textarea>`);
    ta.style.left = `${e.clientX - r.left + stage.scrollLeft}px`;
    ta.style.top = `${e.clientY - r.top + stage.scrollTop}px`;
    ta.style.color = color;
    ta.style.fontSize = `${size / scale()}px`;
    stage.append(ta);
    requestAnimationFrame(() => ta.focus());
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const text = ta.value.trim();
      ta.remove();
      if (text) { ops.push({ t: "text", text, x, y, size, color, width, k: 1 }); redraw(); }
    };
    ta.onkeydown = (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); commit(); } if (ev.key === "Escape") { ta.value = ""; commit(); } };
    ta.onblur = commit;
  }
  const undo = () => { ops.pop(); redraw(); };
  node.querySelector(".undo").onclick = undo;
  const key = (e) => { if (e.ctrlKey && e.key.toLowerCase() === "z" && node.isConnected && document.activeElement?.tagName !== "TEXTAREA") { e.preventDefault(); undo(); } };
  window.addEventListener("keydown", key);
  const png = () => new Promise((r) => canvas.toBlob(r, "image/png"));
  node.querySelector(".copy").onclick = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": await png() })]); toast("Image copiée : colle-la où tu veux avec Ctrl+V.", 3000, "Check"); }
    catch { toast("Impossible de copier l'image."); }
  };
  node.querySelector(".save").onclick = async () => {
    const bytes = new Uint8Array(await (await png()).arrayBuffer());
    const name = `Capture ${stamp()}.png`;
    const path = await saveOutput(name, bytes);
    const showResult = await lazy("showResult");
    window.removeEventListener("keydown", key);
    showResult(body, [{ name, path, bytes }], null);
  };
}

// =====================================================================
// Éditeur audio
// =====================================================================

const AUDIO_ACCEPT = [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus", ".webm", ".mp4"];

function audioEdit(body, ctx) {
  const pick = dropzone("Choisis un son", "ou dépose-le ici · MP3, WAV, M4A, OGG, FLAC", "Choisir un fichier");
  body.append(pick);
  const open = async (item) => {
    if (!item) return;
    pick.replaceWith(el(`<div class="panel" style="padding:30px;text-align:center"><p class="muted">Lecture du son</p></div>`));
    try {
      const ac = new AudioContext();
      const bytes = await readBytes(item);
      const buf = await ac.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      body.innerHTML = "";
      audioEditor(body, ac, buf, item);
    } catch {
      body.innerHTML = "";
      body.append(el(`<div class="error">Impossible de lire ce son. Essaie de le convertir d'abord en MP3 ou WAV avec « Convertir un audio ».</div>`));
    }
  };
  pick.onclick = async () => open((await pickFiles({ accept: AUDIO_ACCEPT, multiple: false }))[0]);
  ctx.setDropHandler((items) => open(items[0]));
  if (ctx.initialFiles?.[0]) open(ctx.initialFiles[0]);
}

function audioEditor(body, ac, initial, item) {
  let buf = initial;
  const undoStack = [];
  let sel = null; // [début, fin] en secondes
  let src = null, playStart = 0, playFrom = 0, raf = 0;
  const node = el(`<div class="panel audio-ed">
    <div class="ae-head"><b class="no-i18n">${esc(item.name)}</b><span class="muted dur"></span></div>
    <div class="ae-wave"><canvas></canvas><div class="ae-head-line"></div></div>
    <p class="muted ae-sel">Glisse sur la forme d'onde pour sélectionner un passage.</p>
    <div class="ae-tools">
      <button class="btn primary small play">${icon("Play", 15)}Écouter</button>
      <button class="btn ghost small keep">Garder la sélection</button>
      <button class="btn ghost small del">Supprimer la sélection</button>
      <button class="btn ghost small mute">Silence</button>
      <button class="btn ghost small fin">Fondu en entrée</button>
      <button class="btn ghost small fout">Fondu en sortie</button>
      <button class="btn ghost small norm">Normaliser le volume</button>
      <label class="ae-vol">Volume <input type="range" min="-12" max="12" value="0" step="1"/><span>0 dB</span></label>
      <button class="btn ghost small apply-vol">Appliquer</button>
      <button class="btn ghost small undo">${icon("Undo2", 15)}Annuler</button>
    </div>
    <div class="ae-export"><div class="field"><label>Enregistrer en</label><select class="fmt"><option value="mp3">MP3</option><option value="wav">WAV (sans perte)</option><option value="m4a">M4A</option></select></div>
      <button class="btn primary big save">Enregistrer</button></div><div class="prog"></div></div>`);
  body.append(node);
  const $ = (s) => node.querySelector(s);
  const canvas = $("canvas");
  const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const g = canvas.getContext("2d");
    g.scale(dpr, dpr);
    const css = getComputedStyle(document.documentElement);
    const col = css.getPropertyValue("--primary").trim() || "#2E86DE";
    if (sel) { g.fillStyle = css.getPropertyValue("--primary-soft").trim() || "#dbeafe"; g.fillRect((sel[0] / buf.duration) * w, 0, ((sel[1] - sel[0]) / buf.duration) * w, h); }
    const data = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / w));
    g.fillStyle = col;
    for (let x = 0; x < w; x++) {
      let min = 1, max = -1;
      const s = x * step;
      for (let i = 0; i < step; i += Math.max(1, step >> 6)) { const v = data[s + i] || 0; if (v < min) min = v; if (v > max) max = v; }
      g.fillRect(x, ((1 + min) / 2) * h, 1, Math.max(1, ((max - min) / 2) * h));
    }
    $(".dur").textContent = fmt(buf.duration);
    $(".ae-sel").textContent = sel ? `Sélection : ${fmt(sel[0])} → ${fmt(sel[1])} (${fmt(sel[1] - sel[0])})` : "Glisse sur la forme d'onde pour sélectionner un passage.";
  }
  const ro = new ResizeObserver(draw);
  ro.observe(canvas);

  const tAt = (e) => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(buf.duration, ((e.clientX - r.left) / r.width) * buf.duration)); };
  let down = null;
  canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); down = tAt(e); sel = null; draw(); };
  canvas.onpointermove = (e) => { if (down == null) return; const t = tAt(e); sel = t > down ? [down, t] : [t, down]; if (sel[1] - sel[0] < 0.02) sel = null; draw(); };
  canvas.onpointerup = (e) => { if (down != null && !sel) { stop(); playFrom = down; } down = null; };

  function stop() { if (src) { src.onended = null; try { src.stop(); } catch {} src = null; } cancelAnimationFrame(raf); $(".ae-head-line").style.display = "none"; $(".play").innerHTML = `${icon("Play", 15)}Écouter`; }
  function play() {
    if (src) return stop();
    const [a, b] = sel || [playFrom || 0, buf.duration];
    src = ac.createBufferSource(); src.buffer = buf; src.connect(ac.destination);
    src.start(0, a, b - a); playStart = ac.currentTime;
    src.onended = stop;
    $(".play").innerHTML = `${icon("CircleStop", 15)}Arrêter`;
    const line = $(".ae-head-line"); line.style.display = "block";
    const anim = () => { const t = a + (ac.currentTime - playStart); line.style.left = `${(t / buf.duration) * 100}%`; raf = requestAnimationFrame(anim); };
    anim();
  }
  $(".play").onclick = () => { ac.resume(); play(); };

  // --- modifications ---
  const range = () => { const sr = buf.sampleRate; const [a, b] = sel || [0, buf.duration]; return [Math.floor(a * sr), Math.min(buf.length, Math.floor(b * sr))]; };
  const make = (len) => ac.createBuffer(buf.numberOfChannels, Math.max(1, len), buf.sampleRate);
  const edit = (fn) => { stop(); undoStack.push(buf); buf = fn(); if (sel && sel[1] > buf.duration) sel = null; draw(); };
  const needSel = () => { if (!sel) { toast("Sélectionne d'abord un passage en glissant sur la forme d'onde."); return false; } return true; };

  $(".keep").onclick = () => needSel() && edit(() => {
    const [a, b] = range(); const out = make(b - a);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(a, b), c);
    sel = null; return out;
  });
  $(".del").onclick = () => needSel() && edit(() => {
    const [a, b] = range(); const out = make(buf.length - (b - a));
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); const o = out.getChannelData(c); o.set(d.subarray(0, a), 0); o.set(d.subarray(b), a); }
    sel = null; return out;
  });
  const transform = (fn) => edit(() => {
    const [a, b] = range(); const out = make(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const o = out.getChannelData(c); o.set(buf.getChannelData(c)); fn(o, a, b); }
    return out;
  });
  $(".mute").onclick = () => needSel() && transform((o, a, b) => o.fill(0, a, b));
  const fadeLen = (a, b) => (sel ? b - a : Math.min(b - a, Math.floor(buf.sampleRate * 2)));
  $(".fin").onclick = () => transform((o, a, b) => { const n = fadeLen(a, b); for (let i = 0; i < n; i++) o[a + i] *= i / n; });
  $(".fout").onclick = () => transform((o, a, b) => { const n = fadeLen(a, b); for (let i = 0; i < n; i++) o[b - 1 - i] *= i / n; });
  $(".norm").onclick = () => {
    const [a, b] = range(); let peak = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(d[i])); }
    if (peak < 1e-4) return toast("Ce passage est silencieux.");
    const k = 0.98 / peak;
    transform((o, a2, b2) => { for (let i = a2; i < b2; i++) o[i] *= k; });
  };
  const vol = $(".ae-vol input");
  vol.oninput = () => ($(".ae-vol span").textContent = `${vol.value > 0 ? "+" : ""}${vol.value} dB`);
  $(".apply-vol").onclick = () => {
    const k = Math.pow(10, vol.value / 20);
    transform((o, a, b) => { for (let i = a; i < b; i++) o[i] = Math.max(-1, Math.min(1, o[i] * k)); });
    vol.value = 0; vol.oninput();
  };
  $(".undo").onclick = () => { if (!undoStack.length) return; stop(); buf = undoStack.pop(); sel = null; draw(); };

  $(".save").onclick = async () => {
    stop();
    const prog = progressBox();
    $(".prog").replaceChildren(prog.node);
    prog.set(null, "Enregistrement");
    try {
      const wav = encodeWav(buf);
      const base = `${stripExt(item.name)} (modifié)`;
      const f = $(".fmt").value;
      let saved;
      if (f === "wav" || !isApp) {
        saved = [{ name: `${base}.wav`, bytes: wav, path: await saveOutput(`${base}.wav`, wav) }];
      } else {
        const st = await invoke("tools_status").catch(() => ({}));
        if (!st.ffmpeg) throw new Error("Pour enregistrer en MP3 ou M4A, installe les outils vidéo et audio (Paramètres > Composants), ou choisis WAV.");
        const tmp = joinPath(await invoke("temp_dir"), `audio-${Date.now()}.wav`);
        await writeFileAt(tmp, wav);
        const out = await outputPath(`${base}.${f}`);
        const codec = f === "mp3" ? ["-c:a", "libmp3lame", "-q:a", "2"] : ["-c:a", "aac", "-b:a", "192k"];
        await invoke("run_ffmpeg", { id: `ae-${Date.now()}`, args: ["-y", "-i", tmp, ...codec, out], duration: buf.duration });
        invoke("remove_file", { path: tmp }).catch(() => {});
        saved = [{ name: out.split(/[\\/]/).pop(), path: out }];
      }
      const showResult = await lazy("showResult");
      ro.disconnect();
      showResult(body, saved, null);
    } catch (e) {
      $(".prog").replaceChildren(el(`<div class="error">${esc(e?.message || e)}</div>`));
    }
  };
}

/** Transforme un son en fichier WAV 16 bits. */
function encodeWav(buf) {
  const ch = buf.numberOfChannels, len = buf.length, sr = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); out.setUint32(4, 36 + len * ch * 2, true); w(8, "WAVE"); w(12, "fmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true);
  out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, "data"); out.setUint32(40, len * ch * 2, true);
  const chans = [...Array(ch)].map((_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Uint8Array(out.buffer);
}

// =====================================================================
// Visionneuse universelle
// =====================================================================

const IMG = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "svg", "avif", "ico"];
const VID = ["mp4", "webm", "mov", "m4v", "ogv", "mkv"];
const AUD = ["mp3", "wav", "ogg", "m4a", "aac", "flac", "opus"];
const TXT = ["txt", "md", "json", "xml", "html", "htm", "css", "js", "ts", "py", "java", "c", "cpp", "h", "cs", "php", "rb", "go", "rs", "sh", "bat", "ps1", "ini", "cfg", "conf", "yml", "yaml", "toml", "log", "srt", "vtt", "sql", "tex", "rtf"];
const SHEET = ["xlsx", "xls", "ods", "csv"];
const MIME = { mp4: "video/mp4", webm: "video/webm", mov: "video/mp4", m4v: "video/mp4", ogv: "video/ogg", mkv: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", opus: "audio/ogg", svg: "image/svg+xml" };

function viewer(body, ctx) {
  const pick = dropzone("Ouvre n'importe quel fichier", "PDF, Word, Excel, PowerPoint, images, vidéos, sons, textes, archives ZIP", "Choisir un fichier");
  body.append(pick);
  pick.onclick = async () => { const [f] = await pickFiles({ multiple: false }); if (f) show(f); };
  ctx.setDropHandler((items) => items[0] && show(items[0]));
  let urls = [];
  const revoke = () => { urls.forEach(URL.revokeObjectURL); urls = []; };

  async function show(item) {
    revoke();
    body.innerHTML = "";
    const ext = extOf(item.name);
    const head = el(`<div class="viewer-head"><div class="txt"><b class="no-i18n">${esc(item.name)}</b><span class="muted size"></span></div><div class="acts"></div></div>`);
    const acts = head.querySelector(".acts");
    if (isApp && item.path) {
      const o = el(`<button class="btn ghost small">${icon("ExternalLink", 14)}Ouvrir avec Windows</button>`); o.onclick = () => openFolder(item.path);
      const r = el(`<button class="btn ghost small">${icon("FolderOpen", 14)}Afficher dans le dossier</button>`); r.onclick = () => revealFile(item.path);
      acts.append(o, r);
    }
    const other = el(`<button class="btn ghost small">${icon("FileInput", 14)}Autre fichier</button>`);
    other.onclick = async () => { const [f] = await pickFiles({ multiple: false }); if (f) show(f); };
    acts.append(other);
    body.append(head);
    const sugg = (CONVERSIONS[ext] || []).map(toolById).filter((t) => t?.ready);
    if (sugg.length) {
      const s = el(`<div class="viewer-sugg"><span class="muted">Faire quelque chose avec ce fichier :</span></div>`);
      sugg.forEach((t) => { const b = el(`<button class="chip">${icon(t.icon, 14)}${esc(t.name)}</button>`); b.onclick = () => ctx.openTool?.(t.id, [item]); s.append(b); });
      body.append(s);
    }
    const box = el(`<div class="viewer-box"><p class="muted" style="padding:30px;text-align:center">Ouverture</p></div>`);
    body.append(box);
    try {
      const bytes = await readBytes(item);
      head.querySelector(".size").textContent = fmtSize(bytes.length);
      const blob = (type) => { const u = URL.createObjectURL(new Blob([bytes], { type })); urls.push(u); return u; };
      box.innerHTML = "";
      if (ext === "pdf") {
        const pdf = await loadPdfJs({ file: new File([bytes], item.name) });
        const pages = el(`<div class="viewer-pages"></div>`);
        box.append(el(`<p class="muted" style="margin:0 0 10px">${pdf.numPages} page${pdf.numPages > 1 ? "s" : ""}</p>`), pages);
        const n = Math.min(pdf.numPages, 60);
        for (let i = 1; i <= n; i++) {
          if (!box.isConnected) return;
          const c = await renderPage(pdf, i, 1.4);
          c.classList.add("viewer-page");
          pages.append(c);
        }
        if (pdf.numPages > n) box.append(el(`<p class="muted">Et ${pdf.numPages - n} autres pages. Ouvre le fichier avec Windows pour tout voir.</p>`));
      } else if (IMG.includes(ext)) {
        box.append(el(`<img class="viewer-img" src="${blob(MIME[ext] || "image/" + ext)}" alt=""/>`));
      } else if (ext === "heic" || ext === "heif") {
        const { heicTo } = await import("heic-to");
        const jpg = await heicTo({ blob: new Blob([bytes]), type: "image/jpeg", quality: 0.9 });
        const u = URL.createObjectURL(jpg); urls.push(u);
        box.append(el(`<img class="viewer-img" src="${u}" alt=""/>`));
      } else if (VID.includes(ext)) {
        const v = el(`<video class="viewer-media" controls src="${blob(MIME[ext])}"></video>`);
        v.onerror = () => box.append(el(`<p class="muted">Cette vidéo ne peut pas être lue ici. Ouvre-la avec Windows, ou convertis-la en MP4.</p>`));
        box.append(v);
      } else if (AUD.includes(ext)) {
        box.append(el(`<div class="viewer-audio">${icon("Music", 40)}<audio controls src="${blob(MIME[ext])}"></audio></div>`));
      } else if (SHEET.includes(ext)) {
        const XLSX = await import("xlsx");
        const wb = XLSX.read(bytes, { type: "array" });
        const tabs = el(`<div class="viewer-tabs"></div>`);
        const sheet = el(`<div class="viewer-sheet"></div>`);
        const open = (name) => {
          // Tableau construit nous-mêmes, chaque case passée par esc() : un fichier Excel piégé
          // ne peut pas glisser de code dans la fenêtre de DocIt.
          const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: "", blankrows: true }).slice(0, 5000);
          sheet.innerHTML = `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
          tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.n === name));
        };
        wb.SheetNames.forEach((n) => { const b = el(`<button class="chip no-i18n" data-n="${esc(n)}">${esc(n)}</button>`); b.onclick = () => open(n); tabs.append(b); });
        box.append(tabs, sheet);
        open(wb.SheetNames[0]);
      } else if (ext === "docx") {
        const blocks = await extractBlocks({ name: item.name, file: new File([bytes], item.name) });
        const doc = el(`<div class="viewer-doc no-i18n"></div>`);
        blocks.forEach((b) => doc.append(el(`<${b.heading === 1 ? "h2" : b.heading === 2 ? "h3" : "p"}>${esc(b.text)}</${b.heading === 1 ? "h2" : b.heading === 2 ? "h3" : "p"}>`)));
        box.append(blocks.length ? doc : el(`<p class="muted">Ce document ne contient pas de texte.</p>`));
      } else if (ext === "pptx") {
        const files = unzipSync(bytes, { filter: (f) => /^ppt\/slides\/slide\d+\.xml$/.test(f.name) });
        const names = Object.keys(files).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
        const doc = el(`<div class="viewer-doc no-i18n"></div>`);
        names.forEach((n, i) => {
          const texts = [...strFromU8(files[n]).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);
          doc.append(el(`<div class="viewer-slide"><span class="muted">Diapositive ${i + 1}</span>${texts.map((t) => `<p>${esc(t)}</p>`).join("")}</div>`));
        });
        box.append(doc);
      } else if (ext === "zip") {
        const list = [];
        unzipSync(bytes, { filter: (f) => { list.push(f); return false; } });
        const ul = el(`<ul class="files viewer-zip"></ul>`);
        list.filter((f) => !f.name.endsWith("/")).slice(0, 500).forEach((f) => ul.append(el(`<li class="file">${icon("FileText", 15)}<span class="name">${esc(f.name)}</span><span class="size">${fmtSize(f.originalSize)}</span></li>`)));
        box.append(el(`<p class="muted" style="margin:0 0 10px">${list.length} élément${list.length > 1 ? "s" : ""} dans l'archive</p>`), ul);
      } else if (TXT.includes(ext) || looksText(bytes)) {
        const text = new TextDecoder().decode(bytes.subarray(0, 2_000_000));
        const pre = el(`<pre class="viewer-text"></pre>`);
        pre.textContent = text;
        box.append(pre);
      } else {
        box.append(el(`<div class="empty">DocIt ne peut pas afficher ce type de fichier. ${isApp && item.path ? "Utilise « Ouvrir avec Windows »." : ""}</div>`));
      }
    } catch (e) {
      box.innerHTML = "";
      box.append(el(`<div class="error">Impossible d'ouvrir ce fichier : ${esc(e?.message || e)}</div>`));
    }
  }
  if (ctx.initialFiles?.[0]) show(ctx.initialFiles[0]);
  return revoke;
}

function looksText(bytes) {
  const n = Math.min(bytes.length, 4000);
  if (!n) return false;
  let bad = 0;
  for (let i = 0; i < n; i++) { const b = bytes[i]; if (b === 0) return false; if (b < 9 || (b > 13 && b < 32)) bad++; }
  return bad / n < 0.02;
}

export const extraTools = {
  "phone-scan": phoneScan,
  "screen-record": screenRecord,
  "screen-capture": screenCapture,
  "audio-edit": audioEdit,
  viewer,
};
