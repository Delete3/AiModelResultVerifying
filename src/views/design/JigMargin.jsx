/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
// The hook is in this file, not in a .js of its own, on purpose: Vite's React refresh follows a
// hook's changes only in a file with components. A useState more in a .js hook blanks every open page.
import './JigMargin.scss';

import { Alert, Button, Checkbox, Radio, Tag, Upload } from 'antd';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Vector3 } from 'three';

import CaseScene from '../../utils/function/CaseScene';
import { jigDistance, marginFromScanBody } from '../../utils/function/implant-margin/jigMargin.js';
import { clearJigOverlay, drawJigOverlay } from '../../utils/function/implant-margin/jigOverlay.js';
import MarginEditor from '../../utils/function/margin-editor/MarginEditor';
import { STATUS_LABEL, runScanBody } from '../../utils/function/ScanBodyApi';
import ScanBodyScene from '../../utils/function/ScanBodyScene';

// The jig's surface against the arch scan (jigDistance): under 0.003 mm on the ten cases tried
// (2026-12-29), 1.5-3.9 mm on the other arch.
const FRAME_WARN_MM = 0.1;
const FRAME_STOP_MM = 1;

// abutmentMargin's errors.
const FAILURE = {
  'tunnel wall not found around the implant': '植體周圍找不到牙齦隧道。口掃要是取下癒合帽、沒有裝掃描桿的那一份',
  'gingival margin is not continuous enough': '牙齦緣斷太多段，連不成一圈',
  'no tunnel wall below the gingival margin': '牙齦緣底下沒有掃到隧道壁',
};

/** Whether a margin can be made from it: the platform is known and the library has the class (airdental's isUsableAIScanbody). */
const isUsable = body => body.platform === 'library' && body.status !== 'unknown_class';

// What the reference ring is, on the view's switch.
const GUM_EDGE = '牙齦緣';

const nextPaint = () => new Promise(resolve => { setTimeout(resolve, 30); });

/**
 * 牙冠設計, a site with an implant: the scanning jig, the scan bodies on it (ezai-scanbody,
 * through the dispatcher as the 掃描桿定位 tab), and the margin airdental's algorithm finds around
 * one of them, put in the margin editor. The jig is asked about once; after that only the
 * algorithm runs, in this browser, about a second.
 *
 * Its choices are kept per FDI, so going 16 -> 17 -> 16 on a jig of two does not ask again.
 */
// eslint-disable-next-line react-refresh/only-export-components -- on purpose: the note at the top
export const useJigMargin = ({ shown, prepJaw, fdi }) => {
  const [file, setFileState] = useState(null);
  const [found, setFound] = useState(null);      // { bodies, warnings }: the answer about `file`
  const [choices, setChoices] = useState({});    // FDI -> index in found.bodies
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);    // the last margin made
  const [showAxes, setShowAxes] = useState(true);
  const current = useRef(null);                  // the file now, for an answer that comes late
  const tab = useSyncExternalStore(ScanBodyScene.subscribe, ScanBodyScene.getSnapshot);

  const setFile = next => {
    current.current = next;
    setFileState(next);
    setFound(null);
    setChoices({});
    setReport(null);
    setError(null);
  };

  const pickFile = next => {
    if (next && !/\.stl$/i.test(next.name)) {
      setError(`${next.name}：掃描治具只收 .stl`);
      return false;
    }
    setFile(next);
    return Boolean(next);
  };

  const bodies = found?.bodies ?? null;
  const usable = bodies?.map((body, i) => (isUsable(body) ? i : -1)).filter(i => i >= 0) ?? [];
  const chosen = choices[fdi] ?? (usable.length === 1 ? usable[0] : null);

  useEffect(() => {
    if (shown && showAxes && bodies) drawJigOverlay(bodies, chosen);
    else clearJigOverlay();
  }, [shown, showAxes, bodies, chosen]);
  useEffect(() => clearJigOverlay, []);

  // On to the other arch: the last margin's gum edge and numbers go, as its ring does, and the arch
  // lookDown put away comes back. (No arch: an FDI half typed.)
  const putAway = useRef(null);
  const lastJaw = useRef(prepJaw);
  useEffect(() => {
    if (!prepJaw || prepJaw === lastJaw.current) return;
    lastJaw.current = prepJaw;
    setReport(null);
    if (CaseScene.referenceRing?.userData.label === GUM_EDGE) CaseScene.clearReferenceRing();
    if (putAway.current === prepJaw && !CaseScene.visible[prepJaw]) CaseScene.setVisible(prepJaw, true);
    putAway.current = null;
  }, [prepJaw]);

  const choose = index => {
    setError(null);
    setChoices(prev => ({ ...prev, [fdi]: index }));
    const at = bodies[index].implant_position;
    CaseScene.focusRing(prepJaw, [at.map(v => v - 6), at.map(v => v + 6)]);
  };

  /** Down the implant's axis into the gum, the opposing arch out of the way: from the side the neighbours hide the ring. */
  const lookDown = (body = report?.body) => {
    if (!body) return;
    const opposing = prepJaw === 'upper' ? 'lower' : 'upper';
    if (!CaseScene.visible[prepJaw]) CaseScene.setVisible(prepJaw, true);
    if (CaseScene.meshes[opposing] && CaseScene.visible[opposing]) {
      CaseScene.setVisible(opposing, false);
      putAway.current = opposing;
    }
    CaseScene.viewAlong(prepJaw, new Vector3(...body.implant_position), new Vector3(...body.implant_axis).normalize());
  };

  /**
   * Resolves the message of what went wrong, or null: the ring is in the margin editor.
   * `look`: to be looked at now, not generated from straight away.
   */
  const predict = async (onStage, { look = false } = {}) => {
    const fail = message => {
      setError(message);
      return message;
    };
    // The last report stays until there is a new one: it says which FDI the ring still there is for.
    setError(null);
    const mesh = CaseScene.meshes[prepJaw];
    if (!file || !mesh) return fail('需要掃描治具（jig）和植體所在顎的口掃');
    try {
      const { geometry } = mesh;
      if (!geometry.boundsTree) geometry.computeBoundsTree();
      const distance = jigDistance(await file.arrayBuffer(), geometry);
      if (distance != null && distance > FRAME_STOP_MM) {
        return fail(`治具和${prepJaw === 'upper' ? '上' : '下'}顎口掃對不上（相差 ${distance.toFixed(1)} mm）：放錯顎，或兩份檔案不是同一個座標系`);
      }

      let answer = found;
      if (!answer) {
        const { result } = await runScanBody({ file, onStage });
        if (current.current !== file) return '治具已經換了';
        answer = { bodies: result.scanbodies ?? [], warnings: result.warnings ?? [] };
        setFound(answer);
      }
      const candidates = answer.bodies.map((body, i) => (isUsable(body) ? i : -1)).filter(i => i >= 0);
      if (!answer.bodies.length) return fail('治具上沒找到掃描桿。可以到「掃描桿定位」分頁用點選的方式找');
      if (!candidates.length) {
        return fail(`治具上的掃描桿不能用：${answer.bodies.map(b => `${b.class} ${STATUS_LABEL[b.status] ?? b.status}`).join('、')}`);
      }
      const index = choices[fdi] ?? (candidates.length === 1 ? candidates[0] : null);
      if (index == null) return fail(`治具上有 ${answer.bodies.length} 支掃描桿：先選哪一支是 FDI ${fdi}`);

      onStage('沿植體軸找牙齦緣、計算 margin…');
      await nextPaint();
      const body = answer.bodies[index];
      const margin = marginFromScanBody({ geometry, body, fdi });
      if (!margin.ring) return fail(`${FAILURE[margin.error] ?? margin.error}。請改用「自訂」手畫`);
      if (CaseScene.meshes[prepJaw] !== mesh) return '口掃已經換了';

      // The gum's edge first (the teal line), then the ring: its emit redraws the view's switches,
      // which read the label.
      CaseScene.setReferenceRing(prepJaw, margin.gingival.map(p => p.toArray()));
      if (CaseScene.referenceRing) CaseScene.referenceRing.userData.label = GUM_EDGE;
      MarginEditor.setRing(margin.ring, 'jig');
      CaseScene.focusRing(prepJaw, margin.ring);
      if (look) lookDown(body);
      setReport({
        fdi: Number(fdi), body, count: answer.bodies.length, index, quality: margin.quality, reasons: margin.reasons,
        depths: margin.depths, seconds: margin.elapsed / 1000,
        distance: distance != null && distance > FRAME_WARN_MM ? distance : null,
      });
      return null;
    } catch (predictError) {
      return fail(predictError.message);
    }
  };

  return {
    file, pickFile, remove: () => setFile(null), bodies, usable, chosen, choose, error, report, predict, lookDown, showAxes, setShowAxes,
    // A scan already open in the 掃描桿定位 tab, to take instead of uploading it again.
    tabFile: tab.scan ? ScanBodyScene.file : null,
  };
};

const STATUS_COLOR = { confirmed: 'green', needs_review: 'gold', unknown_class: 'red' };

const BodyTag = ({ body }) => <>
  <span>{body.class}</span>
  <Tag color={STATUS_COLOR[body.status]}>{STATUS_LABEL[body.status] ?? body.status}</Tag>
</>;

/**
 * Step 2 of PEEK abut and 支台齒: the scanning jig (the same arch with its scan bodies on).
 * Props: jig (useJigMargin), disabled, onPicked() (a jig went in).
 */
export const JigSlot = ({ jig, disabled, onPicked }) => {
  const pick = file => {
    if (jig.pickFile(file)) onPicked();
    return Upload.LIST_IGNORE;
  };
  const { file, tabFile } = jig;
  return <div className={`scan-slot jig-slot ${file ? 'loaded' : ''}`}>
    <div className='scan-slot-head'>
      <span>掃描治具（jig）</span>
      <Tag>選填 · 用來自動預測 margin</Tag>
    </div>
    <Upload accept='.stl' showUploadList={false} beforeUpload={pick} disabled={disabled}>
      <Button block size='small' type={file ? 'default' : 'dashed'} disabled={disabled} title={file?.name ?? '裝著掃描桿掃的那一份，和口掃同一個座標系'}>
        {file?.name ?? '上傳裝著掃描桿的 STL'}
      </Button>
    </Upload>
    {file && <div className='scan-slot-foot'>
      <span className='jig-found'>{jig.bodies ? `找到 ${jig.bodies.length} 支掃描桿` : ''}</span>
      <Button size='small' type='link' danger disabled={disabled} onClick={jig.remove}>移除</Button>
    </div>}
    {!file && tabFile && <Button size='small' type='link' disabled={disabled} onClick={() => pick(tabFile)}>
      用「掃描桿定位」分頁的 {tabFile.name}
    </Button>}
  </div>;
};

/** What the margin was made from and how it came out: the numbers to tune the algorithm by. */
const JigReport = ({ jig }) => {
  const { report } = jig;
  if (!report) return null;
  const { quality, depths, body } = report;
  const zones = [['頰側', 'buccal'], ['鄰接面', 'proximal'], ['舌側', 'lingual']];
  return <div className='jig-report'>
    <div className='jig-report-head'>
      <b>FDI {report.fdi}</b>
      {report.count > 1 && <span>第 {report.index + 1} 支</span>}
      <BodyTag body={body} />
      <span className='jig-report-time'>{report.seconds.toFixed(1)} 秒</span>
    </div>
    <table>
      <thead><tr><th>牙齦緣往下（mm）</th>{zones.map(([label]) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>
        <tr><td>實際（中位數）</td>{zones.map(([label, key]) => <td key={label}>{Number.isFinite(quality.depth[key]) ? quality.depth[key].toFixed(2) : '—'}</td>)}</tr>
        <tr><td>預設</td>{zones.map(([label, key]) => <td key={label}>{depths[key].toFixed(2)}</td>)}</tr>
      </tbody>
    </table>
    <div>找到牙齦緣 {Math.round(quality.gingivalConfidence * 100)}% · 離植體平台最低 {quality.minPlatformHeight.toFixed(2)} mm</div>
    <div className='jig-legend'>
      <span><i style={{ background: '#e03131' }} />margin</span>
      <span><i style={{ background: '#1098ad' }} />牙齦緣</span>
      <Checkbox checked={jig.showAxes} onChange={e => jig.setShowAxes(e.target.checked)}>植體軸（橘色）</Checkbox>
      <Button size='small' onClick={() => jig.lookDown()} title='沿植體軸往下看，並收起對咬顎'>從植體上方看</Button>
    </div>
    {(report.reasons.length > 0 || report.distance != null || body.status !== 'confirmed') && <Alert
      type='warning'
      showIcon
      message='請仔細檢查這條 margin'
      description={<ul>
        {body.status !== 'confirmed' && <li>這支掃描桿是「{STATUS_LABEL[body.status] ?? body.status}」，位置或軸向可能不對</li>}
        {report.distance != null && <li>治具和口掃相差 {report.distance.toFixed(2)} mm，可能沒有對齊好</li>}
        {report.reasons.map(reason => <li key={reason}>{reason}</li>)}
      </ul>}
    />}
  </div>;
};

/**
 * Step 3 with 「掃描桿自動預測」: which scan body is this tooth (a jig of several), and the margin
 * from it. `auto`: that is the choice now; otherwise only the report of a ring that came from here.
 * Props: jig, auto, fromJig (the ring in the editor came from here), canPredict, busy, onPredict, fdi.
 */
const JigMargin = ({ jig, auto, fromJig, canPredict, busy, onPredict, fdi }) => <>
  {auto && <div className='section-body'>
    <p className='panel-note'>
      從治具上的掃描桿找出植體位置和軸向，再沿植體軸在口掃上找牙齦緣，照齒位沉到牙齦下（airdental 的算法，不是 AI 模型）。
      {!jig.file && <b>先在第 2 步放入掃描治具（jig）。</b>}
    </p>
    {jig.bodies?.length > 1 && <div className='jig-bodies'>
      <div>哪一支是 FDI {fdi ?? '?'}？（選了畫面會移過去，箭頭變橘色）</div>
      <Radio.Group value={jig.chosen} onChange={e => jig.choose(e.target.value)} disabled={Boolean(busy)}>
        {jig.bodies.map((body, i) => <Radio key={i} value={i} disabled={!jig.usable.includes(i)}>
          第 {i + 1} 支 <BodyTag body={body} />
        </Radio>)}
      </Radio.Group>
    </div>}
    <Button block disabled={!canPredict || !jig.file} loading={busy === 'margin'} onClick={onPredict}>
      先用掃描桿預測 margin，再手動修改
    </Button>
  </div>}
  {jig.error && <Alert className='section-alert' type='error' showIcon message={jig.error} />}
  {fromJig && <JigReport jig={jig} />}
</>;

export default JigMargin;
