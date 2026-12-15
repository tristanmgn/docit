// Convertisseur 3D : STL, OBJ, PLY, GLB/GLTF, 3MF, OFF, STEP et IGES.
// Les fichiers CAO (STEP, IGES) sont lus avec OpenCascade (inclus, fonctionne sur le PC).
// L'export STEP donne un solide à facettes (triangles) : on peut l'ouvrir dans SolidWorks,
// mais ce n'est pas une pièce modifiable avec son historique.

import { zipSync, strToU8 } from "fflate";
import { readBytes, stripExt, extOf } from "../platform.js";

const ACCEPT = [".stl", ".obj", ".ply", ".glb", ".gltf", ".3mf", ".off", ".step", ".stp", ".iges", ".igs"];
let THREE = null;
const three = async () => (THREE ??= await import("three"));

let occtPromise = null;
async function occt() {
  if (!occtPromise) {
    occtPromise = (async () => {
      const [{ default: init }, { default: wasmUrl }] = await Promise.all([import("occt-import-js"), import("occt-import-js/dist/occt-import-js.wasm?url")]);
      return init({ locateFile: () => wasmUrl });
    })();
  }
  return occtPromise;
}

/** Lit un fichier 3D et renvoie une liste de géométries three.js (en millimètres, comme le fichier). */
async function load(f, progress) {
  const T = await three();
  const ext = extOf(f.name);
  const bytes = await readBytes(f);
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const text = () => new TextDecoder().decode(bytes);
  const fromScene = (obj) => {
    const out = [];
    obj.updateMatrixWorld(true);
    obj.traverse((o) => { if (o.isMesh && o.geometry) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); out.push(g); } });
    return out;
  };
  if (ext === "stl") return [new (await import("three/examples/jsm/loaders/STLLoader.js")).STLLoader().parse(buf)];
  if (ext === "ply") return [new (await import("three/examples/jsm/loaders/PLYLoader.js")).PLYLoader().parse(buf)];
  if (ext === "obj") return fromScene(new (await import("three/examples/jsm/loaders/OBJLoader.js")).OBJLoader().parse(text()));
  if (ext === "3mf") return fromScene(new (await import("three/examples/jsm/loaders/3MFLoader.js")).ThreeMFLoader().parse(buf));
  if (ext === "glb" || ext === "gltf") {
    const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ext === "glb" ? buf : text(), "", res, rej));
    return fromScene(gltf.scene);
  }
  if (ext === "off") {
    const tok = text().replace(/#.*$/gm, "").split(/\s+/).filter(Boolean);
    let k = tok[0].toUpperCase().startsWith("OFF") ? 1 : 0;
    const nv = +tok[k++], nf = +tok[k++]; k++;
    const v = []; for (let i = 0; i < nv; i++) v.push([+tok[k++], +tok[k++], +tok[k++]]);
    const pos = [];
    for (let i = 0; i < nf; i++) { const n = +tok[k++]; const ids = tok.slice(k, k + n).map(Number); k += n; for (let j = 1; j + 1 < n; j++) pos.push(...v[ids[0]], ...v[ids[j]], ...v[ids[j + 1]]); }
    const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); return [g];
  }
  if (["step", "stp", "iges", "igs"].includes(ext)) {
    progress?.(null, "Lecture du fichier CAO (OpenCascade)");
    const oc = await occt();
    const r = ext.startsWith("st") ? oc.ReadStepFile(bytes, null) : oc.ReadIgesFile(bytes, null);
    if (!r.success || !r.meshes.length) throw new Error(`${f.name} : fichier CAO illisible.`);
    return r.meshes.map((m) => {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(m.attributes.position.array, 3));
      if (m.index) g.setIndex(m.index.array);
      return g;
    });
  }
  throw new Error(`Format .${ext} non pris en charge.`);
}

/** Fusionne en un seul maillage de triangles (non indexé). */
async function merged(geos) {
  const T = await three();
  const pos = [];
  for (let g of geos) { if (g.index) g = g.toNonIndexed(); pos.push(...g.getAttribute("position").array); }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Triangles avec sommets partagés (pour STEP, 3MF, OFF). */
function indexed(g) {
  const p = g.getAttribute("position").array;
  const map = new Map(), verts = [], tris = [];
  const id = (i) => {
    const k = `${p[i].toFixed(5)},${p[i + 1].toFixed(5)},${p[i + 2].toFixed(5)}`;
    let v = map.get(k);
    if (v === undefined) { v = verts.length; map.set(k, v); verts.push([p[i], p[i + 1], p[i + 2]]); }
    return v;
  };
  for (let i = 0; i < p.length; i += 9) {
    const a = id(i), b = id(i + 3), c = id(i + 6);
    if (a !== b && b !== c && a !== c) tris.push([a, b, c]);
  }
  return { verts, tris };
}

function toStep(name, g) {
  const { verts, tris } = indexed(g);
  const L = [];
  let n = 0;
  const add = (s) => { L.push(`#${++n}=${s};`); return n; };
  const f = (x) => (Math.abs(x) < 1e-12 ? "0." : x.toPrecision(12).replace(/\.?0+(e|$)/, ".$1").replace(/^(-?\d+)$/, "$1."));
  const vec = (a) => `(${a.map(f).join(",")})`;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const pts = verts.map((v) => add(`CARTESIAN_POINT('',${vec(v)})`));
  const vps = pts.map((pt) => add(`VERTEX_POINT('',#${pt})`));
  const edges = new Map();
  const edgeOf = (a, b) => {
    const k = a < b ? `${a}_${b}` : `${b}_${a}`;
    let e = edges.get(k);
    if (!e) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      const d = sub(verts[hi], verts[lo]);
      const dir = add(`DIRECTION('',${vec(norm(d))})`);
      const v = add(`VECTOR('',#${dir},${f(len(d))})`);
      const line = add(`LINE('',#${pts[lo]},#${v})`);
      e = { id: add(`EDGE_CURVE('',#${vps[lo]},#${vps[hi]},#${line},.T.)`), lo, uses: 0 };
      edges.set(k, e);
    }
    e.uses++;
    return `ORIENTED_EDGE('',*,*,#${e.id},${e.lo === a ? ".T." : ".F."})`;
  };
  const faces = [];
  for (const t of tris) {
    const [A, B, C] = t.map((i) => verts[i]);
    const nrm = cross(sub(B, A), sub(C, A));
    if (len(nrm) < 1e-14) continue;
    const oe = [edgeOf(t[0], t[1]), edgeOf(t[1], t[2]), edgeOf(t[2], t[0])].map((x) => `#${add(x)}`);
    const loop = add(`EDGE_LOOP('',(${oe.join(",")}))`);
    const bound = add(`FACE_OUTER_BOUND('',#${loop},.T.)`);
    const o = add(`CARTESIAN_POINT('',${vec(A)})`);
    const z = add(`DIRECTION('',${vec(norm(nrm))})`);
    const x = add(`DIRECTION('',${vec(norm(sub(B, A)))})`);
    const plane = add(`PLANE('',#${add(`AXIS2_PLACEMENT_3D('',#${o},#${z},#${x})`)})`);
    faces.push(add(`ADVANCED_FACE('',(#${bound}),#${plane},.T.)`));
  }
  const closed = [...edges.values()].every((e) => e.uses === 2);
  const list = faces.map((x) => `#${x}`).join(",");
  let item, repType;
  if (closed) {
    item = add(`MANIFOLD_SOLID_BREP('${name}',#${add(`CLOSED_SHELL('',(${list}))`)})`);
    repType = "ADVANCED_BREP_SHAPE_REPRESENTATION";
  } else {
    item = add(`SHELL_BASED_SURFACE_MODEL('${name}',(#${add(`OPEN_SHELL('',(${list}))`)}))`);
    repType = "MANIFOLD_SURFACE_SHAPE_REPRESENTATION";
  }
  const origin = add(`CARTESIAN_POINT('',(0.,0.,0.))`), dz = add(`DIRECTION('',(0.,0.,1.))`), dx = add(`DIRECTION('',(1.,0.,0.))`);
  const ax = add(`AXIS2_PLACEMENT_3D('',#${origin},#${dz},#${dx})`);
  const lu = add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`);
  const au = add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const su = add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${lu},'distance_accuracy_value','confusion accuracy')`);
  const ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lu},#${au},#${su}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  const rep = add(`${repType}('',(#${item},#${ax}),#${ctx})`);
  const appctx = add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`);
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appctx})`);
  const pc = add(`PRODUCT_CONTEXT('',#${appctx},'mechanical')`);
  const prod = add(`PRODUCT('${name}','${name}','',(#${pc}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${prod}))`);
  const pdf = add(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
  const pdc = add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appctx},'design')`);
  const pd = add(`PRODUCT_DEFINITION('design','',#${pdf},#${pdc})`);
  const pds = add(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
  const sr = add(`SHAPE_REPRESENTATION('',(#${ax}),#${ctx})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${sr})`);
  add(`SHAPE_REPRESENTATION_RELATIONSHIP('','',#${sr},#${rep})`);
  const date = new Date().toISOString().slice(0, 19);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('DocIt'),'2;1');\nFILE_NAME('${name}.step','${date}',(''),(''),'DocIt','DocIt','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${L.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

function to3mf(g) {
  const { verts, tris } = indexed(g);
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="fr-FR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><object id="1" type="model"><mesh><vertices>
${verts.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join("\n")}
</vertices><triangles>
${tris.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join("\n")}
</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    "3D/3dmodel.model": strToU8(model),
  });
}

async function write(g, to, name) {
  const T = await three();
  const mesh = new T.Mesh(g, new T.MeshStandardMaterial({ color: 0x9aa4b1 }));
  mesh.name = name;
  if (to === "stl") return new Uint8Array((new (await import("three/examples/jsm/exporters/STLExporter.js")).STLExporter().parse(mesh, { binary: true })).buffer);
  if (to === "obj") return new TextEncoder().encode(new (await import("three/examples/jsm/exporters/OBJExporter.js")).OBJExporter().parse(mesh));
  if (to === "ply") return new Uint8Array(await new Promise((res) => new (await_ply())().parse(mesh, res, { binary: true })));
  if (to === "glb") {
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    return new Uint8Array(await new GLTFExporter().parseAsync(mesh, { binary: true }));
  }
  if (to === "3mf") return to3mf(g);
  if (to === "step") return new TextEncoder().encode(toStep(name.replace(/'/g, " "), g));
  if (to === "off") {
    const { verts, tris } = indexed(g);
    return new TextEncoder().encode(`OFF\n${verts.length} ${tris.length} 0\n${verts.map((v) => v.join(" ")).join("\n")}\n${tris.map((t) => `3 ${t.join(" ")}`).join("\n")}\n`);
  }
  throw new Error("Format inconnu");
}
let PLY = null;
const await_ply = () => PLY;

const convert3d = {
  accept: ACCEPT, multiple: true, action: "Convertir",
  options: [{ id: "to", label: "Convertir en", type: "select", default: "stl", choices: [
    ["stl", "STL (impression 3D)"], ["obj", "OBJ"], ["3mf", "3MF (impression 3D)"], ["glb", "GLB (3D pour le web, Windows)"], ["ply", "PLY"], ["off", "OFF"],
    ["step", "STEP (solide fait de triangles, pour SolidWorks et autres)"],
  ] }],
  hint: "Lit STL, OBJ, PLY, GLB, 3MF, OFF, STEP et IGES. Vers STEP, le modèle devient un solide fait de triangles : il s'ouvre dans SolidWorks, Fusion ou FreeCAD, mais ce n'est pas une pièce modifiable avec ses cotes. Pour SolidWorks (.sldprt), ouvre le STEP dans SolidWorks puis enregistre-le.",
  async run({ files, opts, progress }) {
    if (opts.to === "ply") PLY = (await import("three/examples/jsm/exporters/PLYExporter.js")).PLYExporter;
    const out = [];
    for (const [i, f] of files.entries()) {
      progress((i / files.length) * 100, f.name);
      const g = await merged(await load(f, (p, m) => progress((i / files.length) * 100, `${f.name} : ${m}`)));
      if (!g.getAttribute("position").count) throw new Error(`${f.name} : le modèle est vide.`);
      progress(((i + 0.6) / files.length) * 100, `${f.name} : écriture`);
      out.push({ name: `${stripExt(f.name)}.${opts.to}`, bytes: await write(g, opts.to, stripExt(f.name)) });
    }
    return out;
  },
};

export const tools3d = { "convert-3d": convert3d };
