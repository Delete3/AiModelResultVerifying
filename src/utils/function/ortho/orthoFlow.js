import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';

import {
  boxLabel, createDispatcherJob, deleteDispatcherJob, describeDispatcherFailure, getDispatcherJob,
  getDispatcherStatus, summarizeDispatcher, uploadToDispatcher,
} from '../DispatcherApi';
import {
  deleteToothRootJob, fetchToothRootArchive, fetchToothRootFile, getToothRootHealth, rerunToothRootRoots,
  submitToothRootJob, waitForToothRootJob,
} from '../ToothRootApi';
import {
  bundleScanFile, decodeTrimp, deleteV2Job, fetchV2Bundle, getV2Health, readV2Bundle,
  submitV2Job, waitForV2Job,
} from '../ToothSsmV2Api';
import { zipFiles } from '../../tool/StlZip';
import { OrthoCancelled, OrthoError, explain } from './orthoErrors';
import {
  JAWS, JAW_NAME, encodeTrimp, inBite, labelsFromVertices, packScan, readScan, teethOfLabels, triBlob, weld,
} from './orthoScan';

// The AI分牙・排牙 tab's flow (2026-12-22): 分牙 -> 生成牙根 -> 排牙, each step by the method chosen for it.
//
//   分牙      tooth_ssm (API v2 `segment`), ToothRoot (its own service, Chiayi only) or TSegNet (the
//             company's crown separation, the dispatcher's `mode: segment`)
//   生成牙根  tooth_ssm (`generate`) or ToothRoot's long roots
//   排牙      tooth_ssm (`align`)
//
// How one method's answer reaches another's step:
//   tooth_ssm after itself        its result bundle ("job:<id>", or the bundle again once that is old);
//                                 steps that follow each other are one job
//   tooth_ssm after the others    the scan and a label per face of it (TRIMP); with ToothRoot's teeth, a
//                                 bundle of scan, labels and teeth made here
//   ToothRoot's roots             only after ToothRoot's own segmentation. Its API takes scans and always
//                                 segments them itself, so no other method's labels can reach it.
// A combination that does not go is refused (blockOf) and said so; no step is ever done by another
// method than the one chosen.

const STEPS = ['segment', 'roots', 'align'];
const STEP_TITLE = { segment: '分牙', roots: '生成牙根', align: '排牙' };
const SSM_STEP = { segment: 'segment', roots: 'generate', align: 'align' };
const METHOD_NAME = { toothssm: 'tooth_ssm', toothroot: 'ToothRoot', tsegnet: 'TSegNet', crowns: '牙冠 zip' };

// Where a step runs: the dispatcher chooses, or one box. ToothRoot is on the Chiayi box alone.
const HOSTS = { auto: '自動（分派器）', 95: '嘉義 5090', 101: '台中 5080' };
const SSM_TARGET = { auto: 'dispatcher', 95: 'rtx5090', 101: 'z790' };
const TOOTHROOT_TARGET = 'rtx5090';
const hostOf = (method, host) => (method === 'toothroot' ? '95' : host);

const DEFAULT_CHOICE = {
  segment: 'toothssm',
  roots: 'toothssm',              // toothssm | toothroot | none (arrange the crowns as they are)
  until: 'align',                 // the last step to do
  host: 'auto',
  // tooth_ssm generate
  crown: 'fit', root: 'virtual', res: 128, fast_roots: true,
  // ToothRoot
  swap: 'auto', longRes: 128,
  // tooth_ssm align
  arranged: false, fixedTeeth: [], frame: null,
};

/** A step that failed, for the alert's title: 「分牙（ToothRoot，嘉義 5090）」. */
const whereOf = (step, method, host) => `${STEP_TITLE[step]}（${METHOD_NAME[method]}${host === 'auto' ? '' : `，${HOSTS[host]}`}）`;

/** Why a choice cannot be run: { step, text } or null. */
const blockOf = choice => {
  const does = step => STEPS.indexOf(step) <= STEPS.indexOf(choice.until);
  if (does('roots') && choice.roots === 'toothroot' && choice.segment !== 'toothroot') {
    return {
      step: 'roots',
      kind: 'roots-need-toothroot',
      text: `ToothRoot 的長牙根只能接在 ToothRoot 自己的分牙後面：它的服務只收口掃、一定自己分牙，接不了 ${METHOD_NAME[choice.segment]} 的分牙結果。`,
    };
  }
  if (choice.until === 'align' && choice.roots === 'toothssm' && choice.root === 'none') {
    return { step: 'roots', text: '牙根形狀選了「只要牙冠」，這樣不能排牙。改選牙根形狀，或只做到「生成牙根」。' };
  }
  return null;
};

// --- what a result was made from ------------------------------------------------------------------

const scanIds = scans => JAWS.map(jaw => scans[jaw]?.id ?? 0).join('+');
/** The settings that change each step's answer (the host does not: it changes only where and how fast). */
const segmentKey = (scans, choice) => [scanIds(scans), choice.segment, choice.segment === 'toothroot' ? choice.swap : ''].join('|');
const rootsKey = (scans, choice) => [segmentKey(scans, choice), choice.roots,
  ...(choice.roots === 'toothssm' ? [choice.crown, choice.root, choice.res, choice.fast_roots]
    : choice.roots === 'toothroot' ? [choice.longRes] : [])].join('|');
const alignKey = (scans, choice) => [rootsKey(scans, choice), choice.arranged, choice.fixedTeeth.join(','),
  JSON.stringify(choice.frame)].join('|');

/** The steps a run would do now and the ones whose result it would reuse. `have`: { segs, roots, plan }. */
const planRun = (scans, choice, have, { redo = false } = {}) => {
  const wanted = STEPS.slice(0, STEPS.indexOf(choice.until) + 1).filter(s => s !== 'roots' || choice.roots !== 'none');
  const fits = {
    segment: have.segs[choice.segment]?.key === segmentKey(scans, choice),
    roots: have.roots?.key === rootsKey(scans, choice),
    align: have.plan?.key === alignKey(scans, choice),
  };
  const todo = [];
  for (const step of wanted) if (redo || todo.length || !fits[step]) todo.push(step);
  return { todo, reused: wanted.filter(s => !todo.includes(s)) };
};

// --- jobs -----------------------------------------------------------------------------------------

// Every job made here, deleted when its scans go: they are a patient's, and each service would keep
// them for hours otherwise.
const made = [];
const forgetJobs = () => {
  for (const drop of made.splice(0)) drop();
};

const REF_KEEPS_MS = 30 * 60 * 1000;
const progressText = s => {
  const on = s.where ? `${boxLabel(s.where)}：` : '';
  if (s.state === 'queued') return `排隊中${s.predicted != null ? `，約 ${Math.round(s.predicted)} 秒後做完` : s.queuePosition ? `，前面還有 ${s.queuePosition} 筆` : ''}…`;
  if (s.state === 'starting') return `${on}取檔案…`;
  if (s.waitingFor) return `${on}等同一張顯示卡上的其他工作…`;
  if (s.progress && s.progress.done >= s.progress.total) return `${on}牙齒都生成了，正在收尾…`;
  return `${on}計算中${s.progress ? `（${s.progress.done} / ${s.progress.total} 顆）` : ''}…`;
};

/** One tooth_ssm v2 job, start to bundle. Resolves { chain, bundle, status, run }. */
const runSsm = async ({ target, steps, params, parts, ref, signal, onStep }) => {
  const startedAt = performance.now();
  const say = (text, extra) => onStep(steps[0], { text, ...extra });
  const submitted = await submitV2Job({ target, steps: steps.map(s => SSM_STEP[s]), params, parts, ref, onStage: say });
  const drop = () => deleteV2Job(target, submitted.id);
  made.push(drop);
  const status = await waitForV2Job(target, submitted.id, {
    onUpdate: s => {
      if (signal.cancelled) {
        drop();
        throw new OrthoCancelled();
      }
      const at = steps.find(step => SSM_STEP[step] === s.step) ?? steps[0];
      onStep(at, { text: progressText(s), percent: s.progress ? Math.round((100 * s.progress.done) / s.progress.total) : null });
    },
  });
  const wall = (performance.now() - startedAt) / 1000;
  if (status.state !== 'succeeded') throw new Error([status.error ?? status.state, status.logTail].filter(Boolean).join('\n\n'));
  onStep(steps.at(-1), { text: '取回結果…' });
  const t1 = performance.now();
  const buffer = await fetchV2Bundle(target, submitted.id);
  const bundle = await readV2Bundle(buffer);
  const seconds = status.summary?.steps_s ?? {};
  return {
    bundle,
    chain: { target, id: submitted.id, at: Date.now(), buffer, bundle },
    status,
    run: {
      steps, method: 'toothssm', id: submitted.id, host: boxLabel(status.where), attempts: status.attempts,
      version: bundle.manifest?.version,
      upload: submitted.uploadSeconds, sentMb: submitted.sentBytes / 1048576,
      queued: status.timings?.queued_s ?? null,
      service: Object.values(seconds).reduce((a, b) => a + b, 0) || null,
      download: (performance.now() - t1) / 1000, mb: buffer.byteLength / 1048576,
      total: wall + (performance.now() - t1) / 1000,
    },
    seconds: { segment: seconds.segment, roots: seconds.generate, align: seconds.align },
  };
};

/** The scans as v2 inputs, and their labels when a segmentation is given. */
const scanParts = async (scans, seg = null) => {
  const parts = [];
  for (const jaw of JAWS) {
    if (!scans[jaw] || (seg && !seg.labels[jaw])) continue;
    parts.push({ name: `${jaw}.scan`, file: `${jaw}.tri.gz`, blob: await packScan(scans[jaw]), uploads: scans[jaw].uploads });
    if (seg) parts.push({ name: `${jaw}.labels`, file: `${jaw}.trimp`, blob: await encodeTrimp(scans[jaw].mesh, seg.labels[jaw], jaw) });
  }
  return parts;
};

const zipPart = async entries => ({ name: 'bundle', file: 'bundle.zip', blob: await zipFiles(entries) });
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());

/**
 * What the steps after a segmentation start from: { ref } or { parts }. Whole teeth in what is sent are
 * made anew by 生成牙根, but are what 排牙 moves, so they go along only when they are the ones chosen.
 */
const ssmInputs = async ({ steps, scans, seg, roots, target }) => {
  const teeth = roots?.teeth.length > 0;
  const chain = roots?.chain ?? seg.chain;
  if (chain && (teeth || steps.includes('roots') || !chain.bundle.teeth.length)) {
    if (chain.target === target && Date.now() - chain.at < REF_KEEPS_MS) return { ref: chain.id };
    return { parts: [{ name: 'bundle', file: 'bundle.zip', blob: new Blob([chain.buffer]) }] };
  }
  if (chain) {
    // its bundle has whole teeth and the arrangement is to be of the crowns: the bundle without them
    const names = chain.bundle.names.filter(name => /^(scan|labels|internal)\//.test(name));
    return { parts: [await zipPart(await Promise.all(names.map(async name => ({ name, data: await chain.bundle.read(name) }))))] };
  }
  if (!teeth) return { parts: await scanParts(scans, seg) };
  const entries = [];
  for (const jaw of JAWS) {
    if (!seg.labels[jaw]) continue;
    entries.push({ name: `scan/${jaw}.tri.gz`, data: await bytesOf(await packScan(scans[jaw])) });
    entries.push({ name: `labels/${jaw}.trimp`, data: await bytesOf(await encodeTrimp(scans[jaw].mesh, seg.labels[jaw], jaw)) });
  }
  for (const tooth of roots.teeth) {
    entries.push({ name: `teeth/${tooth.jaw}/${tooth.fdi}.tri`, data: await bytesOf(triBlob(weld(tooth.geometry))) });
  }
  return { parts: [await zipPart(entries)] };
};

const issuesOf = status => {
  const issues = status.summary?.issues ?? [];
  const rest = [...(status.summary?.warnings ?? []), ...(status.warnings ?? [])]
    .filter(w => !(issues.length && /^\[(seg|gen|input|align)\./.test(w)));
  return [...issues.map(i => ({ level: i.level, text: `${i.jaw ? `${JAW_NAME[i.jaw]} ` : ''}${i.message}`, code: i.code })),
    ...rest.map(text => ({ level: 'warning', text }))];
};

/** Per-face labels as a segmentation result: the teeth measured here, the same way for every method. */
const segmentation = (scans, labels, rest) => {
  const teeth = {};
  const unnumbered = {};
  for (const jaw of JAWS) if (labels[jaw]) ({ teeth: teeth[jaw], unnumbered: unnumbered[jaw] } = teethOfLabels(scans[jaw].mesh, labels[jaw]));
  return { labels, teeth, unnumbered, unsure: [], issues: [], ...rest };
};

const checkLabels = (scans, labels) => {
  for (const jaw of JAWS) {
    if (labels[jaw] && labels[jaw].length !== scans[jaw].faces) {
      throw new OrthoError(`${JAW_NAME[jaw]}的標記有 ${labels[jaw].length} 個，口掃有 ${scans[jaw].faces} 個面，對不起來`);
    }
  }
};

// --- TSegNet --------------------------------------------------------------------------------------

const tsegIssue = w => {
  const jaw = JAW_NAME[w.jaw] ?? '';
  if (w.code === 'number_unsure') return null;      // marked tooth by tooth
  if (w.code === 'arch_mismatch') return `上下顎可能放錯格：AI 判斷和放的那一格不同（${w.message}）。編號照放的那一格給，放錯時整排都不對`;
  if (w.code === 'same_jaw') return `兩份口掃看起來是同一顎（${w.message}）`;
  if (w.code === 'few_teeth') return `${jaw}找到的牙很少，請確認口掃完整、上下顎沒有放反`;
  return w.message ?? String(w);
};

const runTsegnet = async ({ scans, host, signal, onStep }) => {
  const say = text => onStep('segment', { text });
  const startedAt = performance.now();
  const parts = await scanParts(scans);
  let sent = 0;
  say('上傳口掃…');
  const urls = await Promise.all(parts.map(async part => {
    const known = part.uploads[part.file];
    if (known && Date.now() - known.at < REF_KEEPS_MS) return known.url;
    sent += part.blob.size;
    const { get_url: url } = await uploadToDispatcher(part.blob, part.file);
    part.uploads[part.file] = { url, at: Date.now() };
    return url;
  }));
  const upload = (performance.now() - startedAt) / 1000;
  let view = await createDispatcherJob({
    mode: 'segment', route: host, deadline_s: 120,
    inputs: Object.fromEntries(parts.map((part, i) => [`${part.name.split('.')[0]}_stl_url`, urls[i]])),
  });
  try {
    while (view.status === 'queued' || view.status === 'running') {
      if (signal.cancelled) throw new OrthoCancelled();
      if (performance.now() - startedAt > 180000) throw new Error('超過 180 秒沒有完成');
      say(view.status === 'queued' ? '排隊中…' : `${boxLabel(view.where)}：計算中…`);
      view = await getDispatcherJob(view.id, 10);
    }
  } finally {
    deleteDispatcherJob(view.id);
  }
  if (view.status !== 'succeeded') throw new Error(describeDispatcherFailure(view));
  const { result } = view;
  const labels = {};
  const unsure = [];
  for (const jaw of JAWS) {
    if (!scans[jaw]) continue;
    const got = result.jaws?.[jaw];
    if (!got) throw new Error(`結果裡沒有${JAW_NAME[jaw]}`);
    labels[jaw] = await decodeTrimp(Uint8Array.from(atob(got.labels), c => c.charCodeAt(0)));
    unsure.push(...got.teeth.filter(t => t.unsure).map(t => t.fdi));
  }
  checkLabels(scans, labels);
  return segmentation(scans, labels, {
    method: 'tsegnet',
    unsure,
    issues: (result.warnings ?? []).map(tsegIssue).filter(Boolean).map(text => ({ level: 'warning', text })),
    seconds: result.timing?.total_s ?? null,
    run: {
      steps: ['segment'], method: 'tsegnet', id: view.id, host: boxLabel(view.where), attempts: view.attempts, version: result.model,
      upload, sentMb: sent / 1048576, queued: view.timings?.queued_s ?? null, service: result.timing?.total_s ?? null,
      total: (performance.now() - startedAt) / 1000,
    },
  });
};

// --- ToothRoot ------------------------------------------------------------------------------------

/** ToothRoot's warnings (English) in Chinese; the swap has its own message. */
const toothRootIssue = text => {
  const jaw = JAW_NAME[text.split(':')[0]];
  if (/wrong way round/.test(text)) return null;
  if (jaw && /sigma/.test(text)) return `${jaw}：擺正的誤差估計 ${text.match(/sigma ([\d.]+)/)?.[1]} mm（超過 1.3），編號可能整排錯位，請檢查`;
  if (jaw && /no flip/.test(text)) return `${jaw}：模型不認為這是${jaw}，請檢查有沒有放錯格、編號對不對`;
  if (jaw && /only \d+ teeth/.test(text)) return `${jaw}只找到 ${text.match(/only (\d+)/)[1]} 顆牙；少於 4 顆時這一顎不生成牙根`;
  return text;
};

/** numpy's .npy of integers, as numbers. */
const readNpy = buffer => {
  const view = new DataView(buffer);
  const at = view.getUint8(6) === 1 ? 10 + view.getUint16(8, true) : 12 + view.getUint32(8, true);
  const [, kind, size] = new TextDecoder().decode(new Uint8Array(buffer, 0, at)).match(/'descr': '[<|]([iu])(\d)'/) ?? [];
  if (!kind) throw new Error('ToothRoot 的編號檔（.npy）格式看不懂');
  const bytes = Number(size);
  const out = new Int16Array((buffer.byteLength - at) / bytes);
  // FDI numbers fit the low 16 bits of any little-endian integer
  for (let i = 0; i < out.length; i++) out[i] = bytes === 1 ? view.getUint8(at + i) : view.getInt16(at + i * bytes, true);
  return out;
};

/** Fetch with a small pool: two dozen teeth at once through one proxy is no faster. */
const pooled = async (tasks, size = 6) => {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, async () => {
    while (next < tasks.length) await tasks[next++]();
  }));
};

const followToothRoot = (id, { signal, onStep, first }) => waitForToothRootJob(TOOTHROOT_TARGET, id, {
  onUpdate: job => {
    if (signal.cancelled) throw new OrthoCancelled();
    const p = job.progress;
    if (job.state === 'queued') onStep(first, { text: `排隊中${job.queue_position ? `，前面還有 ${job.queue_position} 筆` : ''}…` });
    else if (job.state === 'segmenting') onStep('segment', { text: '嘉義 5090：計算中…' });
    else if (job.state === 'generating') {
      onStep('roots', { text: `嘉義 5090：計算中${p ? `（${p.teeth_done} / ${p.teeth_total} 顆）` : ''}…`,
        percent: p?.teeth_total ? Math.round((100 * p.teeth_done) / p.teeth_total) : null });
    }
  },
});

const toothRootTeeth = async (id, job, { signal, onStep }) => {
  const rows = JAWS.flatMap(jaw => (job.teeth?.[jaw] ?? []).map(row => ({ jaw, ...row })));
  const good = rows.filter(row => row.ok);
  const teeth = [];
  await pooled(good.map(row => async () => {
    if (signal.cancelled) throw new OrthoCancelled();
    const geometry = new PLYLoader().parse(await fetchToothRootFile(TOOTHROOT_TARGET, id, `roots/${row.jaw}/tooth_${row.fdi}.ply`));
    teeth.push({ jaw: row.jaw, fdi: row.fdi, geometry, fit: row.crown_fit_p90_mm, length: row.length_mm, closed: row.watertight });
    onStep('roots', { text: `取回牙齒（${teeth.length} / ${good.length}）…` });
  }));
  const failed = rows.filter(row => !row.ok).map(row => row.fdi);
  return {
    teeth: teeth.sort((a, b) => a.fdi - b.fdi),
    failed,
    issues: failed.length ? [{ level: 'warning', text: `這些牙沒有生成牙根：${failed.join('、')}（那一顎少於 4 顆，或生成失敗）` }] : [],
  };
};

/** ToothRoot from the scans: its segmentation, and its roots in the same job when `withRoots`. */
const runToothRoot = async ({ scans, choice, withRoots, signal, onStep }) => {
  const startedAt = performance.now();
  const packed = {};
  for (const jaw of JAWS) packed[jaw] = scans[jaw] ? await packScan(scans[jaw]) : null;
  const { jobId, uploadSeconds, sentBytes } = await submitToothRootJob({
    target: TOOTHROOT_TARGET, scans: packed, roots: withRoots, res: choice.longRes, swap: choice.swap,
    onStage: text => onStep('segment', { text }),
  });
  made.push(() => deleteToothRootJob(TOOTHROOT_TARGET, jobId));
  const job = await followToothRoot(jobId, { signal, onStep, first: 'segment' });
  onStep(withRoots ? 'roots' : 'segment', { text: '取回結果…' });
  // its `upper` is the file it took for the upper jaw, whichever slot that came from
  const swapped = Boolean(job.summary.swap?.swapped);
  const own = swapped ? { upper: scans.lower, lower: scans.upper } : scans;
  const labels = {};
  for (const jaw of JAWS) {
    if (!job.summary[jaw]) continue;
    const [ply, npy] = await Promise.all([`${jaw}_seg.ply`, `${jaw}_fdi.npy`]
      .map(name => fetchToothRootFile(TOOTHROOT_TARGET, jobId, `segmentation/${name}`)));
    const vertices = new PLYLoader().parse(ply).getAttribute('position');
    const read = labelsFromVertices(own[jaw].mesh, vertices.array, readNpy(npy), job.summary[jaw].fdi);
    if (read.missing > 0.02 * (own[jaw].mesh.position.length / 3)) {
      throw new OrthoError(`${JAW_NAME[jaw]}：ToothRoot 的結果和口掃對不起來（${read.missing} 個頂點找不到）`);
    }
    labels[jaw] = read.labels;
  }
  const run = {
    steps: withRoots ? ['segment', 'roots'] : ['segment'], method: 'toothroot', id: jobId, host: '嘉義 5090',
    upload: uploadSeconds, sentMb: sentBytes / 1048576, queued: null,
    service: (job.timings?.segment_s ?? 0) + (withRoots ? job.timings?.roots_s ?? 0 : 0) || null,
  };
  const seg = segmentation(own, labels, {
    method: 'toothroot',
    issues: (job.warnings ?? []).map(toothRootIssue).filter(Boolean).map(text => ({ level: 'warning', text })),
    seconds: job.timings?.segment_s ?? null,
    toothRoot: { id: jobId, summary: job.summary },
    run,
  });
  const roots = withRoots ? {
    method: 'toothroot', ...(await toothRootTeeth(jobId, job, { signal, onStep })),
    seconds: job.timings?.roots_s ?? null, toothRoot: { id: jobId }, run,
  } : null;
  run.total = (performance.now() - startedAt) / 1000;
  return { seg, roots, scans: own, swapped };
};

/** ToothRoot's roots again, or for the first time, on its own earlier segmentation. */
const rerunToothRoot = async ({ seg, choice, signal, onStep }) => {
  const startedAt = performance.now();
  const { id } = seg.toothRoot;
  onStep('roots', { text: '送出工作…' });
  try {
    await rerunToothRootRoots(TOOTHROOT_TARGET, id, { res: choice.longRes });
  } catch (e) {
    if (/\b404\b/.test(e.message)) throw new OrthoError('ToothRoot 的分牙結果已經過期（主機只留 2 小時）。按「全部重做」重新分牙');
    throw e;
  }
  const job = await followToothRoot(id, { signal, onStep, first: 'roots' });
  const got = await toothRootTeeth(id, job, { signal, onStep });
  return {
    method: 'toothroot', ...got, seconds: job.timings?.roots_s ?? null, toothRoot: { id },
    run: { steps: ['roots'], method: 'toothroot', id, host: '嘉義 5090', queued: null, service: job.timings?.roots_s ?? null,
      total: (performance.now() - startedAt) / 1000 },
  };
};

// --- the flow -------------------------------------------------------------------------------------

const ssmParams = (steps, choice) => {
  const params = {};
  if (steps.includes('roots')) {
    for (const key of ['crown', 'root', 'res', 'fast_roots']) if (choice[key] !== DEFAULT_CHOICE[key]) params[key] = choice[key];
  }
  if (steps.includes('align')) {
    if (choice.arranged) params.arranged = true;
    if (choice.fixedTeeth.length) params.fixed_teeth = choice.fixedTeeth;
    if (choice.frame) Object.assign(params, { occlusal_up: choice.frame.up, occlusal_forward: choice.frame.forward });
  }
  return params;
};

/**
 * Do the steps `todo` (planRun's), in order, each by its chosen method; tooth_ssm's that follow each
 * other as one job. `have` is what earlier runs left. `on`:
 *   step(step, { text, percent })     where it is
 *   seg(seg) roots(roots) plan(plan)  a step's result, as soon as there is one
 *   swapped(scans)                    ToothRoot found the two jaws in each other's slots
 * A failure is thrown as { step, at, error }.
 */
const runFlow = async ({ scans: given, choice, todo, have, signal, on }) => {
  let scans = given;
  let seg = todo.includes('segment') ? null : have.segs[choice.segment];
  let roots = todo.includes('roots') || choice.roots === 'none' ? null : have.roots;
  const target = SSM_TARGET[choice.host];
  const left = [...todo];
  let current = left[0];
  const onStep = (step, update) => {
    current = step;
    on.step(step, update);
  };
  const methodOf = step => (step === 'align' ? 'toothssm' : choice[step]);

  try {
    while (left.length) {
      if (signal.cancelled) throw new OrthoCancelled();
      current = left[0];
      const step = left[0];
      const toothless = step !== 'segment' && JAWS.find(jaw => seg?.teeth[jaw]?.length === 0);
      if (toothless) {
        throw new OrthoError(`${METHOD_NAME[seg.method]} 在${JAW_NAME[toothless]}一顆牙都沒分出來，不能接著做。確認這份口掃是完整的一顎，或改用別的分牙方法。`);
      }
      if (step === 'align' && roots && !roots.teeth.length) throw new OrthoError('一顆整顆牙都沒生成出來，不能排牙。看看分牙對不對，或改用別的方法。');
      const method = methodOf(step);
      if (method === 'tsegnet') {
        left.shift();
        seg = { ...(await runTsegnet({ scans, host: choice.host, signal, onStep })), key: segmentKey(scans, choice) };
        on.seg(seg);
      } else if (method === 'toothroot' && step === 'segment') {
        const withRoots = left[1] === 'roots' && choice.roots === 'toothroot';
        left.splice(0, withRoots ? 2 : 1);
        const got = await runToothRoot({ scans, choice, withRoots, signal, onStep });
        if (got.swapped) {
          ({ scans } = got);
          on.swapped(scans);
        }
        seg = { ...got.seg, key: segmentKey(scans, choice) };
        on.seg(seg);
        if (got.roots) {
          roots = { ...got.roots, key: rootsKey(scans, choice) };
          on.roots(roots);
        }
      } else if (method === 'toothroot') {
        left.shift();
        roots = { ...(await rerunToothRoot({ seg, choice, signal, onStep })), key: rootsKey(scans, choice) };
        on.roots(roots);
      } else {
        const steps = [];
        while (left.length && methodOf(left[0]) === 'toothssm') steps.push(left.shift());
        // the two jaws have to bite for an arrangement; only tooth_ssm's own segmentation puts them so
        if (steps.includes('align') && seg && !seg.chain && seg.labels.upper && seg.labels.lower && !inBite(scans, seg.labels)) {
          current = 'align';
          throw new OrthoError(`上下顎的口掃朝同一邊，沒有在咬合位置，不能排牙。分牙改用 tooth_ssm（會自動擺到咬合），或匯出咬合位置的口掃。${
            METHOD_NAME[seg.method]} 的分牙結果還在。`);
        }
        const inputs = steps[0] === 'segment' ? { parts: await scanParts(scans) }
          : await ssmInputs({ steps, scans, seg, roots, target });
        const got = await runSsm({ target, steps, params: ssmParams(steps, choice), ...inputs, signal, onStep });
        const { bundle, chain, run, seconds } = got;
        let issues = issuesOf(got.status);
        const takeIssues = () => {
          const mine = issues;
          issues = [];
          return mine;
        };
        if (steps.includes('segment')) {
          checkLabels(scans, bundle.labels);
          seg = segmentation(scans, bundle.labels, { method: 'toothssm', chain, run, seconds: seconds.segment, issues: takeIssues(),
            key: segmentKey(scans, choice) });
          on.seg(seg);
        }
        if (steps.includes('roots')) {
          roots = { method: 'toothssm', teeth: bundle.teeth, axes: bundle.axes, chain, run, seconds: seconds.roots, issues: takeIssues(),
            key: rootsKey(scans, choice) };
          on.roots(roots);
        }
        if (steps.includes('align')) {
          on.plan({ method: 'toothssm', plan: bundle.plan, chain, run, seconds: seconds.align, issues: takeIssues(), key: alignKey(scans, choice),
            // what the matrices move, for drawing and saving
            seg, roots });
        }
      }
    }
  } catch (error) {
    if (error instanceof OrthoCancelled) throw error;
    const method = methodOf(current);
    throw Object.assign(new Error(error.message), {
      step: current,
      explained: explain(error, whereOf(current, method, hostOf(method, choice.host))),
    });
  }
};

/** 排牙 alone on a zip of crowns already apart. Resolves { scans, seg, plan }: the service's merged scans. */
const runCrowns = async ({ file, choice, signal, onStep }) => {
  try {
    const got = await runSsm({
      target: SSM_TARGET[choice.host], steps: ['align'], params: ssmParams(['align'], choice),
      parts: [{ name: 'crowns', file: 'crowns.zip', blob: file }], signal, onStep,
    });
    const scans = { upper: null, lower: null };
    for (const jaw of JAWS) {
      const scan = await bundleScanFile(got.bundle, jaw);
      if (scan) scans[jaw] = await readScan(scan);
    }
    checkLabels(scans, got.bundle.labels);
    const seg = segmentation(scans, got.bundle.labels, { method: 'crowns', chain: got.chain, run: got.run, seconds: null, key: null });
    return {
      scans, seg,
      plan: { method: 'toothssm', plan: got.bundle.plan, chain: got.chain, run: got.run, seconds: got.seconds.align, issues: issuesOf(got.status),
        key: null, seg, roots: null },
    };
  } catch (error) {
    if (error instanceof OrthoCancelled) throw error;
    throw Object.assign(new Error(error.message), {
      step: 'align', explained: explain(error, whereOf('align', 'toothssm', choice.host)),
    });
  }
};

// --- are the services there -----------------------------------------------------------------------

/** Each method's service on the chosen host: { toothssm, toothroot, tsegnet }, each { ok, text }. */
const checkServices = async host => {
  const ask = async fn => {
    try {
      return await fn();
    } catch (e) {
      const { reason, detail } = explain(e);
      return { ok: false, text: `${reason}（${detail}）` };
    }
  };
  const [toothssm, toothroot, tsegnet] = await Promise.all([
    ask(() => getV2Health(SSM_TARGET[host])),
    ask(async () => {
      const h = await getToothRootHealth(TOOTHROOT_TARGET);
      const missing = Object.entries(h.checkpoints ?? {}).filter(([, there]) => !there).map(([name]) => name);
      return {
        ok: h.status === 'ok' && h.cuda !== false && !missing.length,
        text: `嘉義 5090 · ${h.gpu ?? 'GPU 無法使用'} · 排隊 ${h.queue}${missing.length ? ` · 缺模型檔 ${missing.join('、')}` : ''}${h.error ? ` · ${h.error}` : ''}`,
      };
    }),
    ask(async () => {
      const status = await getDispatcherStatus();
      const { text } = summarizeDispatcher(status, 'crownseg');
      // boxes only: this service has no cloud container
      const ok = Object.entries(status.workers ?? {}).some(([box, w]) => (host === 'auto' || host === box) && w.state === 'ready' && w.services?.crownseg);
      return { ok, text: text.replaceAll('crownseg', '').replace(/ · 雲端[^·]*(?= · )/, '') };
    }),
  ]);
  // options a box does not take that this page never sends
  toothssm.text = toothssm.text.replace(/，沒有 [^（）·]*/g, '');
  return { toothssm, toothroot, tsegnet };
};

const fetchArchive = id => fetchToothRootArchive(TOOTHROOT_TARGET, id);

export {
  DEFAULT_CHOICE, HOSTS, METHOD_NAME, STEPS, STEP_TITLE, blockOf, checkServices, fetchArchive, forgetJobs, hostOf,
  planRun, runCrowns, runFlow, segmentKey,
};
