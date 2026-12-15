// Outils vidéo/audio (avec ffmpeg) et images (directement dans l'application).

import { invoke, listen, outputPath, readBytes, stripExt, extOf } from "../platform.js";

const VIDEO = [".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v", ".wmv", ".flv", ".3gp"];
const AUDIO = [".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".opus", ".wma"];

let jobCounter = 0;

/** Lance ffmpeg sur chaque fichier. `build(file, opts)` renvoie { ext, args(input, output) } */
export function ffmpegTool(def) {
  return {
    ffmpeg: true,
    multiple: true,
    ...def,
    async run({ files, opts, progress, setJob }) {
      const outputs = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (!f.path) throw new Error("Disponible uniquement dans l'application DocIt installée.");
        let duration = null;
        try { duration = await invoke("media_duration", { path: f.path }); } catch {}
        const { ext, args, suffix } = def.build(f, opts, duration);
        const out = await outputPath(`${stripExt(f.name)}${suffix ? ` (${suffix})` : ""}.${ext}`);
        if (opts.start || opts.end) duration = Math.max(0.1, (toSec(opts.end) ?? duration ?? 0) - (toSec(opts.start) ?? 0));
        const id = `ff-${++jobCounter}`;
        setJob?.(id);
        const unlisten = await listen("job-progress", (e) => {
          if (e.id === id && e.percent != null) progress(((i + e.percent / 100) / files.length) * 100, f.name);
        });
        progress((i / files.length) * 100, f.name);
        try {
          await invoke("run_ffmpeg", { id, args: args(f.path, out), duration });
        } finally {
          unlisten();
        }
        outputs.push({ path: out, name: out.split(/[\\/]/).pop() });
      }
      return outputs;
    },
  };
}

/** "1:30" ou "90" → 90 secondes */
export function toSec(v) {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const parts = String(v).trim().replace(",", ".").split(":").map(Number);
  if (parts.some(isNaN)) throw new Error(`« ${v} » n'est pas un temps valide (ex. 1:30)`);
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export const mediaTools = {
  "video-convert": ffmpegTool({
    accept: VIDEO, action: "Convertir",
    options: [{ id: "format", label: "Convertir en", type: "select", default: "mp4", choices: [["mp4", "MP4 (le plus compatible)"], ["mkv", "MKV"], ["webm", "WEBM"], ["mov", "MOV"], ["avi", "AVI"]] }],
    build: (f, o) => ({
      ext: o.format,
      args: (i, out) => ["-i", i, ...({
        mp4: ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-c:a", "aac", "-movflags", "+faststart"],
        mkv: ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-c:a", "aac"],
        webm: ["-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-c:a", "libopus"],
        mov: ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-c:a", "aac"],
        avi: ["-c:v", "mpeg4", "-q:v", "4", "-c:a", "libmp3lame"],
      })[o.format], out],
    }),
  }),

  "video-audio": ffmpegTool({
    accept: VIDEO, action: "Extraire l'audio",
    options: [{ id: "format", label: "Format audio", type: "select", default: "mp3", choices: [["mp3", "MP3"], ["m4a", "M4A"], ["wav", "WAV (sans perte)"], ["flac", "FLAC (sans perte)"]] }],
    build: (f, o) => ({ ext: o.format, args: (i, out) => ["-i", i, "-vn", ...audioCodec(o.format), out] }),
  }),

  "audio-convert": ffmpegTool({
    accept: AUDIO, action: "Convertir",
    options: [{ id: "format", label: "Convertir en", type: "select", default: "mp3", choices: [["mp3", "MP3"], ["m4a", "M4A"], ["wav", "WAV"], ["flac", "FLAC"], ["ogg", "OGG"]] }],
    build: (f, o) => ({ ext: o.format, args: (i, out) => ["-i", i, "-vn", ...audioCodec(o.format), out] }),
  }),

  "video-compress": ffmpegTool({
    accept: VIDEO, action: "Compresser",
    options: [
      { id: "level", label: "Compression", type: "select", default: "normal", choices: [["light", "Légère (qualité quasi identique)"], ["normal", "Recommandée"], ["strong", "Forte (fichier très léger)"], ["size", "Viser une taille précise"]] },
      { id: "target", label: "Taille visée (Mo), par exemple 25 pour un e-mail ou Discord", type: "number", default: 25, min: 1, showIf: (o) => o.level === "size" },
      { id: "height", label: "Taille de l'image", type: "select", default: "keep", choices: [["keep", "Garder la taille"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"]] },
    ],
    build: (f, o, dur) => {
      const scale = o.height !== "keep" ? ["-vf", `scale=-2:'min(${o.height},ih)'`] : [];
      if (o.level === "size") {
        if (!dur) throw new Error("Impossible de connaître la durée de la vidéo pour viser une taille.");
        const audio = 96;
        const kbps = Math.floor((Number(o.target || 25) * 8192 * 0.94) / dur - audio);
        if (kbps < 60) throw new Error(`La vidéo est trop longue pour tenir dans ${o.target} Mo. Choisis une taille plus grande ou découpe la vidéo.`);
        return { ext: "mp4", suffix: `${o.target} Mo`,
          args: (i, out) => ["-i", i, ...scale, "-c:v", "libx264", "-preset", "medium", "-b:v", `${kbps}k`, "-maxrate", `${Math.round(kbps * 1.3)}k`, "-bufsize", `${kbps * 2}k`,
            "-c:a", "aac", "-b:a", `${audio}k`, "-movflags", "+faststart", out] };
      }
      return {
        ext: "mp4", suffix: "compressé",
        args: (i, out) => ["-i", i, ...scale,
          "-c:v", "libx264", "-preset", "medium", "-crf", { light: "23", normal: "28", strong: "33" }[o.level],
          "-c:a", "aac", "-b:a", o.level === "strong" ? "96k" : "128k", "-movflags", "+faststart", out],
      };
    },
  }),

  "video-trim": ffmpegTool({
    accept: [...VIDEO, ...AUDIO], action: "Découper", multiple: false,
    options: [
      { id: "start", label: "Début (ex. 0:30)", type: "text", default: "0:00" },
      { id: "end", label: "Fin (ex. 1:45)", type: "text", default: "" },
      { id: "exact", label: "Découpe précise à l'image près (plus lent)", type: "checkbox", default: false },
    ],
    build: (f, o) => {
      const s = toSec(o.start) ?? 0, e = toSec(o.end);
      if (e !== null && e <= s) throw new Error("La fin doit être après le début.");
      return {
        ext: extOf(f.name), suffix: "extrait",
        args: (i, out) => ["-ss", String(s), ...(e !== null ? ["-to", String(e)] : []), "-i", i,
          ...(o.exact ? [] : ["-c", "copy"]), out],
      };
    },
  }),

  "video-gif": ffmpegTool({
    accept: VIDEO, action: "Créer le GIF", multiple: false,
    options: [
      { id: "start", label: "Début (ex. 0:05)", type: "text", default: "0:00" },
      { id: "end", label: "Fin (ex. 0:10)", type: "text", default: "0:05" },
      { id: "width", label: "Largeur", type: "select", default: "480", choices: [["320", "Petite (320 px)"], ["480", "Moyenne (480 px)"], ["720", "Grande (720 px)"]] },
      { id: "fps", label: "Fluidité", type: "select", default: "12", choices: [["8", "Légère (8 images/s)"], ["12", "Normale (12 images/s)"], ["20", "Fluide (20 images/s)"]] },
    ],
    build: (f, o) => {
      const s = toSec(o.start) ?? 0, e = toSec(o.end) ?? s + 5;
      return {
        ext: "gif",
        args: (i, out) => ["-ss", String(s), "-to", String(e), "-i", i, "-vf",
          `fps=${o.fps},scale=${o.width}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`, "-loop", "0", out],
      };
    },
  }),

  "video-mute": ffmpegTool({
    accept: VIDEO, action: "Couper le son",
    build: (f) => ({ ext: extOf(f.name), suffix: "sans son", args: (i, out) => ["-i", i, "-c", "copy", "-an", out] }),
  }),

  // ---------- Images (sans ffmpeg) ----------
  "img-convert": imageTool({
    preview: true,
    action: "Convertir",
    options: [{ id: "format", label: "Convertir en", type: "select", default: "png", choices: [["png", "PNG"], ["jpg", "JPG"], ["webp", "WEBP"]] }],
    make: (o) => ({ format: o.format, quality: 0.92 }),
  }),
  "img-resize": imageTool({
    preview: true,
    action: "Redimensionner",
    options: [
      { id: "mode", label: "Nouvelle taille", type: "select", default: "percent", choices: [["percent", "En pourcentage"], ["width", "Largeur précise (pixels)"]] },
      { id: "percent", label: "Pourcentage", type: "range", default: 50, min: 5, max: 200, unit: "%", showIf: (o) => o.mode === "percent" },
      { id: "width", label: "Largeur (px)", type: "number", default: 1280, min: 1, showIf: (o) => o.mode === "width" },
      { id: "format", label: "Format", type: "select", default: "same", choices: [["same", "Garder le format"], ["jpg", "JPG"], ["png", "PNG"], ["webp", "WEBP"]] },
    ],
    make: (o) => ({ format: o.format, quality: 0.92, scale: (w) => (o.mode === "percent" ? o.percent / 100 : (parseInt(o.width) || w) / w), suffix: "redimensionné" }),
  }),
  "img-compress": imageTool({
    preview: true,
    action: "Compresser",
    options: [
      { id: "quality", label: "Qualité", type: "range", default: 70, min: 10, max: 95, unit: "%" },
      { id: "format", label: "Format", type: "select", default: "jpg", choices: [["jpg", "JPG"], ["webp", "WEBP (plus léger)"]] },
    ],
    make: (o) => ({ format: o.format, quality: o.quality / 100, suffix: "compressé" }),
  }),
  "img-metadata": imageTool({
    action: "Nettoyer",
    hint: "L'image est réenregistrée sans aucune information cachée (position GPS, appareil, date).",
    make: () => ({ format: "same", quality: 0.95, suffix: "sans métadonnées" }),
  }),
};

function audioCodec(fmt) {
  return {
    mp3: ["-c:a", "libmp3lame", "-q:a", "2"],
    m4a: ["-c:a", "aac", "-b:a", "192k"],
    wav: ["-c:a", "pcm_s16le"],
    flac: ["-c:a", "flac"],
    ogg: ["-c:a", "libvorbis", "-q:a", "6"],
  }[fmt];
}

function imageTool({ action, options = [], make, hint, preview }) {
  return {
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"], multiple: true, action, options, hint, preview,
    async run({ files, opts, progress }) {
      const cfg = make(opts);
      const outputs = [];
      for (let i = 0; i < files.length; i++) {
        progress((i / files.length) * 100, files[i].name);
        const bytes = await readBytes(files[i]);
        const bmp = await createImageBitmap(new Blob([bytes]));
        const s = cfg.scale ? cfg.scale(bmp.width) : 1;
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bmp.width * s));
        canvas.height = Math.max(1, Math.round(bmp.height * s));
        let fmt = cfg.format === "same" ? extOf(files[i].name).replace("jpeg", "jpg") : cfg.format;
        if (!["jpg", "png", "webp"].includes(fmt)) fmt = "png";
        const ctx = canvas.getContext("2d");
        if (fmt === "jpg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const mime = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[fmt];
        const blob = await new Promise((r) => canvas.toBlob(r, mime, cfg.quality));
        outputs.push({
          name: `${stripExt(files[i].name)}${cfg.suffix ? ` (${cfg.suffix})` : ""}.${fmt}`,
          bytes: new Uint8Array(await blob.arrayBuffer()),
        });
      }
      return outputs;
    },
  };
}
