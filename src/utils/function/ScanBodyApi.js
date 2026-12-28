import {
  createDispatcherJob, deleteDispatcherJob, describeDispatcherFailure, describeDispatcherProgress,
  getDispatcherJob, gzipBlob, uploadToDispatcher,
} from './DispatcherApi';

// The 掃描桿定位 tab's calls (2026-12-14): `mode: scanbody` on the AI dispatcher's test site
// (ai-dispatcher docs/api-v2.md §12), run on a box's ezai-scanbody on the CPU, or a CPU cloud
// container. The jig scan goes to S3 once (gzipped, through this server) and every run on it --
// the rule method, the AI method, a click -- uses that one URL while it is fresh. The answer is
// inline in the job, which is deleted at once.
//
// Its own module, importing only what DispatcherApi.js already exported: Cloudflare keeps
// eztest's .js in browsers for 4 hours, and a cached module without a new export would blank
// the page.

/** The scan body library's classes (ezai-scanbody library/; public/scanbody-library/ has the same files). */
const CLASSES = ['01', '02', '03', '04', 'O_M_M', 'O_R_M'];

const STATUS_LABEL = { confirmed: '確定', needs_review: '要確認', unknown_class: '不認得' };

const WARNING_LABEL = {
  none_found: '沒找到掃描桿',
  fewer_than_expected: '比植體數少',
  more_than_expected: '比植體數多',
  not_confirmed: '有要確認的',
  platform_unknown: '平台偏移未知：位置是模型原點',
  ai_found_none: 'AI 沒找到，改用規則版',
  axis_reversed: '軸向可能反了',
};

const MAX_GZ = 94 * 1024 * 1024;
// An upload URL the dispatcher signs is good for an hour; use one for 40 minutes at most.
const URL_FRESH_MS = 40 * 60 * 1000;

let uploaded = null;   // { file, at, promise }: the one in flight is shared (rule and AI at once)

/** The jig on S3, once per file (and again when its URL is getting old). Resolves { url, seconds }. */
const jigUrl = (file, onStage) => {
  if (uploaded?.file === file && Date.now() - uploaded.at < URL_FRESH_MS) {
    return uploaded.promise.then(({ url }) => ({ url, seconds: 0 }));
  }
  const promise = (async () => {
    onStage('正在壓縮掃描（gzip）並經這台主機放上 S3…');
    const startedAt = performance.now();
    const packed = await gzipBlob(file);
    if (packed.size > MAX_GZ) {
      throw new Error(`掃描壓縮後仍有 ${(packed.size / 1048576).toFixed(0)} MB，超過 Cloudflare 的 100 MB 上限`);
    }
    const { get_url: url } = await uploadToDispatcher(packed, 'jig.stl.gz');
    return { url, seconds: (performance.now() - startedAt) / 1000 };
  })();
  uploaded = { file, at: Date.now(), promise };
  promise.catch(() => {
    if (uploaded?.promise === promise) uploaded = null;
  });
  return promise;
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
 * One run. `method` rule / ai; `seed` a click ({ point, normal }) for one answer at that place.
 * Resolves { view, result, uploadSeconds, totalSeconds }.
 */
const runScanBody = async ({
  file, method = 'ai', expected, classes, seed, route = 'auto', onStage = () => {}, timeoutMs = 3 * 60 * 1000,
}) => {
  const startedAt = performance.now();
  const { url, seconds: uploadSeconds } = await jigUrl(file, onStage);
  const params = { method };
  if (expected) params.expected = expected;
  if (classes?.length) params.classes = classes.join(',');
  if (seed) params.seed = [...seed.point, ...seed.normal].map(v => Number(v).toFixed(4)).join(',');
  onStage(`送出（${method === 'ai' ? 'AI 版' : seed ? '點選' : '規則版'}）…`);
  // The AI method takes 2-4 s, and a cloud container's first boot after a deploy about half a
  // minute.
  let view = await createDispatcherJob({ mode: 'scanbody', route, inputs: { scans: [url] }, params, deadline_s: 120 });
  try {
    view = await waitForJob(view, { route, timeoutMs, onStage });
  } finally {
    deleteDispatcherJob(view.id);
  }
  if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));
  return { view, result: view.result ?? {}, uploadSeconds, totalSeconds: (performance.now() - startedAt) / 1000 };
};

const sub = (a, b) => a.map((v, i) => v - b[i]);
const norm = a => Math.hypot(...a);
const angleDeg = (a, b) => {
  const cos = a.reduce((sum, v, i) => sum + v * b[i], 0) / (norm(a) * norm(b) || 1);
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
};

/**
 * The rule and AI answers paired by place: each rule scan body with the nearest AI one within
 * `within` mm. Rows { rule, ai, distance, angle } (one side null when the other has no partner).
 */
const pairRuns = (rule = [], ai = [], within = 3) => {
  const free = new Set(ai.map((_, i) => i));
  const rows = rule.map(body => {
    let best = -1;
    let bestDistance = Infinity;
    for (const i of free) {
      const distance = norm(sub(body.implant_position, ai[i].implant_position));
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    }
    if (best < 0 || bestDistance > within) return { rule: body, ai: null };
    free.delete(best);
    return {
      rule: body, ai: ai[best], distance: bestDistance, angle: angleDeg(body.implant_axis, ai[best].implant_axis),
    };
  });
  for (const i of free) rows.push({ rule: null, ai: ai[i] });
  return rows;
};

export { CLASSES, STATUS_LABEL, WARNING_LABEL, pairRuns, runScanBody };
