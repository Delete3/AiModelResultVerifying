import axios from 'axios';

import { convertScan } from '../loader/meshConvert';
import { getFileExtension } from '../tool/StringProcessing';
import {
  boxLabel,
  createDispatcherJob,
  deleteDispatcherJob,
  describeDispatcherFailure,
  describeDispatcherProgress,
  fetchDispatcherResult,
  getDispatcherJob,
  getDispatcherStatus,
  gzipBlob,
  summarizeDispatcher,
  uploadToDispatcher,
} from './DispatcherApi';

// The production entry point: one upload of the two raw arch scans, and the service runs
// jaw → transform → margin → crown itself. Same three models the browser used to call one
// by one, but without shipping multi-megabyte meshes back out to the client between each
// stage, and with the service reporting its own per-stage timings.
const PIPELINE_BASE = '/api/pipeline';

// The same service on two machines, for comparing them on identical input.
//
// Both entries are same-origin paths that vite.config.js proxies. The Chiayi one leaves
// this host over the public hostname and through Cloudflare Access; the Service Token that
// needs is attached by that proxy, server-side, and deliberately does not exist in this
// bundle. Do not "simplify" this by pointing the browser straight at
// https://ezai2.inteware.com.tw -- it would need the token in client code, and CORS would
// reject it anyway.
//
// `remote: true` is what the UI reads to know that wall-clock here includes an internet
// round trip and is therefore NOT the number to compare between the two boxes. The
// service's own timings_ms are.
//
// `singleArch: true` marks a deployment that accepts single_arch=true, i.e. a crown from the
// preparation's arch alone. Both boxes have had it since 2026-09-16. The flag stays because
// a deployment without it answers such a job with a 422, and the panel would rather say so
// before sending than after.
//
// `formats` is which scan formats a deployment reads as they are. ezai-pipeline has read
// .stl/.ply/.obj all along and .tri since 2026-09-18 on Chiayi, 2026-09-30 on z790. A .tri going to a
// deployment without it is rewritten as PLY in this browser first -- losslessly, from the
// file, so that box is handed the same mesh the other would have made of it. A stale entry
// here therefore costs a conversion, never a wrong result; GET / on a deployment lists what
// it takes under `mesh_formats`.
//
// `noAbutment: true` marks a deployment that accepts no_abutment=true: the crown built over a
// virtual stump inside the ring, for a site with no abutment yet (mode=margin_override only).
// Both production pipelines have it -- z790 since 2026-10-06, Chiayi since 2026-10-07 -- and
// a deployment without it answers such a job with a 422.
//
// `crownModels` lists the crown models a deployment may be asked for by name, sent as crown_model
// (CROWN_MODELS below): 'v4' (served as 'heygears' 2026-11-03 to 2026-12-15) and, where the pipeline
// knows the name (2026-12-15), 'v3'. `crownDefault` says what that pipeline builds when no
// crown_model is sent: 'v4' with its occlusal texture since 2026-12-15; absent = v3. A pipeline
// older than the option does not refuse a name -- it drops it, and the job comes back with a v3
// crown and no warning -- so the panel only ever sends a name to a target that lists it.
//
// `occlusalDetail: true` marks a deployment whose pipeline passes occlusal_detail=1 to the crown
// service: grooves and fossae deepened after decoding, premolars and molars only. Chiayi since
// 2026-11-04. A pipeline older than the option drops it without a warning, as with crown_model.
//
// `libraryStump: true` marks a deployment with mode=stump and stump_shape=library|cutback (also as
// the stump under a no_abutment crown): ezai-pipeline f01a7a7 on both boxes since 2026-11-17, and
// the dispatcher (both its sites, and Modal since that evening). A deployment without it answers
// with a 422.
//
// `stumpHeight: true` marks a deployment where stump_height_mm with stump_shape=cutback is the
// finished stump's height (ezai-pipeline feature/stump-height, on both boxes and Modal since
// 2026-12-23): the service finds the occlusal reduction (the two together are a 422), and on a
// posterior cutback_mm does nothing (the crown is kept 0.5 mm everywhere). An anterior's crown is
// kept 1.0 mm, less only where a height asks for more, down to 0.5, unless cutback_mm is sent with
// the height. A cutback from it is built again on the service (rebuild_from), not by the browser's
// WASM, whose cutback is the older one; a library stump, which did not change, still is.
const BASE_FORMATS = ['stl', 'ply', 'obj'];
const TRI_FORMATS = [...BASE_FORMATS, 'tri'];

const PIPELINE_TARGETS = {
  z790: {
    base: PIPELINE_BASE,
    label: 'z790 8031',
    hint: '台中 · RTX 5080 · 正式 pipeline',
    remote: false,
    // single_arch was promoted here on 2026-09-16, .tri (and gzip) on 2026-09-30,
    // no_abutment on 2026-10-06, contralateral=true on 2026-10-08 (as Chiayi's, same day).
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    contralateral: true,
    // crown_model=heygears (full1ed + its occlusal texture) and occlusal_detail since 2026-11-17,
    // the same crown service as Chiayi's (FlowToothSDF 03491f5).
    crownModels: ['v4', 'v3'],
    crownDefault: 'v4',
    occlusalDetail: true,
    // mode=stump and stump_shape since 2026-11-17 09:45 (ezai-pipeline f01a7a7).
    libraryStump: true,
    stumpHeight: true,
  },
  // A second ezai-pipeline container on the same box and the same GPU services, for a build
  // that has not been promoted to 8031. Kept apart so trying one can never change what the
  // production pipeline answers. Nothing is running behind it today -- single_arch went to
  // 8031 on 2026-09-16 and the instance was stopped -- so it greys out until an instance is
  // started and PIPELINE_TEST_API_URL is set. See the viewer README.
  z790_test: {
    base: '/api/pipeline-test',
    label: 'z790 8033 測試版',
    hint: '台中 · RTX 5080 · 尚未上線的 build',
    remote: false,
    singleArch: true,
    formats: BASE_FORMATS,
  },
  rtx5090: {
    base: '/api/pipeline-rtx5090',
    label: '5090 ezai2',
    hint: '嘉義 · RTX 5090 · 經 Cloudflare tunnel',
    remote: true,
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    // contralateral=true since 2026-10-08 (FlowToothSDF bc3281b on Chiayi's production crown
    // service; before that only the test endpoint /pipeline-contra/ had it).
    contralateral: true,
    // crown_model=heygears since 2026-11-03 (FlowToothSDF train/exocad f4c6d16 + ezai-pipeline
    // 83927a3 on this box); z790 since 2026-11-17.
    crownModels: ['v4', 'v3'],
    crownDefault: 'v4',
    // occlusal_detail=1 since 2026-11-04 (FlowToothSDF train/exocad 98c1d73 + ezai-pipeline
    // 6b96617 on this box); z790 since 2026-11-17.
    occlusalDetail: true,
    // mode=stump and stump_shape=library|cutback since 2026-11-17 09:23 (ezai-pipeline f01a7a7).
    // Before that only the test endpoint /pipeline-stump/ had them (see the end of this list).
    libraryStump: true,
    stumpHeight: true,
  },
  // The same box and the same proxy as above -- only how the meshes get there differs. The
  // scans go to object storage and the POST carries two URLs instead of 30 MB of body, so
  // ezai-pipeline pulls them from S3 (measured 18-21 MB/s) rather than having them pushed
  // through the tunnel (~8 MB/s at best, and the ceiling for a slow client is that client).
  //
  // Whether this is faster depends entirely on where the caller sits, which is the point of
  // having the button next to the plain one: run both on the same case and read the two
  // transfer rows against each other.
  rtx5090_s3: {
    base: '/api/pipeline-rtx5090',
    label: '5090 ezai2 · S3',
    hint: '嘉義 · RTX 5090 · 口掃走 S3',
    remote: true,
    viaS3: true,
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    contralateral: true,
    crownModels: ['v4', 'v3'],
    crownDefault: 'v4',
    occlusalDetail: true,
    libraryStump: true,
    stumpHeight: true,
  },
  // The AI dispatcher's test site (2026-11-06; src/utils/function/DispatcherApi.js): the same
  // production pipelines, reached through ai-dispatcher v2 on the 226 box. 「分派器」 lets it
  // choose (route=auto: the box or cloud container that finishes first); 「modal雲端」 sends the job to a
  // Modal cloud container only (route=cloud: RTX PRO 6000, built from Chiayi's production
  // chain). The scans go to S3 gzipped, through this server, and the boxes fetch them from
  // there; the crown comes back the same way. `dispatcher` is what runPipelineJob reads.
  dispatcher: {
    base: '/api/dispatcher',
    label: '分派器',
    hint: '測試站 test-ai · 自動分給嘉義、台中或雲端',
    remote: true,
    dispatcher: true,
    route: 'auto',
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    contralateral: true,
    crownModels: ['v4', 'v3'],
    crownDefault: 'v4',
    occlusalDetail: true,
    libraryStump: true,
    stumpHeight: true,
  },
  cloud: {
    base: '/api/dispatcher',
    label: 'modal雲端',
    hint: '測試站 test-ai · 只用 Modal 雲端（RTX PRO 6000）',
    remote: true,
    dispatcher: true,
    route: 'cloud',
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    contralateral: true,
    crownModels: ['v4', 'v3'],
    crownDefault: 'v4',
    occlusalDetail: true,
    libraryStump: true,
    stumpHeight: true,
  },
  // There was a no-abutment test endpoint here, 'rtx5090_noabut' (/pipeline-noabut/ on the
  // Chiayi box, 2026-09-21 to 2026-10-07). It came down once that box's production pipeline
  // took no_abutment. vite.config.js still
  // declares its proxy route, which now answers 404 -- left until that file is next edited,
  // since editing it restarts Vite and reloads every open page. `panel: '<tab>'` on a target
  // keeps it out of the design tab's list.
  // 'rtx5090_contra' (/pipeline-contra/, 2026-10-07 to 2026-10-08) was the contralateral test
  // endpoint; the option moved into 'rtx5090' and the endpoint came down.
  // 'rtx5090_stump' (/pipeline-stump/, 2026-10-14 to 2026-11-17) was the library-stump test
  // endpoint (mode=stump, stump_shape); both boxes' production pipelines took it
  // (ezai-pipeline f01a7a7). Since 2026-11-18 crowns, PEEK abut and stumps are one tab (牙冠設計)
  // with one choice of target.
  //
  // TEMPORARY (2026-11-25): the custom abutment as QC asked, ezai-pipeline main 6db64f4 +
  // feature/abutment-qc on the Chiayi box (ezai2 /pipeline/abutment-qc/, a test container calling
  // that box's production jaw, margin and crown); since 2026-12-09 feature/stump-pyo3 there: the
  // stump built by the front end's Rust core, and stump_rebuild.json in the archive for 即時調整
  // (StumpLiveSection.jsx). `abutmentFinish: true` marks it: gingival_depth_*
  // (mode=stump and no_abutment), stump_tip_radius_mm, stump_lingual and lingual_crown_min_mm
  // (mode=stump, library and cutback), and mode=stump's library stump grown to 1.5 mm off the
  // antagonist rather than its natural height. Reached through the '/api/pipeline-rtx5090' proxy,
  // whose rewrite turns '/api/pipeline-rtx5090/abutment-qc/…' into '/pipeline/abutment-qc/…' -- so
  // no new proxy key and no restart of Vite -- and `configuredAs` reads that proxy's entry in
  // /api/viewer-config. Last in this list, so targetWith never picks it for an option a production
  // target has. Remove it when the endpoint comes down. `cutbackRound: true` (2026-12-03,
  // ezai-pipeline 25e8e30): cutback_round_mm, a cut-back stump's axial line angles rounded.
  rtx5090_abutqc: {
    base: '/api/pipeline-rtx5090/abutment-qc',
    label: '5090 · 支台齒 QC 測試',
    hint: '嘉義 · 測試版：齦下、高度、尖端、前牙舌側；支台齒可即時調整（Rust）',
    remote: true,
    configuredAs: 'rtx5090',
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    contralateral: true,
    crownModels: ['v4'],
    occlusalDetail: true,
    libraryStump: true,
    abutmentFinish: true,
    cutbackRound: true,
  },
  // TEMPORARY (2026-12-30): the test endpoint for where a stump's top stands (ezai2
  // /pipeline/stump-height/, ezai-pipeline feature/stump-top; the same proxy and the same
  // `configuredAs` as the one above). `stumpTop: true` marks it: with mode=stump, both stumps take
  // stump_height_mm over the margin's HIGHEST point (production: over its mean height) and
  // cutback_occlusal_mm as how far the finished top stands under the crown's highest point
  // (production: a cutback's only, the reduction it is cut with), and both are built again there
  // (rebuild_from). When production has it, flag those targets and remove this one.
  rtx5090_stumph: {
    base: '/api/pipeline-rtx5090/stump-height',
    label: '5090 · 支台齒高度測試',
    hint: '嘉義 · 高度從 margin 最高點量、資料庫也能從牙冠頂量',
    remote: true,
    configuredAs: 'rtx5090',
    singleArch: true,
    formats: TRI_FORMATS,
    noAbutment: true,
    contralateral: true,
    crownModels: ['v4', 'v3'],
    crownDefault: 'v4',
    occlusalDetail: true,
    libraryStump: true,
    abutmentFinish: true,
    cutbackRound: true,
    stumpHeight: true,
    stumpTop: true,
  },
};

/** FDI x1-x3: the teeth the contralateral option is for. */
const isAnteriorFdi = fdi => [1, 2, 3].includes(Number(fdi) % 10) && [1, 2, 3, 4].includes(Math.floor(Number(fdi) / 10));

/** FDI x4-x7: the teeth occlusal_detail is for (the crown service skips any other). */
const isPosteriorFdi = fdi => [4, 5, 6, 7].includes(Number(fdi) % 10) && [1, 2, 3, 4].includes(Math.floor(Number(fdi) / 10));

/**
 * The crown models a target may list under `crownModels`, by the name sent as crown_model; the
 * service's own default (v3) is not one of them. `teeth`: the tooth positions (FDI second digit)
 * the crown service serves the model for -- any other tooth gets v3, and the job a warning.
 * `occlusalClearanceMm`: what that customer's callers send with it as occlusal_clearance, which
 * the panel fills in when the model is picked.
 */
const CROWN_MODELS = {
  // "full1ed", the 8x1024 decoder retrained on all crowns with a style label and fine-tuned on
  // exocad crowns, premolars and molars only (other teeth get v3); with occlusal_detail the crown
  // service gives it its occlusal texture (cw25f + groove sharpening) instead of the carve. Served
  // as 'heygears' from 2026-11-11 (the pipelines still accept that name); since 2026-12-15 called
  // v4 and every caller's default (the user: our own version, not that customer's).
  v4: {
    label: 'v4',
    hint: '預設。只有小臼齒、大臼齒；其他牙位用 v3',
    teeth: [4, 5, 6, 7],
    occlusalClearanceMm: null,
    // The panel ticks 咬合面細節 with it: a caller that sends nothing gets the texture too.
    occlusalDetail: true,
  },
  // The weights every job got before 2026-12-15 (the crown service's 'default').
  v3: {
    label: 'v3（舊版）',
    hint: '12-15 以前的預設',
    teeth: [1, 2, 3, 4, 5, 6, 7, 8],
    occlusalClearanceMm: null,
    occlusalDetail: false,
  },
};

/**
 * What the crown service did with contralateral=true, from the job's manifest: null when it
 * was not asked, else { applied, reason (Chinese, for the tag), raw (the service's words),
 * info }.
 */
const CONTRA_REASONS = [
  ['not an anterior tooth', '不是前牙'],
  ['the arch does not mirror onto itself', '牙弓左右對不起來（可能只掃半邊）'],
  ['mirror plane tilted', '找到的中線歪斜'],
  ['no mirror registration', '找不到中線'],
  ['nothing on the other side', '對側沒有牙'],
  ['no tooth found on the other side', '對側沒有牙'],
  ["the other side's tooth is short or missing", '對側牙太短或缺牙'],
  ['the other side does not look like a tooth here', '對側不像天然牙（可能是支台齒或植體）'],
  ["could not reach the other side's shape", '模型擬合不到對側牙的形狀'],
  ['base crown has no outer surface', '牙冠沒有可比對的外壁'],
  ['error', '錯誤'],
];
const contralateralOutcome = manifest => {
  const crown = manifest?.backends?.crown;
  if (!manifest?.crown_params?.contralateral) return null;
  const status = crown?.contralateral;
  if (!status) return { applied: false, reason: '服務不支援這個選項', raw: '', info: null };
  if (status === 'applied') return { applied: true, reason: '', raw: status, info: crown.contralateral_info ?? null };
  const raw = status.replace(/^skipped:\s*/, '');
  const hit = CONTRA_REASONS.find(([key]) => raw.startsWith(key));
  return { applied: false, reason: hit ? hit[1] : raw, raw, info: crown.contralateral_info ?? null };
};

/**
 * What the crown service did with occlusal_detail=1, from the job's manifest: null when it was
 * not asked, else { applied, reason (Chinese, for the tag), raw (the service's words), info
 * (vertices moved, deepest_mm, mean_mm, seconds, ...; method 'texture' for HeyGears style since
 * 2026-11-11, with dz_max / dz_min / dz_mean_abs in mm instead) }.
 */
const occlusalDetailOutcome = manifest => {
  const crown = manifest?.backends?.crown;
  if (!manifest?.crown_params?.occlusal_detail) return null;
  const status = crown?.occlusal_detail;
  const info = crown?.occlusal_detail_info ?? null;
  if (!status) return { applied: false, reason: '服務不支援這個選項', raw: '', info: null };
  if (status === 'applied') return { applied: true, reason: '', raw: status, info };
  // HeyGears style (2026-11-11) applies its texture per tooth type; L4 has too few crowns for one.
  const reason = status.includes('no template') ? `HeyGears 紋路還沒有這個牙位的範本（${status.split(' ').pop()}）`
    : status.startsWith('skipped') ? '不是小臼齒或大臼齒'
      : status.startsWith('failed') ? '處理失敗，回傳模型原本的牙冠' : status;
  return { applied: false, reason, raw: status, info };
};

/**
 * Hand one file to the dev server, which streams it to S3 and answers with a presigned GET
 * URL for it. The AWS credentials stay in that process; this bundle never holds one.
 */
const uploadToS3 = async (file, key, timeoutMs) => {
  const { data } = await axios.post(
    `/api/s3/upload?key=${encodeURIComponent(key)}`,
    file,
    { headers: { 'Content-Type': 'application/octet-stream' }, timeout: timeoutMs },
  );
  return data;
};

// --- a very small zip reader -----------------------------------------------------------
// The archive holds one member worth having here — crown.ply, which the service stores
// uncompressed precisely because deflate buys nothing on dense binary floats — plus four
// small JSON/pts members the viewer does not need. Slicing one uncompressed range does not
// justify a zip dependency. The deflate branch exists so that a future change of heart in
// pipeline.py does not turn into a blank preview.
//
// Zip64 is not handled: these archives are a couple of megabytes.
const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;

const findEndOfCentralDirectory = (view) => {
  // The record is 22 bytes plus a comment of up to 64 KB, so scan back from the end.
  const earliest = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let at = view.byteLength - 22; at >= earliest; at -= 1) {
    if (view.getUint32(at, true) === SIG_EOCD) return at;
  }
  throw new Error('pipeline 回傳的檔案不是有效的 zip（找不到 end-of-central-directory）');
};

const readEntry = (buffer, name) => {
  const view = new DataView(buffer);
  const eocd = findEndOfCentralDirectory(view);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();

  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== SIG_CENTRAL) {
      throw new Error('zip central directory 損毀');
    }
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const entryName = decoder.decode(new Uint8Array(buffer, at + 46, nameLength));

    if (entryName === name) {
      // The local header repeats the name and extra field, and its extra field length can
      // differ from the central one, so the data offset has to come from the local header.
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      return { bytes: new Uint8Array(buffer, start, compressedSize), method };
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`pipeline 回傳的 zip 裡沒有 ${name}`);
};

const extractFromZip = async (buffer, name) => {
  const { bytes, method } = readEntry(buffer, name);
  if (method === 0) return bytes;
  if (method === 8) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error(`不支援的 zip 壓縮方式：${method}`);
};

// --- the job API -------------------------------------------------------------------------

const STAGE_LABELS = {
  jaw: '擺正',
  transform: '座標轉換',
  margin: 'Margin 預測',
  margin_override: '套用自訂 margin',
  virtual_prep: '放置虛擬支台齒',
  stump: '長出支台齒',
  crown: '牙冠',
  cutback: '牙冠往內縮（cutback）',
  // feature/abutment-qc (2026-11-25), the 「支台齒 QC 測試」 target only so far
  finish: '修整支台齒（前牙舌側、尖端）',
  gingival_depth: 'margin 往齦下',
  packaging: '打包',
};

/** The three shapes a job can take; see ezai-pipeline's README, "Modes". */
const PIPELINE_MODES = {
  full: 'full',
  marginOnly: 'margin_only',
  marginOverride: 'margin_override',
  // A library stump stitched into the scan along the caller's ring; no crown.
  stump: 'stump',
};

/** Row labels for the service's timings_ms, in the order the stages run. */
const TIMING_LABELS = [
  ['jaw_ms', '擺正推論'],
  ['transform_ms', '座標轉換'],
  ['margin_ms', 'Margin 推論'],
  ['margin_override_ms', '自訂 margin 檢查'],
  ['virtual_prep_ms', '虛擬支台齒'],
  ['stump_ms', '長出支台齒'],
  ['crown_ms', '牙冠推論'],
  ['cutback_ms', '牙冠往內縮（cutback）'],
  ['finish_ms', '修整支台齒（前牙舌側、尖端）'],
  ['sink_ms', 'margin 往齦下'],
  ['packaging_ms', '打包與回原座標'],
];

const pipelineTimings = (timingsMs = {}) => TIMING_LABELS
  .filter(([key]) => typeof timingsMs[key] === 'number' && timingsMs[key] > 0)
  .map(([key, label]) => ({ label, seconds: timingsMs[key] / 1000 }));

const describeError = (job) => {
  const stage = job.error_stage ? `${STAGE_LABELS[job.error_stage] ?? job.error_stage} 階段：` : '';
  return `${stage}${job.error || '未提供原因'}`;
};

/** A FastAPI 422 carries either a string or a list of {loc, msg}; make either readable. */
const describeHttpError = (error) => {
  const detail = error.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map(d => `${(d.loc ?? []).join('.')}: ${d.msg}`).join('；');
  if (detail && typeof detail === 'object') return detail.message ?? JSON.stringify(detail);
  return error.message;
};

const parsePts = (text) => text.split(/\r?\n/)
  .map(line => line.trim())
  .filter(line => line && !/^(BEGIN|END)/.test(line))
  .map(line => line.split(/\s+/).slice(0, 3).map(Number))
  .filter(point => point.length === 3 && point.every(Number.isFinite));

const UPPER_FDI = new Set([11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28]);

/** Named rather than hard-coded, so promoting single_arch to another box needs one flag. */
const singleArchTargets = () => Object.values(PIPELINE_TARGETS)
  .filter(site => site.singleArch && !site.panel).map(site => `「${site.label}」`).join(' 或 ');

/** rebuildStump's job sent to a box's own pipeline, the archive in the form: the result zip. */
const rebuildOnBox = async ({ site, archive, params, timeoutMs }) => {
  const startedAt = performance.now();
  const form = new FormData();
  for (const [name, value] of Object.entries(params)) form.append(name, value);
  form.append('rebuild_from', archive, 'job.zip');
  let job = (await axios.post(`${site.base}/v1/jobs`, form, { timeout: timeoutMs })).data;
  while (job.status === 'queued' || job.status === 'running') {
    if (performance.now() - startedAt > timeoutMs) throw new Error(`重建超過 ${timeoutMs / 1000} 秒未完成`);
    await new Promise(resolve => setTimeout(resolve, 200));
    job = (await axios.get(`${site.base}/v1/jobs/${job.job_id}`, { timeout: 30000 })).data;
  }
  if (job.status !== 'succeeded') throw new Error(describeError(job));
  return (await axios.get(`${site.base}/v1/jobs/${job.job_id}/result`, { responseType: 'arraybuffer', timeout: timeoutMs })).data;
};

/**
 * ... and through the dispatcher (api-v2 §13): the archive goes to S3 once a job, its URL (good for an
 * hour; kept in `uploaded` for half of one) in the rebuilds' inputs -- not `job:<id>`, as the job is
 * deleted there once its result is here. Always route auto: the cloud takes no rebuild.
 */
const ARCHIVE_URL_MS = 30 * 60 * 1000;
const rebuildViaDispatcher = async ({ archive, uploaded, params, timeoutMs }) => {
  const startedAt = performance.now();
  if (!uploaded.url || performance.now() - uploaded.at > ARCHIVE_URL_MS) {
    uploaded.url = (await uploadToDispatcher(archive, 'stump_job.zip', timeoutMs)).get_url;
    uploaded.at = performance.now();
  }
  const { mode, ...rest } = params;
  let view = await createDispatcherJob({ mode, route: 'auto', inputs: { rebuild_from_url: uploaded.url }, params: rest });
  while (view.status === 'queued' || view.status === 'running') {
    if (performance.now() - startedAt > timeoutMs) throw new Error(`重建超過 ${timeoutMs / 1000} 秒未完成`);
    view = await getDispatcherJob(view.id, 10);
  }
  if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));
  const zip = await fetchDispatcherResult(view.id, timeoutMs);
  deleteDispatcherJob(view.id);
  return zip;
};

/**
 * A mode=stump job's stump built again on the service with other stump options (rebuild_from: the
 * job's own archive; its crown is kept and no AI runs, 0.3-1.5 s there): the stump as a PLY, its record
 * (manifest.stump) and the warnings. `options` by the service's field names, over the job's own.
 * `uploaded`: an object the job keeps, for where the dispatcher finds its archive.
 */
const rebuildStump = async ({ site, archive, uploaded, fdi, options, timeoutMs = 90000 }) => {
  const startedAt = performance.now();
  const params = {
    fdi: String(fdi),
    mode: PIPELINE_MODES.stump,
    // The crown is the job's own, already here: only the stump comes back.
    outputs: 'stump',
    ...Object.fromEntries(Object.entries(options).map(([name, value]) => [name, String(value)])),
  };
  try {
    const zip = await (site.dispatcher ? rebuildViaDispatcher : rebuildOnBox)({ site, archive, uploaded, params, timeoutMs });
    const manifest = JSON.parse(new TextDecoder().decode(await extractFromZip(zip, 'manifest.json')));
    return {
      blob: new Blob([await extractFromZip(zip, 'stump.ply')], { type: 'model/ply' }),
      stump: manifest.stump,
      // The scan is not in the archive, so the stitched scan never comes back: nothing to act on.
      warnings: (manifest.warnings ?? []).filter(warning => !warning.startsWith('rebuild: scan_with_stump')),
      ms: performance.now() - startedAt,
      hostMs: manifest.timings_ms?.total_ms ?? null, // the rest is the archive going up and the stump coming back
    };
  } catch (error) {
    if (error.response) error.message = describeHttpError(error);
    throw error;
  }
};

/**
 * The result the panels read, from a finished job's zip and, when the job went to ezai-pipeline
 * itself, its job document (`job`); through the dispatcher there is only the dispatcher's view of
 * the job (`dispatched`), and the manifest in the zip says the rest.
 */
const readJobArchive = async (archiveData, {
  jobId, job = null, dispatched = null, mode, fdi, target, site, prepJaw, singleArch, contralateral, crownModel,
  occlusalDetail, inputs, uploadSeconds,
}) => {
  const decoder = new TextDecoder();
  const hasCrown = mode !== PIPELINE_MODES.marginOnly && mode !== PIPELINE_MODES.stump;
  const crown = hasCrown ? await extractFromZip(archiveData, 'crown.ply') : null;
  // The ring the job actually used, in the uploaded frame: the predicted one for full and
  // margin_only, the caller's own (after the service's rotation round trip) for override.
  const marginOriginal = parsePts(decoder.decode(await extractFromZip(archiveData, 'margin_original.pts')));
  const manifest = JSON.parse(decoder.decode(await extractFromZip(archiveData, 'manifest.json')));
  const marginMeta = JSON.parse(decoder.decode(await extractFromZip(archiveData, 'margin.json')));
  // Only a no_abutment job carries it; the manifest's contents list says whether it is there.
  const virtualPrep = manifest.contents?.['virtual_prep.ply']
    ? await extractFromZip(archiveData, 'virtual_prep.ply') : null;
  // Only a mode=stump job: the stump alone, and the scan with it stitched in (outputs=
  // scan_with_stump only, since 2026-11-18).
  const stumpMesh = manifest.contents?.['stump.ply'] ? await extractFromZip(archiveData, 'stump.ply') : null;
  const stumpScan = manifest.contents?.['scan_with_stump.ply']
    ? await extractFromZip(archiveData, 'scan_with_stump.ply') : null;
  // mode=stump: the crown's outer shell over the stump. crown.ply since 2026-11-18 (the unified
  // mode=stump returns stump,crown unless told otherwise, the library stump too); before that only
  // the cutback had one, as cutback_crown.ply.
  const stumpCrownFile = mode === PIPELINE_MODES.stump
    ? ['crown.ply', 'cutback_crown.ply'].find(name => manifest.contents?.[name]) : null;
  const stumpCrown = stumpCrownFile ? await extractFromZip(archiveData, stumpCrownFile) : null;
  // mode=stump (every production pipeline since 2026-12-10): what the browser needs to build the
  // stump again for other options (即時調整, src/utils/function/stump-wasm/README.md). Only with
  // crown.ply, and none when the stump was sunk.
  const stumpRebuild = manifest.contents?.['stump_rebuild.json']
    ? JSON.parse(decoder.decode(await extractFromZip(archiveData, 'stump_rebuild.json'))) : null;
  // The rotation the service put the scans through (p_canonical = R p_original): what the
  // PEEK lower part needs to know which way is occlusal, mesial and buccal.
  const alignment = manifest.contents?.['alignment.json']
    ? JSON.parse(decoder.decode(await extractFromZip(archiveData, 'alignment.json'))) : null;

  const uploaded = {}; // rebuildStump's: where the dispatcher finds this archive

  return {
    // The service rotates the crown back into the frame the scans arrived in, so this
    // previews against the raw uploads with no matrix of our own.
    blob: crown ? new Blob([crown], { type: 'model/ply' }) : null,
    // The target is in the filename so that two downloads of the same case do not collide
    // in ~/Downloads as "…(1).ply", which is exactly the moment a comparison stops being
    // one.
    fileName: `pipeline_crown_FDI${fdi}_${target}${dispatched?.where ? `-${dispatched.where}` : ''}${crownModel ? `_${crownModel}` : ''}${singleArch ? '_single' : ''}${contralateral ? '_contra' : ''}${occlusalDetail ? '_detail' : ''}.ply`,
    archive: new Blob([archiveData], { type: 'application/zip' }),
    archiveName: `ezai-pipeline-${jobId}-FDI${fdi}.zip`,
    // The virtual stump the crown was built over (original frame), and the service's record
    // of it: height and how it was chosen, room to the antagonist, tissue inside the ring.
    virtualPrep: virtualPrep ? new Blob([virtualPrep], { type: 'model/ply' }) : null,
    virtualPrepName: `virtual_prep_FDI${fdi}.ply`,
    noAbutment: manifest.no_abutment ?? null,
    stumpMesh: stumpMesh ? new Blob([stumpMesh], { type: 'model/ply' }) : null,
    stumpMeshName: `stump_FDI${fdi}.ply`,
    stumpScan: stumpScan ? new Blob([stumpScan], { type: 'model/ply' }) : null,
    stumpScanName: `scan_with_stump_FDI${fdi}.ply`,
    stumpCrown: stumpCrown ? new Blob([stumpCrown], { type: 'model/ply' }) : null,
    stumpCrownName: `crown_over_stump_FDI${fdi}.ply`,
    stumpRebuild,
    // A cutback from a target flagged `stumpHeight`, either stump from one flagged `stumpTop`: built
    // again there for other options.
    // Carried by the job, so that no page needs an export an older copy of this file has not got.
    rebuildStump: stumpRebuild && (site.stumpTop || (site.stumpHeight && stumpRebuild.kind === 'cutback'))
      ? options => rebuildStump({ site, archive: new Blob([archiveData], { type: 'application/zip' }), uploaded, fdi, options }) : null,
    stump: manifest.stump ?? null,
    rotation: alignment?.rotation_matrix ?? null,
    jobId,
    mode,
    singleArch,
    prepJaw,
    marginOriginal,
    marginMeta,
    // gingival_depth_* (feature/abutment-qc): the margin the stump's shoulder and the crown's rim
    // stand on, below the gingiva the scan was cut along (marginOriginal). Uploaded frame.
    marginSunkOriginal: marginMeta?.sunk?.points_original_mm ?? null,
    manifest,
    timings: pipelineTimings(job ? job.timings_ms : manifest.timings_ms),
    // Through the dispatcher: from the job's creation to its result in S3 (its queue, a cloud
    // container's boot, the box fetching the scans, the pipeline, the result's upload).
    serverSeconds: job ? (job.timings_ms?.total_ms ?? 0) / 1000 : dispatched.timings?.total_s ?? 0,
    // The S3 route only: how long this browser spent putting the scans in the bucket, kept
    // apart from the pipeline's own time so the targets can be read against each other.
    uploadSeconds,
    // What the service says it fetched, and from where -- the URL with its signature
    // stripped, plus the bytes and the milliseconds it spent on each. This is the number
    // that says whether the box pulled them quickly; the browser cannot see that leg.
    sources: job?.sources ?? {},
    warnings: (job ? job.warnings : dispatched.warnings) ?? [],
    // The service fixes these itself; the direct-call options in the advanced tab do not
    // reach it.
    crownParams: (job ? job.crown_params : manifest.crown_params) ?? {},
    // The crown model asked for (null: the default), and the one the crown service says it
    // used -- 'default' for a tooth the model does not cover; null from a pipeline too old to
    // record it.
    crownModel,
    crownModelUsed: manifest.backends?.crown?.model ?? null,
    // Which box produced this, for the panel to label the result and its timings.
    target,
    site,
    // Through the dispatcher: where it ran, how many tries, its queue and run seconds, and the
    // pipeline's own total (the rest of the dispatcher's time is fetching and uploading).
    dispatcher: dispatched ? {
      id: dispatched.id,
      route: dispatched.route ?? 'auto',
      where: dispatched.where,
      whereLabel: boxLabel(dispatched.where),
      attempts: dispatched.attempts,
      timings: dispatched.timings ?? {},
      pipelineSeconds: (manifest.timings_ms?.total_ms ?? 0) / 1000,
    } : null,
    // What each scan arrived as and what it was sent as -- the two differ only when this
    // browser converted it for a target that cannot read it (a .tri going to 8031).
    inputs: inputs.map(({ jaw, format, sentAs, file }) => ({ jaw, format, sentAs, bytes: file.size })),
  };
};

/**
 * The same job through the AI dispatcher (a target flagged `dispatcher`): the scans gzipped and put
 * in S3 through this server, the form's fields and the query's as the job's params (the worker on
 * the box splits them again), a margin ring inline. Resolves with the dispatcher's final view of
 * the job and the result zip.
 */
const runViaDispatcher = async ({ site, form, query, sent, fdi, onStage, timeoutMs }) => {
  const params = {};
  let marginText = null;
  for (const [name, value] of form.entries()) {
    if (typeof value === 'string') params[name] = value;
    else if (name === 'margin_pts') marginText = await value.text();
  }
  for (const [name, value] of query.entries()) params[name] = value;

  onStage('正在壓縮口掃（gzip）並經這台主機放上 S3…');
  const startedAt = performance.now();
  const uploaded = await Promise.all(sent.map(async ([jaw, file, ext]) => {
    const packed = await gzipBlob(file);
    // Each file is its own request through Cloudflare, which refuses a body over 100 MB (this
    // server's upload route takes 99 MB at most: vite.config.js).
    if (packed.size > 94 * 1024 * 1024) {
      throw new Error(`${jaw} 口掃壓縮後仍有 ${(packed.size / 1048576).toFixed(0)} MB，超過 Cloudflare 的 100 MB 上限`);
    }
    return [`${jaw}_stl_url`, await uploadToDispatcher(packed, `${jaw}.${ext}.gz`, timeoutMs)];
  }));
  const inputs = Object.fromEntries(uploaded.map(([name, got]) => [name, got.get_url]));
  if (marginText != null) {
    // The dispatcher takes a ring inline up to 64 KB; a longer one goes to S3 like the scans.
    if (new Blob([marginText]).size <= 60000) inputs.margin_pts = marginText;
    else inputs.margin_pts_url = (await uploadToDispatcher(new Blob([marginText]), `margin_${fdi}.pts`, timeoutMs)).get_url;
  }
  const uploadSeconds = (performance.now() - startedAt) / 1000;

  onStage(`上傳完成（${uploadSeconds.toFixed(1)} 秒），正在送出 job 給${site.label}…`);
  let view = await createDispatcherJob({ service: 'crown', route: site.route, inputs, params });
  const jobId = view.id;
  const deadline = Date.now() + timeoutMs;
  let lastReport = '';
  while (view.status === 'queued' || view.status === 'running') {
    if (Date.now() > deadline) throw new Error(`分派器 job ${jobId} 超過 ${timeoutMs / 1000} 秒未完成`);
    const report = describeDispatcherProgress(view, { cloud: site.route === 'cloud' });
    if (report !== lastReport) {
      onStage(report);
      lastReport = report;
    }
    // Answers as soon as the status changes, else after 10 s.
    view = await getDispatcherJob(jobId, 10);
  }
  if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));

  onStage(`正在取回結果（${boxLabel(view.where)} 生成）…`);
  const archiveData = await fetchDispatcherResult(jobId, timeoutMs);
  // The panel keeps the zip itself (downloads come from it): the copy in S3 is the patient's
  // crown and scans for nobody, so it goes now rather than with the dispatcher's daily sweep.
  deleteDispatcherJob(jobId);
  return { jobId, view, archiveData, uploadSeconds };
};

/** gingival_depth_* (a target flagged `abutmentFinish`): all four sides, or none. */
const GINGIVAL_SIDES = ['buccal', 'lingual', 'mesial', 'distal'];
const appendGingivalDepth = (form, depth) => {
  if (!depth) return;
  for (const side of GINGIVAL_SIDES) form.append(`gingival_depth_${side}_mm`, String(depth[side] ?? 0));
};

/**
 * Submit a case, wait for the job, and return what came back.
 *
 * mode 'full' predicts the margin; 'margin_only' stops after it (no crown); and
 * 'margin_override' skips the margin model and builds from `marginPts`, which must be in
 * the frame of the scans sent with it -- the frame they were uploaded in, which is the
 * frame the viewer draws in.
 *
 * `singleArch` sends only the preparation's arch. The target has to support it (see
 * PIPELINE_TARGETS); the service then builds against a stand-in antagonist and says so in
 * the job's warnings.
 *
 * `noAbutment` ({ stumpHeightMm, stumpShoulderMm }, either may be null for the service's
 * own choice) is for a site with no abutment yet: the service puts a virtual stump inside
 * the ring and builds the crown over it, and only the crown's outer shell is meant to be
 * used. Needs mode margin_override and a target flagged `noAbutment`. The PEEK crown's
 * lower part is NOT asked of the service (it can build one, peek_lower, but AIrDesign
 * builds its own from the shell, so this viewer does too: src/utils/function/peek/).
 *
 * `noAbutment.stumpShape: 'library'` (a target flagged `libraryStump`) builds the crown over
 * the abutment-library stump instead of the generic virtual one; `noAbutment.clearanceMm` and
 * `noAbutment.insertionAxis` ([x, y, z] in the scans' frame) apply to that stump only.
 *
 * mode 'stump' (a target flagged `libraryStump`): the library stump is grown on `marginPts`,
 * with `stump` ({ heightMm, shoulderMm, clearanceMm, insertionAxis }, each null for the
 * service's own choice), and since 2026-11-18 a crown's outer shell is built over it (the
 * service's default outputs=stump,crown). The result carries `stumpMesh` (stump.ply) and
 * `stumpCrown` (crown.ply); `stumpScan` (scan_with_stump.ply) only from a pipeline older than
 * 2026-11-18, which returned it always and no crown with the library stump.
 *
 * `stump.shape: 'cutback'` (and `noAbutment.stumpShape: 'cutback'`): the service builds a crown
 * over the library stump and returns that crown cut back as the stump -- ezai-pipeline
 * app/cutback_stump.py. `cutbackStyle` null / 'blend' (the service's default since 2026-11-09):
 * no junction, the crown taken in by one even `cutbackMm`, the stump standing on the shoulder
 * (`shoulderMm` / `stumpShoulderMm`) and eased into the cutback over `cutbackBlendMm`; 'ezcad'
 * (the default 2026-11-05 to 11-09): EZCAD's structure, the crown and the stump meeting
 * `cutbackJunctionMm` above the ring on the crown's wall (null: the service finds it), the same
 * even cutback above it; 'ring' (2026-10-14): from the ring, `cutbackMm` on the walls and
 * `cutbackOcclusalMm` along the axis; 'scaled' (2026-11-13): ring's shoulder, walls and two
 * numbers, the crown's own occlusal form scaled in plan into the stump's top (the manifest's
 * stump.occlusal_scale). The service answers 422 for an option of another style. The 產生支台齒
 * tab offers 'scaled' and 'ring' only since 2026-11-13.
 * `stumpCrown` is then the crown the stump was cut back from.
 *
 * `contralateral` (anterior teeth, a target flagged `contralateral`): the crown is refitted to
 * the mirrored same tooth on the other side; the service may decline, and says why
 * (contralateralOutcome reads it from the manifest).
 *
 * `crownModel` (a name the target lists under `crownModels`) builds the crown with that model
 * instead of the service's default; the result's `crownModelUsed` is the model the crown
 * service says it used, which is 'default' for a tooth the model does not cover.
 * `occlusalClearanceMm` keeps the crown's occlusal surface at least that far off the antagonist
 * (the crown service's post-processing; both boxes). Both go in the query string, not the form.
 *
 * `occlusalDetail` (premolars and molars, a target flagged `occlusalDetail`) sends
 * occlusal_detail=1, also in the query string: the crown service deepens the occlusal grooves
 * after decoding, downward only (occlusalDetailOutcome reads what it did from the manifest).
 *
 * A target flagged `abutmentFinish` (feature/abutment-qc) also takes, in the form:
 * `stump.gingivalDepth` / `noAbutment.gingivalDepth` ({ buccal, lingual, mesial, distal }, mm,
 * -3 to 0, all four or null) -- the margin sunk below the gingiva along the insertion axis, the
 * result's `marginSunkOriginal`; and for mode=stump `stump.tipRadiusMm` (0-1), `stump.lingual`
 * ('straight' | 'as_built') and `stump.lingualCrownMinMm` (0.3-1.5), each null for the service's
 * own (0.5, straight, 0.6). Since 2026-11-27 (bffbc06), the library stump's height from the crown:
 * `stump.heightRef` ('crown' | 'antagonist'), `stump.crownTopMm` (0.8-3.0), `stump.crownWallMm`
 * (0.3-1.5), `stump.lean` (true | false), each null for the service's own (crown, 1.5, 0.6, auto).
 *
 * A target flagged `cutbackRound` (ezai-pipeline 25e8e30, 2026-12-03) also takes, with a cutback,
 * `stump.cutbackRoundMm` / `noAbutment.cutbackRoundMm` (0-0.8, the sigma in mm of the blur that
 * rounds the stump's axial line angles; 0 = the stump as before), null for the service's own (0.3
 * on an anterior, 0 elsewhere).
 *
 * A target flagged `stumpHeight` (every production one since 2026-12-23) also takes, with a cutback,
 * `stump.heightMm` / `noAbutment.stumpHeightMm`: the finished stump's height,
 * the margin's mean height to its top along the insertion axis. The record says how it came out
 * (`final`) and how near the height asked (`height_asked`).
 *
 * A target flagged `stumpTop` (the test endpoint, 2026-12-30) takes with mode=stump, for either
 * stump, one of `stump.heightMm` (over the margin's highest point there) and
 * `stump.cutbackOcclusalMm` (under the crown's highest point); the record has `occlusal_asked` too.
 */
const runPipelineJob = async ({
  upperStl,
  lowerStl,
  fdi,
  allToothFdi = '',
  mode = PIPELINE_MODES.full,
  marginPts = null,
  singleArch = false,
  noAbutment = null,
  stump = null,
  contralateral = false,
  crownModel = null,
  occlusalClearanceMm = null,
  occlusalDetail = false,
  onStage = () => {},
  pollMs = 500,
  timeoutMs = 15 * 60 * 1000,
  // Defaults to the local box, so every existing call site keeps its behaviour.
  target = 'z790',
}) => {
  const site = PIPELINE_TARGETS[target];
  if (!site) throw new Error(`未知的 pipeline 目標：${target}`);
  const base = site.base;

  const prepJaw = UPPER_FDI.has(Number(fdi)) ? 'upper' : 'lower';
  const scans = { upper: upperStl, lower: lowerStl };
  if (!scans[prepJaw]) throw new Error(`FDI ${fdi} 在${prepJaw === 'upper' ? '上' : '下'}顎，需要 ${prepJaw}.stl`);
  if (singleArch) {
    if (!site.singleArch) {
      throw new Error(`${site.label} 還不支援單顎；請改選 ${singleArchTargets()}，或補上對咬顎。`);
    }
    // The service refuses a single_arch job that still carries the opposing scan, so the
    // one on screen (if any) is deliberately left behind here.
    scans[prepJaw === 'upper' ? 'lower' : 'upper'] = null;
  } else if (!upperStl || !lowerStl) {
    throw new Error('需要 upper.stl 與 lower.stl（或改用單顎模式）');
  }
  const ringMode = mode === PIPELINE_MODES.marginOverride || mode === PIPELINE_MODES.stump;
  if (ringMode && !marginPts) {
    throw new Error(mode === PIPELINE_MODES.stump ? '長支台齒需要一條 margin' : '覆寫 margin 模式需要一條 margin');
  }
  const libraryShape = ['library', 'cutback'].includes(noAbutment?.stumpShape);
  if ((mode === PIPELINE_MODES.stump || libraryShape) && !site.libraryStump) {
    throw new Error(`${site.label} 沒有資料庫支台齒`);
  }
  if (noAbutment) {
    if (!site.noAbutment) throw new Error(`${site.label} 不支援無支台齒模式`);
    if (mode !== PIPELINE_MODES.marginOverride) throw new Error('無支台齒模式需要自訂 margin');
  }
  if (contralateral && !site.contralateral) throw new Error(`${site.label} 不支援「參考對側牙」`);
  if (crownModel && !site.crownModels?.includes(crownModel)) {
    throw new Error(`${site.label} 沒有「${CROWN_MODELS[crownModel]?.label ?? crownModel}」牙冠模型`);
  }
  if (occlusalDetail && !site.occlusalDetail) throw new Error(`${site.label} 不支援「咬合面細節」`);
  const finishAsked = Boolean(noAbutment?.gingivalDepth || stump?.gingivalDepth
    || stump?.tipRadiusMm != null || stump?.lingual || stump?.lingualCrownMinMm != null
    || stump?.heightRef || stump?.crownTopMm != null || stump?.crownWallMm != null || stump?.lean != null
    || stump?.twist != null || stump?.mesial);
  if (finishAsked && !site.abutmentFinish) throw new Error(`${site.label} 還沒有齦下深度與支台齒修整`);
  if ((stump?.cutbackRoundMm != null || noAbutment?.cutbackRoundMm != null) && !site.cutbackRound) {
    throw new Error(`${site.label} 還沒有 cutback 軸面圓潤`);
  }
  if (((stump?.shape === 'cutback' && stump.heightMm != null)
    || (noAbutment?.stumpShape === 'cutback' && noAbutment.stumpHeightMm != null)) && !site.stumpHeight) {
    throw new Error(`${site.label} 的 cutback 支台齒還不能指定高度`);
  }
  if (stump && stump.shape !== 'cutback' && stump.cutbackOcclusalMm != null && !site.stumpTop) {
    throw new Error(`${site.label} 的資料庫支台齒還不能從牙冠最高點指定高度`);
  }
  // Each scan goes out under its REAL extension, because that is all the service reads the
  // format from: until 2026-09-18 this sent everything as <jaw>.stl, so a PLY uploaded here
  // was parsed as STL and the job died at its first stage.
  const inputs = await Promise.all(Object.entries(scans).filter(([, file]) => file)
    .map(async ([jaw, file]) => {
      const format = getFileExtension(file.name);
      if (site.formats.includes(format)) return { jaw, file, format, sentAs: format };
      onStage(`${site.label} 還不能直接讀 .${format}，正在瀏覽器裡轉成 PLY…`);
      const converted = await convertScan(file, 'ply');
      return { jaw, file: converted, format, sentAs: 'ply' };
    }));
  const sent = inputs.map(({ jaw, file, sentAs }) => [jaw, file, sentAs]);

  // Cloudflare caps a request body at 100 MB and cannot be configured past it, so a pair of
  // scans over that limit fails at the edge with a 413 that says nothing about which file
  // was too big. Catch it here while the sizes are still in hand. The local box has no
  // such limit, which is why this is checked per target rather than always.
  // Not checked for the S3 route: the request body there is a couple of hundred bytes of
  // URLs, so the edge cap simply does not apply to it. Nor for the dispatcher, whose scans go
  // up one at a time, gzipped (runViaDispatcher checks each).
  if (site.remote && !site.viaS3 && !site.dispatcher) {
    const totalMb = sent.reduce((sum, [, file]) => sum + file.size, 0) / 1024 / 1024;
    if (totalMb > 95) {
      throw new Error(
        `口掃合計 ${totalMb.toFixed(1)} MB，超過 Cloudflare 的 100 MB 上限，`
        + `無法送到${site.hint}。這一組請改用 S3 那個目標，或用本機 pipeline 測。`,
      );
    }
  }

  const form = new FormData();
  form.append('fdi', String(fdi));
  // Always stated, never inferred: the service refuses a margin_pts it would ignore, and a
  // mode spelled out here is what the job record will say was asked for.
  form.append('mode', mode);
  if (singleArch) form.append('single_arch', 'true');
  if (contralateral) form.append('contralateral', 'true');
  if (noAbutment) {
    form.append('no_abutment', 'true');
    if (noAbutment.stumpHeightMm != null) form.append('stump_height_mm', String(noAbutment.stumpHeightMm));
    if (noAbutment.stumpShoulderMm != null) form.append('stump_shoulder_mm', String(noAbutment.stumpShoulderMm));
    if (libraryShape) {
      form.append('stump_shape', noAbutment.stumpShape);
      if (noAbutment.clearanceMm != null) form.append('stump_clearance_mm', String(noAbutment.clearanceMm));
      if (noAbutment.insertionAxis) form.append('insertion_axis', noAbutment.insertionAxis.join(','));
    }
    if (noAbutment.stumpShape === 'cutback') {
      if (noAbutment.cutbackStyle) form.append('cutback_style', noAbutment.cutbackStyle);
      if (noAbutment.cutbackMm != null) form.append('cutback_mm', String(noAbutment.cutbackMm));
      if (noAbutment.cutbackOcclusalMm != null) form.append('cutback_occlusal_mm', String(noAbutment.cutbackOcclusalMm));
      if (noAbutment.cutbackRoundMm != null) form.append('cutback_round_mm', String(noAbutment.cutbackRoundMm));
      if (noAbutment.cutbackJunctionMm != null) form.append('cutback_junction_mm', String(noAbutment.cutbackJunctionMm));
      if (noAbutment.cutbackBlendMm != null) form.append('cutback_blend_mm', String(noAbutment.cutbackBlendMm));
    }
    appendGingivalDepth(form, noAbutment.gingivalDepth);
  }
  if (mode === PIPELINE_MODES.stump && stump) {
    if (stump.heightMm != null) form.append('stump_height_mm', String(stump.heightMm));
    if (stump.shoulderMm != null) form.append('stump_shoulder_mm', String(stump.shoulderMm));
    if (stump.clearanceMm != null) form.append('stump_clearance_mm', String(stump.clearanceMm));
    if (stump.insertionAxis) form.append('insertion_axis', stump.insertionAxis.join(','));
    if (stump.cutbackOcclusalMm != null) form.append('cutback_occlusal_mm', String(stump.cutbackOcclusalMm));
    if (stump.shape === 'cutback') {
      form.append('stump_shape', 'cutback');
      if (stump.cutbackStyle) form.append('cutback_style', stump.cutbackStyle);
      if (stump.cutbackMm != null) form.append('cutback_mm', String(stump.cutbackMm));
      if (stump.cutbackRoundMm != null) form.append('cutback_round_mm', String(stump.cutbackRoundMm));
      if (stump.cutbackJunctionMm != null) form.append('cutback_junction_mm', String(stump.cutbackJunctionMm));
      if (stump.cutbackBlendMm != null) form.append('cutback_blend_mm', String(stump.cutbackBlendMm));
    }
    appendGingivalDepth(form, stump.gingivalDepth);
    if (stump.tipRadiusMm != null) form.append('stump_tip_radius_mm', String(stump.tipRadiusMm));
    if (stump.lingual) form.append('stump_lingual', stump.lingual);
    if (stump.lingualCrownMinMm != null) form.append('lingual_crown_min_mm', String(stump.lingualCrownMinMm));
    if (stump.heightRef) form.append('stump_height_ref', stump.heightRef);
    if (stump.crownTopMm != null) form.append('stump_crown_top_mm', String(stump.crownTopMm));
    if (stump.crownWallMm != null) form.append('stump_crown_wall_mm', String(stump.crownWallMm));
    if (stump.lean != null) form.append('stump_lean', stump.lean ? 'true' : 'false');
    if (stump.twist != null) form.append('stump_twist', stump.twist ? 'true' : 'false');
    if (stump.mesial) form.append('stump_mesial', stump.mesial);
    // The stump alone (outputs=stump, every mode=stump deployment since 2026-11-18); left out,
    // the service returns the stump and the crown's outer wall over it.
    if (stump.outputs) form.append('outputs', stump.outputs);
  }
  // Not only for the AI margin (2026-12-28): a neighbour listed here gets a crown in the same order, and
  // the pipeline builds this one up to the plane between them -- also with a drawn margin.
  if (allToothFdi.trim()) {
    form.append('all_tooth_numbers', allToothFdi.trim());
  }
  if (ringMode) {
    const blob = marginPts instanceof Blob ? marginPts : new Blob([marginPts], { type: 'text/plain' });
    form.append('margin_pts', blob, `margin_${fdi}.pts`);
  }

  // The crown service's own knobs are query parameters of POST /v1/jobs, not form fields: a
  // crown_model sent in the form would be dropped without a word.
  const query = new URLSearchParams();
  if (crownModel) query.set('crown_model', crownModel);
  if (occlusalClearanceMm != null) query.set('occlusal_clearance', String(occlusalClearanceMm));
  if (occlusalDetail) query.set('occlusal_detail', '1');
  // No crown_model on a pipeline whose default brings the texture (crownDefault, 2026-12-15): an
  // unticked 咬合面細節 has to say so, or the job gets the texture anyway.
  else if (!crownModel && site.crownDefault && mode !== PIPELINE_MODES.marginOnly) query.set('occlusal_detail', '0');

  if (site.dispatcher) {
    const { jobId, view, archiveData, uploadSeconds } = await runViaDispatcher({
      site, form, query, sent, fdi, onStage, timeoutMs,
    });
    return readJobArchive(archiveData, {
      jobId, dispatched: view, mode, fdi, target, site, prepJaw, singleArch, contralateral, crownModel, occlusalDetail, inputs, uploadSeconds,
    });
  }

  let uploadSeconds = 0;
  let s3Keys = [];
  if (site.viaS3) {
    // One prefix per run, so two runs of the same case never race for the same key.
    const prefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    onStage('正在把口掃放上 S3…');
    const startedAt = performance.now();
    // Concurrently: the scans are independent and S3 takes them at once happily.
    const uploaded = await Promise.all(
      sent.map(([jaw, file, ext]) => uploadToS3(file, `${prefix}/${jaw}.${ext}`, timeoutMs).then(result => [jaw, result])),
    );
    uploadSeconds = (performance.now() - startedAt) / 1000;
    s3Keys = uploaded.map(([, result]) => result.key);
    // The pipeline reads the file type from the URL path, which is why the keys above end
    // in the scan's real extension and why nothing here relies on a content type.
    for (const [jaw, result] of uploaded) form.append(`${jaw}_stl_url`, result.get);
    onStage(`S3 上傳完成（${uploadSeconds.toFixed(1)} 秒），正在送出 job…`);
  } else {
    for (const [jaw, file, ext] of sent) form.append(`${jaw}_stl`, file, `${jaw}.${ext}`);
    onStage(`正在上傳${sent.length === 2 ? '上下顎' : '單顎'}口掃到 ${site.label}（${site.hint}）…`);
  }

  const submitUrl = `${base}/v1/jobs${query.toString() ? `?${query}` : ''}`;

  let submitted;
  try {
    submitted = await axios.post(submitUrl, form, { timeout: timeoutMs });
  } catch (error) {
    // Keep the axios error shape for the caller's session-expiry check, with a readable
    // message on top of it.
    error.message = describeHttpError(error);
    throw error;
  } finally {
    // ezai-pipeline fetches the objects *during* the POST, before it answers 202, so by
    // the time control returns here they have been read and nothing will want them again.
    // These are real clinical scans in a shared dev bucket; they do not get left there.
    // Fire and forget -- a failed cleanup must not fail a job that already succeeded.
    if (s3Keys.length) axios.post('/api/s3/cleanup', { keys: s3Keys }).catch(() => {});
  }
  const jobId = submitted.data.job_id;

  const deadline = Date.now() + timeoutMs;
  let job = submitted.data;
  let lastReport = '';

  while (job.status === 'queued' || job.status === 'running') {
    if (Date.now() > deadline) throw new Error(`pipeline job ${jobId} 超過 ${timeoutMs / 1000} 秒未完成`);
    await new Promise(resolve => setTimeout(resolve, pollMs));
    job = (await axios.get(`${base}/v1/jobs/${jobId}`, { timeout: 30000 })).data;

    const report = job.status === 'queued'
      ? `排隊中${job.queue_position != null ? `（前面還有 ${job.queue_position} 筆）` : ''}…`
      : `正在執行：${STAGE_LABELS[job.stage] ?? job.stage ?? '啟動中'}…`;
    if (report !== lastReport) {
      onStage(report);
      lastReport = report;
    }
  }

  if (job.status !== 'succeeded') throw new Error(describeError(job));

  onStage('正在取回結果…');
  const archive = await axios.get(`${base}/v1/jobs/${jobId}/result`, {
    responseType: 'arraybuffer',
    timeout: timeoutMs,
  });
  return readJobArchive(archive.data, {
    jobId, job, mode, fdi, target, site, prepJaw, singleArch, contralateral, crownModel, occlusalDetail, inputs, uploadSeconds,
  });
};

/** GET /health through the same proxy a job would use. Never throws. */
const getPipelineHealth = async (target) => {
  const site = PIPELINE_TARGETS[target];
  if (site.dispatcher) {
    try {
      return summarizeDispatcher(await getDispatcherStatus(), 'crown', site.route);
    } catch (error) {
      return { ok: false, text: `${site.label} 無法使用：${error.message}` };
    }
  }
  try {
    const { data } = await axios.get(`${site.base}/health`, { timeout: 15000 });
    const backends = Object.entries(data.backends ?? {})
      .map(([name, entry]) => `${name} ${entry.reachable ? '✓' : '✗'}`).join(' ');
    return { ok: data.status === 'ok', text: `${site.label}：${data.status} · ${backends}` };
  } catch (error) {
    const status = error.response?.status;
    const body = error.response?.data;
    const detail = body?.status ?? describeHttpError(error);
    return { ok: false, text: `${site.label} 無法使用${status ? `（${status}）` : ''}：${detail}` };
  }
};

export { runPipelineJob, getPipelineHealth, singleArchTargets, PIPELINE_TARGETS, PIPELINE_MODES, CROWN_MODELS, isAnteriorFdi, isPosteriorFdi, contralateralOutcome, occlusalDetailOutcome };
