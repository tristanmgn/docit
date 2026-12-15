// Outils vidéo, images, réparation et utilitaires supplémentaires.

import { zipSync, unzipSync, Inflate, strFromU8 } from "fflate";
import jsQR from "jsqr";
import { isApp, invoke, listen, readBytes, outputPath, stripExt, extOf, openUrl } from "../platform.js";
import { el, esc, toast } from "../ui.js";
import { icon } from "../icons.js";
import { toSec } from "./media.js";

const VIDEO = [".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v", ".wmv", ".flv", ".3gp"];
let jobN = 0;

async function ffmpegRun(args, duration, progress, label, setJob) {
  const id = `ffx-${++jobN}`;
  setJob?.(id);
  const un = await listen("job-progress", (e) => e.id === id && e.percent != null && progress(e.percent, label));
  try { await invoke("run_ffmpeg", { id, args, duration }); } finally { un(); }
}

async function hasAudio(path) {
  const r = await invoke("run_program", { name: "ffprobe", args: ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path] });
  return r.stdout.trim().length > 0;
}

// ---------- Récupération d'archives ZIP abîmées ----------
function recoverZipEntries(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = {};
  let ok = 0, bad = 0, partial = 0;
  for (let i = 0; i < bytes.length - 30; i++) {
    if (dv.getUint32(i, true) !== 0x04034b50) continue;
    const flags = dv.getUint16(i + 6, true);
    const method = dv.getUint16(i + 8, true);
    let csize = dv.getUint32(i + 18, true);
    const nlen = dv.getUint16(i + 26, true);
    const xlen = dv.getUint16(i + 28, true);
    const name = strFromU8(bytes.subarray(i + 30, i + 30 + nlen), !(flags & 0x800));
    const start = i + 30 + nlen + xlen;
    if (!name || name.endsWith("/") || start > bytes.length) continue;
    if (!csize || flags & 8) {
      // Taille inconnue : on cherche la prochaine entrée.
      let j = start;
      while (j < bytes.length - 4 && ![0x04034b50, 0x02014b50, 0x08074b50].includes(dv.getUint32(j, true))) j++;
      csize = j - start;
    }
    const data = bytes.subarray(start, Math.min(bytes.length, start + csize));
    try {
      if (method === 0) { found[name] = data.slice(); ok++; }
      else if (method === 8) {
        const chunks = [];
        const inf = new Inflate((c) => chunks.push(c));
        let complete = true;
        try { inf.push(data, true); } catch { complete = false; }
        const total = chunks.reduce((a, c) => a + c.length, 0);
        if (!total) throw new Error();
        const out = new Uint8Array(total);
        let o = 0;
        for (const c of chunks) { out.set(c, o); o += c.length; }
        found[name] = out;
        complete ? ok++ : partial++;
      } else bad++;
    } catch { bad++; }
    i = start + Math.max(0, csize) - 1;
  }
  return { files: found, ok, bad, partial };
}

export const moreTools = {
  "video-merge": {
    accept: VIDEO, multiple: true, minFiles: 2, sortable: true, action: "Assembler", requires: ["video"], ffmpeg: true,
    options: [
      { id: "size", label: "Taille de la vidéo finale", type: "select", default: "1080", choices: [["1080", "1080p (Full HD)"], ["720", "720p"], ["480", "480p"], ["2160", "4K"]] },
      { id: "name", label: "Nom du fichier", type: "text", default: "assemblage" },
    ],
    hint: "Les vidéos sont mises bout à bout dans l'ordre de la liste. Elles sont adaptées à la même taille (avec des bandes noires si besoin).",
    async run({ files, opts, progress, setJob }) {
      const H = parseInt(opts.size), W = Math.round((H * 16) / 9 / 2) * 2;
      const args = [];
      let total = 0;
      const audio = [], durs = [];
      for (const f of files) {
        args.push("-i", f.path);
        const d = (await invoke("media_duration", { path: f.path }).catch(() => 0)) || 0;
        durs.push(d);
        total += d;
        audio.push(await hasAudio(f.path).catch(() => false));
      }
      // Pistes silencieuses pour les vidéos sans son
      const silentIdx = {};
      files.forEach((f, i) => {
        if (!audio[i]) { silentIdx[i] = files.length + Object.keys(silentIdx).length; args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"); }
      });
      let filter = "";
      files.forEach((_, i) => {
        filter += `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}];`;
        const a = audio[i] ? `${i}:a` : `${silentIdx[i]}:a`;
        filter += `[${a}]aresample=44100,aformat=channel_layouts=stereo${audio[i] ? "" : `,atrim=0:${durs[i] || 1}`}[a${i}];`;
      });
      filter += files.map((_, i) => `[v${i}][a${i}]`).join("") + `concat=n=${files.length}:v=1:a=1[v][a]`;
      const out = await outputPath(`${opts.name || "assemblage"}.mp4`);
      args.push("-filter_complex", filter, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-c:a", "aac", "-movflags", "+faststart", out);
      await ffmpegRun(args, total, progress, "Assemblage", setJob);
      return [{ path: out, name: out.split(/[\\/]/).pop() }];
    },
  },

  "img-heic": {
    accept: [".heic", ".heif"], multiple: true, action: "Convertir",
    options: [{ id: "format", label: "Convertir en", type: "select", default: "jpg", choices: [["jpg", "JPG"], ["png", "PNG"]] }],
    async run({ files, opts, progress }) {
      const { heicTo } = await import("heic-to");
      const outputs = [];
      for (let i = 0; i < files.length; i++) {
        progress((i / files.length) * 100, files[i].name);
        const blob = await heicTo({ blob: new Blob([await readBytes(files[i])]), type: opts.format === "png" ? "image/png" : "image/jpeg", quality: 0.92 });
        outputs.push({ name: `${stripExt(files[i].name)}.${opts.format}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
      return outputs;
    },
  },

  "repair-zip": {
    accept: [".zip"], multiple: true, action: "Réparer",
    hint: "DocIt parcourt l'archive octet par octet et récupère tous les fichiers encore lisibles, même si la fin est abîmée.",
    async run({ files, progress }) {
      const outputs = [];
      for (const f of files) {
        progress(null, `Analyse de ${f.name}`);
        const r = recoverZipEntries(await readBytes(f));
        const n = Object.keys(r.files).length;
        if (!n) throw new Error(`Aucun fichier récupérable dans « ${f.name} ».`);
        outputs.push({ name: `${stripExt(f.name)} (réparé).zip`, bytes: zipSync(r.files, { level: 6 }), note: `${n} fichier(s)${r.partial ? `, ${r.partial} partiel(s)` : ""}` });
      }
      return outputs;
    },
  },

  "repair-office": {
    accept: [".docx", ".xlsx", ".pptx"], multiple: true, action: "Réparer",
    hint: "Les fichiers Word, Excel et PowerPoint sont en fait des archives : DocIt en récupère chaque morceau et reconstruit le document. Pour Word, le texte est aussi sauvé dans un fichier .txt au cas où.",
    async run({ files, progress }) {
      const outputs = [];
      for (const f of files) {
        progress(null, `Analyse de ${f.name}`);
        const r = recoverZipEntries(await readBytes(f));
        if (!Object.keys(r.files).length) throw new Error(`Rien n'a pu être récupéré dans « ${f.name} ».`);
        const ext = extOf(f.name);
        outputs.push({ name: `${stripExt(f.name)} (réparé).${ext}`, bytes: zipSync(r.files, { level: 6 }) });
        const xml = r.files["word/document.xml"];
        if (ext === "docx" && xml) {
          const text = strFromU8(xml).replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "")
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
          outputs.push({ name: `${stripExt(f.name)} (texte récupéré).txt`, bytes: new TextEncoder().encode(text) });
        }
      }
      return outputs;
    },
  },

  "repair-image": {
    accept: [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"], multiple: true, action: "Réparer",
    hint: "DocIt relit l'image avec un lecteur tolérant aux erreurs et la réenregistre proprement. Une partie peut rester grise si des données manquent.",
    async run({ files, progress }) {
      const outputs = [];
      for (const f of files) {
        progress(null, f.name);
        const bytes = await readBytes(f);
        const url = URL.createObjectURL(new Blob([bytes], { type: `image/${extOf(f.name).replace("jpg", "jpeg")}` }));
        const img = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
        URL.revokeObjectURL(url);
        if (img && img.naturalWidth) {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0);
          const blob = await new Promise((r) => c.toBlob(r, "image/png"));
          outputs.push({ name: `${stripExt(f.name)} (réparée).png`, bytes: new Uint8Array(await blob.arrayBuffer()) });
          continue;
        }
        if (isApp && (await invoke("tools_status")).ffmpeg) {
          const out = await outputPath(`${stripExt(f.name)} (réparée).png`);
          try {
            await invoke("run_ffmpeg", { id: `img-${++jobN}`, args: ["-err_detect", "ignore_err", "-i", f.path, "-frames:v", "1", out], duration: null });
            outputs.push({ path: out, name: out.split(/[\\/]/).pop() });
            continue;
          } catch {}
        }
        throw new Error(`« ${f.name} » est trop abîmée pour être récupérée.`);
      }
      return outputs;
    },
  },

  "repair-video": {
    accept: VIDEO, multiple: false, action: "Réparer", requires: ["video"], ffmpeg: true,
    options: [{ id: "mode", label: "Méthode", type: "select", default: "fast", choices: [["fast", "Rapide : reconstruit le fichier sans perte"], ["deep", "Approfondie : réencode toute la vidéo (plus lent)"]] }],
    hint: "Si la vidéo a été coupée pendant l'enregistrement (téléphone éteint, carte retirée), essaie la méthode approfondie.",
    async run({ files, opts, progress, setJob }) {
      const f = files[0];
      const ext = opts.mode === "fast" ? extOf(f.name) : "mp4";
      const out = await outputPath(`${stripExt(f.name)} (réparée).${ext}`);
      const dur = await invoke("media_duration", { path: f.path }).catch(() => null);
      const base = ["-err_detect", "ignore_err", "-fflags", "+genpts+discardcorrupt", "-i", f.path];
      const args = opts.mode === "fast"
        ? [...base, "-map", "0:v?", "-map", "0:a?", "-c", "copy", out]
        : [...base, "-map", "0:v?", "-map", "0:a?", "-c:v", "libx264", "-preset", "fast", "-crf", "21", "-c:a", "aac", "-movflags", "+faststart", out];
      try { await ffmpegRun(args, dur, progress, "Réparation", setJob); }
      catch (e) {
        if (/moov atom not found/i.test(String(e))) throw new Error("Cette vidéo n'a jamais été finalisée (son « sommaire » est absent). Ce cas demande un outil spécialisé (untrunc) et une autre vidéo filmée avec le même appareil.");
        throw e;
      }
      return [{ path: out, name: out.split(/[\\/]/).pop() }];
    },
  },

  "qr-read": {
    accept: [".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"], multiple: false, action: "Lire le QR code",
    async run({ files }) {
      const bmp = await createImageBitmap(new Blob([await readBytes(files[0])]));
      const c = document.createElement("canvas");
      const s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      const code = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "attemptBoth" });
      if (!code) throw new Error("Aucun QR code trouvé dans cette image. Essaie avec une image plus nette.");
      return code.data;
    },
    custom(body, text, again) {
      body.innerHTML = "";
      const isUrl = /^https?:\/\//i.test(text);
      const wifi = text.match(/^WIFI:.*S:([^;]*);.*P:([^;]*);/i);
      const p = el(`<div class="panel result" style="text-align:left;max-width:640px;margin:0 auto">
        <h3>Contenu du QR code</h3>
        ${wifi ? `<p>Réseau Wi-Fi : <b>${esc(wifi[1])}</b><br>Mot de passe : <b>${esc(wifi[2])}</b></p>` : ""}
        <div class="field"><textarea rows="4" readonly>${esc(text)}</textarea></div>
        <div class="row"><button class="btn primary copy">${icon("Clipboard", 15)}Copier</button>
        ${isUrl ? `<button class="btn ghost open">${icon("Globe", 15)}Ouvrir le lien</button>` : ""}
        <button class="btn ghost again">${icon("RotateCcw", 15)}Lire un autre QR code</button></div></div>`);
      p.querySelector(".copy").onclick = async () => {
        const { copyText } = await import("../clipboard.js");
        await copyText(text);
        toast("Copié.", 2500, "Check");
      };
      p.querySelector(".open")?.addEventListener("click", () => openUrl(text));
      p.querySelector(".again").onclick = again;
      body.append(p);
    },
  },

  archive: {
    accept: [], multiple: true, action: "Lancer",
    options: [
      { id: "mode", label: "Que veux-tu faire ?", type: "select", default: "create", choices: [["create", "Créer une archive ZIP avec ces fichiers"], ["extract", "Extraire le contenu d'un ZIP"]] },
      { id: "name", label: "Nom de l'archive", type: "text", default: "archive", showIf: (o) => o.mode === "create" },
      { id: "level", label: "Compression", type: "select", default: "6", choices: [["0", "Aucune (plus rapide)"], ["6", "Normale"], ["9", "Maximale (plus petit)"]], showIf: (o) => o.mode === "create" },
    ],
    async run({ files, opts, progress }) {
      if (opts.mode === "create") {
        const entries = {};
        for (let i = 0; i < files.length; i++) {
          progress((i / files.length) * 100, files[i].name);
          let name = files[i].name, k = 2;
          while (entries[name]) name = `${stripExt(files[i].name)} (${k++}).${extOf(files[i].name)}`;
          entries[name] = [await readBytes(files[i]), { level: parseInt(opts.level) }];
        }
        return [{ name: `${opts.name || "archive"}.zip`, bytes: zipSync(entries) }];
      }
      const outputs = [];
      for (const f of files) {
        if (extOf(f.name) !== "zip") throw new Error(`« ${f.name} » n'est pas un fichier ZIP. (Les formats RAR et 7z ne sont pas encore pris en charge.)`);
        progress(null, `Extraction de ${f.name}`);
        let content;
        try { content = unzipSync(await readBytes(f)); }
        catch { throw new Error(`« ${f.name} » est abîmé. Essaie l'outil « Réparer un ZIP ».`); }
        for (const [path, bytes] of Object.entries(content)) {
          if (path.endsWith("/")) continue;
          const parts = path.split("/");
          const name = parts.pop();
          outputs.push({ name, bytes, subdir: [stripExt(f.name), ...parts].join("/") });
        }
      }
      return outputs;
    },
  },
};
