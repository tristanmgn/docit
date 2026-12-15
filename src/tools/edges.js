// Finition des bords du détourage (partagé entre l'interface et le travailleur de fond).

/**
 * Bords plus nets et sans halo :
 * 1. courbe de contraste sur la transparence (moins de « brouillard » autour du sujet) ;
 * 2. couleurs des pixels de bord corrigées vers celles du sujet (enlève le liseré de l'ancien fond).
 */
export function refineEdges(px, alphaSrc, W, H) {
  const N = W * H;
  const a = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let v = alphaSrc[i * 4 + 3] / 255;
    v = Math.min(1, Math.max(0, (v - 0.06) / 0.88)); // coupe le voile très léger et sature le presque opaque
    a[i] = v * v * (3 - 2 * v); // transition douce (smoothstep)
  }
  // Couleur moyenne du sujet autour de chaque pixel (flou pondéré par l'opacité, rayon proportionnel à l'image)
  const r = Math.max(2, Math.round(Math.max(W, H) / 400));
  const sum = new Float32Array(N * 4); // r, g, b, poids
  for (let i = 0; i < N; i++) {
    const w = a[i] > 0.9 ? 1 : 0;
    sum[i * 4] = px[i * 4] * w; sum[i * 4 + 1] = px[i * 4 + 1] * w; sum[i * 4 + 2] = px[i * 4 + 2] * w; sum[i * 4 + 3] = w;
  }
  const blur = boxBlur4(sum, W, H, r);
  for (let i = 0; i < N; i++) {
    const al = a[i];
    if (al > 0.02 && al < 0.98 && blur[i * 4 + 3] > 0.001) {
      const k = 1 - al; // plus le pixel est transparent, plus on prend la couleur du sujet
      for (let c = 0; c < 3; c++) px[i * 4 + c] = px[i * 4 + c] * (1 - k) + (blur[i * 4 + c] / blur[i * 4 + 3]) * k;
    }
    px[i * 4 + 3] = Math.round(al * 255);
  }
}

/** Flou « boîte » séparable sur 4 canaux (rapide même pour de grandes photos). */
function boxBlur4(src, W, H, r) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < H; y++) {
    const acc = [0, 0, 0, 0];
    for (let x = -r; x <= r; x++) { const xx = Math.min(W - 1, Math.max(0, x)); for (let c = 0; c < 4; c++) acc[c] += src[(y * W + xx) * 4 + c]; }
    for (let x = 0; x < W; x++) {
      for (let c = 0; c < 4; c++) tmp[(y * W + x) * 4 + c] = acc[c];
      const xo = Math.max(0, x - r), xi = Math.min(W - 1, x + r + 1);
      for (let c = 0; c < 4; c++) acc[c] += src[(y * W + xi) * 4 + c] - src[(y * W + xo) * 4 + c];
    }
  }
  for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0, 0];
    for (let y = -r; y <= r; y++) { const yy = Math.min(H - 1, Math.max(0, y)); for (let c = 0; c < 4; c++) acc[c] += tmp[(yy * W + x) * 4 + c]; }
    for (let y = 0; y < H; y++) {
      for (let c = 0; c < 4; c++) out[(y * W + x) * 4 + c] = acc[c];
      const yo = Math.max(0, y - r), yi = Math.min(H - 1, y + r + 1);
      for (let c = 0; c < 4; c++) acc[c] += tmp[(yi * W + x) * 4 + c] - tmp[(yo * W + x) * 4 + c];
    }
  }
  return out;
}

