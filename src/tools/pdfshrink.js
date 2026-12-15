// Compression des images d'un PDF sans toucher au texte (qui reste sélectionnable).
import { PDFName, PDFNumber, PDFRawStream, PDFDict } from "pdf-lib";
import { inflate } from "pako";

const name = (v) => (v instanceof PDFName ? v.decodeText?.() ?? v.toString().slice(1) : null);

async function toBitmap(dict, data) {
  const filter = dict.get(PDFName.of("Filter"));
  const f = Array.isArray(filter?.array) ? filter.array.map(name) : [name(filter)];
  const w = dict.get(PDFName.of("Width"))?.asNumber?.(), h = dict.get(PDFName.of("Height"))?.asNumber?.();
  const cs = name(dict.get(PDFName.of("ColorSpace")));
  const bpc = dict.get(PDFName.of("BitsPerComponent"))?.asNumber?.();
  if (!w || !h || dict.has(PDFName.of("Mask")) || dict.has(PDFName.of("Decode")) || dict.has(PDFName.of("ImageMask"))) return null;
  if (f.length === 1 && f[0] === "DCTDecode") {
    if (cs !== "DeviceRGB" && cs !== "DeviceGray") return null; // CMYK : les couleurs risqueraient de changer
    return { bmp: await createImageBitmap(new Blob([data], { type: "image/jpeg" })), w, h };
  }
  if (f.length === 1 && f[0] === "FlateDecode" && bpc === 8 && (cs === "DeviceRGB" || cs === "DeviceGray") && !dict.has(PDFName.of("DecodeParms"))) {
    const raw = inflate(data);
    const n = cs === "DeviceRGB" ? 3 : 1;
    if (raw.length < w * h * n) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += n) {
      const r = raw[j], g = n === 3 ? raw[j + 1] : r, b = n === 3 ? raw[j + 2] : r;
      rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
    }
    return { bmp: await createImageBitmap(new ImageData(rgba, w, h)), w, h };
  }
  return null;
}

/**
 * Réencode les images en JPEG plus léger et plus petit.
 * level : { maxSide, quality } ; renvoie le nombre d'images réduites.
 */
export async function shrinkImages(doc, { maxSide, quality }, onStep) {
  const objs = doc.context.enumerateIndirectObjects();
  let done = 0, i = 0;
  for (const [ref, obj] of objs) {
    i++;
    if (!(obj instanceof PDFRawStream) || !(obj.dict instanceof PDFDict)) continue;
    if (name(obj.dict.get(PDFName.of("Subtype"))) !== "Image") continue;
    const before = obj.contents.length;
    if (before < 8000) continue;
    let src;
    try { src = await toBitmap(obj.dict, obj.contents); } catch { src = null; }
    if (!src) continue;
    onStep?.(i / objs.length);
    const s = Math.min(1, maxSide / Math.max(src.w, src.h));
    const w = Math.max(1, Math.round(src.w * s)), h = Math.max(1, Math.round(src.h * s));
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    g.drawImage(src.bmp, 0, 0, w, h);
    src.bmp.close?.();
    const jpg = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer());
    if (jpg.length >= before * 0.9) continue;
    const d = obj.dict.clone(doc.context);
    d.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
    d.set(PDFName.of("Width"), PDFNumber.of(w));
    d.set(PDFName.of("Height"), PDFNumber.of(h));
    d.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
    d.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
    d.delete(PDFName.of("DecodeParms"));
    doc.context.assign(ref, PDFRawStream.of(d, jpg));
    done++;
  }
  return done;
}
