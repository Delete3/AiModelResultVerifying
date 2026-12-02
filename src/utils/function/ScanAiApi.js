import * as THREE from 'three';
import { PLYExporter } from 'three/addons/exporters/PLYExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { loadGeometry } from '../loader/loadGeometry';
import { getFileExtension } from '../tool/StringProcessing';
import {
  boxLabel, createDispatcherJob, deleteDispatcherJob, describeDispatcherFailure, describeDispatcherProgress,
  fetchDispatcherResult, getDispatcherJob, gzipBlob, uploadToDispatcher,
} from './DispatcherApi';

// The AI dispatcher's newer job kinds (2026-12-01 on its test site; ai-dispatcher docs/api-v2.md
// §10 and §11), for the 牙冠設計 tab:
// - the scan modes, `mode` arch / orient / sites: ezai-scan on the boxes' CPU (or a CPU cloud
//   container), the answer inline in the job (`result`), about a second;
// - several crowns in one job (`params.fdi` a list), or none named (the AI picks the sites), with
//   the result zip holding crowns/<fdi>/… and crowns.json.
// Either may send the scans unlabeled (`inputs.scans`), for the AI to sort into upper and lower.
//
// Its own module, importing only what DispatcherApi.js and the loaders already exported: Cloudflare
// keeps eztest's .js in browsers for 4 hours, and a cached module without a new export would blank
// the page.

const JAW_NAME = { upper: '上顎', lower: '下顎' };

/** api-v2 §10: what each mode does, and how many scans it needs. */
const SCAN_MODES = {
  arch: { label: '判上下顎', hint: '1–2 份口掃', needsBoth: false },
  orient: { label: '擺正', hint: '上下顎 → 擺正；兩顎都有時另回整個病例共用的旋轉', needsBoth: false },
  sites: { label: '判齒位', hint: '上下顎 → 擺正 → 建議做的齒位與產品；要上下顎各一', needsBoth: true },
};

/** The sites model's products (ezai-scan sites_predictor NAMES). */
const PRODUCT_LABEL = { crown: '牙冠', implant: '植體', pontic: '橋體', inlay: '嵌體', veneer: '貼片' };
const productLabel = product => PRODUCT_LABEL[product] ?? product;

/** The crown positions among the AI's sites: where the dispatcher would make crowns. */
const crownSites = sites => (sites ?? []).filter(site => site.product === 'crown').map(site => Number(site.fdi));

const MAX_GZ = 94 * 1024 * 1024;

/**
 * The scans on screen, gzipped and put in S3 through this server. `labelled`: as upper_stl_url /
 * lower_stl_url, by the slot each is in; otherwise as `inputs.scans`, upper slot first, under
 * neutral names, for the AI to sort. `slots[i]` is the slot of the i-th scan sent.
 */
const uploadScans = async ({ files, labelled, onStage, timeoutMs }) => {
  const entries = ['upper', 'lower'].filter(jaw => files[jaw]).map(jaw => [jaw, files[jaw]]);
  if (!entries.length) throw new Error('還沒有口掃');
  onStage('正在壓縮口掃（gzip）並經這台主機放上 S3…');
  const startedAt = performance.now();
  const urls = await Promise.all(entries.map(async ([jaw, file], index) => {
    const packed = await gzipBlob(file);
    if (packed.size > MAX_GZ) {
      throw new Error(`${JAW_NAME[jaw]}口掃壓縮後仍有 ${(packed.size / 1048576).toFixed(0)} MB，超過 Cloudflare 的 100 MB 上限`);
    }
    const ext = getFileExtension(file.name);
    const name = labelled ? `${jaw}.${ext}.gz` : `scan${index + 1}.${ext}.gz`;
    return (await uploadToDispatcher(packed, name, timeoutMs)).get_url;
  }));
  const inputs = labelled
    ? Object.fromEntries(entries.map(([jaw], i) => [`${jaw}_stl_url`, urls[i]]))
    : { scans: urls };
  return { inputs, slots: entries.map(([jaw]) => jaw), uploadSeconds: (performance.now() - startedAt) / 1000 };
};

/** Poll until the job is done (answers as soon as its status changes, else after 10 s). */
const waitForJob = async (view, { route, timeoutMs, onStage }) => {
  const deadline = Date.now() + timeoutMs;
  let current = view;
  let last = '';
  while (current.status === 'queued' || current.status === 'running') {
    if (Date.now() > deadline) throw new Error(`分派器 job ${current.id} 超過 ${Math.round(timeoutMs / 1000)} 秒未完成`);
    const report = describeDispatcherProgress(current, { cloud: route === 'cloud' });
    if (report !== last) {
      onStage(report);
      last = report;
    }
    current = await getDispatcherJob(current.id, 10);
  }
  return current;
};

/**
 * One scan-mode job (api-v2 §10). Resolves { mode, labelled, slots, view, result, uploadSeconds,
 * totalSeconds }; the job is deleted at once (its answer is in `view.result`, and the scans are
 * the patient's).
 */
const runScanJob = async ({
  route = 'auto', mode, files, labelled = true, onUncertain = 'continue', onStage = () => {}, timeoutMs = 3 * 60 * 1000,
}) => {
  const startedAt = performance.now();
  const { inputs, slots, uploadSeconds } = await uploadScans({ files, labelled, onStage, timeoutMs });
  onStage(`上傳完成（${uploadSeconds.toFixed(1)} 秒），正在送出「${SCAN_MODES[mode].label}」…`);
  const params = onUncertain === 'stop' ? { on_uncertain: 'stop' } : {};
  // A cloud container's first boot after a deploy takes about 33 s, over the mode's 30 s default.
  let view = await createDispatcherJob({ mode, route, inputs, params, deadline_s: 90 });
  try {
    view = await waitForJob(view, { route, timeoutMs, onStage });
  } finally {
    deleteDispatcherJob(view.id);
  }
  if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));
  return {
    mode, labelled, slots, view, result: view.result ?? {}, uploadSeconds,
    totalSeconds: (performance.now() - startedAt) / 1000,
  };
};

// --- the result zip ----------------------------------------------------------------------
// Every member, by name: crowns/<fdi>/… is not known until crowns.json is read. Stored or deflated
// members, no zip64 (these archives are a few megabytes).

const zipEntries = buffer => {
  const view = new DataView(buffer);
  let eocd = -1;
  for (let at = view.byteLength - 22; at >= Math.max(0, view.byteLength - 22 - 0xffff); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error('分派器回傳的檔案不是有效的 zip');
  const decoder = new TextDecoder();
  const entries = new Map();
  let at = view.getUint32(eocd + 16, true);
  for (let i = 0; i < view.getUint16(eocd + 10, true); i += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('zip central directory 損毀');
    const nameLength = view.getUint16(at + 28, true);
    const name = decoder.decode(new Uint8Array(buffer, at + 46, nameLength));
    entries.set(name, {
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      local: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
};

const readMember = async (buffer, entry) => {
  const view = new DataView(buffer);
  // The local header's own name and extra lengths, which can differ from the central ones.
  const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
  const bytes = new Uint8Array(buffer, start, entry.size);
  if (entry.method === 0) return bytes;
  if (entry.method === 8) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error(`不支援的 zip 壓縮方式：${entry.method}`);
};

/**
 * A crown job's zip, either layout: several crowns (crowns.json, crowns/<fdi>/…, scan.json when the
 * AI was asked anything) or one (crown.ply at the root: a single FDI sent with labelled scans).
 */
const readCrownsArchive = async (buffer, { fdis }) => {
  const entries = zipEntries(buffer);
  const decoder = new TextDecoder();
  const json = async name => (entries.has(name) ? JSON.parse(decoder.decode(await readMember(buffer, entries.get(name)))) : null);
  const ply = async name => (entries.has(name) ? new Blob([await readMember(buffer, entries.get(name))], { type: 'model/ply' }) : null);

  if (!entries.has('crowns.json')) {
    const fdi = fdis?.[0] ?? null;
    return {
      summary: null,
      scan: null,
      crowns: [{ fdi, status: 'succeeded', blob: await ply('crown.ply'), manifest: await json('manifest.json') }],
    };
  }
  const summary = await json('crowns.json');
  const crowns = [];
  for (const row of summary.crowns ?? []) {
    const dir = `crowns/${row.fdi}/`;
    crowns.push({ ...row, blob: await ply(`${dir}crown.ply`), manifest: await json(`${dir}manifest.json`) });
  }
  return { summary, scan: await json('scan.json'), crowns };
};

/**
 * The crowns of one job as one PLY, for the crown slot of the scene (one mesh: showing, hiding and
 * see-through work as for one crown) and for one download. Positions only; normals are recomputed
 * when it is drawn.
 */
const mergeCrownPlys = async crowns => {
  const parts = [];
  for (const crown of crowns) {
    const geometry = await loadGeometry(new File([crown.blob], `crown_${crown.fdi}.ply`, { type: 'model/ply' }));
    if (!geometry) throw new Error(`無法解析 FDI ${crown.fdi} 的牙冠`);
    parts.push(geometry);
  }
  if (!parts.length) return null;
  const indexed = parts.every(geometry => geometry.index);
  const merged = mergeGeometries(parts.map(geometry => {
    const source = indexed || !geometry.index ? geometry : geometry.toNonIndexed();
    const only = new THREE.BufferGeometry();
    only.setAttribute('position', source.getAttribute('position'));
    if (indexed) only.setIndex(source.index);
    return only;
  }));
  if (!merged) throw new Error('合併牙冠失敗');
  const data = new PLYExporter().parse(new THREE.Mesh(merged), null, { binary: true, littleEndian: true });
  return new Blob([data], { type: 'model/ply' });
};

/**
 * Several crowns in one job, or the AI's sites (api-v2 §11): mode=crown, AI margins. `fdis` a list
 * of FDI numbers, or null for the AI to choose (needs both arches). Resolves with the parsed zip,
 * the dispatcher's view and the times; the job is deleted once its zip is here.
 */
const runCrownsJob = async ({
  route = 'auto', files, labelled = true, fdis = null, allToothFdi = '', crownModel = null, occlusalClearanceMm = null,
  occlusalDetail = false, onUncertain = 'continue', onStage = () => {}, timeoutMs = 15 * 60 * 1000,
}) => {
  const startedAt = performance.now();
  const { inputs, slots, uploadSeconds } = await uploadScans({ files, labelled, onStage, timeoutMs });
  const params = {};
  // "25,26" (the dispatcher takes a list too). One FDI with labelled scans is the classic one-crown
  // job and zip.
  if (fdis?.length) params.fdi = fdis.map(String).join(',');
  // The margin model reads the arch's other preparations from all_tooth_numbers ("no same-arch
  // competitor resolved" without it): the crowns asked for, unless the field says otherwise -- as the
  // dispatcher does with the AI's sites.
  const others = allToothFdi.trim() || (fdis?.length > 1 ? fdis.map(String).join(',') : '');
  if (fdis?.length && others) params.all_tooth_numbers = others;
  if (crownModel) params.crown_model = crownModel;
  if (occlusalClearanceMm != null) params.occlusal_clearance = String(occlusalClearanceMm);
  if (occlusalDetail) params.occlusal_detail = '1';
  if (onUncertain === 'stop') params.on_uncertain = 'stop';
  onStage(`上傳完成（${uploadSeconds.toFixed(1)} 秒），正在送出 ${fdis?.length ? `${fdis.length} 顆牙冠` : 'AI 判齒位的牙冠'}…`);

  let view = await createDispatcherJob({ mode: 'crown', route, inputs, params });
  try {
    view = await waitForJob(view, { route, timeoutMs, onStage });
    if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));
    onStage(`正在取回結果（${boxLabel(view.where)} 生成）…`);
    const archiveData = await fetchDispatcherResult(view.id, timeoutMs);
    const parsed = await readCrownsArchive(archiveData, { fdis });
    const made = parsed.crowns.filter(crown => crown.blob);
    return {
      ...parsed,
      merged: made.length ? await mergeCrownPlys(made) : null,
      archive: new Blob([archiveData], { type: 'application/zip' }),
      fdisAsked: fdis,
      labelled,
      slots,
      view,
      route,
      uploadSeconds,
      totalSeconds: (performance.now() - startedAt) / 1000,
    };
  } finally {
    // The panel keeps the zip; the copy in S3 is the patient's scans and crowns for nobody.
    deleteDispatcherJob(view.id);
  }
};

/** A 3×3 rotation (rows) as the Matrix4 CaseScene.setScanMatrix takes. */
const rotationMatrix4 = rows => new THREE.Matrix4().set(
  rows[0][0], rows[0][1], rows[0][2], 0,
  rows[1][0], rows[1][1], rows[1][2], 0,
  rows[2][0], rows[2][1], rows[2][2], 0,
  0, 0, 0, 1,
);

export { PRODUCT_LABEL, SCAN_MODES, crownSites, productLabel, rotationMatrix4, runCrownsJob, runScanJob };
