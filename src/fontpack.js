// Pack de polices pour les éditeurs (vidéo, images, miniatures) : polices libres Google Fonts,
// téléchargées une seule fois (environ 3 Mo) et gardées sur le PC.

const BASE = "https://raw.githubusercontent.com/google/fonts/main/";
export const FONT_PACK = [
  ["Anton", "ofl/anton/Anton-Regular.ttf"],
  ["Bebas Neue", "ofl/bebasneue/BebasNeue-Regular.ttf"],
  ["Bangers", "ofl/bangers/Bangers-Regular.ttf"],
  ["Luckiest Guy", "apache/luckiestguy/LuckiestGuy-Regular.ttf"],
  ["Archivo Black", "ofl/archivoblack/ArchivoBlack-Regular.ttf"],
  ["Montserrat", "ofl/montserrat/Montserrat%5Bwght%5D.ttf"],
  ["Oswald", "ofl/oswald/Oswald%5Bwght%5D.ttf"],
  ["Playfair Display", "ofl/playfairdisplay/PlayfairDisplay%5Bwght%5D.ttf"],
  ["Righteous", "ofl/righteous/Righteous-Regular.ttf"],
  ["Lobster", "ofl/lobster/Lobster-Regular.ttf"],
  ["Pacifico", "ofl/pacifico/Pacifico-Regular.ttf"],
  ["Permanent Marker", "apache/permanentmarker/PermanentMarker-Regular.ttf"],
  ["Caveat", "ofl/caveat/Caveat%5Bwght%5D.ttf"],
  ["Dancing Script", "ofl/dancingscript/DancingScript%5Bwght%5D.ttf"],
];
/** Polices toujours là (Windows + DocIt). */
export const BASE_FONTS = ["Manrope Variable", "Arial", "Impact", "Segoe UI", "Georgia", "Times New Roman", "Courier New", "Comic Sans MS", "Trebuchet MS", "Verdana"];

const CACHE = "docit-fonts-v1";
let loaded = false;

export async function fontPackInstalled() {
  if (!("caches" in window)) return false;
  const c = await caches.open(CACHE);
  return (await c.keys()).length >= FONT_PACK.length;
}

/** Télécharge le pack (progress(pourcentage, message)). */
export async function installFontPack(progress) {
  const c = await caches.open(CACHE);
  for (const [i, [name, path]] of FONT_PACK.entries()) {
    progress?.((i / FONT_PACK.length) * 100, `Police ${name}`);
    if (await c.match(BASE + path)) continue;
    const r = await fetch(BASE + path);
    if (!r.ok) throw new Error(`Téléchargement impossible (${name}). Vérifie ta connexion internet.`);
    await c.put(BASE + path, r);
  }
  progress?.(100, "Polices installées");
  loaded = false;
  return loadFontPack();
}

/** Rend les polices du pack utilisables (si elles sont téléchargées). */
export async function loadFontPack() {
  if (loaded || !("caches" in window)) return;
  const c = await caches.open(CACHE);
  for (const [name, path] of FONT_PACK) {
    const r = await c.match(BASE + path);
    if (!r) continue;
    try { const f = new FontFace(name, await r.arrayBuffer()); await f.load(); document.fonts.add(f); } catch {}
  }
  loaded = true;
}

/** Toutes les polices proposées dans les éditeurs. */
export async function editorFonts() {
  await loadFontPack();
  const pack = (await fontPackInstalled()) ? FONT_PACK.map(([n]) => n) : [];
  return [...BASE_FONTS, ...pack];
}
