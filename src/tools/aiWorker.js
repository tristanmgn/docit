// Travailleur des IA d'images : le calcul se fait ici, à part, pour que l'interface ne gèle pas.
import { refineEdges } from "./edges.js";

let ortMod = null;
const sessions = {};
async function ort() {
  if (!ortMod) {
    ortMod = await import("onnxruntime-web/webgpu");
    ortMod.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
  }
  return ortMod;
}
async function create(bytes, gpu) {
  const o = await ort();
  return o.InferenceSession.create(bytes, { executionProviders: [gpu ? "webgpu" : "wasm"] });
}

self.onmessage = async (e) => {
  const { id, op } = e.data;
  try {
    if (op === "load") {
      const { what, bytes } = e.data;
      let s = null, gpu = false;
      if (self.navigator?.gpu) { try { s = await create(bytes, true); gpu = true; } catch (err) { console.warn("webgpu", err); } }
      if (!s) s = await create(bytes, false);
      sessions[what] = { s, gpu, bytes };
      return self.postMessage({ id, inputNames: s.inputNames, outputNames: s.outputNames });
    }
    if (op === "run") {
      const sess = sessions[e.data.what];
      if (!sess) throw new Error("IA pas chargée");
      const o = await ort();
      const feeds = () => Object.fromEntries(Object.entries(e.data.feeds).map(([k, f]) => [k, new o.Tensor("float32", f.data, f.dims)]));
      let out;
      try { out = await sess.s.run(feeds()); }
      catch (err) {
        if (!sess.gpu) throw err;
        sess.s = await create(sess.bytes, false); sess.gpu = false;
        out = await sess.s.run(feeds());
      }
      const outputs = {}, transfer = [];
      for (const [k, t] of Object.entries(out)) {
        const data = t.data instanceof Float32Array ? t.data : Float32Array.from(t.data);
        outputs[k] = { data, dims: t.dims };
        transfer.push(data.buffer);
      }
      return self.postMessage({ id, outputs }, transfer);
    }
    if (op === "refine") {
      const { px, alpha, W, H } = e.data;
      refineEdges(px, alpha, W, H);
      return self.postMessage({ id, px }, [px.buffer]);
    }
    if (op === "ping") return self.postMessage({ id, ok: true });
    throw new Error(`opération inconnue : ${op}`);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
