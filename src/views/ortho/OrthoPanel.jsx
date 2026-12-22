/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { classifyScans, describeJawSideError, sideOf } from '../../utils/function/JawSideApi';
import OrthoScene from '../../utils/function/ortho/OrthoScene';
import { OrthoCancelled, explain } from '../../utils/function/ortho/orthoErrors';
import {
  DEFAULT_CHOICE, METHOD_NAME, blockOf, checkServices, forgetJobs, planRun, runCrowns, runFlow,
} from '../../utils/function/ortho/orthoFlow';
import { JAWS, JAW_NAME, crownsOf, geometryOf, readScan } from '../../utils/function/ortho/orthoScan';
import { readCrownsZip } from '../../utils/function/ToothSsmV2Api';
import ToothSsmDocs from '../toothalign/ToothSsmDocs';
import CompareSection from './CompareSection';
import DisplaySection from './DisplaySection';
import FlowSection from './FlowSection';
import { readFrame } from './orthoText';
import ResultSection from './ResultSection';
import ScanSection from './ScanSection';

const NO_SCANS = { upper: null, lower: null };
const NOTHING = { segs: {}, roots: null, plan: null };
const NO_FRAME = { on: false, up: '', forward: '' };

/**
 * The AI分牙・排牙 tab (2026-12-22): 分牙 -> 生成牙根 -> 排牙 on one pair of scans, or one scan, each step
 * by the method chosen for it (orthoFlow.js has which go together and how), stopping at any of them.
 * Untouched, a run is tooth_ssm all the way. It took the place of two tabs, AI分牙 (ToothRoot, TSegNet)
 * and AI排牙 (tooth_ssm's API v2); API v1's panel is still there behind 「API v1 介面」.
 *
 * A step's result is kept with what it was made from (`key`), so a run does only what the choice now
 * needs, and the segmentations by different methods stay side by side to compare.
 */
const OrthoPanel = ({ onOpenV1 }) => {
  const [mode, setMode] = useState('scans');
  const [scans, setScans] = useState(NO_SCANS);
  const [sides, setSides] = useState({});           // scan id -> the upper/lower classifier's answer
  const [reading, setReading] = useState(null);
  const [pickError, setPickError] = useState(null); // why the file just picked was not taken
  const [crowns, setCrowns] = useState(null);       // { file, info, preview } of a crowns zip
  const [choice, setChoice] = useState(DEFAULT_CHOICE);
  const [frameText, setFrameText] = useState(NO_FRAME);
  const [have, setHave] = useState(NOTHING);
  const [shown, setShown] = useState(null);         // which segmentation (method) is on screen, with its flow
  const [running, setRunning] = useState(null);
  const [error, setError] = useState(null);         // explain()'s
  const [notice, setNotice] = useState(null);
  const [services, setServices] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);    // the person asked for the services: list them
  const signal = useRef({ cancelled: false });
  const picks = useRef(0);                          // files picked, so a slow read cannot undo a newer pick

  const crownsOnly = mode === 'crowns';
  const { frame, problem: frameProblem } = readFrame(frameText);
  const full = useMemo(() => ({ ...choice, frame }), [choice, JSON.stringify(frame)]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = patch => setChoice(c => {
    const next = { ...c, ...patch };
    // 「不做牙根」 means arranging the crowns: there is no 生成牙根 to stop at
    if (next.roots === 'none' && next.until === 'roots') next.until = 'align';
    return next;
  });

  // --- the services

  const check = async (byPerson = false) => {
    setChecking(true);
    if (byPerson) setChecked(true);
    setServices(await checkServices(choice.host));
    setChecking(false);
  };
  useEffect(() => {
    check();
  }, [choice.host]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => forgetJobs, []);

  // --- what is on screen: a segmentation and the roots and arrangement made from it

  const seg = have.segs[shown] ?? null;
  const plan = seg && have.plan?.seg.key === seg.key ? have.plan : null;
  const roots = plan ? plan.roots : seg && have.roots?.from === seg.key ? have.roots : null;
  const before = useMemo(() => {
    if (roots?.teeth.length) return roots.teeth;
    if (plan) return crownsOf(scans, plan.seg);
    return crowns?.preview ?? [];
  }, [roots, plan, crowns, scans]);
  useEffect(() => {
    OrthoScene.setScans(scans);
    OrthoScene.fitView();
  }, [scans]);
  useEffect(() => {
    OrthoScene.setSegmentation(scans, seg);
  }, [seg]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    OrthoScene.setTeeth(before);
    OrthoScene.setAligned(before, plan?.plan);
    OrthoScene.setStage(plan ? 'aligned' : before.length ? 'teeth' : seg ? 'seg' : 'raw');
    OrthoScene.fitView();
  }, [seg, before, plan]);

  /** Other scans (or none): everything made from the old ones goes, on the services too. */
  const changeScans = next => {
    forgetJobs();
    setScans(next);
    setHave(NOTHING);
    setShown(null);
    setError(null);
    setPickError(null);
    setNotice(null);
  };

  // --- picking

  const askSides = list => {
    for (const scan of list) {
      const tell = side => setSides(s => ({ ...s, [scan.id]: side }));
      tell({ pending: true });
      const geometry = geometryOf(scan.mesh);
      classifyScans([{ geometry, name: scan.name }])
        .then(response => tell(sideOf(response, 0)), e => tell({ error: describeJawSideError(e) }))
        .finally(() => geometry.dispose());
    }
  };
  const pickScan = jaw => file => {
    const pick = ++picks.current;
    setReading(jaw);
    setPickError(null);
    readScan(file).then(scan => {
      if (pick !== picks.current) return;
      changeScans({ ...scans, [jaw]: scan });
      askSides([scan]);
    }).catch(e => {
      if (pick === picks.current) setPickError(`${JAW_NAME[jaw]}：${e.message}${scans[jaw] ? `。沒有換掉原本的 ${scans[jaw].name}` : ''}`);
    }).finally(() => pick === picks.current && setReading(null));
    return false;
  };
  const takeCase = async () => {
    picks.current += 1;
    setPickError(null);
    try {
      const next = { ...NO_SCANS };
      for (const jaw of JAWS) if (CaseScene.files[jaw]) next[jaw] = await readScan(CaseScene.files[jaw]);
      changeScans(next);
      askSides(JAWS.map(jaw => next[jaw]).filter(Boolean));
    } catch (e) {
      setPickError(`「牙冠設計」的口掃不能用：${e.message}`);
    }
  };
  const clear = () => {
    picks.current += 1;
    changeScans(NO_SCANS);
    setCrowns(null);
    // these are of the scans they were given for
    setChoice(c => ({ ...c, fixedTeeth: [] }));
    setFrameText(NO_FRAME);
  };
  const pickCrowns = file => {
    clear();
    const pick = picks.current;
    (async () => {
      const info = await readCrownsZip(file);
      const preview = [];
      const unread = [];
      for (const jaw of JAWS) {
        for (const { fdi, name } of info.teeth[jaw]) {
          const geometry = await info.geometry(name).catch(() => null);
          if (geometry) preview.push({ jaw, fdi, geometry });
          else unread.push(name);
        }
      }
      if (pick !== picks.current) return;
      setCrowns({ file, info, preview });
      if (unread.length) setNotice(`這些檔畫面上畫不出來（.obj 只有服務會讀；其他的可能壞了）：${unread.join('、')}`);
    })().catch(e => setPickError(`牙冠 zip 不能用：${e.message}`));
    return false;
  };

  // --- running

  const runPlan = useMemo(() => planRun(scans, full, have), [scans, full, have]);
  const block = crownsOnly ? null : blockOf(full);
  const loaded = JAWS.filter(jaw => scans[jaw]);
  const ready = crownsOnly
    ? (!crowns ? '先選牙冠 zip' : crowns.info.problems.length ? '牙冠 zip 有問題（上面的紅字），服務會拒絕' : null)
    : !loaded.length ? '先選口掃（一顎或兩顎）' : null;
  const alignProblem = (crownsOnly || choice.until === 'align') && frameProblem ? `指定座標系：${frameProblem}` : null;

  const run = async redo => {
    const now = crownsOnly ? { todo: ['align'], reused: [] } : planRun(scans, full, have, { redo });
    signal.current = { cancelled: false };
    setError(null);
    setNotice(null);
    setRunning({ ...now, step: now.todo[0], text: '準備…', percent: null, startedAt: performance.now(), before: { segment: seg, roots, align: plan } });
    const onStep = (step, { text, percent = null }) => setRunning(r => r && { ...r, step, text, percent });
    try {
      if (crownsOnly) {
        const got = await runCrowns({ file: crowns.file, choice: full, signal: signal.current, onStep });
        setScans(got.scans);
        setHave({ segs: { crowns: got.seg }, roots: null, plan: got.plan });
        setShown('crowns');
        return;
      }
      await runFlow({
        scans, choice: full, todo: now.todo, have, signal: signal.current,
        on: {
          step: onStep,
          swapped: next => {
            // not changeScans: the job that found this out is still needed
            setScans(next);
            setHave(NOTHING);
            setShown(null);
            setNotice('ToothRoot 判斷上下顎放反了，已經把兩格對調，結果是照對調後的。');
          },
          seg: made => {
            // what was made from this method's previous segmentation no longer has one
            setHave(h => ({
              segs: { ...h.segs, [made.method]: made },
              roots: h.roots?.from === h.segs[made.method]?.key ? null : h.roots,
              plan: h.plan?.seg.method === made.method ? null : h.plan,
            }));
            setShown(made.method);
          },
          roots: made => setHave(h => ({ ...h, roots: { ...made, from: h.segs[choice.segment].key }, plan: null })),
          plan: made => setHave(h => ({ ...h, plan: { ...made, roots: made.roots && h.roots } })),
        },
      });
      setShown(choice.segment);
      if (services && Object.values(services).some(s => !s.ok)) check();
    } catch (e) {
      if (e instanceof OrthoCancelled) setNotice('已取消。做完的步驟還在。');
      else {
        setError(e.explained ?? explain(e));
        check();
      }
    } finally {
      setRunning(null);
    }
  };

  const known = crownsOnly
    ? (crowns ? new Set(JAWS.flatMap(jaw => crowns.info.teeth[jaw].map(t => t.fdi))) : null)
    : runPlan.reused.includes('segment') ? new Set(JAWS.flatMap(jaw => (have.segs[choice.segment].teeth[jaw] ?? []).map(t => t.fdi))) : null;
  const busy = Boolean(running);
  // while a run is on, the results on screen may be the last run's
  const old = busy && Object.entries({ segment: seg, roots, align: plan })
    .some(([step, made]) => made && made === running.before[step] && (running.todo.includes(step) || running.todo.includes('segment')));

  return <div className='direct-panel toothseg-panel ortho-panel'>
    <p className='panel-note'>
      口掃 → 分牙 → 生成牙根 → 排牙。每一步可以選方法，也可以只做到分牙或牙根。什麼都不改，就是全部用 tooth_ssm。
    </p>

    <ScanSection mode={mode} onMode={next => { clear(); setMode(next); }} scans={scans} sides={sides} reading={reading} busy={busy}
      onPick={pickScan} onRemove={jaw => changeScans({ ...scans, [jaw]: null })}
      onSwap={() => changeScans({ upper: scans.lower, lower: scans.upper })} onTakeCase={takeCase} onClear={clear}
      crowns={crowns} onPickCrowns={pickCrowns} error={pickError} />

    <FlowSection choice={full} set={set} plan={runPlan} running={running} block={block} crownsOnly={crownsOnly}
      results={{ segment: have.segs[choice.segment], roots: have.roots, align: have.plan }}
      services={services} checking={checking} onCheck={() => check(true)} onRun={run} ready={ready ?? alignProblem}
      onCancel={() => { signal.current.cancelled = true; }} known={known} frameText={frameText} onFrameText={setFrameText} oneJaw={loaded.length === 1} />
    {checked && services && !checking && <div className='ortho-services'>
      {Object.entries(services).map(([method, { ok, text }]) => <div key={method} className={`health-line ${ok ? 'good' : 'bad'}`}>
        <b>{METHOD_NAME[method]}</b> {ok ? '正常' : '不能用'}：{text}
      </div>)}
    </div>}
    {notice && <Alert className='section-alert' type='info' showIcon closable onClose={() => setNotice(null)} message={notice} />}
    {error && <Alert className='section-alert' type='error' showIcon message={<>
      {error.title && <b>{error.title}</b>}
      <div>{error.reason}</div>
      {error.advice && <div>{error.advice}</div>}
      {error.detail && error.detail !== error.reason && <pre className='plain-pre ortho-detail'>{error.detail}</pre>}
    </>} />}

    {seg && <ResultSection key={`${seg.key}|${seg.run.id}`} scans={scans} result={{ seg, roots, plan }} old={old} disabled={busy}
      onFillFrame={f => setFrameText({ on: true, up: f.up.join(', '), forward: f.forward.join(', ') })} />}
    <CompareSection segs={have.segs} shown={shown} onShow={setShown} disabled={busy} />
    <DisplaySection />

    <section className='panel-section'>
      <div className='section-title'>tooth_ssm API 文件</div>
      <ToothSsmDocs />
      <div className='health-line'>舊的 API v1 還在正式服務。<a onClick={onOpenV1}>開啟 API v1 介面</a></div>
    </section>
  </div>;
};

export default OrthoPanel;
