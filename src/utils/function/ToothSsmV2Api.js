import axios from 'axios';
import * as THREE from 'three';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

import { getFileExtension } from '../tool/StringProcessing.js';
import { parseTRIGeometry } from '../loader/TRILoader.js';
import { mergeStl, stlByLabels, stlOf, zipFiles } from '../tool/StlZip.js';
import {
  boxLabel,
  createDispatcherJob,
  deleteDispatcherJob,
  fetchDispatcherResult,
  getDispatcherJob,
  getDispatcherStatus,
  summarizeDispatcher,
  uploadToDispatcher,
} from './DispatcherApi.js';

// tooth_ssm's API v2 (2026-11-11; ssm_project deploy/DOCKER.md "API v2", the team's guide in
// public/docs/toothssm/api-v2.md): one kind of job, `params.steps` any non-empty subset of
// segment (a), generate (b) and align (c), run in that order; every job returns a bundle (zip,
// manifest.json first) laid out like an input bundle, so a result goes back in as the next
// job's `bundle`, or as "job:<id>" while the server keeps it. Everything in a bundle is in the
// frame of the scans as uploaded and the labels follow their face order -- so this tab draws a
// result on the very files it sent.
//
// Or, for 排牙 (c) alone, `crowns` (2026-11-11): a zip of crowns already apart, one mesh per tooth
// named by its FDI. The service merges each jaw into one mesh and labels its faces by FDI; that
// merged scan comes back in the bundle (scan/<jaw>.stl), so a crowns result is drawn on it.
//
// One jaw alone (2026-12-02): a job's jaws are the jaws its inputs have, so one scan (or a crowns
// zip, or a bundle, of one jaw) makes a one-jaw job; the bundle holds that jaw only. Its frame may be
// the caller's: `occlusal_up` and `occlusal_forward`, each [x, y, z] in the scans' coordinates (the
// lower scan's with both jaws), sent together. A one-jaw zip of closed crowns needs them.
//
// Two ways in, both reached through this server (vite.config.js, credentials server-side):
//   dispatcher  the AI dispatcher's test site, the address the orthodontic team integrates
//               against: scans to S3 first, inputs as URLs, it picks the box (Chiayi has v2)
//   rtx5090     Chiayi's v2 service itself (ezai2 /toothssm/v2/, production since 2026-11-11),
//               multipart in, the bundle out; the existing /api/toothssm-rtx5090 route carries
//               it, since the gateway serves v2 under the same /toothssm/ prefix
//   z790        this box's v2 service (production since 2026-11-17, in place of v1), through its
//               own gateway on 8030 (/toothssm/v2/, the same paths as ezai2's), no credential
// A "job:<id>" names a job of the same way in (the box's ids and the dispatcher's differ).
const V2_TARGETS = {
  dispatcher: { label: '分派器（測試站）', dispatcher: true },
  rtx5090: { label: '嘉義 5090（直接）', base: '/api/toothssm-rtx5090' },
  z790: { label: '台中 5080（直接）', base: '/api/toothssm-z790' },
};
const isV2Dispatched = target => Boolean(V2_TARGETS[target]?.dispatcher);

const V2_STEPS = [
  { key: 'segment', letter: 'a', label: '分牙' },
  { key: 'generate', letter: 'b', label: '生成牙齒' },
  { key: 'align', letter: 'c', label: '排牙' },
];
const STEP_NAME = Object.fromEntries(V2_STEPS.map(s => [s.key, s.label]));
const combinationOf = steps => V2_STEPS.filter(s => steps.includes(s.key)).map(s => s.letter).join('');

// What a scan may be (the service reads the format from the part's name); sent gzipped.
const V2_SCAN_FORMATS = ['stl', 'ply', 'obj', 'tri'];

const gzip = async blob => new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
const gunzip = async data => new Uint8Array(await new Response(new Blob([data]).stream()
  .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** The service's refusal ({code, detail, missing}) or the dispatcher's ({error: {code, message}}). */
const describeV2Error = error => {
  const status = error.response?.status;
  let data = error.response?.data;
  if (data instanceof ArrayBuffer) {
    const text = new TextDecoder().decode(data);
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text.slice(0, 300) };
    }
  }
  if (status === 403) return 'Cloudflare Access 拒絕（403）：這個 viewer 的 Service Token 失效';
  if (data?.code) {
    return `${status ?? ''} ${data.code}：${data.detail ?? ''}${data.missing?.length ? `（缺 ${data.missing.join('、')}）` : ''}`.trim();
  }
  if (data?.error?.code) return `${status ?? ''} ${data.error.code}：${data.error.message ?? ''}`.trim();
  if (status === 502 || status === 504) return `${status}：服務沒有回應`;
  return error.message || '連線失敗';
};

// --- the two ways in, behind one shape --------------------------------------------------------

/**
 * A job's status in one shape, whichever way it went: { id, state (queued | running | succeeded |
 * failed | cancelled), step, waitingFor, progress {done, total} | null, summary, bundleBytes,
 * where, attempts, timings, error (one line) | null, errorCode, logTail, warnings }.
 */
const fromBox = s => ({
  id: s.job_id,
  state: s.state,
  combination: s.combination,
  step: s.step,
  waitingFor: s.waiting_for ? 'v1' : null,
  queuePosition: s.queue_position,
  progress: s.progress?.teeth_total ? { done: s.progress.teeth_done ?? 0, total: s.progress.teeth_total } : null,
  summary: s.summary,
  bundleBytes: s.bundle_bytes,
  bundleSha256: s.bundle_sha256,
  where: '95',
  error: s.error ? `${s.error.code}${s.error.step ? `（${STEP_NAME[s.error.step] ?? s.error.step}）` : ''}：${s.error.detail}` : null,
  errorCode: s.error?.code,
  logTail: s.error?.log_tail,
  warnings: [],
});

const fromDispatcher = v => {
  const p = v.progress ?? {};
  return {
    id: v.id,
    state: v.status === 'running' && !p.step ? 'starting' : v.status,
    step: p.step,
    waitingFor: p.waiting_for ? 'v1' : null,
    elapsed: p.step_elapsed_s,
    progress: p.teeth_total ? { done: p.teeth_done ?? 0, total: p.teeth_total } : null,
    predicted: v.predicted_finish_s,
    summary: v.summary,
    bundleBytes: v.result_bytes,
    bundleSha256: v.result_sha256,
    where: v.where,
    attempts: v.attempts,
    timings: v.timings,
    error: v.error ? `${v.error.code}：${v.error.message ?? ''}` : null,
    errorCode: v.error?.code,
    warnings: v.warnings ?? [],
  };
};

/** Health in one line: { ok, text }. */
const getV2Health = async target => {
  if (isV2Dispatched(target)) {
    const { ok, text } = summarizeDispatcher(await getDispatcherStatus(), 'toothssm');
    return { ok, text };
  }
  try {
    const h = (await axios.get(`${V2_TARGETS[target].base}/v2/health`, { timeout: 20000 })).data;
    const gpu = h.gpu?.name ? `${h.gpu.name}（已用 ${(h.gpu.memory_used_mb / 1024).toFixed(1)} / ${(h.gpu.memory_total_mb / 1024).toFixed(1)} GB）` : 'GPU 無法使用';
    return {
      ok: h.status === 'ok',
      text: `${V2_TARGETS[target].label} · ${h.api} ${h.version} · ${h.status} · ${gpu} · v2 佇列 ${h.queue}／${h.queue_max} · 同卡 v1 佇列 ${h.v1_queue ?? 0}`,
    };
  } catch (error) {
    if (error.response?.status === 503 && error.response.data?.status) {
      return { ok: false, text: `${V2_TARGETS[target].label} · ${error.response.data.status}` };
    }
    throw new Error(describeV2Error(error));
  }
};

/**
 * Queue one job. `scans` {upper: File | null, lower: File | null} when it segments (or wants the
 * scans; one jaw's alone makes a one-jaw job), `ref` (an earlier job's id, same target) for its
 * bundle, or `crowns` (a zip File, steps ['align']). `params` holds steps and the rest. Resolves
 * { id, uploadSeconds, sentBytes }.
 */
const submitV2Job = async ({ target, steps, params = {}, scans = null, ref = null, crowns = null, onStage = () => {} }) => {
  const body = { params: { steps, ...params } };
  if (ref) body.inputs = { bundle: `job:${ref}` };
  const files = [];
  if (scans) {
    if (!scans.upper && !scans.lower) throw new Error('至少要一顎的口掃');
    for (const jaw of ['upper', 'lower']) {
      const file = scans[jaw];
      if (!file) continue;
      const ext = getFileExtension(file.name);
      if (!V2_SCAN_FORMATS.includes(ext)) throw new Error(`${file.name}：只收 ${V2_SCAN_FORMATS.map(f => `.${f}`).join(' / ')}`);
      files.push({ name: `${jaw}.scan`, file: `${jaw}.${ext}.gz`, blob: null, raw: file });
    }
    onStage('正在壓縮口掃（gzip）…');
    for (const f of files) f.blob = await gzip(f.raw);
  }
  // a zip is compressed already: sent as it is
  if (crowns) files.push({ name: 'crowns', file: 'crowns.zip', blob: crowns });
  const sentBytes = files.reduce((sum, f) => sum + f.blob.size, 0);
  const startedAt = performance.now();

  if (isV2Dispatched(target)) {
    if (files.length) {
      onStage(`正在經這台主機把 ${(sentBytes / 1048576).toFixed(1)} MB 放上 S3…`);
      const ups = await Promise.all(files.map(f => uploadToDispatcher(f.blob, f.file)));
      body.inputs = { ...(body.inputs ?? {}), ...Object.fromEntries(files.map((f, i) => [f.name, ups[i].get_url])) };
    }
    const uploadSeconds = (performance.now() - startedAt) / 1000;
    onStage('正在送出 job 給分派器…');
    const view = await createDispatcherJob({ service: 'toothssm', route: 'auto', ...body });
    return { id: view.id, uploadSeconds, sentBytes };
  }

  onStage(files.length ? `正在上傳 ${(sentBytes / 1048576).toFixed(2)} MB 到${V2_TARGETS[target].label}…` : '正在送出 job…');
  try {
    let response;
    if (files.length) {
      const form = new FormData();
      form.append('request', JSON.stringify(body));
      for (const f of files) form.append(f.name, f.blob, f.file);
      response = await axios.post(`${V2_TARGETS[target].base}/v2/jobs`, form, { timeout: 10 * 60 * 1000 });
    } else {
      response = await axios.post(`${V2_TARGETS[target].base}/v2/jobs`, body, { timeout: 60000 });
    }
    return { id: response.data.job_id, uploadSeconds: (performance.now() - startedAt) / 1000, sentBytes };
  } catch (error) {
    throw new Error(describeV2Error(error));
  }
};

const getV2Job = async (target, id, wait = 20) => {
  if (isV2Dispatched(target)) return fromDispatcher(await getDispatcherJob(id, wait));
  try {
    return fromBox((await axios.get(`${V2_TARGETS[target].base}/v2/jobs/${encodeURIComponent(id)}`, {
      params: { wait }, timeout: (wait + 30) * 1000,
    })).data);
  } catch (error) {
    throw new Error(describeV2Error(error));
  }
};

/** Long-poll until the job ends; `onUpdate` sees every status. Resolves the last one. */
const waitForV2Job = async (target, id, { onUpdate = () => {}, timeoutMs = 40 * 60 * 1000 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const s = await getV2Job(target, id);
    onUpdate(s);
    if (['succeeded', 'failed', 'cancelled'].includes(s.state)) return s;
    if (Date.now() > deadline) throw new Error(`job ${id} 超過 ${timeoutMs / 60000} 分鐘沒有完成`);
  }
};

/** The job's bundle (zip) as an ArrayBuffer. */
const fetchV2Bundle = async (target, id) => {
  if (isV2Dispatched(target)) return fetchDispatcherResult(id);
  try {
    return (await axios.get(`${V2_TARGETS[target].base}/v2/jobs/${encodeURIComponent(id)}/bundle`, {
      responseType: 'arraybuffer', timeout: 10 * 60 * 1000,
    })).data;
  } catch (error) {
    throw new Error(`結果包：${describeV2Error(error)}`);
  }
};

/** Fire and forget: the scans are the patient's; both ways delete them after a while anyway. */
const deleteV2Job = (target, id) => (isV2Dispatched(target)
  ? deleteDispatcherJob(id)
  : axios.delete(`${V2_TARGETS[target].base}/v2/jobs/${encodeURIComponent(id)}`, { timeout: 20000 }).catch(() => {}));

// --- reading a bundle ---------------------------------------------------------------------------

/** A zip's members by name, read from its central directory: { name -> Promise<Uint8Array> }. */
const readZip = (buffer, label = '結果包') => {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`${label}不是 zip`);
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const members = new Map();
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error(`${label}的目錄壞了（或是 zip64，請用一般的 zip）`);
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    members.set(name, { method, size, start });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const read = async name => {
    const m = members.get(name);
    if (!m) return null;
    const data = bytes.subarray(m.start, m.start + m.size);
    if (m.method === 0) return data;
    if (m.method !== 8) throw new Error(`${name}：不支援的壓縮方式 ${m.method}`);
    return new Uint8Array(await new Response(new Blob([data]).stream()
      .pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  };
  return { names: [...members.keys()], read };
};

/** TRIMP v1 (public/docs/toothssm/api.md): one byte per face. Returns the labels as a Uint8Array. */
const decodeTrimp = async data => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (String.fromCharCode(...data.subarray(0, 4)) !== 'TRMP') throw new Error('標記檔不是 TRIMP');
  if (data[4] !== 1) throw new Error(`TRIMP 版本 ${data[4]} 看不懂`);
  const codec = data[7];
  const count = view.getUint32(8, true);
  const payloadLen = view.getUint32(20, true);
  const payload = data.subarray(32, 32 + payloadLen);
  const labels = codec === 0 ? payload : new Uint8Array(await new Response(new Blob([payload]).stream()
    .pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  if (labels.length !== count) throw new Error(`TRIMP 標記數 ${labels.length}，檔頭寫 ${count}`);
  return labels;
};

const base64Bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/** A mesh member of a bundle (.tri / .ply / .stl) as a BufferGeometry. */
const parseMesh = (name, data) => {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const ext = getFileExtension(name);
  if (ext === 'tri') return parseTRIGeometry(buffer);
  if (ext === 'ply') return new PLYLoader().parse(buffer);
  if (ext === 'stl') return new STLLoader().parse(buffer);
  throw new Error(`${name}：看不懂的網格格式`);
};

// --- the crowns input ----------------------------------------------------------------------------

// The service's rules for a crowns zip (ssm_project deploy/ssm_v2/artifacts.read_crowns), checked
// here before sending so that a wrong name shows at once: a mesh file's name without its suffixes
// is the FDI (11, tooth_11, tooth-11); an upper/ or lower/ folder must agree with it.
const CROWN_FILE = /^(.*?)\.(stl|ply|obj|tri)(\.gz)?$/i;
const CROWN_STEM = /^(?:tooth[_-]?)?(\d{2})$/i;
const CROWN_FEW = 6;
const jawOfFdi = fdi => {
  const quadrant = Math.floor(fdi / 10);
  if (fdi % 10 < 1 || fdi % 10 > 8) return null;
  return quadrant === 1 || quadrant === 2 ? 'upper' : quadrant === 3 || quadrant === 4 ? 'lower' : null;
};

/**
 * A crowns zip read as the service will read it: { teeth {jaw: [{fdi, name}]}, ignored [names],
 * problems [what the service would refuse], notes [what it would warn about] }, and
 * `geometry(name)` for the preview (.stl .ply .tri, + .gz; null for .obj, which only the service reads).
 */
const readCrownsZip = async file => {
  const zip = readZip(await file.arrayBuffer(), '牙冠檔');
  const teeth = { upper: [], lower: [] };
  const ignored = [];
  const problems = [];
  const seen = new Map();
  for (const name of zip.names) {
    const base = name.split('/').pop();
    if (name.endsWith('/') || name.includes('__MACOSX') || base.startsWith('.')) continue;
    const hit = base.match(CROWN_FILE);
    if (!hit) {
      ignored.push(name);
      continue;
    }
    const stem = hit[1].match(CROWN_STEM);
    const fdi = stem ? Number(stem[1]) : null;
    const jaw = fdi ? jawOfFdi(fdi) : null;
    if (!jaw) {
      problems.push(`${name}：檔名要是牙位（上顎 11–18、21–28，下顎 31–38、41–48），例如 11.stl、upper/11.stl`);
      continue;
    }
    const folders = name.split('/').slice(0, -1).map(d => d.toLowerCase()).filter(d => d === 'upper' || d === 'lower');
    if (folders.some(d => d !== jaw)) {
      problems.push(`${name}：${fdi} 是${jaw === 'upper' ? '上顎' : '下顎'}的牙，卻放在 ${folders.join('、')} 資料夾`);
      continue;
    }
    if (seen.has(fdi)) {
      problems.push(`${fdi} 有兩個檔：${seen.get(fdi)}、${name}`);
      continue;
    }
    seen.set(fdi, name);
    teeth[jaw].push({ fdi, name });
  }
  const notes = [];
  for (const jaw of ['upper', 'lower']) {
    teeth[jaw].sort((a, b) => a.fdi - b.fdi);
    const word = jaw === 'upper' ? '上顎' : '下顎';
    if (teeth[jaw].length && teeth[jaw].length < CROWN_FEW) notes.push(`${word}只有 ${teeth[jaw].length} 顆牙冠（少於 ${CROWN_FEW} 顆，服務會警告 input.few_crowns）`);
  }
  if (!teeth.upper.length && !teeth.lower.length && !problems.length) problems.push('zip 裡一顆牙冠都沒有');
  // one jaw alone: arranged without the other jaw (2026-12-02)
  const only = !teeth.upper.length ? 'lower' : !teeth.lower.length ? 'upper' : null;
  if (only && teeth[only].length) {
    notes.push(`只有${only === 'upper' ? '上顎' : '下顎'}：單顎排牙，沒有考慮咬合。封閉的牙冠要指定座標系（occlusal_up、occlusal_forward），否則服務會拒絕`);
  }
  const geometry = async name => {
    const m = name.split('/').pop().match(CROWN_FILE);
    if (!m || m[2].toLowerCase() === 'obj') return null;
    let data = await zip.read(name);
    if (m[3]) data = await gunzip(data);
    return parseMesh(`${m[1]}.${m[2].toLowerCase()}`, data);
  };
  return { teeth, ignored, problems, notes, geometry };
};

/**
 * A bundle's scan of one jaw: { name (without .gz, e.g. upper.stl), ext, data (unzipped; null for .obj) }, or null.
 * The bundle keeps the scan as it was sent, so a scan sent gzipped is scan/<jaw>.<ext>.gz (eztest
 * gzips what it sends); a crowns job's merged scan is the service's own scan/<jaw>.stl.
 */
const bundleScan = async (bundle, jaw) => {
  const pattern = new RegExp(`^scan/${jaw}\\.(stl|ply|obj|tri)(\\.gz)?$`, 'i');
  const listed = bundle.manifest?.jaws?.[jaw]?.scan?.file;
  const name = pattern.test(listed ?? '') && bundle.names.includes(listed) ? listed : bundle.names.find(n => pattern.test(n));
  if (!name) return null;
  const [, format, gz] = name.match(pattern);
  const ext = format.toLowerCase();
  // .obj is not read in this tab: left unread
  if (ext === 'obj') return { name: `${jaw}.obj`, ext, data: null };
  const data = await bundle.read(name);
  return { name: `${jaw}.${ext}`, ext, data: gz ? await gunzip(data) : data };
};

/** A bundle's scan of one jaw as a File (setRaw reads it by name), or null (none, or .obj, which setRaw cannot read). */
const bundleScanFile = async (bundle, jaw) => {
  const scan = await bundleScan(bundle, jaw);
  return scan && scan.ext !== 'obj' ? new File([scan.data], scan.name) : null;
};

/**
 * Everything the tab draws from a bundle: { manifest, labels {jaw: Uint8Array}, teeth [{jaw, fdi,
 * geometry}], plan, axes, names }. The labels come from the bundle (the summary may have been left
 * out of a large status), and are checked against the face count when they are used.
 */
const readV2Bundle = async buffer => {
  const zip = readZip(buffer);
  const json = async name => {
    const data = await zip.read(name);
    return data ? JSON.parse(new TextDecoder().decode(data)) : null;
  };
  const labels = {};
  for (const jaw of ['upper', 'lower']) {
    const data = await zip.read(`labels/${jaw}.trimp`);
    if (data) labels[jaw] = await decodeTrimp(data);
  }
  const teeth = [];
  for (const name of zip.names) {
    const m = name.match(/^teeth\/(upper|lower)\/(\d+)\.(tri|ply|stl)$/);
    if (m) teeth.push({ jaw: m[1], fdi: Number(m[2]), geometry: parseMesh(name, await zip.read(name)) });
  }
  return {
    manifest: await json('manifest.json'),
    labels,
    teeth,
    plan: await json('plan.json'),
    axes: await json('teeth/axes.json'),
    names: zip.names,
    read: zip.read,
  };
};

/**
 * One geometry per label of a scan: { label -> BufferGeometry } (0 the gum, 11-48 a tooth, 254
 * none), cut by face from the very geometry that was uploaded (its face order is the labels').
 */
const splitByLabels = (geometry, labels) => {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const faces = index ? index.count / 3 : position.count / 3;
  if (faces !== labels.length) {
    throw new Error(`標記有 ${labels.length.toLocaleString()} 個，這份口掃有 ${faces.toLocaleString()} 個面：標記不屬於畫面上的口掃`);
  }
  const counts = new Map();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  const out = new Map();
  const cursor = new Map();
  for (const [label, n] of counts) {
    out.set(label, new Float32Array(n * 9));
    cursor.set(label, 0);
  }
  const src = position.array;
  for (let f = 0; f < faces; f++) {
    const label = labels[f];
    const dst = out.get(label);
    let c = cursor.get(label);
    for (let k = 0; k < 3; k++) {
      const v = index ? index.array[3 * f + k] : 3 * f + k;
      dst[c++] = src[3 * v];
      dst[c++] = src[3 * v + 1];
      dst[c++] = src[3 * v + 2];
    }
    cursor.set(label, c);
  }
  return new Map([...out].map(([label, array]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(array, 3));
    return [label, g];
  }));
};

/** plan.json's 16 numbers (row-major, the scan's frame) as a Matrix4. */
const planMatrix = numbers => new THREE.Matrix4().set(...numbers);

// --- a bundle as STL (2026-12-04) ---------------------------------------------------------------

// What the tab hands out as STL, so the team need not convert .tri / .trimp to look at a result;
// the same meshes the 3D view draws (see the panel's draw), in the frame of the scans as sent.
const STL_KINDS = {
  segment: { label: '分牙', folder: 'segment' },
  teeth: { label: '生成牙齒', folder: 'teeth' },
  aligned: { label: '排牙後', folder: 'aligned' },
};
const STL_PART_NAME = { 0: 'gum', 254: 'unlabeled' };

/** The kinds a bundle has: 分牙 with labels, 生成牙齒 with whole teeth, 排牙後 with a plan. */
const bundleStlKinds = bundle => Object.keys(STL_KINDS).filter(kind => (kind === 'segment'
  ? Object.keys(bundle.labels).length > 0 : kind === 'teeth' ? bundle.teeth.length > 0 : Boolean(bundle.plan)));

const meshOf = geometry => ({ position: geometry.getAttribute('position').array, index: geometry.getIndex()?.array ?? null });

/** A bundle's scan of one jaw as a mesh: { mesh } ({ mesh: null, why } when there is none, or it is .obj, which is not read here). */
const bundleScanMesh = async (bundle, jaw) => {
  const scan = await bundleScan(bundle, jaw);
  if (!scan) return { mesh: null, why: `結果包裡沒有 scan/${jaw} 的口掃` };
  if (scan.ext === 'obj') return { mesh: null, why: '結果包的口掃是 .obj，這裡讀不了（.stl / .ply / .tri 才讀）' };
  return { mesh: meshOf(parseMesh(scan.name, scan.data)) };
};

const stlReadme = (bundle, kinds, jobId, notes) => {
  const m = bundle.manifest ?? {};
  const lines = [
    'tooth_ssm v2 結果包轉成的 STL（eztest「AI排牙」，在瀏覽器裡轉的，內容和結果包相同）',
    `Job ${jobId || m.job_id || '—'} · 版本 ${m.version ?? '—'} · 組合 ${m.combination ?? '—'} · 轉換時間 ${new Date().toLocaleString('zh-TW', { hour12: false })}`,
    '',
    '座標：全部和送出的口掃同一個座標系，單位 mm，可以直接和原始口掃疊在一起看。',
    '<顎>：upper 上顎、lower 下顎。檔名的數字是 FDI 牙位。',
    '',
  ];
  if (kinds.includes('segment')) {
    lines.push('segment/<顎>/（分牙）：口掃照結果包的 labels/<顎>.trimp 切開。<FDI>.stl 每顆牙冠，gum.stl 牙齦，unlabeled.stl 分牙前移掉的碎片（標記 254，沒有就不附）。');
  }
  if (kinds.includes('teeth')) {
    lines.push('teeth/<顎>/（生成牙齒）：結果包的 teeth/<顎>/<FDI>.tri 轉成 STL（整顆牙，含牙根）。teeth/<顎>_all.stl 是同一顎的牙放在一個檔。');
  }
  if (kinds.includes('aligned')) {
    lines.push(`aligned/<顎>/（排牙後）：plan.json 每顆牙的矩陣套在${bundle.teeth.length ? '整顆牙' : '口掃切出的牙冠（這筆沒有整顆牙）'}上；`
      + 'plan.json 沒有矩陣的牙（排牙模型不處理的）留在原位，固定牙齒的矩陣是單位矩陣。aligned/<顎>_all.stl 是同一顎的牙放在一個檔。');
  }
  if (notes.length) lines.push('', '沒有轉的：', ...notes.map(n => `- ${n}`));
  return new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`);
};

/**
 * A bundle's meshes as one zip of binary STL, `kinds` some of STL_KINDS:
 *   segment/<jaw>/<fdi>.stl, gum.stl, unlabeled.stl   the scan (scan/<jaw>) cut by labels/<jaw>.trimp
 *   teeth/<jaw>/<fdi>.stl, teeth/<jaw>_all.stl         the whole teeth (teeth/<jaw>/<fdi>.tri)
 *   aligned/<jaw>/<fdi>.stl, aligned/<jaw>_all.stl     those teeth moved by plan.json's matrices, or the
 *                                                      crowns when the job has no whole teeth (as the 3D view)
 * and README.txt. Resolves { blob, files (STL count), notes (what was left out, and why) }.
 */
const bundleStlZip = async (bundle, kinds, { jobId = '' } = {}) => {
  const entries = [];
  const notes = [];
  const hasTeeth = bundle.teeth.length > 0;
  const tag = `tooth_ssm v2 job ${jobId}`;
  for (const jaw of ['upper', 'lower']) {
    const labels = bundle.labels[jaw];
    const moves = new Map((bundle.plan?.jaws?.[jaw]?.teeth ?? []).map(t => [t.fdi, t.matrix]));
    const teeth = bundle.teeth.filter(t => t.jaw === jaw).sort((a, b) => a.fdi - b.fdi);
    const wantsAligned = kinds.includes('aligned') && bundle.plan && (hasTeeth ? teeth.length : labels);
    const needsScan = labels && (kinds.includes('segment') || (wantsAligned && !hasTeeth));
    const { mesh: scan, why } = needsScan ? await bundleScanMesh(bundle, jaw) : { mesh: null };
    if (needsScan && !scan) {
      notes.push(`${jaw === 'upper' ? '上顎' : '下顎'}：${why}，這一顎沒有分牙${wantsAligned && !hasTeeth ? '和排牙後' : ''}的 STL`);
    }
    if (kinds.includes('segment') && scan) {
      for (const [label, stl] of stlByLabels(scan, labels, { header: label => `${tag} segment ${jaw} ${label}` })) {
        entries.push({ name: `segment/${jaw}/${STL_PART_NAME[label] ?? label}.stl`, data: stl });
      }
    }
    if (kinds.includes('teeth') && teeth.length) {
      const stls = teeth.map(t => stlOf(meshOf(t.geometry), { header: `${tag} tooth ${t.fdi}` }));
      teeth.forEach((t, i) => entries.push({ name: `teeth/${jaw}/${t.fdi}.stl`, data: stls[i] }));
      entries.push({ name: `teeth/${jaw}_all.stl`, data: mergeStl(stls, `${tag} teeth ${jaw}`) });
    }
    if (wantsAligned) {
      let moved;
      if (hasTeeth) {
        moved = teeth.map(t => [t.fdi, stlOf(meshOf(t.geometry), { matrix: moves.get(t.fdi) ?? null, header: `${tag} aligned ${t.fdi}` })]);
      } else if (scan) {
        moved = [...stlByLabels(scan, labels, {
          keep: label => label !== 0 && label !== 254,
          matrixOf: label => moves.get(label) ?? null,
          header: label => `${tag} aligned ${label}`,
        })];
      }
      if (moved?.length) {
        for (const [fdi, stl] of moved) entries.push({ name: `aligned/${jaw}/${fdi}.stl`, data: stl });
        entries.push({ name: `aligned/${jaw}_all.stl`, data: mergeStl(moved.map(([, stl]) => stl), `${tag} aligned ${jaw}`) });
      }
    }
  }
  if (!entries.length) throw new Error(`這個結果包沒有可以轉的網格${notes.length ? `：${notes.join('；')}` : ''}`);
  const files = entries.length;
  entries.unshift({ name: 'README.txt', data: stlReadme(bundle, kinds, jobId, notes) });
  return { blob: await zipFiles(entries), files, notes };
};

/**
 * A direction typed as three numbers ("0, 0, 1", "0 0 1", "[0,0,1]") -> [x, y, z], or null when it is
 * not three finite numbers or is zero (the service's occlusal_up / occlusal_forward rule).
 */
const parseDirection = text => {
  const parts = String(text ?? '').replace(/[[\]()]/g, ' ').split(/[\s,，]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const v = parts.map(Number);
  if (v.some(x => !Number.isFinite(x)) || v.every(x => x === 0)) return null;
  return v;
};

/** The angle between two directions, in degrees. */
const angleDeg = (a, b) => {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const n = Math.hypot(...a) * Math.hypot(...b);
  return (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
};

export {
  STEP_NAME,
  STL_KINDS,
  V2_SCAN_FORMATS,
  V2_STEPS,
  V2_TARGETS,
  angleDeg,
  base64Bytes,
  boxLabel,
  bundleScanFile,
  bundleStlKinds,
  bundleStlZip,
  combinationOf,
  decodeTrimp,
  deleteV2Job,
  fetchV2Bundle,
  getV2Health,
  isV2Dispatched,
  parseDirection,
  planMatrix,
  readCrownsZip,
  readV2Bundle,
  splitByLabels,
  submitV2Job,
  waitForV2Job,
};
