import * as THREE from 'three';

import {
  createDispatcherJob, deleteDispatcherJob, describeDispatcherFailure, describeDispatcherProgress,
  getDispatcherJob, getDispatcherStatus, gzipBlob, summarizeDispatcher, uploadToDispatcher,
} from './DispatcherApi';
import ToothSegScene from './ToothSegScene';
import { decodeTrimp } from './ToothSsmV2Api';
import { loadGeometry } from '../loader/loadGeometry';
import { stlByLabels, zipFiles } from '../tool/StlZip';

// The AI分牙 tab's second method (2026-12-22): the company's crown separation model (TSegNet), run by
// ezai-crownseg on 95 and 101 through `mode: segment` of the AI dispatcher's test site (ai-dispatcher
// docs/api-v2.md §14). The scans go to S3 as .tri.gz -- the same faces in the same order with the
// repeated corners of an STL written once, about 60 % of the STL gzipped -- and the answer is one
// label per face (TRIMP v1, as tooth_ssm v2's), so nothing large comes back and what is drawn or
// saved as STL is the scan the browser already has.
//
// Its own module, importing only what those modules already exported: Cloudflare keeps eztest's .js
// in browsers for 4 hours, and a cached module without a new export would blank the page.

const GUM = [0.86, 0.74, 0.74];          // as ToothSegScene's
const UNCLASSIFIED = [0.35, 0.35, 0.38];
const JAW_NAME = { upper: '上顎', lower: '下顎' };

/** A warning of the service's in Chinese; null for what the table already marks tooth by tooth. */
const warningText = w => {
  const jaw = JAW_NAME[w.jaw] ?? '';
  if (w.code === 'number_unsure') return null;
  if (w.code === 'arch_mismatch') return `上下顎可能放錯格：AI 判斷和放的那一格不同（${w.message}）。編號照放的那一格給，放錯時整排都不對`;
  if (w.code === 'same_jaw') return `兩份口掃看起來是同一顎（${w.message}）`;
  if (w.code === 'few_teeth') return `${jaw}找到的牙很少，請確認口掃完整（${w.message}）`;
  return w.message ?? String(w);
};

const MAX_GZ = 94 * 1024 * 1024;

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

/** Inteware's .tri: vertex count, face count (uint32), float32 corners, int32 faces, little-endian. */
const triBlob = ({ position, index }) => new Blob([
  new Uint32Array([position.length / 3, index.length / 3]), position, index,
]);

const waitForJob = async (view, { onStage, timeoutMs }) => {
  const deadline = Date.now() + timeoutMs;
  let current = view;
  while (current.status === 'queued' || current.status === 'running') {
    if (Date.now() > deadline) throw new Error(`分派器 job ${current.id} 超過 ${Math.round(timeoutMs / 1000)} 秒未完成`);
    onStage(describeDispatcherProgress(current));
    current = await getDispatcherJob(current.id, 10);
  }
  return current;
};

/**
 * files { upper, lower } (either may be null), route auto | 95 | 101. Resolves { view, jaws: { jaw:
 * { mesh, labels, teeth, faces } }, warnings, model, seconds: { prepare, upload, server, service,
 * wait, total }, sentBytes, rawBytes, resultBytes }.
 */
const runCrownSeg = async ({ files, route = 'auto', onStage = () => {}, timeoutMs = 3 * 60 * 1000 }) => {
  const jaws = ['upper', 'lower'].filter(jaw => files[jaw]);
  const t0 = performance.now();
  onStage('正在整理口掃…');
  const meshes = {};
  const packed = await Promise.all(jaws.map(async jaw => {
    const geometry = await loadGeometry(files[jaw]);
    if (!geometry) throw new Error(`${files[jaw].name}：這個方法在 eztest 上只讀 STL / PLY / TRI`);
    meshes[jaw] = weld(geometry);
    geometry.dispose();
    const blob = await gzipBlob(triBlob(meshes[jaw]));
    if (blob.size > MAX_GZ) throw new Error(`${files[jaw].name} 壓縮後仍超過 Cloudflare 的 100 MB 上限`);
    return blob;
  }));
  const t1 = performance.now();
  onStage('正在上傳口掃…');
  const urls = await Promise.all(packed.map((blob, i) => uploadToDispatcher(blob, `${jaws[i]}.tri.gz`)));
  const t2 = performance.now();
  onStage('送出 AI 牙冠分離…');
  let view = await createDispatcherJob({
    mode: 'segment', route, deadline_s: 120,
    inputs: Object.fromEntries(jaws.map((jaw, i) => [`${jaw}_stl_url`, urls[i].get_url])),
  });
  try {
    view = await waitForJob(view, { onStage, timeoutMs });
  } finally {
    deleteDispatcherJob(view.id);
  }
  if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));
  const t3 = performance.now();
  const result = view.result;
  const out = {};
  for (const jaw of jaws) {
    const got = result.jaws?.[jaw];
    if (!got) throw new Error(`結果裡沒有 ${jaw}`);
    const labels = await decodeTrimp(Uint8Array.from(atob(got.labels), c => c.charCodeAt(0)));
    if (labels.length !== meshes[jaw].index.length / 3) throw new Error(`${jaw}：標記數和口掃的面數不同`);
    out[jaw] = { mesh: meshes[jaw], labels, teeth: [...got.teeth].sort((a, b) => a.fdi - b.fdi), faces: got.faces };
  }
  return {
    view,
    jaws: out,
    warnings: (result.warnings ?? []).map(warningText).filter(Boolean),
    model: result.model,
    seconds: {
      prepare: (t1 - t0) / 1000,
      upload: (t2 - t1) / 1000,
      job: (t3 - t2) / 1000,
      service: result.timing?.total_s ?? null,
      total: (performance.now() - t0) / 1000,
    },
    sentBytes: packed.reduce((n, b) => n + b.size, 0),
    rawBytes: jaws.reduce((n, jaw) => n + files[jaw].size, 0),
    resultBytes: JSON.stringify(result).length,
  };
};

/** One jaw painted face by face into the tab's scene, where ToothRoot's painted arch goes. */
const paintJaw = (jaw, { mesh, labels }, palette) => {
  // smooth normals from the welded mesh, then a corner of its own per face so colours stay crisp
  const smooth = new THREE.BufferGeometry();
  smooth.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  smooth.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  smooth.computeVertexNormals();
  const normal = smooth.getAttribute('normal').array;
  const n = mesh.index.length;
  const position = new Float32Array(3 * n);
  const normals = new Float32Array(3 * n);
  const colors = new Float32Array(3 * n);
  const rgb = new Map([[0, GUM], [254, UNCLASSIFIED]]);
  const color = new THREE.Color();
  for (let c = 0; c < n; c++) {
    const label = labels[Math.floor(c / 3)];
    if (!rgb.has(label)) {
      // the palette's colours as ToothRoot's own seg.ply shows them
      color.set(palette[label] ?? new THREE.Color().setHSL(((label * 47) % 360) / 360, 0.6, 0.55));
      rgb.set(label, [color.r, color.g, color.b]);
    }
    const own = rgb.get(label);
    const v = 3 * mesh.index[c];
    for (let k = 0; k < 3; k++) {
      position[3 * c + k] = mesh.position[v + k];
      normals[3 * c + k] = normal[v + k];
      colors[3 * c + k] = own[k];
    }
  }
  smooth.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  ToothSegScene.removeSeg(jaw);
  ToothSegScene.seg[jaw] = ToothSegScene.addMesh(geometry, ToothSegScene.archMaterial({ vertexColors: true, color: 0xffffff }));
};

/** Show a finished run in the scene: both painted arches and the numbers. */
const showCrownSeg = (run, palette) => {
  for (const jaw of ['upper', 'lower']) {
    if (run.jaws[jaw]) paintJaw(jaw, run.jaws[jaw], palette);
    else ToothSegScene.removeSeg(jaw);
  }
  ToothSegScene.setLabels(Object.fromEntries(Object.entries(run.jaws).map(([jaw, j]) => [
    jaw, j.teeth.filter(t => t.fdi < 254).map(t => ({ fdi: t.fdi, centroid: t.centre })),
  ])));
};

/** The scans cut by tooth: a zip of <jaw>/<fdi>.stl and <jaw>/gum.stl, in the scans' own frame. */
const crownSegStlZip = run => {
  const entries = [];
  for (const [jaw, { mesh, labels }] of Object.entries(run.jaws)) {
    const parts = stlByLabels(mesh, labels, { header: label => `AI crown separation ${jaw} ${label}` });
    for (const [label, data] of parts) {
      entries.push({ name: `${jaw}/${label === 0 ? 'gum' : label === 254 ? 'unnumbered' : label}.stl`, data });
    }
  }
  return zipFiles(entries);
};

/** { ok, text }: whether a box takes `mode: segment` now. */
const checkCrownSeg = async () => {
  const status = await getDispatcherStatus();
  const { text } = summarizeDispatcher(status, 'crownseg');
  // boxes only: this service has no cloud container
  const ok = Object.values(status.workers ?? {}).some(w => w.state === 'ready' && w.services?.crownseg);
  return { ok, text: text.replaceAll('crownseg', 'AI 牙冠分離').replace(/ · 雲端[^·]*(?= · )/, '') };
};

export { checkCrownSeg, crownSegStlZip, runCrownSeg, showCrownSeg, triBlob, weld };
