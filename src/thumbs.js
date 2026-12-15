// Vignettes des fichiers déposés : première page des PDF, aperçu des images.
import { readBytes, extOf } from "./platform.js";

const cache = new Map();
const IMG = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "svg", "avif"];
const MIME = { svg: "image/svg+xml" };
let queue = Promise.resolve();

/** Renvoie une adresse d'image (data URL) ou null si pas d'aperçu possible. Une vignette à la fois. */
export function thumbnail(item, size = 160) {
  const key = (item.path || item.name) + ":" + (item.size || "") + ":" + size;
  if (cache.has(key)) return cache.get(key);
  const ext = extOf(item.name);
  if (!IMG.includes(ext) && ext !== "pdf") return Promise.resolve(null);
  const p = (queue = queue.then(() => make(item, ext, size)).catch(() => null));
  cache.set(key, p);
  return p;
}

async function make(item, ext, size) {
  if (item.size && item.size > 300 * 1024 * 1024) return null;
  const bytes = await readBytes(item);
  if (ext === "pdf") {
    const { loadPdfJsBytes, renderPage } = await import("./tools/pdf.js");
    const pdf = await loadPdfJsBytes(bytes);
    const page = await pdf.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const canvas = await renderPage(pdf, 1, size / Math.max(vp.width, vp.height));
    pdf.destroy?.();
    return canvas.toDataURL("image/jpeg", 0.8);
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: MIME[ext] || `image/${ext === "jpg" ? "jpeg" : ext}` }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const r = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * r));
    c.height = Math.max(1, Math.round(img.naturalHeight * r));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL(ext === "png" || ext === "svg" || ext === "webp" ? "image/png" : "image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}
