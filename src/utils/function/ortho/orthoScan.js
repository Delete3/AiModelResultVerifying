import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

import { loadGeometry } from '../../loader/loadGeometry';
import { getFileExtension } from '../../tool/StringProcessing';
import { gzipBlob } from '../DispatcherApi';

// The AI分牙・排牙 tab's scans and per-face labels (2026-12-22).
//
// A scan is read once, here, into one mesh, and that mesh -- the same faces in the same order -- is what
// the service is sent, as Inteware's .tri gzipped. Every method's labels are one per face of that mesh:
// 0 gum, 11-48 an FDI number, 254 no part of the arch.

const ORTHO_SCAN_FORMATS = ['stl', 'ply', 'obj', 'tri'];
const GUM = 0;
const UNNUMBERED = 254;
const isTooth = label => label !== GUM && label !== UNNUMBERED;
const JAWS = ['upper', 'lower'];
const JAW_NAME = { upper: '上顎', lower: '下顎' };

// The FDI colours of the orthodontic team's own viewers (ssm_project deploy/deploy_api.py PALETTE).
const RIGHT = { 1: '#bee55b', 2: '#19ffef', 3: '#590099', 4: '#e57b5b', 5: '#34ff19', 6: '#004799', 7: '#e55bcc', 8: '#ffd819' };
const LEFT = { 1: '#990038', 2: '#191dff', 3: '#5be589', 4: '#996800', 5: '#ff19f7', 6: '#5bb0e5', 7: '#289900', 8: '#ff2c19' };
const FDI_PALETTE = Object.fromEntries([1, 2, 3, 4].flatMap(q => [1, 2, 3, 4, 5, 6, 7, 8]
  .map(t => [q * 10 + t, (q === 1 || q === 4 ? RIGHT : LEFT)[t]])));

/** Cloudflare refuses a request over 100 MB. */
const MAX_GZ = 94 * 1024 * 1024;
/** An arch scan has tens of thousands of faces; fewer than this is some other file. */
const FEWEST_FACES = 500;

/**
 * A geometry's faces with every repeated corner written once: { position, index }, the faces and
 * their corners in the geometry's order. Corners are the same when their 12 bytes are.
 */
const weld = geometry => {
  const src = geometry.getAttribute('position').array;
  const old = geometry.getIndex()?.array;
  const corners = old ? old.length : src.length / 3;
  const bits = new Int32Array(src.buffer, src.byteOffset, src.length);
  const size = 2 ** Math.ceil(Math.log2(Math.max(16, corners * 1.5)));
  const table = new Int32Array(size).fill(-1);
  const position = new Float32Array(src.length);
  const kept = new Int32Array(position.buffer);
  const index = new Uint32Array(corners);
  let n = 0;
  for (let c = 0; c < corners; c++) {
    const v = 3 * (old ? old[c] : c);
    const a = bits[v];
    const b = bits[v + 1];
    const d = bits[v + 2];
    let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(d, 83492791);
    h = (h ^ (h >>> 15)) & (size - 1);
    while (table[h] >= 0) {
      const k = 3 * table[h];
      if (kept[k] === a && kept[k + 1] === b && kept[k + 2] === d) break;
      h = (h + 1) & (size - 1);
    }
    if (table[h] < 0) {
      kept[3 * n] = a;
      kept[3 * n + 1] = b;
      kept[3 * n + 2] = d;
      table[h] = n++;
    }
    index[c] = table[h];
  }
  return { position: position.slice(0, 3 * n), index };
};

/** Inteware's .tri: vertex count, face count (uint32), float32 corners, uint32 faces, little-endian. */
const triBlob = ({ position, index }) => new Blob([
  new Uint32Array([position.length / 3, index.length / 3]), position, index,
]);

/** An .obj's groups as one triangle soup, in the file's order. */
const objGeometry = text => {
  const parts = [];
  new OBJLoader().parse(text).traverse(child => {
    if (child.isMesh) parts.push(child.geometry.getAttribute('position').array);
  });
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(all, 3));
  return geometry;
};

/** A mesh as a three.js geometry sharing its arrays, with smooth normals. */
const geometryOf = ({ position, index }) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  return geometry;
};

let lastId = 0;
/** A scan the tab holds, from its mesh: { id, name, bytes, mesh, faces, note, side, uploads }. */
const makeScan = (mesh, { name, bytes }) => {
  const box = new THREE.Box3().setFromArray(mesh.position);
  const extent = Math.max(...box.getSize(new THREE.Vector3()).toArray());
  return {
    id: ++lastId,
    name,
    bytes,
    mesh,
    faces: mesh.index.length / 3,
    // an arch is 50-90 mm across
    note: extent < 20 || extent > 300 ? `最長的一邊是 ${extent.toFixed(1)}，不像一顎的口掃（單位要是 mm）` : null,
    side: null,                // the upper/lower classifier's answer, set by the panel
    uploads: {},               // jaw -> { url, at }: this scan on S3, for the dispatcher's jobs
    packed: null,
  };
};

/** Read a file the person picked. Throws an Error whose message is for them. */
const readScan = async file => {
  const ext = getFileExtension(file.name);
  if (!ORTHO_SCAN_FORMATS.includes(ext)) throw new Error(`${file.name}：只讀 STL、PLY、OBJ、TRI`);
  if (!file.size) throw new Error(`${file.name} 是空的（0 bytes），請重新匯出`);
  let geometry;
  try {
    geometry = ext === 'obj' ? objGeometry(await file.text()) : await loadGeometry(file);
  } catch (e) {
    console.warn(`${file.name}:`, e);
    throw new Error(`${file.name} 讀不了，檔案可能壞了或不完整，請重新匯出`);
  }
  const position = geometry?.getAttribute('position');
  if (!position?.count) throw new Error(`${file.name} 裡沒有網格，檔案可能壞了，或內容不是 .${ext}`);
  if (ext === 'ply' && !geometry.getIndex() && !geometry.getAttribute('uv')) {
    throw new Error(`${file.name} 只有點、沒有三角面，請匯出成網格`);
  }
  const { array } = position;
  for (let i = 0; i < array.length; i++) {
    if (!Number.isFinite(array[i])) throw new Error(`${file.name} 有座標是 NaN 或無限大，檔案壞了，請重新匯出`);
  }
  const mesh = weld(geometry);
  geometry.dispose();
  const faces = mesh.index.length / 3;
  if (faces < FEWEST_FACES) throw new Error(`${file.name} 只有 ${faces} 個面，不是一顎的口掃`);
  return makeScan(mesh, { name: file.name, bytes: file.size });
};

/** The scan as the services are sent it: .tri, gzipped. Made once. */
const packScan = scan => {
  scan.packed ??= gzipBlob(triBlob(scan.mesh)).then(blob => {
    if (blob.size > MAX_GZ) throw new Error(`${scan.name} 壓縮後仍有 ${(blob.size / 1048576).toFixed(0)} MB，超過 Cloudflare 的 100 MB 上限`);
    return blob;
  });
  return scan.packed;
};

// --- labels ---------------------------------------------------------------------------------------

/** The teeth of one jaw's labels: [{ fdi, faces, area_mm2, centre }], and the faces left without a number. */
const teethOfLabels = ({ position, index }, labels) => {
  const parts = new Map();
  let unnumbered = 0;
  for (let f = 0; f < labels.length; f++) {
    const label = labels[f];
    if (label === GUM) continue;
    if (label === UNNUMBERED) {
      unnumbered += 1;
      continue;
    }
    let part = parts.get(label);
    if (!part) parts.set(label, part = { fdi: label, faces: 0, area: 0, sum: [0, 0, 0] });
    const [a, b, c] = [3 * index[3 * f], 3 * index[3 * f + 1], 3 * index[3 * f + 2]];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const wx = position[c] - position[a], wy = position[c + 1] - position[a + 1], wz = position[c + 2] - position[a + 2];
    const area = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    part.faces += 1;
    part.area += area;
    for (let k = 0; k < 3; k++) part.sum[k] += (area * (position[a + k] + position[b + k] + position[c + k])) / 3;
  }
  const teeth = [...parts.values()].sort((a, b) => a.fdi - b.fdi).map(p => ({
    fdi: p.fdi, faces: p.faces, area_mm2: p.area, centre: p.sum.map(x => x / Math.max(p.area, 1e-9)),
  }));
  return { teeth, unnumbered };
};

/** The crowns a segmentation cuts out of the scans: [{ jaw, fdi, geometry }]. */
const crownsOf = (scans, seg) => JAWS.flatMap(jaw => {
  const labels = seg.labels[jaw];
  if (!labels) return [];
  const { position, index } = scans[jaw].mesh;
  const parts = new Map(seg.teeth[jaw].map(t => [t.fdi, { at: new Map(), points: [], faces: [] }]));
  for (let f = 0; f < labels.length; f++) {
    const part = parts.get(labels[f]);
    if (!part) continue;
    for (let c = 0; c < 3; c++) {
      const v = index[3 * f + c];
      let own = part.at.get(v);
      if (own === undefined) {
        part.at.set(v, own = part.at.size);
        part.points.push(position[3 * v], position[3 * v + 1], position[3 * v + 2]);
      }
      part.faces.push(own);
    }
  }
  return [...parts].map(([fdi, part]) => ({
    jaw, fdi, geometry: geometryOf({ position: new Float32Array(part.points), index: new Uint32Array(part.faces) }),
  }));
});

export {
  FDI_PALETTE,
  GUM,
  JAWS,
  JAW_NAME,
  ORTHO_SCAN_FORMATS,
  UNNUMBERED,
  crownsOf,
  geometryOf,
  isTooth,
  makeScan,
  packScan,
  readScan,
  teethOfLabels,
};
