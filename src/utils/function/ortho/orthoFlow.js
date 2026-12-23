import { boxLabel, getDispatcherStatus } from '../DispatcherApi';
import { bundleScanFile, deleteV2Job, fetchV2Bundle, getV2Health, readV2Bundle, submitV2Job, waitForV2Job } from '../ToothSsmV2Api';
import { zipFiles } from '../../tool/StlZip';
import { OrthoCancelled, OrthoError, explain } from './orthoErrors';
import { JAWS, JAW_NAME, packScan, readScan, teethOfLabels } from './orthoScan';

// The AI分牙・排牙 tab's flow (2026-12-22): 分牙 -> 生成牙根 -> 排牙, each step by the method chosen for it.
//
//   分牙      tooth_ssm (default), ToothRoot or TSegNet (the company's crown separation)
//   生成牙根  tooth_ssm's virtual roots (default), or ToothRoot's long ones
//   排牙      tooth_ssm
//
// Every method is a parameter of the one API, tooth_ssm's v2 (`seg`, `root`; 2026-12-23): the steps of a
// run are one job, whatever their methods, and what an outside caller sends is what this page sends. A step
// after an earlier run starts from that run's result bundle ("job:<id>", or the bundle again once that is old).

const STEPS = ['segment', 'roots', 'align'];
const STEP_TITLE = { segment: '分牙', roots: '生成牙根', align: '排牙' };
const SSM_STEP = { segment: 'segment', roots: 'generate', align: 'align' };
const METHOD_NAME = { toothssm: 'tooth_ssm', toothroot: 'ToothRoot', tsegnet: 'TSegNet', crowns: '牙冠 zip' };

// Where a run is done: the dispatcher chooses, or one box.
const HOSTS = { auto: '自動（分派器）', 95: '嘉義 5090', 101: '台中 5080' };
const SSM_TARGET = { auto: 'dispatcher', 95: 'rtx5090', 101: 'z790' };

const DEFAULT_CHOICE = {
  segment: 'toothssm',
  roots: 'toothssm',              // toothssm | toothroot | none (arrange the crowns as they are)
  until: 'align',                 // the last step to do
  host: 'auto',
  // tooth_ssm generate
  crown: 'fit', root: 'virtual', res: 128, fast_roots: true,
  // tooth_ssm align
  arranged: false, fixedTeeth: [], frame: null,
};

/** A step that failed, for the alert's title: 「分牙（ToothRoot，嘉義 5090）」. */
const whereOf = (step, method, host) => `${STEP_TITLE[step]}（${METHOD_NAME[method]}${host === 'auto' ? '' : `，${HOSTS[host]}`}）`;

/** Why a choice cannot be run: { step, text } or null. */
const blockOf = choice => {
  if (choice.until === 'align' && choice.roots === 'toothssm' && choice.root === 'none') {
    return { step: 'roots', text: '牙根形狀選了「只要牙冠」，這樣不能排牙。改選牙根形狀，或只做到「生成牙根」。' };
  }
  return null;
};

// --- what a result was made from ------------------------------------------------------------------

const scanIds = scans => JAWS.map(jaw => scans[jaw]?.id ?? 0).join('+');
/** The settings that change each step's answer (the host does not: it changes only where and how fast). */
const segmentKey = (scans, choice) => [scanIds(scans), choice.segment].join('|');
const rootsKey = (scans, choice) => [segmentKey(scans, choice), choice.roots,
  ...(choice.roots === 'toothssm' ? [choice.crown, choice.root, choice.res, choice.fast_roots] : [])].join('|');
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

// Every job made here, deleted when its scans go: they are a patient's, and the service would keep them
// for hours otherwise.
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
      steps, id: submitted.id, host: boxLabel(status.where), attempts: status.attempts,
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

/** The scans as v2 inputs. */
const scanParts = async scans => {
  const parts = [];
  for (const jaw of JAWS) {
    if (scans[jaw]) parts.push({ name: `${jaw}.scan`, file: `${jaw}.tri.gz`, blob: await packScan(scans[jaw]), uploads: scans[jaw].uploads });
  }
  return parts;
};

/**
 * What the steps after an earlier run start from: { ref } or { parts }. Whole teeth in its bundle are made
 * anew by 生成牙根, but are what 排牙 moves, so they go along only when they are the ones chosen.
 */
const ssmInputs = async ({ steps, seg, roots, target }) => {
  const chain = roots?.chain ?? seg.chain;
  if (roots?.teeth.length > 0 || steps.includes('roots') || !chain.bundle.teeth.length) {
    if (chain.target === target && Date.now() - chain.at < REF_KEEPS_MS) return { ref: chain.id };
    return { parts: [{ name: 'bundle', file: 'bundle.zip', blob: new Blob([chain.buffer]) }] };
  }
  // the bundle has whole teeth and the arrangement is to be of the crowns: the bundle without them
  const names = chain.bundle.names.filter(name => /^(scan|labels|internal)\//.test(name));
  const blob = await zipFiles(await Promise.all(names.map(async name => ({ name, data: await chain.bundle.read(name) }))));
  return { parts: [{ name: 'bundle', file: 'bundle.zip', blob }] };
};

const issuesOf = status => {
  const issues = status.summary?.issues ?? [];
  const rest = [...(status.summary?.warnings ?? []), ...(status.warnings ?? [])]
    .filter(w => !(issues.length && /^\[(seg|gen|input|align)\./.test(w)));
  return [...issues.map(i => ({ level: i.level, text: `${i.jaw ? `${JAW_NAME[i.jaw]} ` : ''}${i.message}`, code: i.code, teeth: i.teeth ?? [] })),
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

// --- the flow -------------------------------------------------------------------------------------

const ssmParams = (steps, choice) => {
  const params = {};
  if (steps.includes('segment') && choice.segment !== 'toothssm') params.seg = choice.segment;
  if (steps.includes('roots') && choice.roots === 'toothroot') params.root = 'toothroot';
  else if (steps.includes('roots')) {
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
 * Do the steps `todo` (planRun's), one job. `have` is what earlier runs left. `on`:
 *   step(step, { text, percent })     where it is
 *   seg(seg) roots(roots) plan(plan)  the results
 * A failure is thrown with { step, explained }.
 */
const runFlow = async ({ scans, choice, todo: steps, have, signal, on }) => {
  let seg = steps.includes('segment') ? null : have.segs[choice.segment];
  let roots = steps.includes('roots') || choice.roots === 'none' ? null : have.roots;
  const target = SSM_TARGET[choice.host];
  let current = steps[0];
  const onStep = (step, update) => {
    current = step;
    on.step(step, update);
  };

  try {
    const toothless = seg && JAWS.find(jaw => seg.teeth[jaw]?.length === 0);
    if (toothless) {
      throw new OrthoError(`${METHOD_NAME[seg.method]} 在${JAW_NAME[toothless]}一顆牙都沒分出來，不能接著做。確認這份口掃是完整的一顎，或改用別的分牙方法。`);
    }
    if (steps[0] === 'align' && roots && !roots.teeth.length) throw new OrthoError('一顆整顆牙都沒生成出來，不能排牙。看看分牙對不對，或改用別的方法。');
    const inputs = seg ? await ssmInputs({ steps, seg, roots, target }) : { parts: await scanParts(scans) };
    const { bundle, chain, run, seconds, status } = await runSsm({ target, steps, params: ssmParams(steps, choice), ...inputs, signal, onStep });
    let issues = issuesOf(status);
    const takeIssues = () => {
      const mine = issues;
      issues = [];
      return mine;
    };
    if (steps.includes('segment')) {
      checkLabels(scans, bundle.labels);
      const unsure = issues.filter(i => i.code === 'seg.number_unsure').flatMap(i => i.teeth);
      seg = segmentation(scans, bundle.labels, { method: choice.segment, unsure, chain, run, seconds: seconds.segment, issues: takeIssues(),
        key: segmentKey(scans, choice) });
      on.seg(seg);
    }
    if (steps.includes('roots')) {
      roots = { method: choice.roots, teeth: bundle.teeth, axes: bundle.axes, chain, run, seconds: seconds.roots, issues: takeIssues(),
        key: rootsKey(scans, choice) };
      on.roots(roots);
    }
    if (steps.includes('align')) {
      on.plan({ method: 'toothssm', plan: bundle.plan, chain, run, seconds: seconds.align, issues: takeIssues(), key: alignKey(scans, choice),
        // what the matrices move, for drawing and saving
        seg, roots });
    }
  } catch (error) {
    if (error instanceof OrthoCancelled) throw error;
    const method = current === 'align' ? 'toothssm' : choice[current];
    throw Object.assign(new Error(error.message), { step: current, explained: explain(error, whereOf(current, method, choice.host)) });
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

/**
 * Each method on the chosen host: { toothssm, toothroot, tsegnet }, each { ok, text }. ToothRoot and TSegNet are one
 * service beside each box's tooth_ssm; a box says which of them it cannot do now (the dispatcher's status).
 */
const checkServices = async host => {
  const ask = async fn => {
    try {
      return await fn();
    } catch (e) {
      const { reason, detail } = explain(e);
      return { ok: false, text: `${reason}（${detail}）` };
    }
  };
  const status = getDispatcherStatus();
  const beside = param => ask(async () => {
    const boxes = Object.entries((await status).workers ?? {}).filter(([box]) => SSM_TARGET[box] && (host === 'auto' || host === box));
    const can = ([, w]) => w.state === 'ready' && w.services?.toothssm && !(w.unsupported_params?.toothssm ?? []).includes(param);
    return { ok: boxes.some(can), text: boxes.map(box => `${boxLabel(box[0])} ${can(box) ? '可以用' : '現在不能用'}`).join(' · ') || '分派器上沒有這台主機' };
  });
  const [toothssm, toothroot, tsegnet] = await Promise.all([
    ask(() => getV2Health(SSM_TARGET[host])), beside('seg=toothroot'), beside('seg=tsegnet'),
  ]);
  // options a box does not take that this page never sends
  toothssm.text = toothssm.text.replace(/，沒有 [^（）·]*/g, '');
  return { toothssm, toothroot, tsegnet };
};

export {
  DEFAULT_CHOICE, HOSTS, METHOD_NAME, STEPS, STEP_TITLE, blockOf, checkServices, forgetJobs, planRun, runCrowns, runFlow,
};
