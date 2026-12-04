/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Progress, Radio, Select, Tag, Tooltip, Upload } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import ToothAlignScene from '../../utils/function/ToothAlignScene';
import {
  STEP_NAME,
  STL_KINDS,
  V2_SCAN_FORMATS,
  V2_STEPS,
  V2_TARGETS,
  angleDeg,
  boxLabel,
  bundleScanFile,
  bundleStlKinds,
  bundleStlZip,
  combinationOf,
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
} from '../../utils/function/ToothSsmV2Api';
import { downloadBlob, useCaseScene } from '../../utils/tool/useStores';
import ToothAlignDisplay from './ToothAlignDisplay';
import ToothSsmDocs from './ToothSsmDocs';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const ACCEPT = V2_SCAN_FORMATS.map(f => `.${f}`).join(',');
// The parameters, as GET /v2/capabilities lists them; each belongs to one step and is sent only
// when the job runs that step (the service refuses the others: param_not_used).
const PARAMS = {
  seg: { step: 'segment', label: '分牙', options: [['ssm', 'tooth_ssm（預設）'], ['toothroot', 'ToothRoot（v2 還沒驗證）']] },
  crown: { step: 'generate', label: '牙冠', options: [['fit', 'AI 牙齒擬合口掃（預設）'], ['exact', '口掃牙冠原樣'], ['zhu', '整顆 AI 重新生成']] },
  root: { step: 'generate', label: '牙根', options: [['virtual', '矯正式虛擬牙根（預設）'], ['generated', 'AI 生成牙根'], ['none', '不接牙根（不能排牙）']] },
  res: { step: 'generate', label: '網格解析度', options: [[128, '128（預設）'], [160, '160'], [192, '192（較慢）']] },
  fast_roots: { step: 'generate', label: '生成牙根', options: [[true, '加速版（預設）'], [false, '加速前']] },
  arranged: { step: 'align', label: '排好的網格', options: [[false, '不附（預設）'], [true, '附在結果包']] },
};
const DEFAULTS = { seg: 'ssm', crown: 'fit', root: 'virtual', res: 128, fast_roots: true, arranged: false };
// fixed_teeth (排牙, 2026-11-25): the teeth the arrangement leaves where they are, picked on a tooth
// chart as the patient faces you (upper 18-11 | 21-28, lower 48-41 | 31-38). Sent only when one is picked.
const CHART = [[[18, 17, 16, 15, 14, 13, 12, 11], [21, 22, 23, 24, 25, 26, 27, 28]],
  [[48, 47, 46, 45, 44, 43, 42, 41], [31, 32, 33, 34, 35, 36, 37, 38]]];
const FIXED_HELP = '這些牙不旋轉、不平移（矩陣是單位矩陣），其他牙照常排。只送牙冠、或有整顆牙時，收縫會讓鄰牙往固定的牙靠；'
  + '口掃切出的牙冠（沒有整顆牙）只是把固定的牙放回原位。輸入裡沒有的牙會略過並給警告。'
  + '牙位圖：橫線上面是上顎、下面是下顎，病人右側在左邊。';
// occlusal_up / occlusal_forward (排牙, 2026-12-02): the caller's frame, sent together or not at all.
const FRAME_HELP = '不指定時，服務從牙冠自己算座標系。指定時用你給的：兩個方向都是送出的口掃（或牙冠）的座標，兩顎時是下顎口掃的座標；'
  + 'up 從下顎牙指向上顎牙，forward 指向門牙，長度不拘，兩者至少差 45°。和服務從牙冠算的差超過 15° 會照你給的排、加警告；'
  + '方向相反（超過 90°）會拒絕。只送一顎的封閉牙冠時服務分不出上下，一定要指定。'
  + '結果的「座標系」那一行可以把這次用的座標系填回來：原樣送回會得到同一個結果。';
const ABO_ROWS = [
  ['A', '排列'], ['MR', '邊緣嵴'], ['BLI', '頰舌傾斜'], ['OC', '咬合接觸'], ['OR', '咬合關係'],
  ['OJ', '覆蓋'], ['IPC', '鄰接接觸'], ['RA', '牙根平行'], ['ABO7', '總分扣掉 RA'], ['TOTAL', '總分'],
];
const ISSUE_LEVEL = { error: { label: '錯誤', color: 'red' }, warning: { label: '警告', color: 'orange' }, info: { label: '提示', color: 'blue' } };
const fmt = s => (s == null ? '—' : `${s.toFixed(1)} 秒`);
// 下載 STL (2026-12-04): the bundle's meshes converted here, one zip per button
const STL_HELP = {
  segment: '口掃照標記切開：每顆牙冠一個檔，加上牙齦（gum）、碎片（unlabeled，標記 254）',
  teeth: '整顆牙（含牙根），每顆一個檔，另附每顎一個檔（<顎>_all.stl）',
  aligned: '排牙後的牙（plan.json 的矩陣套在整顆牙上；沒有整顆牙時套在牙冠上），每顆一個檔，另附每顎一個檔',
  all: '上面幾種放在同一個 zip',
};
// The tooth_ssm service's FDI colours (ssm_project deploy/deploy_api.py PALETTE / PALETTE_LEFT, as
// the ToothRoot viewer draws them). Built in: only v1's /info served them, v1 runs on the RTX 5090
// box alone, and v2 has no such route, so the teeth were grey whenever that box was down.
const RIGHT = { 1: '#bee55b', 2: '#19ffef', 3: '#590099', 4: '#e57b5b', 5: '#34ff19', 6: '#004799', 7: '#e55bcc', 8: '#ffd819' };
const LEFT = { 1: '#990038', 2: '#191dff', 3: '#5be589', 4: '#996800', 5: '#ff19f7', 6: '#5bb0e5', 7: '#289900', 8: '#ff2c19' };
const FDI_PALETTE = Object.fromEntries([1, 2, 3, 4].flatMap(q => [1, 2, 3, 4, 5, 6, 7, 8]
  .map(t => [String(q * 10 + t), (q === 1 || q === 4 ? RIGHT : LEFT)[t]])));

/**
 * The AI排牙 tab with tooth_ssm's API v2 (2026-11-11): one job of any of 分牙 (a), 生成牙齒 (b) and
 * 排牙 (c). A job that does not segment takes the previous job's bundle ("job:<id>"), so a, then
 * c, then b on the same segmentation is three clicks. Every result is drawn from the bundle as the
 * team gets it: the labels cut the scans on screen into crowns, the teeth are its teeth, and the
 * arrangement is plan.json's matrices applied to them (or to the crowns when there are none).
 * Or, input 「只送牙冠」: a zip of crowns already apart, for 排牙 alone; drawn before the job from
 * the zip, and after it from the bundle's merged scan (scan/<jaw>.stl) and labels.
 * One jaw alone (2026-12-02): one scan, or a zip of one jaw's crowns, makes a one-jaw job; its
 * frame may be given (occlusal_up, occlusal_forward), and the plan's frame_check can be filled back.
 * 下載 STL (2026-12-04): the result's 分牙, whole teeth and 排牙後 as zips of STL, converted here from
 * the bundle (ToothSsmV2Api bundleStlZip), so the team need not convert .tri / .trimp to check a result.
 */
const ToothAlignV2Panel = () => {
  const caseScene = useCaseScene();
  const [mode, setMode] = useState('scans');      // 'scans' | 'crowns'
  const [crowns, setCrowns] = useState(null);     // { file, info: readCrownsZip's } | null
  const [files, setFiles] = useState({ upper: null, lower: null });
  const [target, setTarget] = useState('dispatcher');
  const [steps, setSteps] = useState(['segment', 'generate', 'align']);
  const [params, setParams] = useState(DEFAULTS);
  const [fixedTeeth, setFixedTeeth] = useState([]);   // FDI numbers, sorted
  const [frameOn, setFrameOn] = useState(false);      // send occlusal_up / occlusal_forward
  const [frameText, setFrameText] = useState({ up: '', forward: '' });
  const [reach, setReach] = useState({});
  const [health, setHealth] = useState(null);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);   // the last finished job: { target, id, status, bundle, timing, steps }
  const [stlBusy, setStlBusy] = useState(null);  // the STL zip being made: 'segment' | 'teeth' | 'aligned' | 'all'
  const [stlNote, setStlNote] = useState(null);  // { type, text } about the last one, for this result
  const palette = FDI_PALETTE;
  // every job this panel made, to delete when it is done with them
  const made = useRef([]);
  const bundleRef = useRef(null);
  // crowns zips picked, so a slow preview stops drawing once a newer pick (or a clear) replaced it
  const crownsPick = useRef(0);

  useEffect(() => {
    for (const key of Object.keys(V2_TARGETS)) {
      getV2Health(key).then(h => setReach(r => ({ ...r, [key]: h.ok ? 'ok' : 'down' })))
        .catch(() => setReach(r => ({ ...r, [key]: 'down' })));
    }
    ToothAlignScene.setPalette(FDI_PALETTE);
    return () => forgetAll();
  }, []);

  useEffect(() => setStlNote(null), [result]);

  const forgetAll = () => {
    for (const job of made.current) deleteV2Job(job.target, job.id);
    made.current = [];
  };

  const byCrowns = mode === 'crowns';
  // crowns go with 排牙 alone (the service refuses the others: input_not_used)
  const activeSteps = byCrowns ? ['align'] : steps;
  const segments = activeSteps.includes('segment');
  // b, c, bc take the previous job's bundle: one that has labels (of one jaw or both), made the same way in
  const ref = !byCrowns && !segments && result?.status.state === 'succeeded' && result.target === target
    && Object.keys(result.bundle?.labels ?? {}).length ? result : null;
  const combination = combinationOf(activeSteps);
  const conflict = activeSteps.includes('align') && activeSteps.includes('generate') && params.root === 'none';
  const crownsReady = Boolean(crowns && !crowns.info.problems.length);
  const scanJaws = ['upper', 'lower'].filter(jaw => files[jaw]);
  const frameUp = parseDirection(frameText.up);
  const frameForward = parseDirection(frameText.forward);
  const frameApart = frameUp && frameForward ? angleDeg(frameUp, frameForward) : null;
  const frameProblem = !frameOn ? null
    : !frameUp || !frameForward ? 'occlusal_up 和 occlusal_forward 都要填三個數字（不能全是 0），例如 0, 0, 1'
      : frameApart < 45 || frameApart > 135 ? `兩個方向只差 ${Math.min(frameApart, 180 - frameApart).toFixed(1)}°：至少要差 45°（服務會回 invalid_params）`
        : null;
  // the teeth the next job's input has, when known (crowns zip, or the bundle it chains from): the chart dims the rest
  const knownTeeth = byCrowns
    ? (crowns ? new Set(['upper', 'lower'].flatMap(jaw => crowns.info.teeth[jaw].map(t => Number(t.fdi)))) : null)
    : ref ? new Set(['upper', 'lower'].flatMap(jaw => [...new Set(ref.bundle.labels[jaw] ?? [])]).filter(l => l !== 0 && l !== 254))
      : null;

  const showScans = next => {
    ToothAlignScene.clearResults();
    ToothAlignScene.setStage('raw');
    Promise.all(['upper', 'lower'].map(jaw => (next[jaw] ? ToothAlignScene.setRaw(jaw, next[jaw]) : ToothAlignScene.clearJaw(jaw))))
      .then(() => ToothAlignScene.fitView())
      .catch(e => setError(e.message));
  };
  const pickFile = jaw => file => {
    const next = { ...files, [jaw]: file };
    setFiles(next);
    setResult(null);
    setError(null);
    showScans(next);
    return false;
  };
  const takeCaseScans = () => {
    const next = { upper: CaseScene.files.upper ?? null, lower: CaseScene.files.lower ?? null };
    setFiles(next);
    setResult(null);
    setError(null);
    showScans(next);
  };
  const clearAll = () => {
    forgetAll();
    crownsPick.current += 1;
    ToothAlignScene.clearAll();
    setFiles({ upper: null, lower: null });
    setCrowns(null);
    setResult(null);
    setError(null);
    setFixedTeeth([]);
    // a frame is in the coordinates of the scans it was given for
    setFrameOn(false);
    setFrameText({ up: '', forward: '' });
  };

  const switchMode = next => {
    clearAll();
    setMode(next);
  };

  /** Check a crowns zip as the service will, and draw its crowns (stage 分牙, by FDI colour). */
  const pickCrowns = file => {
    const pick = ++crownsPick.current;
    ToothAlignScene.clearAll();
    setResult(null);
    setError(null);
    setCrowns(null);
    (async () => {
      const info = await readCrownsZip(file);
      if (pick !== crownsPick.current) return;
      setCrowns({ file, info });
      const unread = [];
      for (const jaw of ['upper', 'lower']) {
        for (const tooth of info.teeth[jaw]) {
          try {
            const geometry = await info.geometry(tooth.name);
            if (pick !== crownsPick.current) return;
            if (geometry) ToothAlignScene.addGeometry('crowns', jaw, tooth.fdi, geometry);
            else unread.push(tooth.name);
          } catch (e) {
            unread.push(`${tooth.name}（${e.message}）`);
          }
        }
      }
      if (unread.length) setError(`這些檔畫面上畫不出來（服務照樣會讀；.obj 只有服務讀）：${unread.join('、')}`);
      ToothAlignScene.setStage('seg');
      ToothAlignScene.fitView();
    })().catch(e => setError(e.message));
    return false;
  };

  const toggleStep = key => setSteps(s => (s.includes(key) ? s.filter(k => k !== key) : [...s, key]));
  const toggleFixed = fdi => setFixedTeeth(f => (f.includes(fdi) ? f.filter(t => t !== fdi) : [...f, fdi].sort((a, b) => a - b)));

  /** Draw a bundle on the scans on screen: the crowns from its labels, its teeth, the plan applied. */
  const draw = bundle => {
    ToothAlignScene.clearResults();
    const crowns = { upper: new Map(), lower: new Map() };
    for (const jaw of ['upper', 'lower']) {
      const labels = bundle.labels[jaw];
      const geometry = ToothAlignScene.rawGeometry(jaw);
      if (!labels || !geometry) continue;
      for (const [label, g] of splitByLabels(geometry, labels)) {
        ToothAlignScene.addGeometry('crowns', jaw, label, g);
        if (label !== 0 && label !== 254) crowns[jaw].set(label, g);
      }
    }
    const hasTeeth = bundle.teeth.length > 0;
    // 「排牙前」: the whole teeth, or the crowns when the job has none (c on scans + labels)
    const before = { upper: new Map(), lower: new Map() };
    if (hasTeeth) for (const t of bundle.teeth) before[t.jaw].set(t.fdi, t.geometry);
    else for (const jaw of ['upper', 'lower']) for (const [fdi, g] of crowns[jaw]) before[jaw].set(fdi, g.clone());
    for (const jaw of ['upper', 'lower']) {
      for (const [fdi, g] of before[jaw]) ToothAlignScene.addGeometry('teeth', jaw, fdi, g);
    }
    if (bundle.plan) {
      for (const jaw of ['upper', 'lower']) {
        const moves = new Map((bundle.plan.jaws?.[jaw]?.teeth ?? []).map(t => [t.fdi, t.matrix]));
        for (const [fdi, g] of before[jaw]) {
          const moved = g.clone();
          if (moves.has(fdi)) moved.applyMatrix4(planMatrix(moves.get(fdi)));
          ToothAlignScene.addGeometry('aligned', jaw, fdi, moved);
        }
      }
    }
    ToothAlignScene.setStage(bundle.plan ? 'aligned' : hasTeeth ? 'teeth' : Object.keys(bundle.labels).length ? 'seg' : 'raw');
  };

  const run = async () => {
    const steps = activeSteps;
    if (!steps.length) return;
    if (byCrowns && !crownsReady) {
      setError(crowns ? '牙冠 zip 有問題，服務會拒絕：見上面的紅字' : '先選牙冠 zip');
      return;
    }
    if (segments && !files.upper && !files.lower) {
      setError('至少選一顎的口掃（只選一顎就是單顎）');
      return;
    }
    if (steps.includes('align') && frameProblem) {
      setError(`指定座標系：${frameProblem}`);
      return;
    }
    setRunning(true);
    setError(null);
    setProgress(null);
    const startedAt = performance.now();
    const sent = Object.fromEntries(Object.entries(params).filter(([key, value]) =>
      steps.includes(PARAMS[key].step) && value !== DEFAULTS[key]));
    if (steps.includes('align') && fixedTeeth.length) sent.fixed_teeth = fixedTeeth;
    if (steps.includes('align') && frameOn) {
      sent.occlusal_up = frameUp;
      sent.occlusal_forward = frameForward;
    }
    try {
      const submitted = await submitV2Job({
        target, steps, params: sent, scans: segments ? files : null, ref: ref?.id,
        crowns: byCrowns ? crowns.file : null, onStage: setStage,
      });
      made.current.push({ target, id: submitted.id });
      const status = await waitForV2Job(target, submitted.id, {
        onUpdate: s => {
          const on = isV2Dispatched(target) && s.where ? `${boxLabel(s.where)}：` : '';
          if (s.state === 'queued') {
            setStage(isV2Dispatched(target)
              ? `分派器排隊中${s.predicted != null ? `，預計 ${Math.round(s.predicted)} 秒後完成` : ''}…`
              : `排隊中${s.queuePosition ? `（前面還有 ${s.queuePosition} 筆）` : ''}…`);
          } else if (s.state === 'starting') {
            setStage(`${on}取輸入、送進排牙服務…`);
          } else if (s.state === 'running') {
            setStage(`${on}${s.waitingFor ? `等同一張卡上的 v1 工作做完，再${STEP_NAME[s.step] ?? ''}` : `${STEP_NAME[s.step] ?? s.step ?? '執行'}中`}${s.progress ? `（${s.progress.done} / ${s.progress.total} 顆）` : ''}…`);
          }
          setProgress(s.progress ? Math.round((100 * s.progress.done) / s.progress.total) : null);
        },
      });
      const wall = (performance.now() - startedAt) / 1000;
      if (status.state !== 'succeeded') {
        setResult({ target, id: submitted.id, status, bundle: null, steps, timing: { wall, upload: submitted.uploadSeconds } });
        setError(`${status.error ?? status.state}${status.logTail ? `\n\n${status.logTail}` : ''}`);
        return;
      }
      setStage('正在下載結果包…');
      const t1 = performance.now();
      const buffer = await fetchV2Bundle(target, submitted.id);
      const download = (performance.now() - t1) / 1000;
      bundleRef.current = buffer;
      const bundle = await readV2Bundle(buffer);
      // crowns: the scan the labels follow is the service's merged one, in the bundle
      if (byCrowns) {
        for (const jaw of ['upper', 'lower']) await ToothAlignScene.setRaw(jaw, await bundleScanFile(bundle, jaw));
      }
      draw(bundle);
      // the job it chained from is no longer needed: this bundle holds all of it
      if (ref) {
        deleteV2Job(ref.target, ref.id);
        made.current = made.current.filter(j => j.id !== ref.id);
      }
      setResult({
        target, id: submitted.id, status, bundle, steps, ref: ref?.id,
        timing: { wall, upload: submitted.uploadSeconds, sentMb: submitted.sentBytes / 1048576, download, bytes: buffer.byteLength },
      });
      ToothAlignScene.fitView();
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
      setStage('');
      setProgress(null);
    }
  };

  const checkHealth = async () => {
    setHealth({ type: 'info', text: '檢查中…' });
    try {
      const h = await getV2Health(target);
      setHealth({ type: h.ok ? 'success' : 'error', text: h.text });
    } catch (e) {
      setHealth({ type: 'error', text: `無法連線：${e.message}` });
    }
  };

  const download = (name, data, type) => downloadBlob(new Blob([data], { type }), name);
  /** The bundle's meshes as STL, converted here (bundleStlZip); `key` names the zip. */
  const downloadStl = async (kinds, key) => {
    setStlBusy(key);
    setStlNote(null);
    const startedAt = performance.now();
    try {
      const { blob, files, notes } = await bundleStlZip(result.bundle, kinds, { jobId: result.id });
      const name = `toothssm-v2-${result.id}-${key}-stl.zip`;
      downloadBlob(blob, name);
      setStlNote({
        type: notes.length ? 'warn' : 'ok',
        text: `${name}：${files} 個 STL，${(blob.size / 1048576).toFixed(1)} MB，轉換 ${fmt((performance.now() - startedAt) / 1000)}${notes.length ? `；${notes.join('；')}` : ''}`,
      });
    } catch (e) {
      setStlNote({ type: 'error', text: `STL 轉換失敗：${e.message}` });
    } finally {
      setStlBusy(null);
    }
  };
  const downloadMember = async (member, name) => {
    const data = await result.bundle.read(member);
    if (data) download(name, data, 'application/json');
  };

  const status = result?.status;
  const summary = status?.summary;
  const bundle = result?.bundle;
  const plan = bundle?.plan;
  const abo = plan?.abo;
  const issues = summary?.issues ?? [];
  const warnings = [...(summary?.warnings ?? []), ...(status?.warnings ?? [])]
    .filter(w => !(issues.length && /^\[(seg|gen|input)\./.test(w)));
  const fdisOf = jaw => {
    const labels = bundle?.labels?.[jaw];
    if (!labels) return [];
    const seen = new Set(labels);
    return [...seen].filter(l => l !== 0 && l !== 254).sort((a, b) => a - b);
  };
  const debris = jaw => (bundle?.labels?.[jaw] ? bundle.labels[jaw].reduce((n, l) => n + (l === 254), 0) : 0);
  const teethSet = jaw => new Set((bundle?.teeth ?? []).filter(t => t.jaw === jaw).map(t => t.fdi));
  const caseReady = Boolean(caseScene.hasUpper || caseScene.hasLower);
  const stlKinds = bundle ? bundleStlKinds(bundle) : [];
  // the job's jaws (the bundle's manifest): one when its inputs had one jaw only
  const jobJaws = bundle?.manifest?.jaws ? ['upper', 'lower'].filter(jaw => bundle.manifest.jaws[jaw]) : null;
  const oneJaw = jobJaws?.length === 1 ? jobJaws[0] : null;
  const frameCheck = plan?.frame_check;
  const round3 = v => v.map(x => x.toFixed(3)).join(', ');
  const fillFrame = () => {
    setFrameOn(true);
    setFrameText({ up: frameCheck.up.join(', '), forward: frameCheck.forward.join(', ') });
  };

  return <div className='direct-panel toothseg-panel'>
    <p className='panel-note'>
      API v2：分牙（a）、生成牙齒（b）、排牙（c）任意組合，一筆 job 跑勾選的步驟；結果都是一個結果包（zip），可以直接當下一筆的輸入。
      沒勾分牙時，用上一筆的結果（<code>job:&lt;id&gt;</code>）：例如先只分牙，再只排牙（c），用的是同一份分牙。
      「分派器（測試站）」就是矯正團隊串接的網址（經 AI 分派器，口掃經這台主機放上 S3）；「嘉義 5090（直接）」直接打嘉義的 v2 服務。
      畫面上的分牙、牙齒、排牙都是從結果包畫的：標記照面切開畫面上的口掃，排牙＝plan.json 的矩陣套在牙齒（沒有整顆牙時套在牙冠）上。
      手上已經是分開的牙冠時，輸入選「只送牙冠」：一個 zip、每顆牙一個檔，只排牙（c）。
      排牙時可以在牙位圖上點選「固定牙齒」（<code>fixed_teeth</code>）：那幾顆不旋轉、不平移，其他牙照常排。
      只有一顎的口掃（或牙冠）也可以：只送那一顎就是單顎，三個步驟都只做那一顎，排牙沒有考慮咬合。
      排牙的座標系可以自己指定（<code>occlusal_up</code>、<code>occlusal_forward</code>），不指定就由服務從牙冠算。
      結果的分牙、生成牙齒、排牙後都可以下載成 STL（在瀏覽器裡從結果包轉，和送出的口掃同一個座標系）。
    </p>

    <ToothSsmDocs />

    <section className='panel-section'>
      <div className='section-title'><span className='step'>1</span>{byCrowns ? '分開的牙冠' : '口掃（上下顎，或只有一顎）'}</div>
      <Radio.Group size='small' value={mode} disabled={running} onChange={e => switchMode(e.target.value)}>
        <Radio.Button value='scans'>口掃</Radio.Button>
        <Radio.Button value='crowns'>只送牙冠（zip，只排牙）</Radio.Button>
      </Radio.Group>
      {byCrowns ? <>
        <p className='panel-note'>
          一個 zip，每顆牙一個檔，檔名是牙位：例如 <code>11.stl</code>、<code>upper/11.stl</code>、<code>tooth_11.ply</code>（.stl .ply .obj .tri，可加 .gz）。
          一顎或兩顎都可以（只有一顎就是單顎排牙），單位 mm，兩顎都有時要在咬合位置；開口或封閉的牙冠都可以，不要帶牙根。
          只有一顎的封閉牙冠，服務分不出上下，要在下面「指定座標系」。服務把每顎的牙冠合成一個網格、每個面標上牙位，接著排牙（c）。
        </p>
        <Upload accept='.zip' showUploadList={false} beforeUpload={pickCrowns} disabled={running}>
          <Button block size='small' type={crowns ? 'primary' : 'default'} title={crowns?.file.name}>
            {crowns ? `${crowns.file.name}（${(crowns.file.size / 1048576).toFixed(2)} MB）` : '選擇牙冠 zip'}
          </Button>
        </Upload>
        {crowns && <div className='toothseg-summary'>
          {['upper', 'lower'].filter(jaw => crowns.info.teeth[jaw].length).map(jaw => <div key={jaw} className='health-line'>
            <b>{JAW_NAME[jaw]}</b> {crowns.info.teeth[jaw].length} 顆：{crowns.info.teeth[jaw].map(t => <span key={t.fdi} style={{ marginRight: 6 }}>
              <span className='fdi-swatch' style={{ background: palette[t.fdi] ?? '#ccc' }} />{t.fdi}
            </span>)}
          </div>)}
          {crowns.info.ignored.length > 0 && <div className='health-line'>略過（不是網格檔）：{crowns.info.ignored.join('、')}</div>}
          {crowns.info.notes.map(n => <div key={n} className='health-line'>{n}</div>)}
          {crowns.info.problems.map(p => <div key={p} className='health-line bad'>{p}</div>)}
        </div>}
        <div className='button-row'>
          <Button size='small' disabled={running} onClick={clearAll}>全部清除</Button>
        </div>
      </> : <>
      <div className='scan-slots'>
        {['upper', 'lower'].map(jaw => <div key={jaw} className='scan-slot'>
          <div className='scan-slot-head'>{JAW_NAME[jaw]}</div>
          <Upload accept={ACCEPT} showUploadList={false} beforeUpload={pickFile(jaw)} disabled={running}>
            <Button block size='small' type={files[jaw] ? 'primary' : 'default'} title={files[jaw]?.name}>
              {files[jaw]?.name ?? '選擇檔案（STL / PLY / OBJ / TRI）'}
            </Button>
          </Upload>
        </div>)}
      </div>
      {scanJaws.length === 1 && <div className='health-line'>
        只有{JAW_NAME[scanJaws[0]]}：單顎。分牙不對齊咬合，排牙沒有考慮另一顎（結果會有 <code>align.one_jaw</code> 提示），ABO 沒有咬合的項目。
      </div>}
      <div className='button-row'>
        <Tooltip title={caseReady ? [caseScene.upperName, caseScene.lowerName].filter(Boolean).join(' + ') : '牙冠設計分頁還沒有載入口掃'}>
          <Button size='small' disabled={running || !caseReady} onClick={takeCaseScans}>使用牙冠設計分頁的口掃</Button>
        </Tooltip>
        <Button size='small' disabled={running} onClick={clearAll}>全部清除</Button>
      </div>
      </>}
    </section>

    <section className='panel-section'>
      <div className='section-title'><span className='step'>2</span>執行</div>
      <div className='field-row'>
        <label>
          主機
          <Select size='small' value={target} onChange={setTarget} disabled={running} options={Object.entries(V2_TARGETS).map(([key, t]) => ({
            value: key, label: t.label + (reach[key] === 'down' ? '（目前無法使用）' : reach[key] === 'ok' ? '' : '（檢查中）'),
          }))} />
        </label>
      </div>
      <div className='toothseg-switches'>
        <span>步驟</span>
        {V2_STEPS.map(s => <Checkbox key={s.key} checked={activeSteps.includes(s.key)} disabled={running || byCrowns} onChange={() => toggleStep(s.key)}>
          {s.label}（{s.letter}）
        </Checkbox>)}
        {combination && <Tag>組合 {combination}</Tag>}
      </div>
      <div className='health-line'>
        輸入：{byCrowns
          ? (crownsReady ? `牙冠 zip（inputs.crowns，上顎 ${crowns.info.teeth.upper.length} 顆、下顎 ${crowns.info.teeth.lower.length} 顆${
            !crowns.info.teeth.upper.length || !crowns.info.teeth.lower.length ? '，單顎' : ''}）：只送牙冠時只能排牙`
            : <span className='bad'>先在上面選一個沒有紅字的牙冠 zip</span>)
          : segments
            ? (scanJaws.length ? `${scanJaws.map(jaw => JAW_NAME[jaw]).join('、')}口掃${scanJaws.length === 1 ? '（單顎）' : ''}`
              : <span className='bad'>先在上面選口掃（一顎或兩顎）</span>)
            : ref ? `上一筆的結果包（job:${ref.id}，組合 ${ref.status.combination ?? combinationOf(ref.steps)}）`
              : <span className='bad'>沒勾分牙時要用上一筆的結果：先在同一台主機跑一筆有分牙的 job</span>}
      </div>
      <div className='field-row'>
        {Object.entries(PARAMS).filter(([, p]) => activeSteps.includes(p.step)).map(([key, p]) => <label key={key}>
          {p.label}
          <Select size='small' value={params[key]} disabled={running}
            onChange={value => setParams(prev => ({ ...prev, [key]: value }))}
            options={p.options.map(([value, label]) => ({ value, label }))} />
        </label>)}
      </div>
      {activeSteps.includes('align') && <div className='fixed-teeth' style={{ margin: '6px 0' }}>
        <div className='health-line'>
          <Tooltip title={FIXED_HELP}><span style={{ borderBottom: '1px dashed #999', cursor: 'help' }}>固定牙齒</span></Tooltip>
          （<code>fixed_teeth</code>）：{fixedTeeth.length ? fixedTeeth.join('、') : '不固定（預設）'}
          {fixedTeeth.length > 0 && <Button size='small' type='link' disabled={running} onClick={() => setFixedTeeth([])}>清除</Button>}
        </div>
        {CHART.map((row, r) => <div key={r} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 6, rowGap: 2,
          marginTop: r ? 4 : 0, paddingTop: r ? 4 : 0, borderTop: r ? '1px solid #bbb' : 'none' }}>
          {row.map((half, h) => <div key={h} style={{ display: 'flex', gap: 2 }}>
            {half.map(fdi => {
              const absent = knownTeeth && !knownTeeth.has(fdi);
              return <Tooltip key={fdi} title={absent ? '這筆輸入沒有這顆牙：服務會略過並給警告' : null}>
                <Tag.CheckableTag checked={fixedTeeth.includes(fdi)} onChange={() => !running && toggleFixed(fdi)}
                  style={{ margin: 0, padding: '0 2px', minWidth: 24, fontSize: 12, textAlign: 'center', border: '1px solid #d9d9d9',
                    opacity: absent ? 0.4 : 1, ...(fixedTeeth.includes(fdi) ? { background: '#e8833a', borderColor: '#e8833a' } : {}) }}>
                  {fdi}
                </Tag.CheckableTag>
              </Tooltip>;
            })}
          </div>)}
        </div>)}
      </div>}
      {activeSteps.includes('align') && <div className='frame-input' style={{ margin: '6px 0' }}>
        <Checkbox checked={frameOn} disabled={running} onChange={e => setFrameOn(e.target.checked)}>
          <Tooltip title={FRAME_HELP}><span style={{ borderBottom: '1px dashed #999', cursor: 'help' }}>指定座標系</span></Tooltip>
          （<code>occlusal_up</code>、<code>occlusal_forward</code>）{frameOn ? '' : '：不指定，服務從牙冠算（預設）'}
        </Checkbox>
        {frameOn && <div className='field-row'>
          {[['up', 'occlusal_up（往上顎）', '例如 0, 0, 1'], ['forward', 'occlusal_forward（往門牙）', '例如 0, 1, 0']].map(([key, label, hint]) => <label key={key}>
            {label}
            <Input size='small' value={frameText[key]} placeholder={hint} disabled={running}
              onChange={e => setFrameText(prev => ({ ...prev, [key]: e.target.value }))} />
          </label>)}
        </div>}
        {frameProblem && <div className='health-line bad'>{frameProblem}</div>}
      </div>}
      {conflict && <div className='health-line bad'>牙根選「不接牙根」時不能排牙：服務會回 conflicting_params</div>}
      <div className='button-grid'>
        <Button type='primary' loading={running} disabled={!activeSteps.length || (byCrowns ? !crownsReady : segments ? !scanJaws.length : !ref)} onClick={run}>
          執行 {combination ? `${combination}（${V2_STEPS.filter(s => activeSteps.includes(s.key)).map(s => s.label).join('→')}）` : ''}
        </Button>
        <Button disabled={running} onClick={checkHealth}>檢查排牙 API</Button>
      </div>
      {stage && <div className='health-line'>{stage}</div>}
      {progress != null && <Progress percent={progress} size='small' />}
      {health && <Alert className='section-alert' type={health.type} showIcon message={health.text} />}
      {error && <Alert className='section-alert' type='error' showIcon message={<pre className='plain-pre'>{error}</pre>} />}
    </section>

    {result && <section className='panel-section'>
      <div className='section-title'><span className='step'>3</span>結果</div>
      <div className='toothseg-timing'>
        <Tag>{V2_TARGETS[result.target].label}{isV2Dispatched(result.target) && status.where ? ` → ${boxLabel(status.where)}${status.attempts > 1 ? `（第 ${status.attempts} 次）` : ''}` : ''}</Tag>
        <Tag>組合 {status.combination ?? combinationOf(result.steps)}</Tag>
        {oneJaw && <Tag color='gold'>只有{JAW_NAME[oneJaw]}（單顎）</Tag>}
        {result.timing.upload != null && result.timing.sentMb > 0 && <Tag>上傳 {fmt(result.timing.upload)}（{result.timing.sentMb.toFixed(1)} MB）</Tag>}
        {Object.entries(summary?.steps_s ?? {}).filter(([k]) => STEP_NAME[k]).map(([k, s]) => <Tag key={k}
          color={{ segment: 'blue', generate: 'magenta', align: 'purple' }[k]}>{STEP_NAME[k]} {fmt(s)}</Tag>)}
        {summary?.steps_s && <Tooltip title='服務自己的時間：準備、各步驟、打包（不含排隊和等 v1）'>
          <Tag>服務 {fmt(Object.values(summary.steps_s).reduce((a, b) => a + b, 0))}</Tag>
        </Tooltip>}
        {status.timings?.queued_s != null && <Tag color='geekblue'>分派器排隊 {fmt(status.timings.queued_s)}</Tag>}
        <Tooltip title='送出 job 到狀態變成做完（含上傳口掃）'><Tag color='green'>全程 {fmt(result.timing.wall)}</Tag></Tooltip>
        {result.timing.download != null && <Tag>下載結果包 {fmt(result.timing.download)}（{(result.timing.bytes / 1048576).toFixed(1)} MB）</Tag>}
      </div>
      <div className='health-line'>Job {result.id}{result.ref ? `（接著 job:${result.ref}）` : ''}{bundle?.manifest?.version ? ` · ${bundle.manifest.version}` : ''}</div>
      {bundle?.manifest?.inputs?.crowns && <div className='health-line'>
        牙冠 zip：{['upper', 'lower'].map(jaw => `${JAW_NAME[jaw]} ${bundle.manifest.inputs.crowns.teeth?.[jaw]?.length ?? 0} 個檔`).join('、')}
        {bundle.manifest.inputs.crowns.ignored?.length ? `，略過 ${bundle.manifest.inputs.crowns.ignored.length} 個` : ''}
        ；服務合成的每顎網格在結果包的 scan/，各面的牙位在 labels/（畫面上的牙冠就是從它們切的）
      </div>}
      {issues.length > 0 && <Alert className='section-alert' showIcon type={issues.some(i => i.level === 'error') ? 'error' : 'warning'}
        message={<>
          <div>服務檢查到的問題（issues）：</div>
          <ul className='warning-list'>{issues.map((i, n) => <li key={n}>
            <Tag color={ISSUE_LEVEL[i.level]?.color}>{ISSUE_LEVEL[i.level]?.label ?? i.level}</Tag>
            {i.jaw ? `${JAW_NAME[i.jaw]} ` : ''}{i.message} <span className='issue-code'>{i.code}</span>
          </li>)}</ul>
        </>} />}
      {warnings.length > 0 && <Alert className='section-alert' type='warning' showIcon message={
        <ul className='warning-list'>{warnings.map(w => <li key={w}>{w}</li>)}</ul>} />}

      {frameCheck?.up && frameCheck?.forward && <div className='health-line'>
        <Tooltip title={[frameCheck.method, frameCheck.vs_computed?.computed_from && `比對：${frameCheck.vs_computed.computed_from}`,
          frameCheck.warning].filter(Boolean).join('；')}>
          <span style={{ borderBottom: '1px dashed #999', cursor: 'help' }}>座標系</span>
        </Tooltip>
        （frame_check）：{frameCheck.source === 'caller' ? '用指定的' : '服務從牙冠算的'}
        {frameCheck.vs_computed?.deg ? `，和牙冠算的差 up ${frameCheck.vs_computed.deg.up}°、forward ${frameCheck.vs_computed.deg.forward}°` : ''}
        ；up [{round3(frameCheck.up)}]、forward [{round3(frameCheck.forward)}]
        <Tooltip title='把這次用的座標系（不四捨五入）填進「指定座標系」：原樣送回會得到同一個結果'>
          <Button size='small' type='link' disabled={running} onClick={fillFrame}>填入指定座標系</Button>
        </Tooltip>
      </div>}

      {bundle && Object.keys(bundle.labels).length > 0 && <div className='toothseg-summary'>
        {['upper', 'lower'].filter(jaw => bundle.labels[jaw]).map(jaw => {
          const fdis = fdisOf(jaw);
          const moves = Object.fromEntries((plan?.jaws?.[jaw]?.teeth ?? []).map(t => [t.fdi, t]));
          const kept = plan?.jaws?.[jaw]?.kept ?? [];
          const teeth = teethSet(jaw);
          return <div key={jaw} className='toothseg-jaw'>
            <div className='toothseg-jaw-head'>
              <b>{JAW_NAME[jaw]}</b>
              <span>{fdis.length} 顆</span>
              {debris(jaw) > 0 && <Tooltip title='分牙前移掉的漂浮碎片：標記是 254'><Tag>碎片 {debris(jaw)} 面</Tag></Tooltip>}
              {kept.length > 0 && <Tooltip title='排牙模型不處理的牙，原位保留'><Tag>保留 {kept.join('、')}</Tag></Tooltip>}
              {plan?.jaws?.[jaw]?.fixed?.length > 0 && <Tooltip title='fixed_teeth：沒有旋轉、沒有平移（矩陣是單位矩陣）'>
                <Tag color='orange'>固定 {plan.jaws[jaw].fixed.join('、')}</Tag>
              </Tooltip>}
              {plan?.jaws?.[jaw]?.moved && <Tag>{plan.jaws[jaw].moved === 'teeth' ? '移動整顆牙' : '移動牙冠'}</Tag>}
            </div>
            <table className='toothseg-table'>
              <thead><tr>
                <th>FDI</th>
                <th>整顆牙</th>
                {plan && <><th>旋轉 °</th><th>位移 mm</th></>}
              </tr></thead>
              <tbody>{fdis.map(fdi => <tr key={fdi}>
                <td><span className='fdi-swatch' style={{ background: palette[fdi] ?? '#ccc' }} />{fdi}
                  {moves[fdi]?.fixed && <Tag color='orange' style={{ marginLeft: 4 }}>固定</Tag>}</td>
                <td>{teeth.has(fdi) ? '✓' : bundle.teeth.length ? <span className='bad'>✗</span> : '—'}</td>
                {plan && <>
                  <td className={moves[fdi]?.rot_deg > 20 ? 'bad' : ''}>{moves[fdi] ? moves[fdi].rot_deg.toFixed(1) : '—'}</td>
                  <td>{moves[fdi] ? moves[fdi].trans_mm.toFixed(2) : '—'}</td>
                </>}
              </tr>)}</tbody>
            </table>
          </div>;
        })}
      </div>}

      {abo && (abo.before || abo.after) && <table className='toothseg-table abo-table'>
        <thead><tr><th>ABO（扣分，越低越好）</th><th>排牙前</th><th>排牙後</th></tr></thead>
        <tbody>{ABO_ROWS.filter(([key]) => abo.before?.[key] !== undefined || abo.after?.[key] !== undefined).map(([key, name]) => {
          const before = abo.before?.[key];
          const after = abo.after?.[key];
          return <tr key={key} style={key === 'TOTAL' || key === 'ABO7' ? { fontWeight: 600 } : undefined}>
            <td>{key} {name}</td>
            <td>{before ?? '—'}</td>
            <td className={after != null && before != null && after > before ? 'bad' : ''}>{after ?? '—'}</td>
          </tr>;
        })}</tbody>
      </table>}
      {abo && <div className='panel-note'>只用來比較排牙前後。RA 要整顆牙：只有牙冠時是空的（null）。
        {oneJaw ? '單顎時沒有咬合的項目（OC、OR、OJ 是空的），ABO7、TOTAL 只加有算的項目，不能和兩顎的分數比。' : ''}{abo.note}</div>}
      {bundle?.axes && <div className='health-line'>牙軸（teeth/axes.json）：{Object.keys(bundle.axes.teeth ?? bundle.axes).length} 筆</div>}

      {bundle && <div className='button-row'>
        <Button size='small' onClick={() => download(`toothssm-v2-${result.id}.zip`, bundleRef.current, 'application/zip')}>下載結果包（zip）</Button>
        {plan && <Button size='small' onClick={() => downloadMember('plan.json', `plan-${result.id}.json`)}>下載 plan.json</Button>}
        {bundle.axes && <Button size='small' onClick={() => downloadMember('teeth/axes.json', `axes-${result.id}.json`)}>下載 axes.json</Button>}
        <Tooltip title={`結果包裡的檔案：${bundle.names.join('、')}`}><Tag>{bundle.names.length} 個檔</Tag></Tooltip>
      </div>}
      {stlKinds.length > 0 && <div className='button-row'>
        <Tooltip title='結果包裡的網格在這裡轉成 STL（和送出的口掃同一個座標系，單位 mm），不用自己轉 .tri、.trimp。zip 裡的 README.txt 說明每個資料夾'>
          <span style={{ alignSelf: 'center', borderBottom: '1px dashed #999', cursor: 'help' }}>下載 STL（zip）</span>
        </Tooltip>
        {[...stlKinds.map(kind => [kind, [kind], STL_KINDS[kind].label]), ...(stlKinds.length > 1 ? [['all', stlKinds, '全部']] : [])]
          .map(([key, kinds, label]) => <Tooltip key={key} title={STL_HELP[key]}>
            <Button size='small' loading={stlBusy === key} disabled={Boolean(stlBusy) && stlBusy !== key} onClick={() => downloadStl(kinds, key)}>{label}</Button>
          </Tooltip>)}
      </div>}
      {stlNote && <div className={`health-line${stlNote.type === 'error' ? ' bad' : ''}`}>{stlNote.text}</div>}
    </section>}

    <ToothAlignDisplay sourceColors={false} teethLabel={bundle && !bundle.teeth.length && plan ? '排牙前（牙冠）' : '排牙前'} />
  </div>;
};

export default ToothAlignV2Panel;
