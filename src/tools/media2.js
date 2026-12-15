// Vidéo et audio en plus : diaporama photo, karaoké (voix retirée), montage simple, lecture à voix haute.

import { isApp, invoke, listen, outputPath, writeFileAt, joinPath, readBytes, stripExt, extOf } from "../platform.js";

const VIDEO = [".mp4", ".mkv", ".mov", ".avi", ".webm", ".m4v", ".wmv", ".flv", ".3gp"];
const AUDIO = [".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".opus", ".wma"];
const IMG = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
let jobN = 0;
const appOnly = () => { if (!isApp) throw new Error("Disponible uniquement dans l'application DocIt installée."); };
const SIZES = { "1080": [1920, 1080], "720": [1280, 720], "square": [1080, 1080], "vertical": [1080, 1920] };

async function ff(args, duration, progress, label, setJob) {
  const id = `m2-${++jobN}`;
  setJob?.(id);
  const un = await listen("job-progress", (e) => e.id === id && e.percent != null && progress(e.percent, label));
  try { await invoke("run_ffmpeg", { id, args, duration }); } finally { un(); }
}
async function hasAudio(path) {
  const r = await invoke("run_program", { name: "ffprobe", args: ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path] });
  return r.stdout.trim().length > 0;
}

const slideshow = {
  accept: IMG, multiple: true, sortable: true, minFiles: 2, ffmpeg: true, action: "Créer la vidéo",
  options: [
    { id: "dur", label: "Durée de chaque photo (secondes)", type: "number", default: 4, min: 1, max: 60 },
    { id: "fade", label: "Transition entre les photos", type: "select", default: "fade", choices: [["fade", "Fondu"], ["slideleft", "Glissement"], ["none", "Aucune"]] },
    { id: "size", label: "Format", type: "select", default: "1080", choices: [["1080", "Paysage 1080p (16:9)"], ["720", "Paysage 720p"], ["square", "Carré (Instagram)"], ["vertical", "Vertical (TikTok, Reels)"]] },
    { id: "music", label: "Musique (facultatif)", type: "file", default: "", accept: AUDIO },
    { id: "name", label: "Nom de la vidéo", type: "text", default: "Diaporama" },
  ],
  hint: "Range les photos dans l'ordre voulu en les faisant glisser. Si tu ajoutes une musique, elle s'arrête en fondu à la fin du diaporama.",
  async run({ files, opts, progress, setJob }) {
    appOnly();
    const [W, H] = SIZES[opts.size];
    const D = Math.max(1, +opts.dur || 4);
    const T = opts.fade === "none" ? 0 : Math.min(1, D / 3);
    const args = [];
    files.forEach((f) => args.push("-loop", "1", "-t", String(D + T), "-i", f.path));
    if (opts.music) args.push("-i", opts.music);
    let fc = files.map((_, i) => `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[p${i}]`).join(";");
    let last = "p0";
    if (T > 0) {
      for (let i = 1; i < files.length; i++) {
        fc += `;[${last}][p${i}]xfade=transition=${opts.fade}:duration=${T}:offset=${(i * D).toFixed(2)}[x${i}]`;
        last = `x${i}`;
      }
    } else {
      fc += `;${files.map((_, i) => `[p${i}]`).join("")}concat=n=${files.length}:v=1:a=0[x]`;
      last = "x";
    }
    const total = files.length * D + T;
    const map = ["-map", `[${last}]`];
    if (opts.music) {
      fc += `;[${files.length}:a]atrim=0:${total},afade=t=out:st=${Math.max(0, total - 2)}:d=2[a]`;
      map.push("-map", "[a]", "-c:a", "aac", "-b:a", "192k");
    }
    const out = await outputPath(`${opts.name || "Diaporama"}.mp4`);
    await ff([...args, "-filter_complex", fc, ...map, "-t", String(total), "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-movflags", "+faststart", out], total, progress, "Création du diaporama", setJob);
    return [{ path: out, name: out.split(/[\\/]/).pop() }];
  },
};

const vocalRemove = {
  accept: [...AUDIO, ...VIDEO], multiple: true, ffmpeg: true, action: "Retirer la voix",
  options: [{ id: "format", label: "Enregistrer en", type: "select", default: "mp3", choices: [["mp3", "MP3"], ["wav", "WAV"], ["m4a", "M4A"]] }],
  hint: "Méthode classique du karaoké : la voix, souvent au centre du mixage, est retirée. Le résultat dépend de la chanson : certaines voix ou réverbérations restent audibles. Aucune IA à installer.",
  async run({ files, opts, progress, setJob }) {
    appOnly();
    const out = [];
    for (const [i, f] of files.entries()) {
      const path = await outputPath(`${stripExt(f.name)} (karaoké).${opts.format}`);
      let dur = null;
      try { dur = await invoke("media_duration", { path: f.path }); } catch {}
      const codec = opts.format === "mp3" ? ["-c:a", "libmp3lame", "-q:a", "2"] : opts.format === "m4a" ? ["-c:a", "aac", "-b:a", "192k"] : [];
      await ff(["-i", f.path, "-vn", "-af", "pan=stereo|c0=c0-c1|c1=c1-c0,highpass=f=60,volume=1.4", ...codec, path], dur, (p, m) => progress(((i + p / 100) / files.length) * 100, `${f.name} : ${m}`), "retrait de la voix", setJob);
      out.push({ path, name: path.split(/[\\/]/).pop() });
    }
    return out;
  },
};

const montage = {
  accept: VIDEO, multiple: true, sortable: true, minFiles: 1, ffmpeg: true, action: "Créer le montage",
  options: [
    { id: "fade", label: "Transition entre les vidéos (secondes, 0 = aucune)", type: "number", default: 1, min: 0, max: 3 },
    { id: "fadeEnds", label: "Fondu au noir au début et à la fin", type: "checkbox", default: true },
    { id: "size", label: "Format", type: "select", default: "1080", choices: [["1080", "Paysage 1080p"], ["720", "Paysage 720p"], ["square", "Carré"], ["vertical", "Vertical (TikTok, Reels)"]] },
    { id: "music", label: "Musique de fond (facultatif)", type: "file", default: "", accept: AUDIO },
    { id: "musicVol", label: "Volume de la musique (%)", type: "range", default: 40, min: 5, max: 100, unit: " %" },
    { id: "clipVol", label: "Volume du son des vidéos (%)", type: "range", default: 100, min: 0, max: 150, unit: " %" },
    { id: "name", label: "Nom du montage", type: "text", default: "Montage" },
  ],
  hint: "Range les vidéos dans l'ordre en les faisant glisser. Pour garder seulement un passage d'une vidéo, utilise d'abord l'outil « Découper ».",
  async run({ files, opts, progress, setJob }) {
    appOnly();
    const [W, H] = SIZES[opts.size];
    const durs = [], audio = [];
    for (const f of files) { durs.push(await invoke("media_duration", { path: f.path }).catch(() => 5) || 5); audio.push(await hasAudio(f.path).catch(() => false)); }
    const T = Math.max(0, Math.min(+opts.fade || 0, ...durs.map((d) => d / 2 - 0.1)));
    const args = [];
    files.forEach((f) => args.push("-i", f.path));
    const silent = {};
    files.forEach((f, i) => { if (!audio[i]) { silent[i] = files.length + Object.keys(silent).length; args.push("-f", "lavfi", "-t", String(durs[i]), "-i", "anullsrc=r=44100:cl=stereo"); } });
    const musicIdx = opts.music ? files.length + Object.keys(silent).length : -1;
    if (opts.music) args.push("-i", opts.music);
    const parts = [];
    files.forEach((_, i) => {
      parts.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,settb=AVTB[v${i}]`);
      parts.push(`[${audio[i] ? `${i}:a` : `${silent[i]}:a`}]aresample=44100,aformat=channel_layouts=stereo,volume=${(+opts.clipVol || 0) / 100}[a${i}]`);
    });
    let lv = "v0", la = "a0", offset = durs[0];
    for (let i = 1; i < files.length; i++) {
      if (T > 0) {
        offset -= T;
        parts.push(`[${lv}][v${i}]xfade=transition=fade:duration=${T}:offset=${offset.toFixed(3)}[vx${i}]`);
        parts.push(`[${la}][a${i}]acrossfade=d=${T}[ax${i}]`);
      } else {
        parts.push(`[${lv}][${la}][v${i}][a${i}]concat=n=2:v=1:a=1[vx${i}][ax${i}]`);
      }
      lv = `vx${i}`; la = `ax${i}`; offset += durs[i];
    }
    const total = offset;
    if (opts.fadeEnds) {
      parts.push(`[${lv}]fade=t=in:st=0:d=0.6,fade=t=out:st=${Math.max(0, total - 0.8).toFixed(2)}:d=0.8[vf]`);
      parts.push(`[${la}]afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, total - 0.8).toFixed(2)}:d=0.8[af]`);
      lv = "vf"; la = "af";
    }
    if (opts.music) {
      parts.push(`[${musicIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${(+opts.musicVol || 40) / 100},atrim=0:${total.toFixed(2)},afade=t=out:st=${Math.max(0, total - 2).toFixed(2)}:d=2[mu]`);
      parts.push(`[${la}][mu]amix=inputs=2:duration=first:normalize=0[am]`);
      la = "am";
    }
    const out = await outputPath(`${opts.name || "Montage"}.mp4`);
    await ff([...args, "-filter_complex", parts.join(";"), "-map", `[${lv}]`, "-map", `[${la}]`, "-c:v", "libx264", "-preset", "fast", "-crf", "21", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out], total, progress, "Montage", setJob);
    return [{ path: out, name: out.split(/[\\/]/).pop() }];
  },
};

const tts = {
  accept: [".txt", ".md"], multiple: true, minFiles: 0, action: "Créer l'audio",
  options: [
    { id: "text", label: "Texte à lire (ou choisis des fichiers .txt)", type: "textarea", default: "", rows: 6, placeholder: "Écris ou colle le texte ici" },
    { id: "voice", label: "Voix", type: "select", default: "fr", choices: [["fr", "Française"], ["en", "Anglaise"], ["es", "Espagnole"], ["any", "Voix par défaut de Windows"]] },
    { id: "rate", label: "Vitesse", type: "select", default: "0", choices: [["-3", "Lente"], ["0", "Normale"], ["3", "Rapide"]] },
    { id: "format", label: "Enregistrer en", type: "select", default: "mp3", choices: [["mp3", "MP3"], ["wav", "WAV"]] },
  ],
  hint: "Utilise les voix de Windows, directement sur ton PC. Pour ajouter des voix : Paramètres Windows > Heure et langue > Voix.",
  async run({ files, opts, progress }) {
    appOnly();
    const jobs = files.length ? await Promise.all(files.map(async (f) => ({ name: stripExt(f.name), text: new TextDecoder().decode(await readBytes(f)) })))
      : [{ name: (opts.text || "").trim().slice(0, 40).replace(/[\\/:*?"<>|\n\r]+/g, " ").trim() || "Lecture", text: opts.text || "" }];
    if (!jobs.some((j) => j.text.trim())) throw new Error("Écris un texte ou choisis un fichier .txt.");
    const tmp = await invoke("temp_dir");
    const st = await invoke("tools_status").catch(() => ({}));
    const out = [];
    for (const [i, j] of jobs.entries()) {
      progress((i / jobs.length) * 100, `${j.name} : lecture par la voix de Windows`);
      const src = joinPath(tmp, `docit-tts-${Date.now()}.txt`);
      const wav = joinPath(tmp, `docit-tts-${Date.now()}.wav`);
      await writeFileAt(src, new TextEncoder().encode(j.text));
      const voice = opts.voice === "any" ? "" : `$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '${opts.voice}' } | Select-Object -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) };`;
      const script = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${voice} $s.Rate = ${+opts.rate}; $s.SetOutputToWaveFile('${wav.replace(/['‘’‚‛]/g, "$&$&")}'); $s.Speak([IO.File]::ReadAllText('${src.replace(/['‘’‚‛]/g, "$&$&")}', [Text.Encoding]::UTF8)); $s.Dispose()`;
      const r = await invoke("run_program", { name: "powershell", args: ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-Command", script] });
      invoke("remove_file", { path: src }).catch(() => {});
      if (!(await invoke("path_exists", { path: wav }))) throw new Error(`La voix de Windows n'a pas pu lire le texte.\n${r.stderr.slice(-300)}`);
      if (opts.format === "mp3" && st.ffmpeg) {
        const mp3 = await outputPath(`${j.name}.mp3`);
        await invoke("run_ffmpeg", { id: `tts-${++jobN}`, args: ["-i", wav, "-c:a", "libmp3lame", "-q:a", "3", mp3], duration: null });
        invoke("remove_file", { path: wav }).catch(() => {});
        out.push({ path: mp3, name: mp3.split(/[\\/]/).pop() });
      } else {
        const bytes = await readBytes({ path: wav });
        invoke("remove_file", { path: wav }).catch(() => {});
        out.push({ name: `${j.name}.wav`, bytes, note: opts.format === "mp3" ? "WAV (installe les outils vidéo pour le MP3)" : "" });
      }
    }
    return out;
  },
};

export const media2Tools = { "slideshow": slideshow, "vocal-remove": vocalRemove, "video-montage": montage, "tts": tts };
